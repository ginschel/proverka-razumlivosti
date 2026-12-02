import { afterEach, expect, test, vi } from 'vitest'
import { readFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { contentHash } from '../engine/cache.js'
import { MorphologyCore } from '../engine/core.js'
import { analyzeReader, selectReaderDisplay, type ReaderDocument } from '../engine/reader.js'
import { buildLexicalCatalog } from '../engine/intelligibility.js'
import { readingSelectionKey, parseChapters } from '../src/model.js'
import { hashText, loadCurrentReading } from '../src/text-loader.js'
import { readJsonData } from '../src/compressed-data.js'
import books from '../books.json'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
afterEach(() => { vi.unstubAllGlobals() })
test.each([false, true])('language data supports gzip files and already-decoded HTTP bodies (gzip=%s)', async (gzip) => {
  const value = { lemma: 'žena', scores: [100, 50, null] }, json = JSON.stringify(value)
  const body = gzip ? new Uint8Array(gzipSync(json)) : new TextEncoder().encode(json)
  expect(await readJsonData(new Response(body))).toEqual(value)
})
const text = '# Book\n\n## Razděl 1\n\n1 Slovo.\n'
const bundled = { originalText: text, tokens: [], textHash: contentHash(text) } as unknown as ReaderDocument
const book = { id: 'test', chapters: 1, github: 'https://raw.githubusercontent.com/example/text.md' }

test('offline mode uses the bundled local text without requesting GitHub', async () => {
  const fetch = vi.fn(); vi.stubGlobal('navigator', { onLine: false }); vi.stubGlobal('fetch', fetch)
  expect(await loadCurrentReading(book, bundled, new AbortController().signal)).toEqual({ document: bundled, source: 'bundled' })
  expect(fetch).not.toHaveBeenCalled()
})
test('online mode checks GitHub without browser caching or credentials', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(text)); vi.stubGlobal('navigator', { onLine: true }); vi.stubGlobal('fetch', fetch)
  expect(await loadCurrentReading(book, bundled, new AbortController().signal)).toEqual({ document: bundled, source: 'github' })
  expect(new URL(String(fetch.mock.calls[0][0])).searchParams.has('_')).toBe(true)
  expect(fetch.mock.calls[0][1]).toMatchObject({ cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
})
test.each([new Response('Unavailable', { status: 503 }), new Response('<html>Not a translation</html>')])('unavailable or invalid live text falls back to the local Markdown', async (response) => {
  vi.stubGlobal('navigator', { onLine: true }); vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  expect(await loadCurrentReading(book, bundled, new AbortController().signal)).toEqual({ document: bundled, source: 'bundled' })
})
test('cancelled loads do not return a stale fallback as a successful result', async () => {
  const controller = new AbortController()
  vi.stubGlobal('navigator', { onLine: true }); vi.stubGlobal('fetch', vi.fn(async () => { controller.abort(); throw new DOMException('Cancelled', 'AbortError') }))
  await expect(loadCurrentReading(book, bundled, controller.signal)).rejects.toThrow('Cancelled')
})
test('browser text fingerprints match build-time SHA-256 fingerprints', async () => {
  expect(await hashText('Žena 😀 (~stežku)\r\n')).toBe(contentHash('Žena 😀 (~stežku)\r\n'))
})
test.each(books)('$title bundles its exact local Markdown, ratings and chapters', async (book) => {
  const document = JSON.parse(await readFile(resolve(root, 'data', book.asset), 'utf8')) as ReaderDocument
  const markdown = await readFile(resolve(root, 'translations', book.source), 'utf8')
  expect(document.originalText).toBe(markdown); expect(document.textHash).toBe(contentHash(markdown))
  expect(parseChapters(document)).toHaveLength(book.chapters)
  expect(document.languages).toHaveLength(11); expect(document.languages.some(l => l.code === 'hsb')).toBe(false)
  for (const token of document.tokens.filter(t => t.type === 'comment')) expect(selectReaderDisplay(document, token).kind).toBe('ignored')
  const white = document.tokens.find(t => t.reading?.sources.every(s => s === 'whitelist'))!
  expect(selectReaderDisplay(document, white)).toMatchObject({ kind: 'whitelist', colorHint: 'gray', score: null })
})
test('runtime index and catalog use the exact bundled dictionary snapshot', async () => {
  const raw = gunzipSync(await readFile(resolve(root, 'data/dictionary-source.json.gz'))).toString('utf8')
  const catalog = JSON.parse(gunzipSync(await readFile(resolve(root, 'data/runtime/lexical-catalog.json.gz'))).toString('utf8'))
  expect(catalog.source.dictionaryHash).toBe(contentHash(raw))
  const index = JSON.parse(gunzipSync(await readFile(resolve(root, 'data/runtime/morphology-index.json.gz'))).toString('utf8'))
  expect(index.metadata.sourceHash).toBe(catalog.source.dictionaryHash)
  const extended = JSON.parse(gunzipSync(await readFile(resolve(root, 'data/runtime/extended-index.json.gz'))).toString('utf8'))
  expect(extended.metadata.sourceHash).toBe(contentHash(await readFile(resolve(root, 'data/whitelist.csv'), 'utf8')))
}, 15000)
test('a selected sense controls its own rating and does not change another occurrence', async () => {
  const dictionary = { wordList: [['id','isv','addition','partOfSpeech','en','pl','ru','intelligibility'], ['1','žena','','f.','woman','kobieta','женщина','pl~ ru+'], ['2','žena','','f.','wife','żona','','pl+']] }
  const morphology = new MorphologyCore(); await morphology.initialize({ dictionary })
  const document = analyzeReader(morphology, 'žena žena', buildLexicalCatalog(dictionary, 'fixture'))
  document.textHash = contentHash(document.originalText)
  const words = document.tokens.filter(t => t.type === 'word'), selection = { lemma: 'žena', pos: 'nn' as const, dictionaryId: '2' }
  expect(selectReaderDisplay(document, words[0], 'pl', selection)).toMatchObject({ ambiguous: false, score: { percentage: 100 } })
  expect(selectReaderDisplay(document, words[0], 'ru', selection)).toMatchObject({ kind: 'missing', score: { percentage: null } })
  expect(selectReaderDisplay(document, words[1], 'pl')).toMatchObject({ ambiguous: true, kind: 'range' })
  expect(readingSelectionKey('mark', document, words[0])).not.toBe(readingSelectionKey('mark', document, words[1]))
})

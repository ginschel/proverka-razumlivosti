import { readFile, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { MorphologyCore } from '../engine/core.js'
import { analyzeReader } from '../engine/reader.js'
import { buildReverseMorphologyIndex, serializeIndex } from '../engine/reverseIndex.js'
import { whitelistLexemes } from '../engine/whitelist.js'
import { contentHash, writeCache } from '../engine/cache.js'
import type { SerializedIndex } from '../engine/types.js'
import type { LexicalCatalog } from '../engine/intelligibility.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const json = async <T>(name: string): Promise<T> => JSON.parse(gunzipSync(await readFile(resolve(root, 'data/runtime', name + '.json.gz'))).toString('utf8')) as T
const books = JSON.parse(await readFile(resolve(root, 'books.json'), 'utf8')) as Array<{ title: string; source: string; asset: string }>
const [index, catalog] = await Promise.all([json<SerializedIndex>('morphology-index'), json<LexicalCatalog>('lexical-catalog')])
const dictionary = gunzipSync(await readFile(resolve(root, 'data/dictionary-source.json.gz'))).toString('utf8')
if (index.metadata.sourceHash !== contentHash(dictionary) || catalog.source.dictionaryHash !== index.metadata.sourceHash) throw new Error('Dictionary snapshot and generated data do not match. Run npm run dictionary:build first.')
const csv = await readFile(resolve(root, 'data/whitelist.csv'), 'utf8')
const extendedIndex = serializeIndex(buildReverseMorphologyIndex(whitelistLexemes(csv)), 'whitelist.csv')
extendedIndex.metadata.sourceHash = contentHash(csv)
await writeCache(resolve(root, 'data/runtime/extended-index.json.gz'), extendedIndex)
const morphology = new MorphologyCore()
await morphology.initialize({ index, extendedIndex })
for (const book of books) {
  const text = await readFile(resolve(root, 'translations', book.source), 'utf8')
  const document = analyzeReader(morphology, text, catalog)
  document.textHash = contentHash(text)
  await writeFile(resolve(root, 'data', book.asset), JSON.stringify(document))
  console.log(`${book.title}: ${document.statistics.wordTokens.toLocaleString()} words, ${document.statistics.ignoredComments} editorial notes ignored`)
}

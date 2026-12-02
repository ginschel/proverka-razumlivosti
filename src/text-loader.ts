import type { ReaderDocument } from '../engine/reader.js'
import { parseChapters } from './model.js'

export interface ReadingBook { id: string; github: string; chapters: number }
export interface LoadedReading { document: ReaderDocument; source: 'github' | 'bundled' }
let worker: Worker | null = null, sequence = 0
const pending = new Map<number, { resolve: (document: ReaderDocument) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
const latest = new Map<string, ReaderDocument>()
function analyze(text: string, textHash: string): Promise<ReaderDocument> {
  if (!worker) {
    worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<{ id: number; document?: ReaderDocument; error?: string }>) => {
      const request = pending.get(event.data.id)
      if (!request) return
      clearTimeout(request.timer); pending.delete(event.data.id)
      if (event.data.document) request.resolve(event.data.document); else request.reject(new Error(event.data.error ?? 'Text analysis failed.'))
    }
    worker.onerror = () => {
      for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('Text analysis is unavailable.')) }
      pending.clear(); worker?.terminate(); worker = null
    }
  }
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('Text analysis took too long.')) }, 60000)
    pending.set(id, { resolve, reject, timer }); worker!.postMessage({ id, text, textHash })
  })
}
export async function hashText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}
/** GitHub is always checked online. Offline mode uses the bundled local text. */
export async function loadCurrentReading(book: ReadingBook, bundled: ReaderDocument, signal: AbortSignal): Promise<LoadedReading> {
  if (navigator.onLine === false) return { document: bundled, source: 'bundled' }
  const controller = new AbortController(), abort = () => controller.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 8000)
  try {
    const url = new URL(book.github); url.searchParams.set('_', String(Date.now()))
    const response = await fetch(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal })
    if (!response.ok) throw new Error('GitHub text is unavailable.')
    const text = await response.text()
    clearTimeout(timer)
    if (signal.aborted) throw new DOMException('Reading cancelled.', 'AbortError')
    if (parseChapters({ originalText: text, tokens: [] } as unknown as ReaderDocument).length !== book.chapters) throw new Error('The GitHub text does not have the expected chapters.')
    if (text === bundled.originalText) return { document: bundled, source: 'github' }
    const textHash = await hashText(text), previous = latest.get(book.id)
    if (previous?.textHash === textHash) return { document: previous, source: 'github' }
    const document = await analyze(text, textHash)
    if (signal.aborted) throw new DOMException('Reading cancelled.', 'AbortError')
    latest.set(book.id, document)
    return { document, source: 'github' }
  } catch (error) {
    if (signal.aborted) throw error
    console.warn('Using the bundled local text:', error instanceof Error ? error.message : 'The live text is unavailable.')
    return { document: bundled, source: 'bundled' }
  } finally { clearTimeout(timer); signal.removeEventListener('abort', abort) }
}

import { MorphologyCore } from '../engine/core.js'
import { analyzeReader } from '../engine/reader.js'
import type { LexicalCatalog } from '../engine/intelligibility.js'
import type { SerializedIndex } from '../engine/types.js'
import { readJsonData } from './compressed-data.js'

const worker = self as unknown as DedicatedWorkerGlobalScope
let initialized: Promise<{ morphology: MorphologyCore; catalog: LexicalCatalog }> | null = null
async function compressedJson<T>(name: string): Promise<T> {
  const response = await fetch(new URL(`runtime/${name}.json.gz`, import.meta.url))
  return readJsonData<T>(response)
}
function initialize(): Promise<{ morphology: MorphologyCore; catalog: LexicalCatalog }> {
  return initialized ??= (async () => {
    const [index, extendedIndex, catalog] = await Promise.all([
      compressedJson<SerializedIndex>('morphology-index'), compressedJson<SerializedIndex>('extended-index'), compressedJson<LexicalCatalog>('lexical-catalog'),
    ])
    const morphology = new MorphologyCore()
    await morphology.initialize({ index, extendedIndex })
    return { morphology, catalog }
  })().catch((error) => { initialized = null; throw error })
}
worker.onmessage = async (event: MessageEvent<{ id: number; text: string; textHash: string }>) => {
  const { id, text, textHash } = event.data
  try {
    const { morphology, catalog } = await initialize()
    const document = analyzeReader(morphology, text, catalog)
    document.textHash = textHash
    worker.postMessage({ id, document })
  } catch (error) { worker.postMessage({ id, error: error instanceof Error ? error.message : 'Text analysis failed.' }) }
}

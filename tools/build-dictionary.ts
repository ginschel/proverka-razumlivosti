import { readFile, writeFile, rename } from 'node:fs/promises'
import { dirname, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { adaptDictionary, parseDictionarySource } from '../engine/dictionaryAdapter.js'
import { buildReverseMorphologyIndex, serializeIndex } from '../engine/reverseIndex.js'
import { buildLexicalCatalog } from '../engine/intelligibility.js'
import { contentHash, writeCache } from '../engine/cache.js'
import type { GenerationDiagnostic } from '../engine/types.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), source = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'data/dictionary-source.json.gz')
const bytes = await readFile(source), text = (source.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8')
const dictionary = parseDictionarySource(text, source), diagnostics: GenerationDiagnostic[] = []
const name = process.argv[2] ? basename(source).replace(/\.gz$/, '') : 'basic.json'
const index = serializeIndex(buildReverseMorphologyIndex(adaptDictionary(dictionary), { diagnostics }), name)
index.metadata.sourceHash = contentHash(text)
const catalog = buildLexicalCatalog(dictionary, name); catalog.source.dictionaryHash = index.metadata.sourceHash
await writeCache(resolve(root, 'data/runtime/morphology-index.json.gz'), index)
await writeCache(resolve(root, 'data/runtime/lexical-catalog.json.gz'), catalog)
// Keep the exact original bytes, including whitespace, matching sourceHash.
const target = resolve(root, 'data/dictionary-source.json.gz'), temporary = `${target}.tmp-${process.pid}`
await writeFile(temporary, gzipSync(text)); await rename(temporary, target)
await writeCache(resolve(root, 'data/dictionary-diagnostics.json'), diagnostics)
console.log(`Built dictionary index and sense ratings from ${name}. Run npm run build to refresh the texts.`)

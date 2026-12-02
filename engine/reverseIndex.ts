import type { DictionaryLexeme, MorphologicalAnalysis, SerializedIndex, AnalysisLexeme, Features, CompactAnalysis, GenerationDiagnostic } from './types.js'
import { generateParadigm } from './generateParadigm.js'
import { ENGINE_VERSION, UTILS_VERSION } from './version.js'
import { normalizeLookup } from './tokenize.js'

export type ReverseMorphologyIndex = Map<string, MorphologicalAnalysis[]>

export interface BuildOptions { deriveOstNouns?: boolean; diagnostics?: GenerationDiagnostic[] }

export function buildReverseMorphologyIndex(lexemes: readonly DictionaryLexeme[], options: BuildOptions = {}): ReverseMorphologyIndex {
  const index: ReverseMorphologyIndex = new Map()
  const expandedLexemes = [...lexemes, ...(options.deriveOstNouns ? deriveMissingOstNouns(lexemes) : [])]
  for (const lexeme of expandedLexemes) for (const form of generateParadigm(lexeme, options.diagnostics)) {
    const analysis: MorphologicalAnalysis = {
      surface: form.standard,
      etymologicalSurface: form.etymological,
      lemma: lexeme.standardLemma,
      etymologicalLemma: lexeme.etymologicalLemma,
      dictionaryId: lexeme.id,
      pos: lexeme.pos,
      source: lexeme.source ?? 'dictionary',
      register: lexeme.register ?? 'standard',
      features: form.features,
      matchedBy: lexeme.source === 'derived' ? 'DERIVED_RULE' : form.direct ? 'DIRECT_DICTIONARY' : 'GENERATED_PARADIGM',
    }
    const key = normalizeLookup(form.standard)
    const bucket = index.get(key) ?? []
    const signature = signatureOf(analysis)
    if (!bucket.some((x) => signatureOf(x) === signature)) bucket.push(analysis)
    index.set(key, bucket)
  }
  for (const lexeme of expandedLexemes) for (const surface of lexeme.sourceForms ?? []) {
    const key = normalizeLookup(surface)
    const bucket = index.get(key) ?? []
    const analysis: MorphologicalAnalysis = {
      surface,
      // A manually confirmed standard form has no reliably reconstructable
      // etymological spelling; conversion therefore conservatively preserves it.
      etymologicalSurface: surface,
      lemma: lexeme.standardLemma,
      etymologicalLemma: lexeme.etymologicalLemma,
      dictionaryId: lexeme.id,
      pos: lexeme.pos,
      source: lexeme.source ?? 'whitelist',
      register: lexeme.register ?? 'standard',
      features: { manuallyAttested: true },
      matchedBy: 'MANUAL_WHITELIST',
    }
    if (!bucket.some((item) => item.dictionaryId === analysis.dictionaryId && item.surface === surface)) bucket.push(analysis)
    index.set(key, bucket)
  }
  return index
}

function deriveMissingOstNouns(lexemes: readonly DictionaryLexeme[]): DictionaryLexeme[] {
  const existing = new Set(lexemes.map((item) => normalizeLookup(item.standardLemma)))
  const result: DictionaryLexeme[] = []
  for (const adjective of lexemes) {
    if (adjective.pos !== 'a' || adjective.etymologicalLemma.includes(' ') || !/[yij]$/.test(adjective.etymologicalLemma)) continue
    const etymologicalLemma = adjective.etymologicalLemma.replace(/[yij]$/, '') + 'ost'
    const standardLemma = adjective.standardLemma.replace(/[yij]$/, '') + 'ost'
    const key = normalizeLookup(standardLemma)
    if (existing.has(key)) continue
    existing.add(key)
    result.push({
      id: `derived-ost:${adjective.id}`,
      source: 'derived',
      register: adjective.register ?? 'standard',
      etymologicalLemma,
      standardLemma,
      pos: 'nn',
      partOfSpeech: 'f.',
      addition: '',
      gender: 'feminine',
      animate: false,
      pluralOnly: false,
      singularOnly: false,
      indeclinable: false,
      raw: adjective.raw,
    })
  }
  return result
}

function signatureOf(a: MorphologicalAnalysis): string {
  return JSON.stringify([a.dictionaryId, a.lemma, a.etymologicalLemma, a.surface, a.etymologicalSurface, a.pos, a.source, a.register, a.features])
}

export function serializeIndex(index: ReverseMorphologyIndex, dictionarySource: string, utilsVersion = UTILS_VERSION): SerializedIndex {
  const lexemes: AnalysisLexeme[] = [], features: Features[] = []
  const lexemeIds = new Map<string, number>(), featureIds = new Map<string, number>()
  const entries: SerializedIndex['entries'] = []
  for (const [key, analyses] of index) {
    const compact: CompactAnalysis[] = analyses.map((a) => {
      const lexeme: AnalysisLexeme = { lemma: a.lemma, etymologicalLemma: a.etymologicalLemma, dictionaryId: a.dictionaryId, pos: a.pos, source: a.source, register: a.register }
      const lexicalKey = JSON.stringify(lexeme), featureKey = JSON.stringify(a.features)
      if (!lexemeIds.has(lexicalKey)) { lexemeIds.set(lexicalKey, lexemes.length); lexemes.push(lexeme) }
      if (!featureIds.has(featureKey)) { featureIds.set(featureKey, features.length); features.push(a.features) }
      return [lexemeIds.get(lexicalKey)!, a.surface === key ? null : a.surface, a.etymologicalSurface === a.surface ? null : a.etymologicalSurface, featureIds.get(featureKey)!, a.matchedBy]
    })
    entries.push([key, compact])
  }
  return { metadata: { formatVersion: 2, engineVersion: ENGINE_VERSION, dictionarySource, utilsVersion, builtAt: new Date().toISOString() }, lexemes, features, entries }
}
export function deserializeIndex(value: SerializedIndex): ReverseMorphologyIndex {
  if (value.metadata?.formatVersion !== 2 || value.metadata.engineVersion !== ENGINE_VERSION || value.metadata.utilsVersion !== UTILS_VERSION) {
    throw new Error('Outdated morphology index. Rebuild with ./neu_generieren.sh, or migrate a v1 cache with npm run migrate:index.')
  }
  if (!Array.isArray(value.lexemes) || !Array.isArray(value.features) || !Array.isArray(value.entries)) throw new Error('Invalid morphology index tables')
  const index: ReverseMorphologyIndex = new Map()
  for (const [key, compact] of value.entries) {
    index.set(key, compact.map(([lexemeId, surface, etymological, featureId, matchedBy]) => {
      const lexeme = value.lexemes[lexemeId], features = value.features[featureId]
      if (!lexeme || !features) throw new Error(`Invalid morphology reference for ${key}`)
      return { ...lexeme, surface: surface ?? key, etymologicalSurface: etymological ?? surface ?? key, features, matchedBy }
    }))
  }
  return index
}

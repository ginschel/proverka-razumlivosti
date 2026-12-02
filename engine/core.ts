import { adaptDictionary, type DictionaryData } from './dictionaryAdapter.js'
import { buildReverseMorphologyIndex, deserializeIndex, type ReverseMorphologyIndex } from './reverseIndex.js'
import { normalizeLookup, tokenize, type TokenizeOptions } from './tokenize.js'
import type { EtymologicalConversionResult, SerializedIndex, TextAnalysis, VocabularyResult, VocabularyEntry, WordAnalysis, GenerationDiagnostic, IndexMetadata } from './types.js'

export interface CoreInitializeOptions { dictionary?: DictionaryData; index?: SerializedIndex; extendedIndex?: SerializedIndex }

function casing(source: string, target: string): string {
  if (source === source.toLocaleUpperCase('und')) return target.toLocaleUpperCase('und')
  const first = source[0]
  if (first && first === first.toLocaleUpperCase('und') && source.slice(1) === source.slice(1).toLocaleLowerCase('und')) return target[0]?.toLocaleUpperCase('und') + target.slice(1)
  return source === source.toLocaleLowerCase('und') ? target : source
}

export class MorphologyCore {
  private index: ReverseMorphologyIndex = new Map()
  private extendedIndex: ReverseMorphologyIndex = new Map()
  private formsByLength: Map<number, string[]> | null = null
  private metadata: { official: IndexMetadata | null; extended: IndexMetadata | null } = { official: null, extended: null }
  getIndexMetadata(): { official: IndexMetadata | null; extended: IndexMetadata | null } { return this.metadata }
  private ready = false
  private generationWarnings: string[] = []

  async initialize(options: CoreInitializeOptions): Promise<void> {
    const diagnostics: GenerationDiagnostic[] = []
    const index = options.index ? deserializeIndex(options.index) : options.dictionary ? buildReverseMorphologyIndex(adaptDictionary(options.dictionary), { diagnostics }) : null
    if (!index) throw new Error('Provide a dictionary or a current serialized index')
    const extendedIndex = options.extendedIndex ? deserializeIndex(options.extendedIndex) : new Map()
    this.index = index; this.extendedIndex = extendedIndex
    this.metadata = { official: options.index?.metadata ?? null, extended: options.extendedIndex?.metadata ?? null }
    this.generationWarnings = diagnostics.map((d) => `${d.dictionaryId} (${d.lemma}): ${d.message}`)
    this.ready = true; this.formsByLength = null
  }

  private assertReady(): void { if (!this.ready) throw new Error('Morphology is not initialized; call initializeMorphology() first') }

  analyzeWord(word: string): WordAnalysis {
    this.assertReady()
    const normalized = normalizeLookup(word)
    // The curated extension is deliberately fallback-only: official analyses
    // can never be shadowed or made ambiguous by a whitelist entry.
    const analyses = this.index.get(normalized) ?? this.extendedIndex.get(normalized) ?? []
    if (!analyses.length) return { token: word, normalized, status: 'unknown', standard: false, sources: [], registers: [], senseAmbiguity: false, morphologicalAmbiguity: false, lexicalAmbiguity: false, analyses: [], matchedBy: null }
    // Multiple dictionary IDs may be homonymous senses of the same canonical lemma.
    // They remain in analyses, but do not make vocabulary normalization lexically ambiguous.
    const lexemes = new Set(analyses.map((x) => `${normalizeLookup(x.lemma)}|${x.pos}`))
    const lexicalAmbiguity = lexemes.size > 1
    const morphologicalAmbiguity = new Set(analyses.filter((x) => Object.keys(x.features).length).map((x) => JSON.stringify(x.features))).size > 1
    const standard = analyses.some((x) => x.source === 'dictionary')
    const allDirect = analyses.every((x) => x.matchedBy === 'DIRECT_DICTIONARY')
    return {
      token: word,
      normalized,
      status: lexicalAmbiguity ? 'ambiguous' : standard ? (allDirect ? 'standard-lemma' : 'standard-inflected') : (allDirect ? 'recognized-lemma' : 'recognized-inflected'),
      standard,
      sources: [...new Set(analyses.map((x) => x.source))],
      registers: [...new Set(analyses.map((x) => x.register))],
      senseAmbiguity: new Set(analyses.map((x) => x.dictionaryId)).size > 1,
      morphologicalAmbiguity,
      lexicalAmbiguity,
      analyses,
      matchedBy: analyses.every((x) => x.matchedBy === analyses[0].matchedBy) ? analyses[0].matchedBy : null,
    }
  }

  lemmatizeWord(word: string): { token: string; lemmas: string[]; status: WordAnalysis['status'] } {
    const analysis = this.analyzeWord(word)
    return { token: word, lemmas: [...new Set(analysis.analyses.map((x) => x.lemma))], status: analysis.status }
  }

  /** Return the indexed surface form with the smallest spelling distance. */
  closestForm(word: string): { form: string; distance: number } | null {
    this.assertReady()
    const source = normalizeLookup(word)
    if (!source) return null
    if (!this.formsByLength) {
      this.formsByLength = new Map()
      for (const form of new Set([...this.index.keys(), ...this.extendedIndex.keys()])) {
        // Generator metadata can contain fragments such as "-a". They are
        // useful internally, but never sensible spelling suggestions.
        if (!/^\p{L}[\p{L}\p{M}'’\-]*\p{L}$/u.test(form) && !/^\p{L}$/u.test(form)) continue
        const bucket = this.formsByLength.get([...form].length) ?? []
        bucket.push(form); this.formsByLength.set([...form].length, bucket)
      }
    }
    const sourceLength = [...source].length
    let bestForm = '', bestDistance = Number.POSITIVE_INFINITY
    // A length difference is a lower bound for Levenshtein distance. Once it
    // reaches the current best distance, farther buckets cannot improve it.
    const lengths = [...this.formsByLength.keys()].sort((a, b) => Math.abs(a - sourceLength) - Math.abs(b - sourceLength))
    for (const length of lengths) {
      if (Math.abs(length - sourceLength) > bestDistance) break
      for (const candidate of this.formsByLength.get(length) ?? []) {
        const distance = levenshtein(source, candidate)
        if (distance < bestDistance || (distance === bestDistance && candidate.localeCompare(bestForm) < 0)) {
          bestForm = candidate; bestDistance = distance
        }
      }
    }
    return bestForm ? { form: casing(word, bestForm), distance: bestDistance } : null
  }

  analyzeText(text: string, options: TokenizeOptions = {}): TextAnalysis {
    const tokens = tokenize(text, options).map((token) => token.type === 'word' ? { ...token, analysis: this.analyzeWord(token.original) } : token)
    const words = tokens.filter((x) => x.type === 'word')
    const recognized = words.filter((x) => x.analysis?.status !== 'unknown')
    const unknown = words.filter((x) => x.analysis?.status === 'unknown')
    return {
      originalText: text,
      tokens,
      warnings: [...this.generationWarnings, ...tokens.flatMap((x) => x.warning ? [x.warning] : [])],
      statistics: {
        wordTokens: words.length,
        recognizedTokens: recognized.length,
        officialTokens: recognized.filter((x) => x.analysis?.standard).length,
        curatedTokens: recognized.filter((x) => !x.analysis?.standard && x.analysis?.sources.includes('whitelist')).length,
        derivedTokens: recognized.filter((x) => !x.analysis?.standard && x.analysis?.sources.includes('derived')).length,
        ignoredComments: tokens.filter((x) => x.type === 'comment').length,
        unknownTokens: unknown.length,
        recognitionRate: words.length ? recognized.length / words.length : 1,
        uniqueRecognizedLemmas: new Set(recognized.flatMap((x) => x.analysis?.analyses.map((a) => a.lemma) ?? [])).size,
        uniqueUnknownForms: new Set(unknown.map((x) => normalizeLookup(x.original))).size,
        ambiguousTokens: recognized.filter((x) => x.analysis?.morphologicalAmbiguity || x.analysis?.lexicalAmbiguity).length,
        lexicallyAmbiguousTokens: recognized.filter((x) => x.analysis?.lexicalAmbiguity).length,
      },
    }
  }

  extractVocabulary(text: string, options: TokenizeOptions = {}): VocabularyResult {
    const analysis = this.analyzeText(text, options)
    const standard = new Map<string, Omit<VocabularyEntry, 'dictionaryIds' | 'occurrences'> & { dictionaryIds: Set<string>; occurrences: Set<string> }>()
    const ambiguous = new Map<string, { form: string; lemmas: Set<string>; count: number }>()
    const unknown = new Map<string, { form: string; count: number; positions: number[] }>()
    for (const token of analysis.tokens) {
      if (token.type !== 'word' || !token.analysis) continue
      if (token.analysis.status === 'unknown') {
        const key = normalizeLookup(token.original), item = unknown.get(key) ?? { form: token.original, count: 0, positions: [] }
        item.count++; item.positions.push(token.start); unknown.set(key, item); continue
      }
      const lemmas = [...new Set(token.analysis.analyses.map((a) => a.lemma))]
      if (token.analysis.lexicalAmbiguity) {
        const item = ambiguous.get(token.normalized!) ?? { form: token.original, lemmas: new Set<string>(), count: 0 }
        item.count++; lemmas.forEach((lemma) => item.lemmas.add(lemma)); ambiguous.set(token.normalized!, item); continue
      }
      const lemma = lemmas[0], item = standard.get(lemma) ?? { lemma, dictionaryIds: new Set<string>(), occurrences: new Set<string>(), count: 0, sources: token.analysis.sources, registers: token.analysis.registers }
      item.sources = [...new Set([...item.sources, ...token.analysis.sources])]; item.registers = [...new Set([...item.registers, ...token.analysis.registers])]
      item.count++; item.occurrences.add(token.original); token.analysis.analyses.forEach((a) => item.dictionaryIds.add(a.dictionaryId)); standard.set(lemma, item)
    }
    const standardList = [...standard.values()].map((x) => ({ ...x, dictionaryIds: [...x.dictionaryIds], occurrences: [...x.occurrences] })).sort((a, b) => a.lemma.localeCompare(b.lemma))
    const unknownList = [...unknown.values()]
    const official = standardList.filter((x) => x.sources.includes('dictionary'))
    const curated = standardList.filter((x) => !x.sources.includes('dictionary') && x.sources.includes('whitelist'))
    const derived = standardList.filter((x) => x.sources.includes('derived'))
    return { standard: official, curated, derived, recognized: standardList, ambiguous: [...ambiguous.values()].map((x) => ({ ...x, lemmas: [...x.lemmas] })), unknown: unknownList, standardLemmas: official, unknownForms: unknownList }
  }

  convertStandardToEtymological(text: string, options: TokenizeOptions = {}): EtymologicalConversionResult {
    const analyzed = this.analyzeText(text, options), warnings: string[] = [...analyzed.warnings]
    const convertedTokens = analyzed.tokens.map((token) => {
      if (token.type !== 'word' || !token.analysis) return { original: token.original, converted: token.original, status: 'unchanged' as const }
      if (token.analysis.status === 'unknown') {
        const warning = `Unknown word left unchanged: “${token.original}” at ${token.start}`
        warnings.push(warning)
        return { original: token.original, converted: token.original, status: 'unknown' as const, warning }
      }
      const candidates = [...new Set(token.analysis.analyses.map((x) => x.etymologicalSurface))]
      if (candidates.length !== 1) {
        const warning = `Ambiguous conversion for “${token.original}”: ${candidates.join(', ')}`
        warnings.push(warning)
        return { original: token.original, converted: token.original, status: 'ambiguous' as const, warning }
      }
      return { original: token.original, converted: casing(token.original, candidates[0]), status: token.analysis.status }
    })
    return { originalText: text, text: convertedTokens.map((x) => x.converted).join(''), tokens: convertedTokens, warnings }
  }
}

function levenshtein(left: string, right: string): number {
  const a = [...left], b = [...right]
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let row = 1; row <= a.length; row++) {
    const current = [row]
    for (let column = 1; column <= b.length; column++) {
      const value = Math.min(
        current[column - 1] + 1,
        previous[column] + 1,
        previous[column - 1] + (a[row - 1] === b[column - 1] ? 0 : 1),
      )
      current[column] = value
    }
    previous = current
  }
  return previous[b.length]
}


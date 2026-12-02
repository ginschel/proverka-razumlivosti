import type { MorphologyCore } from './core.js'
import type { LexicalSource, PartOfSpeech, Register, TextStatistics, TextToken, WordStatus, IndexMetadata } from './types.js'
import { normalizeLookup, type TokenizeOptions } from './tokenize.js'
import { isScoringLanguage, summarizeScores, type LexicalCatalog, type LexicalDetails, type ScoreSummary } from './intelligibility.js'
import { ENGINE_VERSION } from './version.js'

export interface ReaderCandidate {
  id: number
  lemma: string
  etymologicalLemmas?: string[]
  pos: PartOfSpeech
  sources: LexicalSource[]
  registers: Register[]
  dictionaryIds: string[]
  entries: LexicalDetails[]
  missingMetadata: boolean
}
export interface ReaderToken extends Omit<TextToken, 'analysis'> {
  reading?: { status: WordStatus; candidateIds: number[]; lexicalAmbiguity: boolean; morphologicalAmbiguity: boolean; senseAmbiguity: boolean; sources: LexicalSource[] }
}
export interface ReaderDocument {
  schemaVersion: 1
  engineVersion: string
  originalText: string
  /** Source text fingerprint supplied by the frontend build for local choices. */
  textHash?: string
  languages: LexicalCatalog['languages']
  indices: { official: IndexMetadata | null; extended: IndexMetadata | null }
  metadataSource: LexicalCatalog['source']
  scoringMethod: '+ = 100, ~ = 50, - = 0; all is an unweighted mean over languages rated for every candidate, with explicit coverage'
  tokens: ReaderToken[]
  candidates: ReaderCandidate[]
  statistics: TextStatistics
  warnings: string[]
}
export interface ReaderDisplay {
  kind: 'score' | 'range' | 'missing' | 'whitelist' | 'derived' | 'unknown' | 'ignored'
  colorHint?: 'gray'
  ambiguous: boolean
  selection?: ReaderSenseSelection
  score: ScoreSummary | null
  candidates: Array<{ candidate: ReaderCandidate; score: ScoreSummary | null }>
}
export interface ReaderSenseSelection {
  lemma: string
  pos: PartOfSpeech
  dictionaryId: string | null
}

/** Compact, JSON-safe document: repeated words reference shared lemma candidates. */
export function analyzeReader(morphology: MorphologyCore, text: string, catalog: LexicalCatalog, options?: TokenizeOptions): ReaderDocument {
  if (catalog.schemaVersion !== 1) throw new Error('Unsupported lexical catalog')
  const indices = morphology.getIndexMetadata()
  if (catalog.source.dictionaryHash && indices.official?.sourceHash && catalog.source.dictionaryHash !== indices.official.sourceHash) throw new Error('Lexical catalog does not match the morphology dictionary snapshot; rebuild the index and catalog together')
  const analyzed = morphology.analyzeText(text, options)
  const candidates: ReaderCandidate[] = [], ids = new Map<string, number>()
  const tokens: ReaderToken[] = analyzed.tokens.map(({ analysis, ...token }) => {
    if (!analysis) return token
    const grouped = new Map<string, typeof analysis.analyses>()
    for (const item of analysis.analyses) {
      const key = `${normalizeLookup(item.lemma)}|${item.pos}`
      const group = grouped.get(key) ?? []; group.push(item); grouped.set(key, group)
    }
    const candidateIds = [...grouped].map(([key, group]) => {
      const dictionaryIds = [...new Set(group.map((a) => a.dictionaryId))].sort()
      // A sense can have different candidates depending on the surface. Keep
      // these sets separate, rather than borrowing ratings from another token.
      const candidateKey = JSON.stringify([key, dictionaryIds])
      let id = ids.get(candidateKey)
      if (id === undefined) {
        id = candidates.length; ids.set(candidateKey, id)
        const sources = [...new Set(group.map((a) => a.source))]
        // Whitelist words deliberately receive no ratings or translations.
        const details = sources.includes('dictionary') ? dictionaryIds.map((id) => catalog.entries[id]).filter((entry): entry is LexicalDetails => Boolean(entry)) : []
        const canonical = details.filter((entry) => entry.lemma.split(',').some((lemma) => normalizeLookup(lemma.trim()) === normalizeLookup(group[0].lemma)))
        const entries = canonical.length ? canonical : []
        candidates.push({ id, lemma: group[0].lemma, etymologicalLemmas: [...new Set(group.map((a) => a.etymologicalLemma))], pos: group[0].pos, sources, registers: [...new Set(group.map((a) => a.register))], dictionaryIds, entries, missingMetadata: sources.includes('dictionary') && (!entries.length || details.length < dictionaryIds.length) })
      }
      return id
    })
    return { ...token, reading: { status: analysis.status, candidateIds, lexicalAmbiguity: analysis.lexicalAmbiguity, morphologicalAmbiguity: analysis.morphologicalAmbiguity, senseAmbiguity: analysis.senseAmbiguity, sources: analysis.sources } }
  })
  return { schemaVersion: 1, engineVersion: ENGINE_VERSION, originalText: text, indices, languages: catalog.languages.filter((l) => isScoringLanguage(l.code)), metadataSource: catalog.source, scoringMethod: '+ = 100, ~ = 50, - = 0; all is an unweighted mean over languages rated for every candidate, with explicit coverage', tokens, candidates, statistics: analyzed.statistics, warnings: [...analyzed.warnings, ...(catalog.source.limitations ? [catalog.source.limitations] : [])] }
}

/** Call on menu changes; no dictionary lookup or text analysis has to be repeated. */
export function selectReaderDisplay(document: ReaderDocument, token: ReaderToken, language = 'all', selection?: ReaderSenseSelection): ReaderDisplay {
  if (language !== 'all' && (!isScoringLanguage(language) || !document.languages.some((l) => l.code === language))) throw new Error(`Unknown scoring language: ${language}`)
  const reading = token.reading
  const ambiguous = Boolean(reading && (reading.lexicalAmbiguity || reading.senseAmbiguity))
  if (!reading) return { kind: 'ignored', ambiguous, score: null, candidates: [] }
  if (reading.status === 'unknown') return { kind: 'unknown', ambiguous, score: null, candidates: [] }
  const candidates = reading.candidateIds.map((id) => {
    const candidate = document.candidates[id]
    const score = candidate.sources.includes('dictionary') && !candidate.missingMetadata ? summarizeScores(candidate.entries, language, document.languages) : null
    return { candidate, score }
  })
  // A contextual choice applies to exactly one candidate and one dictionary
  // sense. Ignore stale choices; never borrow data from a different candidate.
  const selected = selection && candidates.find(({ candidate }) => candidate.lemma === selection.lemma && candidate.pos === selection.pos && (selection.dictionaryId === null ? candidate.entries.length === 0 : candidate.entries.some((entry) => entry.dictionaryId === selection.dictionaryId)))
  if (selected) {
    const candidate = selected.candidate
    if (candidate.sources.every((s) => s === 'whitelist')) return { kind: 'whitelist', colorHint: 'gray', ambiguous: false, selection, score: null, candidates }
    if (candidate.sources.every((s) => s === 'derived')) return { kind: 'derived', ambiguous: false, selection, score: null, candidates }
    const entries = candidate.entries.filter((entry) => entry.dictionaryId === selection!.dictionaryId)
    const score = summarizeScores(candidate.sources.includes('dictionary') ? entries : [], language, document.languages)
    return { kind: score.percentage !== null ? 'score' : score.conflicting ? 'range' : 'missing', ambiguous: false, selection, score, candidates }
  }
  if (reading.sources.every((s) => s === 'whitelist')) return { kind: 'whitelist', colorHint: 'gray', ambiguous, score: null, candidates }
  if (reading.sources.every((s) => s === 'derived')) return { kind: 'derived', ambiguous, score: null, candidates }
  const available = candidates.length > 0 && candidates.every((c) => c.candidate.sources.includes('dictionary') && !c.candidate.missingMetadata && c.candidate.entries.length > 0)
  const score = summarizeScores(available ? candidates.flatMap((c) => c.candidate.entries) : [], language, document.languages)
  return { kind: score.percentage !== null ? 'score' : score.conflicting ? 'range' : 'missing', ambiguous, score, candidates }
}

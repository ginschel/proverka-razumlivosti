import { transliterate } from '@interslavic/utils'
import type { DictionaryData } from './dictionaryAdapter.js'

export const LANGUAGE_NAMES: Record<string, string> = {
  be: 'Беларуская', bg: 'Български', cs: 'Čeština', hr: 'Hrvatski',
  dsb: 'Dolnoserbšćina', mk: 'Македонски', pl: 'Polski',
  ru: 'Русский', sk: 'Slovenčina', sl: 'Slovenščina', sr: 'Српски', uk: 'Українська',
  en: 'English', de: 'Deutsch',
}
export interface Language { code: string; name: string }
/** Upper Sorbian is deliberately excluded from translation ratings and coverage. */
export const isScoringLanguage = (code: string): boolean => code !== 'hsb'
export interface LexicalDetails {
  dictionaryId: string
  metadataScope?: 'dictionary-entry' | 'workbook-lemma'
  aggregatedDictionaryIds?: string[]
  lemma: string
  translations: Record<string, string>
  /** Dictionary +/~/- annotations mapped to 100/50/0, not empirical probabilities. */
  intelligibility: Record<string, number | null>
  rawIntelligibility: string
}
export interface LexicalCatalog {
  schemaVersion: 1
  source: { kind: 'dictionary' | 'workbook'; path: string; dictionaryHash?: string; limitations?: string }
  languages: Language[]
  entries: Record<string, LexicalDetails>
}
export interface ScoreSummary {
  percentage: number | null
  minimum: number | null
  maximum: number | null
  ratedLanguages: number
  totalLanguages: number
  coverage: number
  conflicting: boolean
}

export function parseIntelligibility(raw: string): Record<string, number | null> {
  const result: Record<string, number | null> = {}
  for (const match of raw.matchAll(/\b([a-z]{2,3})\s*([+~−-])(?=$|[\s,;])/gi)) {
    const code = match[1].toLowerCase(), value = match[2] === '+' ? 100 : match[2] === '~' ? 50 : 0
    if (!isScoringLanguage(code)) continue
    result[code] = code in result && result[code] !== value ? null : value
  }
  return result
}
export function buildLexicalCatalog(data: DictionaryData, source: string): LexicalCatalog {
  const [header, ...rows] = data.wordList
  if (!header) throw new Error('Empty dictionary')
  const columns = new Map(header.map((h, i) => [h, i]))
  for (const name of ['id', 'isv']) if (!columns.has(name)) throw new Error(`Missing dictionary column: ${name}`)
  const entries: LexicalCatalog['entries'] = {}, languages = new Set<string>()
  for (const row of rows) {
    const id = row[columns.get('id')!], lemma = row[columns.get('isv')!]?.replace(/^!/, '').trim()
    if (!id || !lemma) continue
    const raw = row[columns.get('intelligibility') ?? -1] ?? ''
    const scores = parseIntelligibility(raw)
    Object.keys(scores).forEach((code) => languages.add(code))
    const translations = Object.fromEntries([...columns].filter(([name]) => name in LANGUAGE_NAMES).map(([name, index]) => [name, row[index]?.trim() ?? '']).filter(([, value]) => value))
    entries[id] = { dictionaryId: id, metadataScope: 'dictionary-entry', lemma: transliterate(lemma, 'isv-Latn'), translations, intelligibility: scores, rawIntelligibility: raw }
  }
  return { schemaVersion: 1, source: { kind: 'dictionary', path: source }, languages: [...languages].sort().map((code) => ({ code, name: LANGUAGE_NAMES[code] ?? code })), entries }
}

/** Each dictionary sense keeps its own rating; disagreement is never averaged away. */
export function summarizeScores(entries: LexicalDetails[], language: string, languages: Language[]): ScoreSummary {
  const included = languages.filter((l) => isScoringLanguage(l.code))
  if (language !== 'all' && !included.some((l) => l.code === language)) throw new Error(`Unknown scoring language: ${language}`)
  const codes = language === 'all' ? included.map((l) => l.code) : [language]
  // Compare all senses on the same rated languages. Missing annotations are
  // excluded, never scored as zero or borrowed from another sense.
  const common = codes.filter((code) => entries.length && entries.every((entry) => typeof entry.intelligibility[code] === 'number'))
  const profiles = entries.map((entry) => common.length ? Math.round(common.reduce((sum, code) => sum + entry.intelligibility[code]!, 0) / common.length) : null)
  const known = profiles.filter((value): value is number => value !== null)
  const conflicting = new Set(known).size > 1
  return {
    percentage: known.length === entries.length && !conflicting ? known[0] ?? null : null,
    minimum: known.length ? Math.min(...known) : null, maximum: known.length ? Math.max(...known) : null,
    ratedLanguages: common.length, totalLanguages: codes.length, coverage: codes.length ? common.length / codes.length : 0, conflicting,
  }
}

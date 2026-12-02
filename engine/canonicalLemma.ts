import { normalizeLookup } from './tokenize.js'

// Nominative pronouns with their own meanings/ratings remain distinct lexemes.
// This also prevents `my` (we) borrowing intelligibility from `ja` (I).
const GROUPS: Array<[string, string[]]> = [
  ['ja', ['ja', 'mene', 'me', 'mně', 'mi', 'mnoju']],
  ['my', ['my', 'nas', 'nam', 'nami']],
  ['ty', ['ty', 'tebe', 'te', 'tobě', 'ti', 'toboju']],
  ['vy', ['vy', 'vas', 'vam', 'vami']],
  ['on', ['on', 'jego', 'go', 'je', 'jemu', 'mu', 'njim', 'njemu', 'njego']],
  ['ona', ['ona', 'ju', 'jej', 'jeju', 'njeju', 'njej', 'nju']],
  ['ono', ['ono']],
  ['oni', ['oni', 'jih', 'jim', 'njimi', 'njih']],
  ['one', ['one']],
  ['sebe', ['sebe', 'se', 'sobě', 'si', 'soboju']],
  ['sam', ['sam', 'sama', 'samo', 'sami', 'same']],
]
const ALIASES = new Map(GROUPS.flatMap(([lemma, forms]) => forms.map((form) => [normalizeLookup(form), lemma] as const)))
export function canonicalPronoun(standardLemma: string, type: string | undefined): string {
  return type === 'personal' || type === 'reflexive' ? ALIASES.get(normalizeLookup(standardLemma)) ?? standardLemma : standardLemma
}
export function personalPronounFeatures(lemma: string): { person: number; number: string; gender?: string } | undefined {
  if (lemma === 'ja' || lemma === 'my') return { person: 1, number: lemma === 'ja' ? 'singular' : 'plural' }
  if (lemma === 'ty' || lemma === 'vy') return { person: 2, number: lemma === 'ty' ? 'singular' : 'plural' }
  const gender = ({ on: 'masculine', ono: 'neuter', ona: 'feminine', oni: 'masculine', one: 'feminine/neuter' } as Record<string, string>)[lemma]
  return gender ? { person: 3, number: ['oni', 'one'].includes(lemma) ? 'plural' : 'singular', gender } : undefined
}

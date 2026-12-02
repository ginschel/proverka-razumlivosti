import { parsePos, transliterate } from '@interslavic/utils'
import { canonicalPronoun } from './canonicalLemma.js'
import type { DictionaryLexeme, PartOfSpeech } from './types.js'

export interface DictionaryData { wordList: string[][] }

/** Raw sheet TSV keeps literal quotes and empty cells; # is a review marker. */
export function parseDictionarySource(text: string, source: string): DictionaryData {
  if (!/\.tsv(?:\.gz)?(?:[?#].*)?$/i.test(source)) return JSON.parse(text) as DictionaryData
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  const header = lines.shift()!.split('\t')
  if (header.some((name) => !name.trim()) || new Set(header).size !== header.length) throw new Error('TSV header contains empty or duplicate columns')
  for (const name of ['id', 'isv', 'addition', 'partOfSpeech', 'intelligibility']) {
    if (!header.includes(name)) throw new Error(`Missing TSV dictionary column: ${name}`)
  }
  const rows: string[][] = [], ids = new Set<string>(), idColumn = header.indexOf('id'), lemmaColumn = header.indexOf('isv')
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    const row = line.split('\t')
    if (row.length !== header.length) throw new Error(`TSV row ${index + 2}: expected ${header.length} fields, received ${row.length}`)
    const clean = row.map((field) => field.trim().replace(/^#+/, '').trim())
    const id = clean[idColumn]
    if (!id || !clean[lemmaColumn]) throw new Error(`TSV row ${index + 2}: missing dictionary ID or lemma`)
    if (ids.has(id)) throw new Error(`TSV row ${index + 2}: duplicate dictionary ID ${id}`)
    ids.add(id); rows.push(clean)
  }
  if (!rows.length) throw new Error('Empty TSV dictionary')
  return { wordList: [header, ...rows] }
}

function posName(raw: string): PartOfSpeech {
  const parsed = parsePos(raw) as { name?: string }
  const name = parsed?.name
  if (name === 'noun') return 'nn'
  if (name === 'verb') return 'v'
  if (name === 'adjective') return 'a'
  if (name === 'pronoun') return 'p'
  if (name === 'numeral') return 'n'
  if (/^v\./.test(raw)) return 'v'
  if (/^adj\./.test(raw)) return 'a'
  if (/^pron\./.test(raw)) return 'p'
  if (/^num\./.test(raw)) return 'n'
  if (/^(m|f|n)\./.test(raw)) return 'nn'
  return 'o'
}

export function adaptDictionary(data: DictionaryData): DictionaryLexeme[] {
  const [header, ...rows] = data.wordList
  if (!header) throw new Error('Dictionary has no header row')
  const col = Object.fromEntries(header.map((name, index) => [name, index]))
  for (const required of ['id', 'isv', 'addition', 'partOfSpeech']) if (col[required] === undefined) throw new Error(`Missing dictionary column: ${required}`)
  const result: DictionaryLexeme[] = []
  for (const row of rows) {
    const id = row[col.id]
    const rawLemma = row[col.isv]?.replace(/^!/, '').trim()
    const details = row[col.partOfSpeech]?.trim() ?? ''
    if (!id || !rawLemma) continue
    for (const etymologicalLemma of rawLemma.split(',').map((x) => x.trim()).filter(Boolean)) {
      const parsed = parsePos(details) as { name?: string; gender?: DictionaryLexeme['gender']; animate?: boolean; plural?: boolean; singular?: boolean; indeclinable?: boolean; type?: string }
      const gender = parsed.name === 'noun' ? parsed.gender : undefined
      const originalStandard = transliterate(etymologicalLemma, 'isv-Latn')
      const canonical = parsed.name === 'pronoun' ? canonicalPronoun(originalStandard, parsed.type) : originalStandard
      const canonicalEtymologicalLemma = posName(details) === 'v' && /^(?:sųt|je|jest)$/.test(etymologicalLemma) ? 'byti' : canonical !== originalStandard ? canonical : etymologicalLemma
      result.push({
        id,
        etymologicalLemma: canonicalEtymologicalLemma,
        standardLemma: transliterate(canonicalEtymologicalLemma, 'isv-Latn'),
        pos: posName(details),
        partOfSpeech: details,
        addition: row[col.addition] ?? '',
        gender,
        animate: parsed.animate ?? false,
        pluralOnly: parsed.plural ?? false,
        singularOnly: parsed.singular ?? false,
        indeclinable: parsed.indeclinable ?? false,
        pronounType: parsed.name === 'pronoun' ? parsed.type : undefined,
        numeralType: parsed.name === 'numeral' ? parsed.type : undefined,
        source: 'dictionary',
        register: 'standard',
        raw: row,
      })
    }
  }
  // Alias rows keep generating their attested paradigms, but refer to the
  // canonical dictionary entry so they cannot manufacture extra senses.
  const canonicalIds = new Map<string, string>()
  for (const lexeme of result) {
    if (lexeme.pos !== 'p' || !['personal', 'reflexive'].includes(lexeme.pronounType ?? '')) continue
    const original = lexeme.raw[col.isv]?.replace(/^!/, '').trim()
    if (original && transliterate(original, 'isv-Latn') === lexeme.standardLemma) canonicalIds.set(lexeme.standardLemma, lexeme.id)
  }
  return result.filter((lexeme) => {
    if (lexeme.pos !== 'p' || !['personal', 'reflexive'].includes(lexeme.pronounType ?? '')) return true
    const id = canonicalIds.get(lexeme.standardLemma)
    // Canonical paradigms supply the oblique forms. Do not generate a whole
    // personal paradigm again from each separately listed clitic/oblique row.
    return !id || lexeme.id === id
  })
}

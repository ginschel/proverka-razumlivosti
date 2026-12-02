import { readFile, writeFile } from 'node:fs/promises'
import { mkdir } from 'node:fs/promises'
import { rename } from 'node:fs/promises'
import { dirname } from 'node:path'
import { encodeCsv, csvRecords } from './csv.js'
import type { DictionaryLexeme, PartOfSpeech, UnknownEntry } from './types.js'
import { normalizeLookup } from './tokenize.js'
import { parsePos } from '@interslavic/utils'

export const UNKNOWN_COLUMNS = ['w', 'form', 'count', 'lemma', 'pos', 'stem', 'notes'] as const
export const WHITELIST_COLUMNS = [
  'id', 'lemma', 'etymological_lemma', 'stem', 'pos', 'addition', 'gender', 'animate',
  'number_restriction', 'indeclinable', 'part_of_speech_tag', 'source_forms', 'register', 'notes',
] as const

export function unknownsCsv(entries: readonly UnknownEntry[]): string {
  return encodeCsv([
    UNKNOWN_COLUMNS,
    ...[...entries].sort((a, b) => b.count - a.count || a.form.localeCompare(b.form)).map((item) => [
      '', item.form, item.count, '', '', '', '',
    ]),
  ])
}

export function standardWordsCsv(entries: readonly { lemma: string; dictionaryIds: string[]; occurrences: string[]; count: number }[]): string {
  return encodeCsv([
    ['lemma', 'count', 'occurrences', 'dictionary_ids'],
    ...entries.map((item) => [item.lemma, item.count, item.occurrences.join(';'), item.dictionaryIds.join(';')]),
  ])
}

function approved(value: string): boolean { return /^(?:w|ar|x|yes|ja|1)$/i.test(value.trim()) }
function validPos(value: string): value is PartOfSpeech { return ['nn', 'pn', 'v', 'a', 'p', 'n', 'o'].includes(value) }

export interface ImportResult { added: number; updated: number; skipped: number; errors: string[] }

export async function importApprovedUnknowns(unknownPath: string, whitelistPath: string): Promise<ImportResult> {
  const candidates = csvRecords(await readFile(unknownPath, 'utf8'))
  let existing: Record<string, string>[] = []
  try { existing = csvRecords(await readFile(whitelistPath, 'utf8')) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  validateWhitelistRecords(existing)
  const byKey = new Map(existing.map((row) => [normalizeLookup(row.lemma), row]))
  let added = 0, updated = 0, skipped = 0
  const errors: string[] = []
  for (const row of candidates) {
    if (!approved(row.w ?? '')) { skipped++; continue }
    const form = row.form?.trim(), lemma = row.lemma?.trim(), pos = row.pos?.trim()
    if (!form || !lemma || !validPos(pos)) { errors.push(`${form || '(empty form)'}: lemma and valid pos are required`); continue }
    const key = normalizeLookup(lemma), previous = byKey.get(key)
    if (previous) {
      const forms = new Set((previous.source_forms ?? '').split(';').filter(Boolean)); forms.add(form)
      const previousPos = previous.pos?.trim(), previousStem = previous.stem?.trim()
      if (previousPos && previousPos !== pos) { errors.push(`${form}: lemma ${lemma} already has pos ${previousPos}, not ${pos}`); continue }
      if (previousStem && row.stem?.trim() && previousStem !== row.stem.trim()) { errors.push(`${form}: lemma ${lemma} already has stem ${previousStem}, not ${row.stem.trim()}`); continue }
      Object.assign(previous, { stem: previousStem || row.stem?.trim() || '', pos: previousPos || pos, source_forms: [...forms].join(';'), register: /^ar$/i.test(row.w) ? 'archaic' : previous.register, notes: row.notes?.trim() || previous.notes }); updated++
    } else {
      const record = Object.fromEntries(WHITELIST_COLUMNS.map((column) => [column, '']))
      Object.assign(record, { id: `whitelist:${key}`, lemma, etymological_lemma: lemma, stem: row.stem?.trim() ?? '', pos, source_forms: form, register: /^ar$/i.test(row.w) ? 'archaic' : 'standard', notes: row.notes?.trim() ?? '' })
      existing.push(record); byKey.set(key, record); added++
    }
  }
  if (errors.length) return { added: 0, updated: 0, skipped, errors }
  await mkdir(dirname(whitelistPath), { recursive: true })
  const temporary = `${whitelistPath}.tmp-${process.pid}`
  await writeFile(temporary, encodeCsv([WHITELIST_COLUMNS, ...existing.map((row) => WHITELIST_COLUMNS.map((column) => row[column] ?? ''))]))
  await rename(temporary, whitelistPath)
  return { added, updated, skipped, errors }
}

function bool(value: string): boolean { return /^(?:1|true|t|yes|ja|y|w)$/i.test(value.trim()) }

function parseGender(value: string): DictionaryLexeme['gender'] | undefined {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'm' || normalized === 'masculine') return 'masculine'
  if (normalized === 'f' || normalized === 'feminine') return 'feminine'
  if (normalized === 'n' || normalized === 'neuter') return 'neuter'
  if (normalized === 'mf' || normalized === 'm/f' || normalized === 'masculineorfeminine') return 'masculineOrFeminine'
  return undefined
}

export function whitelistLexemes(text: string): DictionaryLexeme[] {
  const records = csvRecords(text)
  validateWhitelistRecords(records)
  return records.flatMap((row): DictionaryLexeme[] => {
    const lemma = row.lemma?.trim(), pos = row.pos?.trim()
    if (!lemma || !validPos(pos)) return []
    const restriction = row.number_restriction?.trim().toLowerCase()
    const gender = parseGender(row.gender ?? '')
    const partOfSpeech = row.part_of_speech_tag?.trim() || posTag(pos, gender)
    const parsed = partOfSpeech ? parsePos(partOfSpeech) as { name?: string; type?: string } : undefined
    const stem = row.stem?.trim() ?? ''
    // @interslavic/utils expects a verb's supplied present stem in the
    // dictionary `addition` syntax, e.g. stem `piše` -> addition `(piše)`.
    // An explicit addition remains authoritative for irregular/complex data.
    const addition = row.addition?.trim() || (pos === 'v' && stem ? `(${stem.replace(/^\(|\)$/g, '')})` : '')
    return [{
      source: 'whitelist',
      register: row.register?.trim() === 'archaic' ? 'archaic' : 'standard',
      id: row.id?.trim() || `whitelist:${normalizeLookup(lemma)}`,
      standardLemma: lemma,
      etymologicalLemma: row.etymological_lemma?.trim() || lemma,
      pos,
      partOfSpeech,
      addition,
      gender,
      animate: bool(row.animate ?? ''),
      pluralOnly: restriction === 'plural',
      singularOnly: restriction === 'singular',
      indeclinable: bool(row.indeclinable ?? ''),
      pronounType: parsed?.name === 'pronoun' ? parsed.type : undefined,
      numeralType: parsed?.name === 'numeral' ? parsed.type : undefined,
      sourceForms: (row.source_forms ?? '').split(';').map((form) => form.trim()).filter(Boolean),
      raw: WHITELIST_COLUMNS.map((column) => row[column] ?? ''),
    }]
  })
}

export function confirmedWhitelistForms(text: string): Set<string> {
  const rows = csvRecords(text)
  validateWhitelistRecords(rows)
  return new Set(rows.flatMap((row) => (row.source_forms ?? '').split(';')).map((x) => normalizeLookup(x.trim())).filter(Boolean))
}

function posTag(pos: PartOfSpeech, gender?: DictionaryLexeme['gender']): string {
  if (pos === 'nn' || pos === 'pn') return gender === 'feminine' ? 'f.' : gender === 'neuter' ? 'n.' : gender === 'masculineOrFeminine' ? 'm./f.' : 'm.'
  if (pos === 'v') return 'v.intr. ipf.'
  if (pos === 'a') return 'adj.'
  return pos === 'p' ? 'pron.pers.' : pos === 'n' ? 'num.card.' : ''
}

export function validateWhitelistRecords(rows: Record<string, string>[]): void {
  const ids = new Set<string>(), lemmas = new Set<string>()
  for (const [index, row] of rows.entries()) {
    const fail = (message: string): never => { throw new Error(`Whitelist row ${index + 2} (${row.lemma ?? '?'}): ${message}`) }
    if (!row.lemma?.trim() || !validPos(row.pos?.trim())) fail('lemma and valid POS required')
    if (row.register?.trim() && !['standard', 'archaic'].includes(row.register.trim())) fail('invalid register; multiple source_forms must be separated with semicolons')
    if (row.gender?.trim() && !parseGender(row.gender)) fail('invalid gender')
    if (row.number_restriction?.trim() && !['singular', 'plural'].includes(row.number_restriction.trim())) fail('invalid number restriction')
    for (const field of ['animate', 'indeclinable']) if (row[field]?.trim() && !/^(?:1|0|true|false|t|f|yes|no|ja|nein|y|n|w)$/i.test(row[field].trim())) fail(`invalid ${field}`)
    const lemma = normalizeLookup(row.lemma.trim()), id = row.id?.trim()
    if (lemmas.has(lemma)) fail('duplicate lemma')
    if (id && ids.has(id)) fail('duplicate ID')
    lemmas.add(lemma); if (id) ids.add(id)
  }
}

import { conjugationVerb, declensionAdjective, declensionNoun, declensionNumeral, declensionPronoun, transliterate } from '@interslavic/utils'
import { personalPronounFeatures } from './canonicalLemma.js'
import type { DictionaryLexeme, Features, GenerationDiagnostic } from './types.js'

export interface GeneratedSlot { standard: string; etymological: string; features: Features; direct: boolean }
const CASES: Record<string, string> = { nom: 'nominative', acc: 'accusative', gen: 'genitive', dat: 'dative', ins: 'instrumental', loc: 'locative', voc: 'vocative' }

function variants(value: unknown): string[] {
  if (typeof value !== 'string') return []
  // Reflexive clitics are separate orthographic tokens. Index the lexical verb
  // here; the clitic itself is supplied by its own dictionary entry.
  const clean = value.trim().replace(/\s+s[eę]$/, '')
  if (!clean) return []
  const expanded = new Set<string>()
  for (const slash of clean.split(/\s*\/\s*/)) {
    const optionalPrefix = slash.match(/^\(([^)]+)\)(\S+)(?:\s+\(([^)]+)\))?$/)
    if (optionalPrefix) {
      expanded.add(optionalPrefix[1] + optionalPrefix[2])
      expanded.add(optionalPrefix[2])
      if (optionalPrefix[3]) expanded.add(optionalPrefix[3])
      continue
    }
    expanded.add(slash.replace(/[()]/g, '').trim())
    expanded.add(slash.replace(/\s*\([^)]*\)/g, '').trim())
    const optional = [...slash.matchAll(/\(([^)]+)\)/g)].map((m) => m[1])
    if (/\s\(/.test(slash)) for (const item of optional) expanded.add(item.trim())
  }
  return [...expanded].filter((x) => x && !x.includes(' '))
}

function slot(lexeme: DictionaryLexeme, etymological: string, features: Features): GeneratedSlot[] {
  return variants(etymological).map((form) => ({
    standard: transliterate(form, 'isv-Latn'),
    etymological: form,
    features,
    direct: form.normalize('NFC') === lexeme.etymologicalLemma.normalize('NFC'),
  }))
}

function nounSlots(lexeme: DictionaryLexeme): GeneratedSlot[] {
  if (!lexeme.gender) return []
  const genders = lexeme.gender === 'masculineOrFeminine' ? ['masculine', 'feminine'] as const : [lexeme.gender]
  return genders.flatMap((gender) => {
    const paradigm = declensionNoun(lexeme.etymologicalLemma, lexeme.addition, gender, lexeme.animate, lexeme.pluralOnly, lexeme.singularOnly, lexeme.indeclinable)
    if (!paradigm) return []
    return Object.entries(paradigm).flatMap(([caseName, forms]) => (forms as Array<string | null>).flatMap((form, i) => slot(lexeme, form ?? '', { case: CASES[caseName] ?? caseName, number: i === 0 ? 'singular' : 'plural', gender })))
  })
}

function adjectiveSlots(lexeme: DictionaryLexeme): GeneratedSlot[] {
  const p = declensionAdjective(lexeme.etymologicalLemma, '', lexeme.partOfSpeech)
  const out = adjectiveDeclensionSlots(lexeme, lexeme.etymologicalLemma, { degree: 'positive' })
  if (p.short) out.push(...slot(lexeme, p.short, { form: 'short', degree: 'positive' }))
  for (const [degree, forms] of Object.entries(p.comparison)) {
    for (const form of forms as string[]) out.push(...slot(lexeme, form, { degree }))
    if (degree === 'comparative' || degree === 'superlative') {
      const adjective = (forms as string[])[0]
      if (adjective) out.push(...adjectiveDeclensionSlots(lexeme, adjective, { degree }))
    }
  }
  return out
}

function adjectiveDeclensionSlots(lexeme: DictionaryLexeme, adjective: string, baseFeatures: Features): GeneratedSlot[] {
  const p = declensionAdjective(adjective, '', 'adj.')
  const out: GeneratedSlot[] = []
  const singularGenders: Record<string, string[]> = { nom: ['masculine', 'neuter', 'feminine'], acc: ['masculine', 'neuter', 'feminine'], gen: ['masculine/neuter', 'feminine'], dat: ['masculine/neuter', 'feminine'], ins: ['masculine/neuter', 'feminine'], loc: ['masculine/neuter', 'feminine'] }
  for (const [caseName, forms] of Object.entries(p.singular)) (forms as string[]).forEach((form, i) => out.push(...slot(lexeme, form, { ...baseFeatures, case: CASES[caseName], number: 'singular', gender: singularGenders[caseName]?.[i] ?? String(i) })))
  for (const [caseName, forms] of Object.entries(p.plural)) (forms as string[]).forEach((form, i) => out.push(...slot(lexeme, form, { ...baseFeatures, case: CASES[caseName], number: 'plural', gender: i === 0 ? 'masculine' : 'feminine/neuter' })))
  return out
}

function personFeatures(index: number): Features {
  return { person: index % 3 + 1, number: index < 3 ? 'singular' : 'plural' }
}

function conditionalPersonFeatures(index: number): Features {
  if (index === 0) return { person: 1, number: 'singular' }
  if (index === 1) return { person: 2, number: 'singular' }
  if (index <= 4) return { person: 3, number: 'singular', gender: ['masculine', 'feminine', 'neuter'][index - 2] }
  return { person: index - 4, number: 'plural' }
}

function verbSlots(lexeme: DictionaryLexeme): GeneratedSlot[] {
  // The morphology engine only conjugates a single verb, optionally followed
  // by the reflexive clitic. Dictionary phrases such as `byti soglasny` must
  // not create duplicate paradigms for `byti`.
  const words = lexeme.etymologicalLemma.trim().split(/\s+/)
  if (words.length > 1 && !(words.length === 2 && /^(?:s[eę])$/.test(words[1]))) return []
  const verbLemma = lexeme.etymologicalLemma
  const p = conjugationVerb(verbLemma, lexeme.addition, lexeme.partOfSpeech)
  if (!p) return []
  const out = slot(lexeme, p.infinitive, { mood: 'infinitive' })
  // Present slots may contain comma-separated equivalent forms, e.g.
  // `hćų, hćem`, `znajete, znate`, or `imajų, imam`.
  p.present.slice(0, 6).forEach((form, i) => {
    for (const alternative of form?.split(',').map((item) => item.trim()).filter(Boolean) ?? []) {
      out.push(...slot(lexeme, alternative, { ...personFeatures(i), tense: 'present', mood: 'indicative' }))
    }
  })
  p.imperfect.forEach((form, i) => out.push(...slot(lexeme, form, { ...personFeatures(i), tense: 'imperfect', mood: 'indicative' })))
  // Most future forms are compounds (`bųde dělati`) and must not be indexed
  // as one word. For `byti`, however, the generator returns standalone
  // future forms with only trailing whitespace; those are valid tokens.
  p.future.forEach((form, i) => {
    const trimmed = form.trim()
    if (trimmed && !trimmed.includes(' ')) out.push(...slot(lexeme, trimmed, { ...personFeatures(i), tense: 'future', mood: 'indicative' }))
  })
  if (lexeme.standardLemma === 'byti') {
    // Conditional auxiliaries are separate tokens in running text, unlike the
    // lexical l-participle that follows them.
    p.conditional.forEach((form, i) => {
      const auxiliary = form?.trim().split(/\s+/)[0]?.replace(/[()]/g, '')
      if (auxiliary) out.push(...slot(lexeme, auxiliary, { ...conditionalPersonFeatures(i), mood: 'conditional', auxiliary: true }))
    })
  }
  // Keep the space before a reflexive clitic until variants() strips `sę`/`se`.
  // Removing every space here used to create invalid tokens such as `molitesę`
  // instead of indexing the lexical token `molite` from `molite sę`.
  const imperative = p.imperative.split(',').map((form) => form.trim())
  const imperativeFeatures = [{ person: 2, number: 'singular' }, { person: 1, number: 'plural' }, { person: 2, number: 'plural' }]
  imperative.forEach((form, i) => out.push(...slot(lexeme, form, { mood: 'imperative', ...imperativeFeatures[i] })))
  for (const [participle, form] of [['present-active', p.prap], ['present-passive', p.prpp], ['past-passive', p.pfpp]] as const) if (form) out.push(...slot(lexeme, form, { participle }))
  if (p.pfap) for (const [i, form] of threeGenderForms(p.pfap).entries()) out.push(...slot(lexeme, form, { participle: 'past-active', gender: ['masculine', 'feminine', 'neuter'][i], number: 'singular' }))
  out.push(...slot(lexeme, p.gerund, { form: 'verbal-noun' }))
  for (const [participle, form] of [['present-active', p.prap], ['present-passive', p.prpp], ['past-passive', p.pfpp]] as const) {
    if (!form) continue
    for (const adjective of participleAdjectiveLemmas(form)) out.push(...adjectiveDeclensionSlots(lexeme, adjective, { participle }))
  }
  // A verbal noun behaves as a regular neuter noun.
  const gerundLexeme = { ...lexeme, etymologicalLemma: p.gerund, gender: 'neuter' as const, animate: false, pluralOnly: false, singularOnly: false, indeclinable: false }
  out.push(...nounSlots(gerundLexeme).map((item) => ({ ...item, features: { ...item.features, form: 'verbal-noun' } })))
  // An isolated l-participle has gender/number, but no person or compound
  // tense. Those are properties of the auxiliary plus participle construction.
  for (const [i, form] of p.perfect.entries()) {
    if (!form) continue
    const lexical = form.trim().replace(/\s+s[eę]$/, '').split(/\s+/).at(-1) ?? ''
    const features: Features = { participle: 'l-participle', number: i < 5 ? 'singular' : 'plural' }
    if (i <= 1) {
      for (const variant of variants(lexical)) {
        if (/^\p{L}[\p{L}\p{M}]*$/u.test(variant) && variant.length > 1) out.push(...slot(lexeme, variant, { ...features, gender: variant.endsWith('a') ? 'feminine' : 'masculine' }))
      }
    } else out.push(...slot(lexeme, lexical, { ...features, ...(i < 5 ? { gender: ['masculine', 'feminine', 'neuter'][i - 2] } : {}) }))
  }
  // Also accept the common written-together third-person conditional:
  // věril by / věrila by / věrilo by / věrili by -> věrilby etc.
  for (const i of [2, 3, 4, 7]) {
    const form = p.conditional[i]
    if (!form) continue
    const parts = form.replace(/[()]/g, '').trim().split(/\s+/)
    if (parts[0] === 'by' && parts[1]) out.push(...slot(lexeme, `${parts[1]}by`, { ...conditionalPersonFeatures(i), mood: 'conditional', joined: true }))
  }
  return out
}

function participleAdjectiveLemmas(form: string): string[] {
  const unaccent = (value: string) => value
    .replace(/[áà]/g, 'a').replace(/[éè]/g, 'e').replace(/[íì]/g, 'i')
    .replace(/[óò]/g, 'o').replace(/[úù]/g, 'u').replace(/[ýỳ]/g, 'y')
    .replace(/œ/g, 'o')
  const main = unaccent(form.split(/[ (]/)[0])
  const alternatives = form.split(/\s*,\s*/).slice(1).map((item) => unaccent(item.split(/[ (]/)[0]))
  return [...new Set([main, ...alternatives])].filter((item) => /[yij]$/.test(item))
}

function threeGenderForms(form: string): string[] {
  const main = form.split(/\s*\(/)[0].trim()
  const inside = form.match(/\(([^)]+)\)/)?.[1] ?? ''
  return [main, ...inside.split(/\s*,\s*/)].filter(Boolean)
}

function genericSlots(lexeme: DictionaryLexeme, paradigm: unknown): GeneratedSlot[] {
  if (!paradigm || typeof paradigm !== 'object') return []
  const p = paradigm as { columns?: string[]; cases?: Record<string, Array<string | null>>; casesSingular?: Record<string, Array<string | null>>; casesPlural?: Record<string, Array<string | null>> }
  const out: GeneratedSlot[] = []
  const personal = lexeme.pronounType === 'personal' ? personalPronounFeatures(lexeme.standardLemma) : undefined
  const person = personal?.person
  const table = (cases: Record<string, Array<string | null>> | undefined, number?: string): void => {
    for (const [caseName, forms] of Object.entries(cases ?? {})) forms.forEach((form, i) => {
      const features: Features = { case: CASES[caseName] ?? caseName }
      if (person) features.person = person
      if (number) {
        features.number = number
        if (number === 'singular') {
          const genders = caseName === 'nom' || caseName === 'acc' ? ['masculine', 'neuter', 'feminine'] : forms.length === 3 ? ['masculine', 'neuter', 'feminine'] : ['masculine/neuter', 'feminine']
          features.gender = genders[i]
        } else if (forms.length > 1) features.gender = i === 0 ? 'masculine' : 'feminine/neuter'
      } else {
        const column = p.columns?.[i]
        if (column === 'singular' || column === 'plural') features.number = column
        else if (column && /^(?:masculine|feminine|neuter)(?:\/(?:masculine|feminine|neuter))*$/.test(column)) features.gender = column
        // Unknown labels remain explicit rather than becoming guessed grammar.
        else if (column && !/^(?:word ?form)$/i.test(column)) features.column = column
      }
      if (personal) {
        if (features.number !== personal.number) return
        if (personal.gender && features.gender && !String(features.gender).split('/').some((g) => personal.gender!.split('/').includes(g))) return
        if (personal.gender) features.gender = personal.gender
      }
      let generated = slot(lexeme, form ?? '', features)
      if (personal && caseName === 'nom') generated = generated.filter((item) => item.standard.toLocaleLowerCase('und') === lexeme.standardLemma.toLocaleLowerCase('und'))
      out.push(...generated)
    })
  }
  table(p.cases); table(p.casesSingular, 'singular'); table(p.casesPlural, 'plural')
  return out
}

export function generateParadigm(lexeme: DictionaryLexeme, diagnostics: GenerationDiagnostic[] = []): GeneratedSlot[] {
  let generated: GeneratedSlot[] = []
  try {
    if (/\s/.test(lexeme.etymologicalLemma) && !(lexeme.pos === 'v' && /^\S+ s[eę]$/.test(lexeme.etymologicalLemma))) return [{ standard: lexeme.standardLemma, etymological: lexeme.etymologicalLemma, features: {}, direct: true }]
    if (lexeme.pos === 'nn' || lexeme.pos === 'pn') generated = nounSlots(lexeme)
    else if (lexeme.pos === 'a') generated = adjectiveSlots(lexeme)
    else if (lexeme.pos === 'v') generated = verbSlots(lexeme)
    else if (lexeme.pos === 'p' && lexeme.pronounType) generated = genericSlots(lexeme, declensionPronoun(lexeme.etymologicalLemma, lexeme.pronounType))
    else if (lexeme.pos === 'n' && lexeme.numeralType) generated = genericSlots(lexeme, declensionNumeral(lexeme.etymologicalLemma, lexeme.numeralType))
  } catch (error) {
    diagnostics.push({ dictionaryId: lexeme.id, lemma: lexeme.standardLemma, message: error instanceof Error ? error.message : String(error) })
    generated = []
  }
  generated.push({ standard: lexeme.standardLemma, etymological: lexeme.etymologicalLemma, features: {}, direct: true })
  const seen = new Set<string>()
  return generated.filter((item) => {
    const key = `${item.standard}\0${item.etymological}\0${JSON.stringify(item.features)}`
    if (seen.has(key)) return false
    seen.add(key); return true
  })
}

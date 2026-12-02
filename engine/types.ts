/** nn=noun, pn=proper noun, v=verb, a=adjective, p=pronoun, n=numeral, o=other */
export type PartOfSpeech = 'nn' | 'pn' | 'v' | 'a' | 'p' | 'n' | 'o'
export type FeatureValue = string | number | boolean
export type Features = Record<string, FeatureValue | undefined>
export type LexicalSource = 'dictionary' | 'whitelist' | 'derived'
export type Register = 'standard' | 'archaic'

export interface DictionaryLexeme {
  id: string
  etymologicalLemma: string
  standardLemma: string
  pos: PartOfSpeech
  partOfSpeech: string
  addition: string
  gender?: 'masculine' | 'feminine' | 'neuter' | 'masculineOrFeminine'
  animate: boolean
  pluralOnly: boolean
  singularOnly: boolean
  indeclinable: boolean
  pronounType?: string
  numeralType?: string
  source?: LexicalSource
  register?: Register
  sourceForms?: string[]
  raw: readonly string[]
}

export interface MorphologicalAnalysis {
  surface: string
  etymologicalSurface: string
  lemma: string
  etymologicalLemma: string
  dictionaryId: string
  pos: PartOfSpeech
  source: LexicalSource
  register: Register
  features: Features
  matchedBy: 'DIRECT_DICTIONARY' | 'GENERATED_PARADIGM' | 'MANUAL_WHITELIST' | 'DERIVED_RULE'
}

export type WordStatus = 'standard-lemma' | 'standard-inflected' | 'recognized-lemma' | 'recognized-inflected' | 'ambiguous' | 'unknown'
export interface WordAnalysis {
  token: string
  normalized: string
  status: WordStatus
  /** True only for an attested official dictionary lexeme. */
  standard: boolean
  sources: LexicalSource[]
  registers: Register[]
  morphologicalAmbiguity: boolean
  lexicalAmbiguity: boolean
  /** Different dictionary senses, even if they have the same lemma and POS. */
  senseAmbiguity: boolean
  analyses: MorphologicalAnalysis[]
  matchedBy: MorphologicalAnalysis['matchedBy'] | null
}

export interface TextToken {
  original: string
  normalized?: string
  type: 'word' | 'punctuation' | 'whitespace' | 'other' | 'comment' | 'code' | 'markup'
  start: number
  end: number
  warning?: string
  analysis?: WordAnalysis
}
export interface TextStatistics {
  wordTokens: number
  recognizedTokens: number
  officialTokens: number
  curatedTokens: number
  derivedTokens: number
  unknownTokens: number
  recognitionRate: number
  uniqueRecognizedLemmas: number
  uniqueUnknownForms: number
  ambiguousTokens: number
  lexicallyAmbiguousTokens: number
  ignoredComments: number
}
export interface TextAnalysis { originalText: string; tokens: TextToken[]; statistics: TextStatistics; warnings: string[] }
export interface VocabularyEntry { lemma: string; dictionaryIds: string[]; occurrences: string[]; count: number; sources: LexicalSource[]; registers: Register[] }
export interface UnknownEntry { form: string; count: number; positions: number[] }
export interface VocabularyResult {
  standard: VocabularyEntry[]
  curated: VocabularyEntry[]
  derived: VocabularyEntry[]
  recognized: VocabularyEntry[]
  ambiguous: Array<{ form: string; lemmas: string[]; count: number }>
  unknown: UnknownEntry[]
  standardLemmas: VocabularyEntry[]
  unknownForms: UnknownEntry[]
}
export interface ConversionToken { original: string; converted: string; status: WordStatus | 'unchanged'; warning?: string }
export interface EtymologicalConversionResult { originalText: string; text: string; tokens: ConversionToken[]; warnings: string[] }
export interface IndexMetadata {
  formatVersion: 2
  engineVersion: string
  dictionarySource: string
  utilsVersion: string
  builtAt: string
  sourceHash?: string
  migratedFrom?: string
}
export type AnalysisLexeme = Pick<MorphologicalAnalysis, 'lemma' | 'etymologicalLemma' | 'dictionaryId' | 'pos' | 'source' | 'register'>
/** lexeme, surface (null = lookup key), etymological surface (null = surface), features, method */
export type CompactAnalysis = [number, string | null, string | null, number, MorphologicalAnalysis['matchedBy']]
export interface SerializedIndex {
  metadata: IndexMetadata
  lexemes: AnalysisLexeme[]
  features: Features[]
  entries: Array<[string, CompactAnalysis[]]>
}
export interface GenerationDiagnostic { dictionaryId: string; lemma: string; message: string }

import type { ReaderDocument, ReaderToken } from '../engine/reader.js'

export interface Verse { number: number; start: number; end: number; index: number; tokenIndices: number[] }
export interface Chapter { number: number; title: string; verses: Verse[] }
export const LANGUAGE_LABELS: Record<string, string> = { all: 'All languages', be: 'Belarusian', bg: 'Bulgarian', cs: 'Czech', hr: 'Croatian', mk: 'Macedonian', pl: 'Polish', ru: 'Russian', sk: 'Slovak', sl: 'Slovenian', sr: 'Serbian', uk: 'Ukrainian', en: 'English', de: 'German' }
export const POS_LABELS: Record<string, string> = { nn: 'Noun', pn: 'Proper noun', v: 'Verb', a: 'Adjective', p: 'Pronoun', n: 'Numeral', o: 'Other' }

/** Choices belong to one occurrence in one exact version of a text. */
export function readingSelectionKey(bookId: string, document: ReaderDocument, token: ReaderToken): string {
  if (!document.textHash) throw new Error('Reading data is missing its source text fingerprint. Please rebuild the reader.')
  return `${bookId}:${document.textHash}:${token.start}:${token.end}`
}

/** Keep offsets into the original Markdown; never retokenize the rendered text. */
export function parseChapters(document: ReaderDocument): Chapter[] {
  const chapters: Chapter[] = []
  let offset = 0, index = 0
  for (const raw of document.originalText.split('\n')) {
    const line = raw.replace(/\r$/, '')
    const heading = /^##\s+(?:Razděl|Kapitel)\s+(\d+)/u.exec(line)
    if (heading) chapters.push({ number: Number(heading[1]), title: line.replace(/^##\s+/, ''), verses: [] })
    else if (chapters.length && line.trim()) {
      const chapter = chapters[chapters.length - 1], verse = /^\s*(\d+)\s+(.*)$/u.exec(line)
      if (verse) chapter.verses.push({ number: Number(verse[1]), start: offset + line.length - verse[2].length, end: offset + line.length, index: index++, tokenIndices: [] })
      else if (chapter.verses.length) chapter.verses[chapter.verses.length - 1].end = offset + line.length
    }
    offset += raw.length + 1
  }
  let cursor = 0
  for (const verse of chapters.flatMap((c) => c.verses)) {
    while (cursor < document.tokens.length && document.tokens[cursor].end <= verse.start) cursor++
    for (let i = cursor; i < document.tokens.length && document.tokens[i].start < verse.end; i++) verse.tokenIndices.push(i)
  }
  return chapters
}
export function tokenText(document: ReaderDocument, token: ReaderToken, verse: Verse): string {
  return document.originalText.slice(Math.max(token.start, verse.start), Math.min(token.end, verse.end))
}
export function scoreText(score: { percentage: number | null; minimum: number | null; maximum: number | null } | null): string {
  if (score?.percentage !== null && score?.percentage !== undefined) return `${score.percentage} %`
  if (score && score.minimum !== null && score.maximum !== null && score.minimum !== score.maximum) return `${score.minimum}–${score.maximum} %`
  return '—'
}

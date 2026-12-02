import type { TextToken } from './types.js'

const WORD = /[\p{L}\p{M}]+(?:['’\-][\p{L}\p{M}]+)*/uy
const SPACE = /\s+/uy
const PUNCT = /\p{P}/uy
export interface TokenizeOptions { ignoreComments?: boolean; ignoreCode?: boolean }
export function normalizeLookup(value: string): string { return value.normalize('NFC').toLocaleLowerCase('und') }

/** Lossless offsets in UTF-16, suitable for slicing the original Markdown. */
export function tokenize(text: string, options: TokenizeOptions = {}): TextToken[] {
  const tokens: TextToken[] = []
  let index = 0
  const add = (end: number, type: TextToken['type'], warning?: string): void => {
    const original = text.slice(index, end)
    tokens.push({ original, normalized: type === 'word' ? normalizeLookup(original) : undefined, type, start: index, end, ...(warning ? { warning } : {}) })
    index = end
  }
  while (index < text.length) {
    if (options.ignoreComments !== false && text.startsWith('<!--', index)) {
      const end = text.indexOf('-->', index + 4)
      add(end < 0 ? text.length : end + 3, 'comment', end < 0 ? `Unclosed HTML comment at ${index}` : undefined)
      continue
    }
    if (options.ignoreComments !== false && text[index] === '(' && /^\(\s*~/.test(text.slice(index, index + 100))) {
      let depth = 1, end = index + 1
      while (end < text.length && depth) {
        if (text[end] === '\\') { end += Math.min(2, text.length - end); continue }
        if (text[end] === '(') depth++
        if (text[end] === ')') depth--
        end++
      }
      if (depth) { const newline = text.indexOf('\n', index); end = newline < 0 ? text.length : newline }
      add(end, 'comment', depth ? `Unclosed (~ …) comment at ${index}` : undefined)
      continue
    }
    if (options.ignoreCode !== false && (text[index] === '`' || (text[index] === '~' && /(?:^|\n)[ \t]*$/.test(text.slice(0, index))))) {
      const marker = text.slice(index).match(/^(`+|~{3,})/)?.[0]
      if (marker) {
        const lineStart = /(?:^|\n)[ \t]*$/.test(text.slice(0, index))
        const fenced = marker.length >= 3 && lineStart
        if (fenced) {
          const closing = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}[ \\t]*(?:\\r?$)`, 'gm')
          closing.lastIndex = text.indexOf('\n', index) + 1 || text.length
          const match = closing.exec(text)
          add(match ? match.index + match[0].length : text.length, 'code')
          continue
        }
        let end = text.indexOf(marker, index + marker.length)
        while (end >= 0 && (text[end - 1] === '`' || text[end + marker.length] === '`')) end = text.indexOf(marker, end + marker.length)
        if (end >= 0) { add(end + marker.length, 'code'); continue }
      }
    }
    let match: RegExpExecArray | null = null
    let type: TextToken['type'] = 'other'
    for (const [regex, candidate] of [[SPACE, 'whitespace'], [WORD, 'word'], [PUNCT, 'punctuation']] as const) {
      regex.lastIndex = index; match = regex.exec(text)
      if (match) { type = candidate; break }
    }
    add(index + (match?.[0].length ?? String.fromCodePoint(text.codePointAt(index)!).length), type)
  }
  return tokens
}
export function restoreText(tokens: readonly TextToken[]): string { return tokens.map((token) => token.original).join('') }

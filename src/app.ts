import { transliterate } from '@interslavic/utils'
import { selectReaderDisplay, type ReaderDocument, type ReaderDisplay, type ReaderToken, type ReaderCandidate, type ReaderSenseSelection } from '../engine/reader.js'
import { summarizeScores, type LexicalDetails } from '../engine/intelligibility.js'
import { parseChapters, tokenText, scoreText, readingSelectionKey, LANGUAGE_LABELS, POS_LABELS, type Chapter, type Verse } from './model.js'
import books from '../books.json'
import { loadCurrentReading } from './text-loader.js'
import { initializePwa } from './pwa.js'

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => { const element = document.getElementById(id); if (!element) throw new Error(`Missing element ${id}`); return element as T }
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] => { const element = document.createElement(tag); element.className = className; if (text !== undefined) element.textContent = text; return element }
const reader = $('reading-text'), languageButton = $<HTMLButtonElement>('language-toggle'), languageMenu = $('language-menu'), bookButton = $<HTMLButtonElement>('book-toggle'), bookMenu = $('book-menu'), chapterSelect = $<HTMLSelectElement>('chapter-select'), panel = $('word-details'), backdrop = $('word-backdrop')
const mobile = window.matchMedia('(max-width: 720px)'), reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
const STORAGE_KEY = 'proverka-reader-settings-v1'
const SELECTIONS_KEY = 'proverka-reader-senses-v1'
let selections: Record<string, ReaderSenseSelection> = {}
try { const stored = JSON.parse(localStorage.getItem(SELECTIONS_KEY) ?? '{}'); if (stored && typeof stored === 'object' && !Array.isArray(stored)) selections = stored } catch { /* Choices still work for this session. */ }
interface ReadingPosition { chapter?: number; verse?: number }
let saved: ReadingPosition & { book?: string; positions?: Record<string, ReadingPosition>; language?: string; comments?: boolean } = {}
try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {} } catch { /* Reading also works without storage. */ }
let bookId = books.some((book) => book.id === saved.book) ? saved.book! : books[0].id
const positions: Record<string, ReadingPosition> = { ...saved.positions }
if (!positions.mark && saved.chapter) positions.mark = { chapter: saved.chapter, verse: saved.verse }
const initialPosition = positions[bookId] ?? {}
let data: ReaderDocument, chapters: Chapter[] = [], chapterNumber = Number(initialPosition.chapter) || 1, language = saved.language ?? 'all', comments = saved.comments !== false, currentVerse = Number(initialPosition.verse) || 1
let activeWord: HTMLElement | null = null, scrollTimer = 0
let loadedBookId: string | null = null, loadRequest = 0
let loadingController: AbortController | null = null
const documentCache = new Map<string, ReaderDocument>()
const displayCache = new Map<string, ReaderDisplay>()
const announce = (text: string): void => { $('announcements').textContent = text }
function save(): void {
  if (loadedBookId === bookId) positions[bookId] = { chapter: chapterNumber, verse: currentVerse }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ book: bookId, positions, language, comments })) } catch { /* Optional local reading position. */ }
}
function display(token: ReaderToken): ReaderDisplay {
  const selection = selections[readingSelectionKey(bookId, data, token)]
  const key = `${language}|${token.reading?.status}|${token.reading?.candidateIds.join(',')}|${JSON.stringify(selection)}`
  let value = displayCache.get(key)
  if (!value) { value = selectReaderDisplay(data, token, language, selection); displayCache.set(key, value) }
  return value
}
function tone(value: ReaderDisplay): string {
  if (value.kind === 'range') return 'range'
  if (value.kind === 'unknown') return 'unknown'
  if (value.kind !== 'score') return 'neutral'
  const percentage = value.score?.percentage ?? 0
  return percentage >= 75 ? 'high' : percentage >= 40 ? 'medium' : 'low'
}
function rating(value: ReaderDisplay): string { return value.kind === 'whitelist' ? 'WL' : value.kind === 'unknown' ? '?' : scoreText(value.score) }
function wordLabel(token: ReaderToken, value: ReaderDisplay): string {
  const state = value.kind === 'whitelist' ? 'Your whitelist, unrated' : value.kind === 'unknown' ? 'Unknown word form' : value.kind === 'missing' ? 'No rating data' : `${rating(value)} for ${LANGUAGE_LABELS[language] ?? language}`
  return `${token.original}. ${state}${value.selection ? '. Meaning selected for this occurrence' : value.ambiguous ? '. Multiple possible readings' : ''}. Open word details.`
}
function updateWord(word: HTMLElement): void {
  const index = Number(word.dataset.token), token = data.tokens[index], value = display(token)
  word.className = `word ${tone(value)} ${value.kind}${value.ambiguous ? ' is-ambiguous' : ''}${value.selection ? ' is-resolved' : ''}${activeWord === word ? ' is-active' : ''}`
  word.setAttribute('aria-label', wordLabel(token, value))
  const badge = word.querySelector<HTMLElement>('.word-rating')!
  badge.textContent = rating(value)
  word.dataset.rating = rating(value)
  const marker = word.querySelector<HTMLElement>('.ambiguity-marker')!
  marker.textContent = value.selection ? '✓' : '◇'
  marker.hidden = !value.ambiguous && !value.selection
  marker.title = value.selection ? 'Meaning selected for this occurrence' : 'Multiple possible readings'
}
function createWord(token: ReaderToken, index: number): HTMLElement {
  const word = el('span', 'word'); word.dataset.token = String(index); word.tabIndex = -1
  word.setAttribute('role', 'button'); word.setAttribute('aria-expanded', 'false'); word.setAttribute('aria-haspopup', 'dialog'); word.setAttribute('aria-controls', 'word-details')
  const badge = el('span', 'word-rating'); badge.setAttribute('aria-hidden', 'true')
  const form = el('span', 'word-form', token.original), marker = el('span', 'ambiguity-marker', '◇'); marker.setAttribute('aria-hidden', 'true')
  form.append(marker); word.append(badge, form); updateWord(word)
  return word
}
function renderChapter(scroll = true, restoreVerse = false): void {
  hideDetails(); const chapter = chapters.find((c) => c.number === chapterNumber) ?? chapters[0]
  if (!chapter) throw new Error('The text contains no readable chapters.')
  chapterNumber = chapter.number
  const fragment = document.createDocumentFragment(), title = el('h2', 'chapter-title', `Chapter ${chapter.number}`)
  fragment.append(title)
  for (const verse of chapter.verses) {
    const row = el('div', 'verse-row'); row.id = `verse-${verse.number}`; row.dataset.verse = String(verse.number); row.dataset.index = String(verse.index)
    const number = el('span', 'verse-number', String(verse.number)), text = el('div', 'verse-text'); number.setAttribute('aria-hidden', 'true')
    for (const index of verse.tokenIndices) {
      const token = data.tokens[index], original = tokenText(data, token, verse)
      if (token.type === 'word' && token.reading) text.append(createWord(token, index))
      else if (token.type === 'comment') { const note = el('span', 'annotation', original); note.setAttribute('aria-label', `Editorial comment: ${original}`); text.append(note) }
      else text.append(document.createTextNode(original))
    }
    row.append(number, text); fragment.append(row)
  }
  reader.replaceChildren(fragment); reader.hidden = false
  reader.classList.toggle('comments-hidden', !comments)
  reader.querySelector<HTMLElement>('.word')?.setAttribute('tabindex', '0')
  chapterSelect.value = String(chapter.number)
  $<HTMLButtonElement>('previous-chapter').disabled = chapter.number === chapters[0].number
  $<HTMLButtonElement>('next-chapter').disabled = chapter.number === chapters[chapters.length - 1].number
  $('chapter-counter').textContent = `${chapter.number} / ${chapters.length}`
  $('chapter-navigation').hidden = false
  if (!restoreVerse) currentVerse = chapter.verses[0]?.number ?? 1
  save()
  if (scroll) requestAnimationFrame(() => { const target = restoreVerse ? document.getElementById(`verse-${currentVerse}`) : $('reading-text'); target?.scrollIntoView({ behavior: reducedMotion.matches || restoreVerse ? 'auto' : 'smooth', block: 'start' }) })
  announce(`Chapter ${chapter.number}, ${chapter.verses.length} verses. Language: ${LANGUAGE_LABELS[language]}.`)
}
function preserveReadingPosition(): () => void {
  const threshold = document.querySelector('.app-header')!.getBoundingClientRect().bottom + 12
  const anchor = [...reader.querySelectorAll<HTMLElement>('.word')].find((word) => { const r = word.getBoundingClientRect(); return r.bottom > threshold && r.top < innerHeight })
  const top = anchor?.getBoundingClientRect().top
  return () => {
    if (!anchor || top === undefined || !anchor.isConnected) return
    const delta = anchor.getBoundingClientRect().top - top
    if (Math.abs(delta) > .5) window.scrollBy({ top: delta, behavior: 'instant' })
  }
}
function setLanguage(code: string): void {
  if (code !== 'all' && !data.languages.some((l) => l.code === code)) return
  const restore = preserveReadingPosition()
  language = code; $('language-label').textContent = LANGUAGE_LABELS[code] ?? code
  displayCache.clear()
  for (const word of reader.querySelectorAll<HTMLElement>('.word')) updateWord(word)
  for (const option of languageMenu.querySelectorAll<HTMLElement>('[role=option]')) { const selected = option.dataset.language === code; option.classList.toggle('selected', selected); option.setAttribute('aria-selected', String(selected)) }
  restore()
  if (activeWord) renderDetails(activeWord)
  save(); announce(`Ratings for ${LANGUAGE_LABELS[code] ?? code}.`)
}
function buildLanguageMenu(): void {
  const fragment = document.createDocumentFragment()
  for (const code of ['all', ...data.languages.map((l) => l.code)]) {
    const option = el('button', `menu-option${code === 'all' ? ' language-all' : ''}`); option.type = 'button'; option.dataset.language = code; option.setAttribute('role', 'option')
    const label = el('strong', '', LANGUAGE_LABELS[code] ?? code); option.append(label)
    if (code !== 'all') option.append(el('span', 'native-name', data.languages.find((l) => l.code === code)?.name ?? ''))
    option.append(el('span', 'option-check', '✓')); option.addEventListener('click', () => { setLanguage(code); closeMenus(true) }); fragment.append(option)
  }
  fragment.append(el('div', 'menu-footnote', 'Ratings update instantly. Your reading position stays the same.'))
  languageMenu.replaceChildren(fragment); $('available-languages').textContent = String(data.languages.length)
}
function closeMenus(focus = false): void {
  const target = !languageMenu.hidden ? languageButton : !bookMenu.hidden ? bookButton : null
  languageMenu.hidden = true; bookMenu.hidden = true; languageButton.setAttribute('aria-expanded', 'false'); bookButton.setAttribute('aria-expanded', 'false')
  if (focus) target?.focus({ preventScroll: true })
}
function toggleMenu(menu: HTMLElement, button: HTMLElement, keyboard = false): void {
  const wasOpen = !menu.hidden; closeMenus(); hideDetails()
  if (wasOpen) return
  menu.hidden = false; button.setAttribute('aria-expanded', 'true')
  if (keyboard) (menu.querySelector<HTMLElement>('[aria-selected=true]') ?? menu.querySelector<HTMLElement>('[role=option]'))?.focus()
}
languageButton.addEventListener('click', () => toggleMenu(languageMenu, languageButton))
bookButton.addEventListener('click', () => toggleMenu(bookMenu, bookButton))
for (const [menu, button] of [[languageMenu, languageButton], [bookMenu, bookButton]] as const) {
  button.addEventListener('keydown', (event) => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); toggleMenu(menu, button, true) } })
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeMenus(true); return }
    const options = [...menu.querySelectorAll<HTMLButtonElement>('[role=option]')], index = options.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : event.key === 'ArrowDown' ? (index + 1) % options.length : event.key === 'ArrowUp' ? (index - 1 + options.length) % options.length : -1
    if (next >= 0) { event.preventDefault(); options[next]?.focus() }
  })
}
bookMenu.addEventListener('click', (event) => {
  const option = (event.target as Element).closest<HTMLElement>('[data-book]'), id = option?.dataset.book
  if (!id || !books.some((book) => book.id === id)) return
  closeMenus(true)
  if (id === bookId && loadedBookId === id && !$('reading-text').hidden) return
  save(); bookId = id
  const position = positions[id] ?? {}
  chapterNumber = Number(position.chapter) || 1; currentVerse = Number(position.verse) || 1
  void load()
})
chapterSelect.addEventListener('change', () => { chapterNumber = Number(chapterSelect.value); renderChapter() })
$('previous-chapter').addEventListener('click', () => { const i = chapters.findIndex((c) => c.number === chapterNumber); if (i > 0) { chapterNumber = chapters[i - 1].number; renderChapter() } })
$('next-chapter').addEventListener('click', () => { const i = chapters.findIndex((c) => c.number === chapterNumber); if (i < chapters.length - 1) { chapterNumber = chapters[i + 1].number; renderChapter() } })
$('comments-toggle').addEventListener('click', () => { const restore = preserveReadingPosition(); comments = !comments; $('comments-toggle').setAttribute('aria-checked', String(comments)); reader.classList.toggle('comments-hidden', !comments); restore(); save(); announce(`Editorial comments ${comments ? 'shown' : 'hidden'}.`) })

function infoNote(text: string): HTMLElement { return el('p', 'detail-note', `ⓘ ${text}`) }
function languageName(code: string): string { return LANGUAGE_LABELS[code] ?? data.languages.find((l) => l.code === code)?.name ?? code }
function translationValue(value: string | undefined): string { return value?.replace(/^!\s*/, '').trim() || 'No translation' }
function ratingSymbol(value: number | null | undefined): HTMLElement {
  const state = typeof value !== 'number' ? 'missing' : value >= 75 ? 'positive' : value >= 40 ? 'partial' : 'negative'
  const text = state === 'positive' ? '✓' : state === 'partial' ? '⚠' : state === 'negative' ? '⊘' : '—'
  const label = { positive: 'Intelligible', partial: 'May be partly unintelligible', negative: 'Likely unintelligible', missing: 'No rating' }[state]
  const symbol = el('span', `rating-symbol ${state}`, text); symbol.setAttribute('role', 'img'); symbol.setAttribute('aria-label', label); symbol.title = label
  return symbol
}
function translations(entry: LexicalDetails, candidate: ReaderCandidate): HTMLElement {
  const table = el('table', 'dictionary-table'); table.setAttribute('aria-label', 'Translations and intelligibility by language')
  const body = el('tbody')
  const add = (name: string, value: string, code?: string, scored = false): void => {
    const row = el('tr'), header = el('th'), label = el('span', 'table-language', name), cell = el('td'), text = el('span', value === 'No translation' ? 'table-translation unavailable' : 'table-translation', value)
    header.scope = 'row'
    if (scored) header.append(ratingSymbol(code ? entry.intelligibility[code] : undefined))
    header.append(label); cell.append(text)
    if (code && entry.translations[code]) text.lang = code
    if (scored && code) {
      row.dataset.language = code; row.classList.toggle('selected-language', language === code)
      const score = entry.intelligibility[code]
      if (typeof score === 'number') cell.append(el('span', `table-percentage ${score >= 75 ? 'high' : score >= 40 ? 'medium' : 'low'}`, `${score} %`))
    }
    row.append(header, cell); body.append(row)
  }
  if (candidate.etymologicalLemmas?.length) add('ISV etymological', candidate.etymologicalLemmas.join(', '))
  add('ISV Latin', candidate.lemma)
  add('ISV Cyrillic', transliterate(candidate.lemma, 'isv-Cyrl'))
  if (entry.translations.en) add('English', translationValue(entry.translations.en), 'en')
  const order = ['ru', 'be', 'uk', 'pl', 'cs', 'sk', 'sl', 'hr', 'sr', 'mk', 'bg', ...data.languages.map((l) => l.code)]
  for (const code of [...new Set(order)].filter((code) => data.languages.some((l) => l.code === code))) add(languageName(code), translationValue(entry.translations[code]), code, true)
  table.append(body); return table
}
function tableLegend(): HTMLElement {
  const legend = el('div', 'table-legend')
  for (const [value, text] of [[100, 'Intelligible in this language.'], [50, 'May be partly unintelligible.'], [0, 'Likely unintelligible.']] as const) {
    const line = el('div'); line.append(ratingSymbol(value), document.createTextNode(text)); legend.append(line)
  }
  return legend
}
function chooseMeaning(word: HTMLElement, selection: ReaderSenseSelection | null): void {
  const token = data.tokens[Number(word.dataset.token)], key = readingSelectionKey(bookId, data, token)
  const restore = preserveReadingPosition(), scrollTop = panel.scrollTop
  if (selection) selections[key] = selection; else delete selections[key]
  try { localStorage.setItem(SELECTIONS_KEY, JSON.stringify(selections)) } catch { /* Optional local persistence. */ }
  displayCache.clear(); updateWord(word); renderDetails(word); restore(); positionPanel(); panel.scrollTop = scrollTop
  const input = [...panel.querySelectorAll<HTMLInputElement>('.sense-choice input')].find((item) => item.checked)
  if (input) input.focus({ preventScroll: true }); else panel.querySelector<HTMLElement>('.sense-choice input')?.focus({ preventScroll: true })
  announce(selection ? `Meaning selected for ${token.original}. ${rating(display(token))}.` : `Meaning selection cleared for ${token.original}.`)
}
function alternative(candidate: ReaderCandidate, entry: LexicalDetails | null, selection: ReaderSenseSelection | undefined, word: HTMLElement, expanded: Set<string>): HTMLElement {
  const choice: ReaderSenseSelection = { lemma: candidate.lemma, pos: candidate.pos, dictionaryId: entry?.dictionaryId ?? null }
  const choiceKey = JSON.stringify(choice), selected = Boolean(selection && selection.lemma === choice.lemma && selection.pos === choice.pos && selection.dictionaryId === choice.dictionaryId)
  const card = el('div', `sense-card${selected ? ' is-selected' : ''}`), label = el('label', 'sense-choice'), input = el('input'), text = el('span', 'sense-choice-text')
  input.type = 'radio'; input.name = 'context-meaning'; input.value = choiceKey; input.checked = selected
  input.dataset.lemma = candidate.lemma; input.dataset.dictionaryId = entry?.dictionaryId ?? ''
  input.addEventListener('change', () => { if (input.checked) chooseMeaning(word, choice) })
  const gloss = entry?.translations.en ? translationValue(entry.translations.en) : POS_LABELS[candidate.pos] ?? candidate.pos
  text.append(el('span', 'sense-card-title', candidate.lemma), el('span', 'sense-meaning', `${POS_LABELS[candidate.pos] ?? candidate.pos} · ${gloss}`))
  label.append(input, text); card.append(label)
  if (entry) {
    const summary = summarizeScores([entry], language, data.languages)
    const value = el('div', 'sense-rating'); value.append(el('span', '', language === 'all' ? 'All rated languages' : `${languageName(language)}: ${translationValue(entry.translations[language])}`), el('strong', '', scoreText(summary))); card.append(value)
    if (language === 'all') card.append(el('p', 'sense-coverage', `${summary.ratedLanguages} of ${summary.totalLanguages} languages rated`))
    const details = el('details', 'more-translations'); details.dataset.reading = choiceKey; details.open = expanded.has(choiceKey); details.append(el('summary', '', 'Translations and intelligibility'), translations(entry, candidate)); card.append(details)
  } else card.append(el('p', 'sense-meaning', 'No language ratings are available for this entry.'))
  return card
}
function renderDetails(word: HTMLElement): void {
  const token = data.tokens[Number(word.dataset.token)], value = display(token), content = document.createDocumentFragment()
  const key = readingSelectionKey(bookId, data, token)
  const expanded = new Set(panel.dataset.occurrence === key ? [...panel.querySelectorAll<HTMLDetailsElement>('details[data-reading]')].filter((item) => item.open).map((item) => item.dataset.reading!) : [])
  const close = el('button', 'icon-button detail-close', '×'); close.type = 'button'; close.setAttribute('aria-label', 'Close word details'); close.addEventListener('click', () => hideDetails(true))
  const heading = el('div', 'detail-heading'), title = el('h2', '', token.original); title.id = 'detail-word'; heading.append(title, el('span', `detail-score ${tone(value)}`, rating(value))); content.append(close, heading)
  const meta = el('dl', 'detail-meta')
  const effective = value.selection ? value.candidates.filter(({ candidate }) => candidate.lemma === value.selection!.lemma && candidate.pos === value.selection!.pos) : value.candidates
  for (const [name, text] of [['Word form', token.original], ['Lemma', [...new Set(effective.map((c) => c.candidate.lemma))].join(' · ') || 'Unmatched'], ['Part of speech', [...new Set(effective.map((c) => POS_LABELS[c.candidate.pos] ?? c.candidate.pos))].join(' · ') || 'Unknown']]) {
    const row = el('div'); row.append(el('dt', '', name), el('dd', '', text)); meta.append(row)
  }
  content.append(meta)
  const entries = value.candidates.flatMap<{ candidate: ReaderCandidate; entry: LexicalDetails | null }>(({ candidate }) => candidate.entries.length ? candidate.entries.map((entry) => ({ candidate, entry })) : [{ candidate, entry: null }])
  const canChoose = entries.length > 1 || value.ambiguous || Boolean(value.selection)
  if (value.kind === 'whitelist') {
    const state = el('div', 'detail-state'); state.append(el('strong', '', 'A word from your whitelist'), document.createTextNode('This word form was manually confirmed. It is shown in grey and has no intelligibility score.'))
    content.append(state)
    if (value.candidates.some((c) => c.candidate.registers.includes('archaic'))) content.append(infoNote('Marked as archaic.'))
  } else if (value.kind === 'unknown') {
    const state = el('div', 'detail-state'); state.append(el('strong', '', 'Not yet matched'), document.createTextNode('This word form was not recognised in the dictionary or your whitelist. It is not necessarily incorrect or unintelligible.')); content.append(state)
  } else if (!canChoose && entries[0]?.entry) {
    const entry = entries[0].entry
    if (language === 'all') {
      const selected = el('div', 'translation-selected'); selected.append(el('span', 'selected-name', 'All languages'), el('strong', 'translation-score', scoreText(value.score))); content.append(selected)
    }
    content.append(translations(entry, entries[0].candidate))
  } else if (!canChoose) {
    const state = el('div', 'detail-state'); state.append(el('strong', '', 'No matching language data'), document.createTextNode('The word is recognised, but ratings for this reading are missing. Missing ratings do not count as 0%.')); content.append(state)
  }
  if (canChoose) {
    const controls = el('div', 'meaning-controls')
    controls.append(el('p', 'meaning-status', value.selection ? 'Meaning selected for this occurrence.' : 'Choose the meaning used here.'))
    if (value.selection) {
      const reset = el('button', 'text-button reset-meaning', 'Reset meaning'); reset.type = 'button'; reset.addEventListener('click', () => chooseMeaning(word, null)); controls.append(reset)
    }
    content.append(controls)
    const picker = el('fieldset', 'sense-picker'); picker.append(el('legend', 'detail-caption', 'MEANING IN THIS CONTEXT'))
    entries.forEach(({ candidate, entry }) => picker.append(alternative(candidate, entry, value.selection, word, expanded)))
    content.append(picker, infoNote('Your choice applies only to this occurrence and is saved in this browser.'))
  }
  if (entries.some(({ entry }) => entry) && !['whitelist', 'unknown'].includes(value.kind)) content.append(tableLegend())
  if (token.reading?.morphologicalAmbiguity) content.append(infoNote('This word form has multiple possible grammatical analyses.'))
  if (value.score && value.kind !== 'whitelist') {
    const coverage = el('div', 'detail-coverage'); coverage.append(el('span', '', 'Data coverage'), el('span', '', language === 'all' ? `${value.score.ratedLanguages} of ${value.score.totalLanguages} languages` : value.score.ratedLanguages ? 'Rating available' : 'No shared rating')); content.append(coverage)
  }
  if (!['whitelist', 'unknown'].includes(value.kind)) content.append(infoNote('Dictionary-based estimate. Missing ratings do not count as 0%.'))
  $('detail-content').replaceChildren(content)
  panel.dataset.occurrence = key
  document.body.classList.toggle('word-modal-open', mobile.matches)
  panel.hidden = false; panel.setAttribute('aria-modal', String(mobile.matches)); backdrop.hidden = !mobile.matches
  positionPanel()
}
function positionPanel(): void {
  if (!activeWord || panel.hidden || mobile.matches) return
  const rect = activeWord.getBoundingClientRect(), width = Math.min(480, innerWidth - 28), height = panel.getBoundingClientRect().height
  panel.style.width = `${width}px`
  const left = Math.max(14, Math.min(rect.left - 18, innerWidth - width - 14))
  let top = rect.bottom + 12
  if (top + height > innerHeight - 14) top = Math.max(12, rect.top - height - 12)
  panel.style.left = `${left}px`; panel.style.top = `${Math.max(12, Math.min(top, innerHeight - height - 12))}px`
}
function showDetails(word: HTMLElement, focus = false): void {
  activeWord?.classList.remove('is-active'); activeWord?.setAttribute('aria-expanded', 'false')
  activeWord = word; word.classList.add('is-active'); word.setAttribute('aria-expanded', 'true')
  renderDetails(word)
  if (focus || mobile.matches) panel.querySelector<HTMLElement>('button')?.focus()
}
function hideDetails(focus = false): void {
  const previous = activeWord; activeWord?.classList.remove('is-active'); activeWord?.setAttribute('aria-expanded', 'false')
  activeWord = null; panel.hidden = true; backdrop.hidden = true
  document.body.classList.remove('word-modal-open')
  if (focus) previous?.focus({ preventScroll: true })
}
reader.addEventListener('click', (event) => {
  const word = (event.target as Element).closest<HTMLElement>('.word')
  if (!word || !window.getSelection()?.isCollapsed) return
  const current = reader.querySelector<HTMLElement>('.word[tabindex="0"]'); if (current) current.tabIndex = -1
  word.tabIndex = 0
  if (word === activeWord) hideDetails(); else showDetails(word)
})
reader.addEventListener('keydown', (event) => {
  const word = (event.target as Element).closest<HTMLElement>('.word')
  if (!word) return
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showDetails(word, true) }
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault(); const words = [...reader.querySelectorAll<HTMLElement>('.word')], index = words.indexOf(word), next = words[index + (event.key === 'ArrowLeft' ? -1 : 1)]
    if (next) { hideDetails(); word.tabIndex = -1; next.tabIndex = 0; next.focus() }
  }
})
backdrop.addEventListener('click', () => hideDetails(true))
document.addEventListener('pointerdown', (event) => {
  const target = event.target as Node
  if (!languageMenu.contains(target) && !languageButton.contains(target) && !bookMenu.contains(target) && !bookButton.contains(target)) closeMenus()
  if (target !== backdrop && !panel.hidden && !panel.contains(target) && !activeWord?.contains(target) && !(target instanceof Element && target.closest('.word'))) hideDetails()
})
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { closeMenus(); if (!panel.hidden) { event.preventDefault(); hideDetails(true) } }
  if (event.key === 'Tab' && mobile.matches && !panel.hidden) {
    const radio = panel.querySelector<HTMLInputElement>('input[type=radio]:checked') ?? panel.querySelector<HTMLInputElement>('input[type=radio]')
    const items = [...panel.querySelectorAll<HTMLElement>('button,input,summary,[tabindex="0"]')].filter((item) => item.getClientRects().length > 0 && (!(item instanceof HTMLInputElement) || item.type !== 'radio' || item === radio)), first = items[0], last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
})
window.addEventListener('resize', () => { if (activeWord) { document.body.classList.toggle('word-modal-open', mobile.matches); backdrop.hidden = !mobile.matches; panel.setAttribute('aria-modal', String(mobile.matches)); positionPanel() } })
window.addEventListener('scroll', () => {
  clearTimeout(scrollTimer); scrollTimer = window.setTimeout(() => {
    const rows = [...reader.querySelectorAll<HTMLElement>('.verse-row')], threshold = document.querySelector('.app-header')!.getBoundingClientRect().bottom + 35
    const visible = rows.find((row) => row.getBoundingClientRect().bottom > threshold)
    if (visible) { currentVerse = Number(visible.dataset.verse); save() }
    positionPanel()
  }, 80)
}, { passive: true })
document.addEventListener('copy', (event) => {
  const selection = getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount || !reader.contains(selection.anchorNode) || !reader.contains(selection.focusNode)) return
  const fragment = selection.getRangeAt(0).cloneContents()
  fragment.querySelectorAll('.word-rating,.ambiguity-marker').forEach((item) => item.remove())
  if (!comments) fragment.querySelectorAll('.annotation').forEach((item) => item.remove())
  fragment.querySelectorAll('.verse-row').forEach((row) => row.after(document.createTextNode('\n')))
  fragment.querySelectorAll('.verse-number').forEach((number) => number.after(document.createTextNode(' ')))
  const text = fragment.textContent ?? ''
  event.clipboardData?.setData('text/plain', text); event.preventDefault()
})
async function load(): Promise<void> {
  const request = ++loadRequest, book = books.find((item) => item.id === bookId)!
  loadingController?.abort(); loadingController = new AbortController()
  const signal = loadingController.signal
  hideDetails(); closeMenus(); clearTimeout(scrollTimer); displayCache.clear()
  reader.replaceChildren(); reader.hidden = true; reader.setAttribute('aria-busy', 'true'); reader.setAttribute('aria-label', book.title)
  $('loading').hidden = false; $('error-state').hidden = true; $('chapter-navigation').hidden = true
  chapterSelect.disabled = true; languageButton.disabled = true
  bookButton.querySelector('span')!.textContent = book.title
  for (const option of bookMenu.querySelectorAll<HTMLElement>('[data-book]')) {
    const selected = option.dataset.book === book.id
    option.classList.toggle('selected', selected); option.setAttribute('aria-selected', String(selected))
  }
  try {
    let readingData = documentCache.get(book.id)
    if (!readingData) {
      const [response, markdown] = await Promise.all([fetch(`./assets/${book.asset}`), fetch(`./assets/texts/${book.source}`).then(async (response) => { if (!response.ok) throw new Error('The local Markdown could not be loaded.'); return response.text() })])
      if (!response.ok) throw new Error(`Reading data unavailable (HTTP ${response.status}).`)
      readingData = await response.json() as ReaderDocument
      if (readingData.schemaVersion !== 1 || !Array.isArray(readingData.tokens) || !Array.isArray(readingData.candidates)) throw new Error('This reading data format is not supported.')
      if (readingData.originalText !== markdown) throw new Error('The local text and its analysis do not match. Please rebuild the reader.')
      documentCache.set(book.id, readingData)
    }
    if (request !== loadRequest) return
    const loaded = await loadCurrentReading(book, readingData, signal)
    if (request !== loadRequest) return
    readingData = loaded.document
    reader.dataset.textSource = loaded.source
    if (!readingData.textHash) throw new Error('Reading data is missing its source text fingerprint. Please rebuild the reader.')
    data = readingData; chapters = parseChapters(data)
    if (chapters.length !== book.chapters) throw new Error(`Expected ${book.chapters} chapters in ${book.title}; found ${chapters.length}.`)
    loadedBookId = book.id
    if (!chapters.some((c) => c.number === chapterNumber)) chapterNumber = chapters[0].number
    const options = chapters.map((chapter) => { const option = el('option', '', `Chapter ${chapter.number}`); option.value = String(chapter.number); return option })
    chapterSelect.replaceChildren(...options); chapterSelect.disabled = false; languageButton.disabled = false
    buildLanguageMenu()
    if (language !== 'all' && !data.languages.some((l) => l.code === language)) language = 'all'
    setLanguage(language); $('comments-toggle').setAttribute('aria-checked', String(comments)); $('loading').hidden = true
    renderChapter(false, true)
    if (currentVerse > 1) requestAnimationFrame(() => { if (request === loadRequest) document.getElementById(`verse-${currentVerse}`)?.scrollIntoView({ block: 'start' }) })
    reader.setAttribute('aria-busy', 'false')
  } catch (error) {
    if (request !== loadRequest) return
    reader.setAttribute('aria-busy', 'false')
    $('loading').hidden = true; $('error-state').hidden = false; $('error-message').textContent = error instanceof Error ? error.message : 'Please reload the page.'
  }
}
$('retry-load').addEventListener('click', () => { void load() })
window.addEventListener('online', () => { void load() })
window.addEventListener('offline', () => { void load() })
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && navigator.onLine) void load() })
initializePwa()
void load()

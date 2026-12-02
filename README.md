# Prověrka razumlivosti

A vibe-coded, AI-assisted prototype for reviewing the intelligibility of
Medžuslovjansky texts. It is a support tool, not a validated comprehension test.
The interface is in English. No LLM is used to analyse words at runtime.

## Run

Use Node.js 22.18 or newer (Node.js 24 recommended).

```bash
npm ci
npm run build
npm start
```

Open http://127.0.0.1:4173. Change the port with `PORT=4174 npm start`.
For deployment, serve only `dist/` over HTTPS. App asset URLs are relative, including
the PWA manifest and service worker, so hosting below a path also works.

```bash
npm run check
npm test
# Optional browser PWA checks; requires Chrome (override CHROME_BIN if needed):
npm run test:pwa
```

## Texts, online and offline

The menu contains Evangelje Marka (16 chapters) and Evangelje Joana (21 chapters).
While online, the client requests the current `master` versions from
[ginschel/sbornik-novogo-zaveta](https://github.com/ginschel/sbornik-novogo-zaveta/tree/master/translations).
It checks on opening a text, reconnecting and returning to the app. Requests bypass
the browser cache; GitHub content is not cached by the service worker. Changed text
is analysed in a web worker with the bundled language data. There is no analysis
server and no GitHub token or API key.

Offline, or when the live text cannot be loaded or analysed, the app uses the
local files in `translations/` and their matching analysis. The offline copy deliberately remains the
local improved translation, rather than a previously downloaded GitHub version.
After **Available offline** appears, both texts and the app assets are cached.
Installation is offered where supported by the browser. App updates show a Reload
button; accepting it switches the entire cached app version together.

To change the local translations, edit their Markdown files and run `npm run build`.
`(~ …)` editorial notes are not analysed. Ordinary parentheses still contain words.
Markdown is rendered as text, never inserted as untrusted HTML.

## Where the engine and data come from

- **Inflection and transliteration:** `@interslavic/utils` 3.4.4, from
  [medzuslovjansky/js-utils](https://github.com/medzuslovjansky/js-utils), MIT.
  This project generates inflected forms with that library and builds its own
  reverse index from forms to possible lemmas. Matching, ambiguity handling,
  editorial-note handling and the reader are project code.
- **Dictionary, translations and ratings:** the locally supplied `basic.json`
  snapshot originating from the
  [Interslavic Dictionary](https://interslavic-dictionary.com/data/basic.json).
  Its website is maintained in
  [sonic16x/interslavic](https://github.com/sonic16x/interslavic).
  The exact source bytes are compressed in `data/dictionary-source.json.gz`.
  SHA-256 hashes bind the catalog and morphology index to that snapshot.
- **Local texts:** the two improved translations in `translations/`, supplied
  for this project. The upstream links for online reading are in `books.json`.
- **Fonts:** bundled Gentium and Inter; their notices are in `fonts/LICENSES.txt`.

Ratings `+`, `~`, `−` map to 100%, 50%, 0%. They are estimates from dictionary
annotations, not measured comprehension probabilities. Missing annotations are
not zero. “All languages” uses the languages rated for all unresolved meanings,
and displays a range where the meanings disagree. Choosing a meaning uses only
that sense and its available ratings.
The dictionary is a fixed snapshot; checking newer GitHub texts does not silently
replace it. To rebuild after changing the dictionary snapshot:

```bash
npm run dictionary:build -- /path/to/basic.json
npm run build
```

## Whitelist

Edit `data/whitelist.csv` to allow intentionally unofficial words, proper names
or project-specific forms. This distinguishes them from words that still need
review. Whitelist matches are fallback-only: they do not override dictionary
entries. They appear grey, without translations or a comprehension score.

The CSV header documents the fields. Supply a lemma and POS (`nn`, `pn`, `v`,
`a`, `p`, `n`, `o`), noun gender and other required inflection metadata where
applicable. Separate manually attested `source_forms` with semicolons within the
CSV cell. Invalid rows fail visibly. Run `npm run build` after editing it; the
whitelist index and both local reader documents are rebuilt together.

## Contextual meanings and privacy

Click a word, then tick the intended meaning. The score and colour update for
that occurrence only, including after switching languages. **Reset meaning**
restores the ambiguity. Choices, reading positions and settings stay in local
browser storage. A text fingerprint prevents choices attaching to changed text.
Localhost and a deployed site have separate browser storage.

## Repository contents

`src/` is the frontend and worker, `engine/` the shared matching and rating code,
`tools/` the local data builders, `data/runtime/` the compressed runtime index and
catalog, `translations/` the two offline sources, and `pwa/` the manifest, icons
and service-worker template. Generated `dist/` and `node_modules/` are ignored.
This standalone project excludes local hosting metadata, unrelated corpora,
legacy backups, spreadsheets and alternative dictionary datasets.

Third-party sources retain their own terms; see `THIRD_PARTY_NOTICES.md` and
`licenses/`. This project does not assign a blanket software license to the
dictionary data or translations.

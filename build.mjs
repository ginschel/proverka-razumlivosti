import { readFile, writeFile, mkdir, copyFile, rm, cp, readdir } from 'node:fs/promises'
import { resolve, dirname, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
const root = dirname(fileURLToPath(import.meta.url)), output = resolve(root, 'dist'), assets = resolve(output, 'assets')
await mkdir(resolve(assets, 'fonts'), { recursive: true })
const books = JSON.parse(await readFile(resolve(root, 'books.json'), 'utf8'))
let wordCount = 0
for (const book of books) {
  const document = JSON.parse(await readFile(resolve(root, 'data', book.asset), 'utf8'))
  if (document.schemaVersion !== 1) throw new Error(`Unsupported reader document: ${book.title}`)
  if (document.originalText !== await readFile(resolve(root, 'translations', book.source), 'utf8')) throw new Error(`Local Markdown and analysis do not match for ${book.title}. Run npm run build.`)
  wordCount += document.statistics.wordTokens
  await copyFile(resolve(root, 'data', book.asset), resolve(assets, book.asset))
}
await build({ entryPoints: [resolve(root, 'src/app.ts')], bundle: true, minify: true, platform: 'browser', format: 'esm', target: 'es2022', outfile: resolve(assets, 'app.js'), legalComments: 'eof' })
await build({ entryPoints: [resolve(root, 'src/analysis-worker.ts')], bundle: true, minify: true, platform: 'browser', format: 'esm', target: 'es2022', outfile: resolve(assets, 'analysis-worker.js'), legalComments: 'eof' })
await cp(resolve(root, 'data/runtime'), resolve(assets, 'runtime'), { recursive: true })
await cp(resolve(root, 'translations'), resolve(assets, 'texts'), { recursive: true })
await cp(resolve(root, 'pwa/icons'), resolve(assets, 'icons'), { recursive: true })
await cp(resolve(root, 'licenses'), resolve(assets, 'licenses'), { recursive: true })
await copyFile(resolve(root, 'data/whitelist.csv'), resolve(assets, 'whitelist.csv'))
await copyFile(resolve(root, 'pwa/manifest.webmanifest'), resolve(output, 'manifest.webmanifest'))
await copyFile(resolve(root, 'index.html'), resolve(output, 'index.html'))
await copyFile(resolve(root, 'src/style.css'), resolve(assets, 'style.css'))
for (const name of ['Gentium-R.ttf', 'Gentium-I.ttf', 'Inter-Regular.otf', 'Inter-Medium.otf', 'LICENSES.txt']) await copyFile(resolve(root, 'fonts', name), resolve(assets, 'fonts', name))
await rm(resolve(assets, 'favicon.svg'), { force: true })
await writeFile(resolve(assets, 'favicon-loupe.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="9" fill="#2c452d"/><g fill="none" stroke="#e5e9d1" stroke-width="2.2" stroke-linecap="round"><circle cx="17" cy="17" r="10"/><path d="m24 24 10 10"/></g></svg>')
async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? files(resolve(directory, entry.name)) : [resolve(directory, entry.name)]))).flat()
}
const paths = (await files(output)).filter(path => relative(output, path) !== 'sw.js').sort()
const digest = createHash('sha256')
for (const path of paths) digest.update(relative(output, path)).update(await readFile(path))
const template = await readFile(resolve(root, 'pwa/sw-template.js'), 'utf8')
digest.update(template)
const sw = template.replace('__BUILD_ID__', JSON.stringify(digest.digest('hex').slice(0, 20))).replace('__ASSETS__', JSON.stringify(paths.map(path => './' + relative(output, path).replaceAll('\\', '/'))))
await writeFile(resolve(output, 'sw.js'), sw)
console.log(`Reader built: ${output}\n${books.length} texts · ${wordCount.toLocaleString()} words · real engine data`)

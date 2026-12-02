import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, dirname, extname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
const root = resolve(process.env.READER_DIST || resolve(dirname(fileURLToPath(import.meta.url)), './dist')), compress = promisify(gzip), cache = new Map()
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.otf': 'font/otf', '.png': 'image/png', '.gz': 'application/gzip', '.webmanifest': 'application/manifest+json', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8' }
const host = process.env.READER_HOST || '127.0.0.1', port = Number(process.env.PORT || 4173)
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url || '/', 'http://localhost').pathname)
    const path = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`)
    if (path !== root && !path.startsWith(root + sep)) { res.writeHead(403); res.end(); return }
    const info = await stat(path)
    if (!info.isFile()) { res.writeHead(404); res.end('Not found'); return }
    let item = cache.get(path)
    if (!item || item.modified !== info.mtimeMs) { const bytes = await readFile(path); item = { modified: info.mtimeMs, bytes, compressed: await compress(bytes) }; cache.set(path, item) }
    const compressed = extname(path) !== '.gz' && (req.headers['accept-encoding'] || '').includes('gzip')
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', Vary: 'Accept-Encoding', ...(compressed ? { 'Content-Encoding': 'gzip' } : {}) })
    res.end(req.method === 'HEAD' ? undefined : compressed ? item.compressed : item.bytes)
  } catch (error) { res.writeHead(error.code === 'ENOENT' ? 404 : 500); res.end(error.code === 'ENOENT' ? 'Not found' : 'Unable to load file') }
})
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} is already in use. Choose another port with PORT=4174 npm run reader:dev.` : `The reader server could not start: ${error.message}`); process.exitCode = 1 })
server.listen(port, host, () => { const address = server.address(); console.log(`Prověrka razumlivosti: http://${host}:${address.port}`) })
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)))

import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, writeFile, cp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), temporary = await mkdtemp(resolve(tmpdir(), 'proverka-pwa-'))
const site = resolve(temporary, 'dist'), profile = resolve(temporary, 'chrome')
await cp(resolve(root, 'dist'), site, { recursive: true })
const localMark = await readFile(resolve(root, 'translations/Evangelje_Marka_improved.md'), 'utf8')
const localJohn = await readFile(resolve(root, 'translations/Evangelje_Joana_improved.md'), 'utf8')
let liveMark = localMark.replace('1 Početok Evangelij', '1 Žena Evangelij')
assert.notEqual(liveMark, localMark)
let server, chrome, socket, sequence = 0, githubRequests = 0
const pending = new Map(), exceptions = [], logs = []
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
function output(child, stream, expression) {
  return new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => reject(new Error('Startup timed out: '+text.slice(-2000))), 15000)
    child[stream].on('data', chunk => { text += chunk; const match = text.match(expression); if (match) { clearTimeout(timer); resolve(match[1]) } })
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`Process exited (${code}): ${text.slice(-2000)}`)) })
  })
}
function send(method, params = {}) {
  const id = ++sequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: '+method)) }, 60000)
    pending.set(id, { resolve, reject, timer }); socket.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}
async function until(expression, timeout = 60000) {
  const start = Date.now()
  while (Date.now()-start < timeout) { if (await evaluate(expression)) return; await pause(100) }
  const state = await evaluate(`({source:document.getElementById('reading-text')?.dataset.textSource,error:document.getElementById('error-message')?.textContent,offline:document.getElementById('offline-status')?.textContent})`)
  throw new Error('Timed out: '+expression+'; '+JSON.stringify({state,logs:logs.slice(-8),exceptions}))
}
const ready = `document.getElementById('loading')?.hidden && document.getElementById('reading-text')?.hidden===false`
async function reload() {
  const previous = await evaluate('performance.timeOrigin')
  await send('Page.reload')
  await until(`performance.timeOrigin!==${previous} && (${ready})`)
}
try {
  server = spawn(process.execPath, ['serve.mjs'], { cwd: root, env: {...process.env,PORT:'0',READER_DIST:site}, stdio:['ignore','pipe','pipe'] })
  const url = await output(server,'stdout',/(http:\/\/127\.0\.0\.1:\d+)/)
  chrome = spawn(process.env.CHROME_BIN || '/usr/bin/google-chrome', ['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--remote-allow-origins=*',`--user-data-dir=${profile}`,'about:blank'], {stdio:['ignore','pipe','pipe']})
  const debug = new URL(await output(chrome,'stderr',/DevTools listening on (ws:\/\/[^\s]+)/))
  const target = await (await fetch(`http://${debug.host}/json/new?about:blank`,{method:'PUT'})).json()
  socket = new WebSocket(target.webSocketDebuggerUrl); await once(socket,'open')
  socket.addEventListener('message', async event => {
    const message = JSON.parse(event.data), request = pending.get(message.id)
    if (request) { clearTimeout(request.timer); pending.delete(message.id); message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result) }
    if (message.method==='Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails)
    if (message.method==='Runtime.consoleAPICalled') logs.push(message.params.args.map(a=>a.value||a.description).join(' '))
    if (message.method==='Fetch.requestPaused') {
      try {
        githubRequests++
        const text = message.params.request.url.includes('Evangelje_Marka') ? liveMark : localJohn
        await send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'text/plain; charset=utf-8'},{name:'Access-Control-Allow-Origin',value:'*'},{name:'Cache-Control',value:'no-store'}],body:Buffer.from(text).toString('base64')})
      } catch (error) { logs.push('Interception: '+error.message) }
    }
  })
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable')
  await send('Fetch.enable',{patterns:[{urlPattern:'https://raw.githubusercontent.com/*',requestStage:'Request'}]})
  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:950,deviceScaleFactor:1,mobile:false})
  await send('Page.navigate',{url}); await until(ready)
  assert.equal(await evaluate('document.getElementById("reading-text").dataset.textSource'),'github')
  assert.equal(await evaluate('document.querySelector(".word-form").firstChild.textContent'),'Žena','changed GitHub Markdown must be analysed in the browser')
  assert.notEqual(await evaluate('document.querySelector(".word").dataset.rating'),'?')
  await until('document.getElementById("offline-status")?.dataset.ready==="true" && !!navigator.serviceWorker.controller')
  const manifest = await send('Page.getAppManifest')
  assert.equal(manifest.errors.length,0)
  assert.equal(JSON.parse(manifest.data).display,'standalone')
  for (const size of [192,512]) {
    const bytes = await readFile(resolve(site,`assets/icons/icon-${size}.png`))
    assert.equal(bytes.readUInt32BE(16),size); assert.equal(bytes.readUInt32BE(20),size)
  }
  const before = githubRequests
  await evaluate('window.dispatchEvent(new Event("online"))'); await until(ready)
  assert(githubRequests>before,'online refresh checks GitHub again')
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0})
  await until(`${ready} && document.getElementById('reading-text')?.dataset.textSource==='bundled'`)
  assert.equal(await evaluate('document.querySelector(".word-form").firstChild.textContent'),'Početok','offline uses the local improved text, not the last GitHub version')
  await reload()
  assert.equal(await evaluate('document.querySelector(".word-form").firstChild.textContent'),'Početok')
  await evaluate('document.querySelector("[data-book=john]").click()'); await until(`${ready} && document.getElementById('reading-text').getAttribute('aria-label')==='Evangelje Joana'`)
  assert.equal(await evaluate('document.querySelectorAll("#chapter-select option").length'),21)
  assert.equal(await evaluate('document.querySelector(".word-form").firstChild.textContent'),'Na')
  await reload()
  assert.equal(await evaluate('document.getElementById("reading-text").dataset.textSource'),'bundled')
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  await until(`${ready} && document.getElementById('reading-text')?.dataset.textSource==='github'`)
  liveMark = localMark
  await evaluate('caches.open("unrelated-cache-qa")')
  const swPath = resolve(site,'sw.js'), sw = await readFile(swPath,'utf8')
  const updated = sw.replace(/const BUILD_ID = "([^"]+)"/, (_,version)=>`const BUILD_ID = "${version}-qa-update"`)
  assert.notEqual(updated,sw); await writeFile(swPath,updated)
  await evaluate('navigator.serviceWorker.getRegistration().then(r=>r.update()).then(()=>true)')
  await until('document.getElementById("update-app")?.hidden===false')
  const origin = await evaluate('performance.timeOrigin')
  await evaluate('document.getElementById("update-app").click()')
  await until(`performance.timeOrigin!==${origin} && (${ready})`)
  await until(`caches.keys().then(keys=>keys.filter(key=>key.startsWith('proverka:'+location.origin+'/')).length===1)`)
  assert.equal(await evaluate('caches.has("unrelated-cache-qa")'),true,'updates do not delete other apps caches')
  assert.equal(exceptions.length,0,JSON.stringify(exceptions))
  console.log(JSON.stringify({success:true,githubRequests,checks:['changed GitHub text analysed by the browser worker','fresh GitHub checks','installable manifest and PNG icons','service worker completes offline caching','offline uses local Markdown','offline reload and both books','reconnection checks GitHub','update prompt activates and reloads a complete new cache','old app cache removed without deleting unrelated caches','no browser exceptions']},null,2))
} finally {
  socket?.close(); chrome?.kill('SIGTERM'); server?.kill('SIGTERM')
  for (const request of pending.values()) clearTimeout(request.timer)
  await pause(300); await rm(temporary,{recursive:true,force:true}).catch(()=>{})
}

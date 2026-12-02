interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }
export function initializePwa(): void {
  const status = document.getElementById('offline-status')!, install = document.getElementById('install-app') as HTMLButtonElement, update = document.getElementById('update-app') as HTMLButtonElement
  let prompt: InstallEvent | null = null, reload = false
  window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); prompt = event as InstallEvent; install.hidden = false })
  install.addEventListener('click', async () => { if (!prompt) return; await prompt.prompt(); await prompt.userChoice; prompt = null; install.hidden = true })
  window.addEventListener('appinstalled', () => { install.hidden = true })
  if (!('serviceWorker' in navigator) || !window.isSecureContext) { status.textContent = 'Offline installation requires HTTPS or localhost.'; return }
  status.textContent = 'Preparing offline access…'
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (reload) location.reload() })
  void navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then((registration) => {
    const showUpdate = () => { if (registration.waiting && navigator.serviceWorker.controller) update.hidden = false }
    showUpdate()
    registration.addEventListener('updatefound', () => {
      const installing = registration.installing
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed') showUpdate()
        if (installing.state === 'redundant' && !registration.active) status.textContent = 'Offline setup is unavailable. Reconnect and reload to try again.'
      })
    })
    update.addEventListener('click', () => { if (registration.waiting) { reload = true; registration.waiting.postMessage({ type: 'SKIP_WAITING' }) } })
    window.addEventListener('online', () => { void registration.update().catch(() => {}) })
    return navigator.serviceWorker.ready
  }).then(() => { status.textContent = 'Available offline'; status.dataset.ready = 'true' }).catch(() => { status.textContent = 'Offline setup is unavailable. The reader still works online.' })
}

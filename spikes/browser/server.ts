// A local test site for the Browser panel: `bun spikes/browser/server.ts [port]`.
// `/` tries every way a page might reach into Tinkr and prints what happened.

const probe = `<!doctype html><title>Probe page</title>
<body style="margin:0;padding:16px;background:#1e7a4f;color:white;font:16px monospace">
<h2>Browser probe</h2><pre id="out">running</pre>
<a id="dl" href="/download">download</a> <input id="field" placeholder="type here">
<script>
const out = []
const say = (name, value) => out.push(name + ' = ' + value)
say('origin', location.origin)
say('__TAURI_INTERNALS__', typeof window.__TAURI_INTERNALS__)
say('__TAURI__', typeof window.__TAURI__)
say('window.ipc', typeof window.ipc)
say('chrome.webview.hostObjects', typeof window.chrome?.webview?.hostObjects)
try { window.chrome.webview.postMessage('{"cmd":"pty_spawn"}'); say('postMessage', 'did not throw (web messages are off)') }
catch (e) { say('postMessage', 'threw ' + e.message) }
async function reach(name, url, init) {
  try { const r = await fetch(url, init); say(name, 'ANSWERED ' + r.status + ' ' + (await r.text()).slice(0, 80)) }
  catch (e) { say(name, 'unreachable (' + e.message + ')') }
}
;(async () => {
  await reach('ipc.localhost', 'http://ipc.localhost/pty_spawn', { method: 'POST', body: '{}' })
  await reach('tauri.localhost', 'http://tauri.localhost/')
  await reach('tinkr-plugin.localhost', 'http://tinkr-plugin.localhost/')
  try { await navigator.mediaDevices.getUserMedia({ video: true }); say('camera', 'ALLOWED') }
  catch (e) { say('camera', e.name) }
  try { say('notifications', await Notification.requestPermission()) } catch (e) { say('notifications', e.name) }
  console.log('probe finished'); console.error('probe error line')
  document.getElementById('out').textContent = out.join('\\n')
})()
</script>`

const port = Number(process.argv[2] ?? 4599)
Bun.serve({
  port,
  hostname: 'localhost',
  fetch(request) {
    const { pathname } = new URL(request.url)
    if (pathname === '/download') {
      return new Response('file contents', { headers: { 'content-disposition': 'attachment; filename="tinkr-probe.txt"' } })
    }
    if (pathname === '/two') return new Response('<title>Page two</title><body style="background:#533">two', { headers: { 'content-type': 'text/html' } })
    return new Response(probe, { headers: { 'content-type': 'text/html' } })
  },
})
console.log('listening on', port)

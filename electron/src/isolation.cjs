// Cross-origin isolation for the app's own page. With these two headers the page may use
// SharedArrayBuffer, which is what lets the speech model (WebAssembly) run on several threads.
// `credentialless` rather than `require-corp`: pictures and fonts from other origins (a plugin's
// `tinkr-plugin://` files, a web picture in a reply) still load, just without cookies, where
// `require-corp` would block each one that doesn't send its own permission header.
// vite.config.ts sets the same two for the development server; keep them in step.
const ISOLATION_HEADERS = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }

/** The same response with the isolation headers on it. */
function isolated(response) {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(ISOLATION_HEADERS)) headers.set(name, value)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

module.exports = { ISOLATION_HEADERS, isolated }

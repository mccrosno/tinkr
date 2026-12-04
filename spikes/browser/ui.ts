// Runs an expression in the second copy with the stores at hand. Usage: bun ui.ts "<body>"
const { connect } = await import('../../e2e/cdp.ts')
const cdp = await connect(9333)
const out = await cdp.evaluate(`(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const store = (id) => window.__tinkr.pinia._s.get(id)
  const browser = store('browser'), layout = store('layout'), plugins = store('plugins')
  const view = () => document.querySelector('[data-tk-part="browser.view"]')?.getBoundingClientRect().toJSON()
  ${process.argv[2]}
})()`)
console.log(JSON.stringify(out, null, 1))
process.exit(0)

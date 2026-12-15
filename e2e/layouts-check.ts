// Push a few made-up replies with layout containers into the running dev copy, then screenshot.
// Usage: bun e2e/layouts-check.ts <out.png> [port]
import { connect, sleep } from './cdp'

const [out, port] = [process.argv[2] ?? 'layouts.png', Number(process.argv[3] ?? 9333)]
const cdp = await connect(port)

const reply = [
  'Here is the first layout, text beside a card:',
  '',
  ':::beside right',
  'Disk use is climbing slowly. The cache folder is the biggest part,',
  'and clearing it would free about a third.',
  '',
  'Nothing urgent, but worth a look this week.',
  '',
  '```stats',
  'Disk | 71% | 71 | of 500 GB',
  'Cache | 24 GB | 40',
  '```',
  ':::',
  '',
  'Now two columns:',
  '',
  ':::columns 2',
  '**Pros**',
  '',
  '- fast',
  '- simple',
  '',
  '---',
  '**Cons**',
  '',
  '- new syntax',
  '- more code',
  ':::',
  '',
  'And a row of cards:',
  '',
  ':::row',
  '```stats',
  'A | 1 | 10',
  '```',
  '```stats',
  'B | 2 | 20',
  '```',
  '```stats',
  'C | 3 | 30',
  '```',
  ':::',
].join('\n')

await cdp.evaluate(`(() => {
  const chat = window.__tinkr.pinia._s.get('chat')
  chat.messages.push(
    { id: 990011, role: 'user', text: 'Show me layouts' },
    { id: 990012, role: 'assistant', text: ${JSON.stringify(reply)} },
  )
})()`)
await sleep(1200)
const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
await Bun.write(out, Buffer.from(shot.result.data, 'base64'))
console.log('wrote', out)
cdp.close()
process.exit(0)

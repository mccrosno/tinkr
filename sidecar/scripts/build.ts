// Compiles the sidecar to a single executable: sidecar/dist/tinkr-sidecar[.exe]
// (electron/scripts/dist.ts copies it next to the app; `dist/` is not committed).

import { join } from 'node:path'

const ext = process.platform === 'win32' ? '.exe' : ''
const out = join(import.meta.dir, '..', 'dist', `tinkr-sidecar${ext}`)

await Bun.$`bun build ${join(import.meta.dir, '..', 'src', 'main.ts')} --compile --minify --outfile ${out}`
console.log('built', out)

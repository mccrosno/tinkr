// Writes mockups/icons.html: every built-in file and folder icon, from the real data, in the
// text color (as shipped) and in its brand color, at 16px and 32px.
//   bun scripts/iconSheet.ts

import { artSvg, ICON_ART, svgUrl, type ArtId, type IconArt } from '../src/workspace/fileIconArt'

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

function used(art: IconArt) {
  const parts = [...(art.ext?.split(' ').map((e) => `.${e}`) ?? []), ...(art.names?.split(' ') ?? []), ...(art.folders?.split(' ').map((f) => `${f}/`) ?? [])]
  if (art.match) parts.push('by name')
  return parts.length > 6 ? `${parts.slice(0, 6).join(' ')} +${parts.length - 6}` : parts.join(' ')
}

const cell = (id: ArtId) => {
  const art: IconArt = ICON_ART[id]
  const img = (color: string, size: number) => `<img src="${svgUrl(artSvg(id, color))}" width="${size}" height="${size}" alt="">`
  return `<div class="cell"><div class="icons">${img('#c9ccd3', 16)}${img('#c9ccd3', 32)}<i></i>${img(art.color, 16)}${img(art.color, 32)}</div><b>${escape(art.label)}</b><span>${escape(used(art))}</span></div>`
}

const ids = Object.keys(ICON_ART) as ArtId[]
const folders = ids.filter((id) => id.startsWith('folder'))
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Tinkr file icons</title>
<style>
body{margin:0;width:560px;background:#1c1d22;color:#e6e7eb;font:12px/1.4 system-ui,'Segoe UI',sans-serif}
h1{font-size:14px;margin:0;padding:10px 8px 4px}p{margin:0;padding:0 8px 8px;color:#8d929c}
main{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;padding:0 8px 10px}
.cell{min-width:0;padding:8px;border:1px solid #30333b;border-radius:8px;background:#15161a}
.icons{display:flex;align-items:center;gap:6px;height:34px}.icons i{width:1px;align-self:stretch;background:#30333b}
b{display:block;margin-top:5px;font-size:11.5px}span{display:block;color:#8d929c;font-size:10.5px;overflow-wrap:anywhere}
</style></head><body>
<h1>${ids.length} icons</h1>
<p>Left: as shipped (the theme's text color). Right: brand color. Each at 16px and 32px.</p>
<h1>${folders.length} folders</h1>
<main>${folders.map(cell).join('\n')}</main>
<h1>${ids.length - folders.length} files</h1>
<main>${ids.filter((id) => !id.startsWith('folder')).map(cell).join('\n')}</main>
<script>const fit=()=>document.body.style.zoom=Math.min(1,document.documentElement.clientWidth/560);addEventListener('resize',fit);fit()</script>
</body></html>
`
await Bun.write(new URL('../mockups/icons.html', import.meta.url), html)
console.log(`mockups/icons.html: ${ids.length} icons`)

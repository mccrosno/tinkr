// Map tiles for the `map` reply card: a port of src-tauri/src/map_tiles.rs. The webview can't load tiles itself (tile servers refuse
// requests with no referrer), so Tinkr fetches them here under OpenStreetMap's tile usage policy: a User-Agent naming Tinkr and
// nothing about the user, tiles kept as long as the server says (or 7 days), a couple of requests at once, and never this
// computer or the local network. Deliberately not a general fetch: it takes an address with {z}, {x} and {y}, and gives back only a
// PNG, JPEG or WebP picture of limited size.
const dns = require('node:dns')
const fs = require('node:fs')
const https = require('node:https')
const net = require('node:net')
const path = require('node:path')

const MAX_TILE_BYTES = 1024 * 1024
const MAX_ADDRESS = 500
const MAX_ZOOM = 19
const MAX_REDIRECTS = 3
const AT_ONCE = 2 // OpenStreetMap asks for no more than two connections at a time
const PER_MINUTE = 300 // a guard against something asking far more than a person looking at maps would
const WEEK = 7 * 24 * 60 * 60
const MAX_KEEP = 30 * 24 * 60 * 60 // longest a tile is kept, whatever the server says
const MAX_CACHED = 4000
const MARK = 'TKTILE1'
const PRIVATE_MESSAGE = "map tiles can't load from this computer or the local network"

/** The first byte sent to the page. */
const Kind = { Png: 0, Jpeg: 1, Webp: 2 }
const kindFromType = (type) => ({ 'image/png': Kind.Png, 'image/jpeg': Kind.Jpeg, 'image/jpg': Kind.Jpeg, 'image/webp': Kind.Webp })[String(type ?? '').split(';')[0].trim().toLowerCase()] ?? null
/** What the bytes themselves say, so a page called a picture can't pass as one. */
function sniff(b) {
  if (b.length >= 8 && Buffer.from(b.subarray(0, 8)).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'))) return Kind.Png
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return Kind.Jpeg
  if (b.length > 12 && Buffer.from(b.subarray(0, 4)).toString('latin1') === 'RIFF' && Buffer.from(b.subarray(8, 12)).toString('latin1') === 'WEBP') return Kind.Webp
  return null
}

// ---- which addresses are public
function parseIPv6(text) {
  let s = text.split('%')[0]
  let tail = []
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (dotted) {
    const o = dotted[1].split('.').map(Number)
    if (o.length !== 4 || o.some((n) => n > 255)) return null
    tail = [(o[0] << 8) | o[1], (o[2] << 8) | o[3]]
    s = s.slice(0, -dotted[1].length) + '0:0'
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const side = (h) => (h === '' ? [] : h.split(':').map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN)))
  const [a, b] = [side(halves[0]), halves.length === 2 ? side(halves[1]) : []]
  if ([...a, ...b].some(Number.isNaN)) return null
  const fill = 8 - a.length - b.length
  if ((halves.length === 2 && fill < 1) || (halves.length === 1 && fill !== 0)) return null
  const segs = [...a, ...Array(halves.length === 2 ? fill : 0).fill(0), ...b]
  if (dotted) { segs[6] = tail[0]; segs[7] = tail[1] }
  return segs.length === 8 ? segs : null
}

function isPublicV4(o) {
  const [a, b, c] = o
  return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) || (a === 192 && b === 88 && c === 99) || (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224)
}
function isPublicV6(s) {
  const v4 = (hi, lo) => isPublicV4([hi >> 8, hi & 255, lo >> 8, lo & 255])
  if (s.slice(0, 5).every((x) => x === 0) && s[5] === 0xffff) return v4(s[6], s[7]) // IPv4-mapped
  if (s[0] === 0x64 && s[1] === 0xff9b && s.slice(2, 6).every((x) => x === 0)) return v4(s[6], s[7]) // NAT64
  if (s[0] === 0x2002) return v4(s[1], s[2]) // 6to4
  return !(s.slice(0, 6).every((x) => x === 0) || (s[0] & 0xfe00) === 0xfc00 || (s[0] & 0xffc0) === 0xfe80 || (s[0] & 0xffc0) === 0xfec0 ||
    (s[0] & 0xff00) === 0xff00 || (s[0] === 0x2001 && s[1] === 0x0db8) || (s[0] === 0x2001 && s[1] === 0))
}
/** May Tinkr connect to this address? Only to the public internet. Anything that isn't an address counts as not public. */
function isPublicIp(ip) {
  if (net.isIPv4(ip)) return isPublicV4(ip.split('.').map(Number))
  const segs = net.isIPv6(ip) || ip.includes(':') ? parseIPv6(ip) : null
  return segs ? isPublicV6(segs) : false
}

/** Names that only mean something on this computer or the local network. */
function isLocalName(host) {
  const h = host.replace(/\.+$/, '').toLowerCase()
  return h === 'localhost' || !h.includes('.') || ['.localhost', '.local', '.internal', '.lan', '.home', '.home.arpa', '.corp', '.intranet'].some((e) => h.endsWith(e))
}

/** Is this a place tiles may come from: https on the usual port, no sign-in, a site on the public internet as far as can be told before looking the name up. */
function checkUrl(url) {
  if (url.protocol !== 'https:') throw 'map tiles load only over https'
  if (url.username || url.password) throw "a tile address can't hold a user name or password"
  if (url.port && url.port !== '443') throw "a tile address can't name a port"
  // The URL parser has already turned spellings like "2130706433" or "0x7f.1" into 127.0.0.1.
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const isIp = net.isIP(host) || host.includes(':')
  if (!(isIp ? isPublicIp(host) : host !== '' && !isLocalName(host))) throw PRIVATE_MESSAGE
}

/** The address of one tile: the template with {z}, {x} and {y} filled in, once each. Throws a message (a string). */
function tileUrl(template, z, x, y) {
  if (typeof template !== 'string' || template.length > MAX_ADDRESS) throw 'the tile address is too long'
  for (const part of ['{z}', '{x}', '{y}']) if (template.split(part).length - 1 !== 1) throw `the tile address needs ${part} exactly once`
  if (![z, x, y].every((n) => Number.isInteger(n) && n >= 0)) throw `there is no tile ${z}/${x}/${y}`
  const filled = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
  if (/[{}]/.test(filled) || /[\s\u0000-\u001f\u007f-\u009f]/.test(filled)) throw 'the tile address can only hold {z}, {x} and {y}'
  if (z > MAX_ZOOM || x >= 2 ** z || y >= 2 ** z) throw `there is no tile ${z}/${x}/${y}`
  let url
  try { url = new URL(filled) } catch { throw "the tile address isn't a web address" }
  checkUrl(url)
  return url
}

// ---- how long a tile may be kept
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Seconds since 1970 from an HTTP date ("Sun, 06 Nov 1994 08:49:37 GMT"), or null. */
function httpDate(text) {
  const parts = String(text).trim().split(/\s+/)
  if (parts.length !== 6 || parts[5] !== 'GMT') return null
  const [, day, mon, year, time] = parts
  const month = MONTHS.indexOf(mon)
  const hms = time.split(':')
  if (month < 0 || hms.length !== 3 || ![day, year, ...hms].every((p) => /^\d+$/.test(p))) return null
  const [d, y, h, m, s] = [Number(day), Number(year), ...hms.map(Number)]
  if (d < 1 || d > 31 || y < 1970 || h > 23 || m > 59 || s > 60) return null
  return Date.UTC(y, month, d, h, m, s) / 1000
}
const unixNow = () => Math.floor(Date.now() / 1000)
/** How long a tile may be kept, from the response's headers. null means not at all. */
function keepFor(cacheControl, expires, date) {
  if (cacheControl) {
    const parts = cacheControl.split(',').map((p) => p.trim().toLowerCase())
    if (parts.includes('no-store') || parts.includes('no-cache')) return null
    for (const p of parts) {
      if (!p.startsWith('max-age=')) continue
      const age = Number(p.slice(8).replace(/^"|"$/g, '').trim())
      if (Number.isInteger(age) && age >= 0) return age > 0 ? Math.min(age, MAX_KEEP) : null
    }
  }
  const until = expires ? httpDate(expires) : null
  if (until !== null) {
    const now = (date ? httpDate(date) : null) ?? unixNow() // against the server's own clock when it gives one
    return until > now ? Math.min(until - now, MAX_KEEP) : null
  }
  return WEEK
}

// ---- the cache: one file a tile, named by a hash of its address, with a short header (marker, expiry, kind, address)
/** FNV-1a: the same name for the same address in every build. */
function fileName(url) {
  let h = 0xcbf29ce484222325n
  for (const b of Buffer.from(url)) h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn
  return h.toString(16).padStart(16, '0') + '.tile'
}
const encodeCached = (url, expires, kind, body) => Buffer.concat([Buffer.from(`${MARK}\n${expires}\n${kind}\n${url}\n`), Buffer.from(body)])
/** The tile kept for `url`, if it's there and still fresh at `now`. */
function decodeCached(bytes, url, now) {
  let rest = Buffer.from(bytes)
  const lines = []
  for (let i = 0; i < 4; i++) {
    const end = rest.indexOf(10)
    if (end < 0) return null
    lines.push(rest.subarray(0, end).toString('utf8'))
    rest = rest.subarray(end + 1)
  }
  const expires = Number(lines[1]), kind = Number(lines[2])
  if (!/^\d+$/.test(lines[1]) || ![0, 1, 2].includes(kind)) return null
  return lines[0] === MARK && lines[3] === url && expires > now && sniff(rest) === kind ? { kind, body: rest } : null
}

// ---- the network: only the addresses checked are connected to
/** A `lookup` for https.request: any private address among a name's refuses the lot, and the connection goes to exactly those returned. */
function publicOnlyLookup(resolve = (host) => dns.promises.lookup(host, { all: true })) {
  return (hostname, options, callback) => {
    if (typeof options === 'function') { callback = options; options = {} }
    resolve(hostname).then((found) => {
      if (!found.length || found.some((a) => !isPublicIp(a.address))) return callback(Object.assign(new Error(PRIVATE_MESSAGE), { code: 'EPRIVATE' }))
      if (options && options.all) callback(null, found)
      else callback(null, found[0].address, found[0].family)
    }, callback)
  }
}

/** Redirects are followed only to the same site, over https, up to MAX_REDIRECTS times. `previous` are the addresses already visited. */
function checkRedirect(previous, next) {
  if (previous.length > MAX_REDIRECTS) throw 'the tile server redirected too many times'
  if (next.hostname !== previous[0].hostname) throw 'the tile server redirected to another site'
  checkUrl(next)
}

function getOnce(url, { lookup }) {
  return new Promise((resolve, reject) => {
    const site = url.hostname
    const req = https.request(url, {
      method: 'GET', lookup, agent: false, timeout: 10000, // 10 s to connect; `agent: false` and no proxy: a proxy would look the name up itself, past the check
      headers: { 'user-agent': `Tinkr/${process.env.TINKR_VERSION ?? '3'} (desktop app; map card)`, accept: 'image/png,image/jpeg,image/webp' }, // no referrer
    }, (res) => resolve({ res, site }))
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
    req.on('error', reject)
    req.end()
  })
}

async function download(start, deps = {}) {
  const lookup = deps.lookup ?? publicOnlyLookup()
  const site = start.hostname
  const failed = (e) => (e && (e.code === 'ETIMEDOUT' || e.name === 'AbortError') ? `${site} took too long to answer` : `couldn't reach ${site}: ${e && e.message ? e.message : e}`)
  const deadline = Date.now() + 15000
  let url = start
  const visited = [start]
  try {
    for (;;) {
      const { res } = await getOnce(url, { lookup })
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume()
        let next
        try { next = new URL(res.headers.location, url) } catch { throw `${site} sent a bad redirect` }
        visited.push(next)
        checkRedirect(visited.slice(0, -1), next)
        url = next
        continue
      }
      if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); throw `${site} answered ${res.statusCode}` }
      const kind = kindFromType(res.headers['content-type'])
      if (kind === null) { res.resume(); throw `${site} didn't send a picture` }
      if (Number(res.headers['content-length']) > MAX_TILE_BYTES) { res.resume(); throw `${site} sent a tile larger than 1 MB` }
      const keep = keepFor(res.headers['cache-control'], res.headers.expires, res.headers.date)
      const chunks = []
      let size = 0
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { res.destroy(); reject(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })) }, Math.max(1, deadline - Date.now()))
        res.on('data', (c) => { size += c.length; if (size > MAX_TILE_BYTES) { res.destroy(); clearTimeout(timer); reject(`${site} sent a tile larger than 1 MB`) } else chunks.push(c) })
        res.on('end', () => { clearTimeout(timer); resolve() })
        res.on('error', (e) => { clearTimeout(timer); reject(e) })
      })
      const body = Buffer.concat(chunks)
      if (sniff(body) !== kind) throw `${site} didn't send a picture`
      return { kind, body, keep }
    }
  } catch (e) { throw typeof e === 'string' ? e : failed(e) }
}

function createMapTiles({ cacheDir, download: fetchTile = download }) {
  let active = 0
  const waiting = []
  const recent = []
  let writes = 0
  const turn = () => new Promise((resolve) => { if (active < AT_ONCE) { active++; resolve() } else waiting.push(resolve) })
  const release = () => { const next = waiting.shift(); if (next) next(); else active-- }
  const countRequest = () => {
    const now = Date.now()
    while (recent.length && now - recent[0] > 60000) recent.shift()
    if (recent.length >= PER_MINUTE) throw 'too many map tiles asked for in the last minute; try again shortly'
    recent.push(now)
  }
  const readCached = (key) => {
    const file = path.join(cacheDir, fileName(key))
    let found = null
    try { found = decodeCached(fs.readFileSync(file), key, unixNow()) } catch { return null }
    if (!found) { try { fs.rmSync(file) } catch { /* gone already */ } }
    return found
  }
  const prune = () => {
    let names
    try { names = fs.readdirSync(cacheDir) } catch { return }
    if (names.length <= MAX_CACHED) return
    const files = names.map((n) => { try { return { n, t: fs.statSync(path.join(cacheDir, n)).mtimeMs } } catch { return null } }).filter(Boolean).sort((a, b) => a.t - b.t)
    for (const f of files.slice(0, files.length - Math.floor((MAX_CACHED * 3) / 4))) try { fs.rmSync(path.join(cacheDir, f.n)) } catch { /* gone already */ }
  }
  const writeCached = (key, kind, body, keep) => {
    try { fs.mkdirSync(cacheDir, { recursive: true }) } catch { return }
    const file = path.join(cacheDir, fileName(key))
    const part = file.replace(/\.tile$/, '.part') // written beside it and renamed, so a half-written tile is never read
    try { fs.writeFileSync(part, encodeCached(key, unixNow() + keep, kind, body)); fs.renameSync(part, file) } catch { return }
    if (++writes % 100 === 1) prune()
  }
  const reply = (kind, body) => Buffer.concat([Buffer.from([kind]), Buffer.from(body)])
  /** `map_tile`: one tile, its kind as one byte (0 PNG, 1 JPEG, 2 WebP), then the picture. */
  return async function mapTile({ address, z, x, y }) {
    const url = tileUrl(address, z, x, y)
    const key = url.href
    let hit = readCached(key)
    if (hit) return reply(hit.kind, hit.body)
    await turn()
    try {
      hit = readCached(key) // another card may have fetched it while this one waited
      if (hit) return reply(hit.kind, hit.body)
      countRequest()
      const { kind, body, keep } = await fetchTile(url)
      if (keep !== null) writeCached(key, kind, body, keep)
      return reply(kind, body)
    } finally { release() }
  }
}

module.exports = { Kind, kindFromType, sniff, isPublicIp, isLocalName, checkUrl, tileUrl, httpDate, keepFor, fileName, encodeCached, decodeCached, publicOnlyLookup, checkRedirect, createMapTiles, MAX_KEEP, WEEK }

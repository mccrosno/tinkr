// A picture of a rectangle of the page that is not on screen: a panel the page has put outside the window
// for the picture (src/app/screenshot.ts). `webContents.capturePage` only gives what the window shows, so
// this asks Chromium's own screenshot command, which can paint beyond the viewport.

/** @typedef {{ x: number, y: number, width: number, height: number, scale: number }} Rect */

/** The most pixels one side of the picture may have, so a wrong size can't ask for gigabytes. */
const MAX_SIDE = 4096

/**
 * Checks a rectangle from the page: finite numbers, a positive size, and a sane scale.
 * @param {Rect} r
 * @returns {Rect}
 */
function checkedRect(r) {
  const ok = (/** @type {unknown} */ n) => typeof n === 'number' && Number.isFinite(n)
  if (!r || !ok(r.x) || !ok(r.y) || !ok(r.width) || !ok(r.height) || !ok(r.scale)) throw 'The rectangle needs numbers for x, y, width, height and scale.'
  if (r.width <= 0 || r.height <= 0) throw 'The rectangle needs a width and height above 0.'
  if (r.scale <= 0 || r.scale > 4) throw 'The scale must be above 0 and at most 4.'
  if (r.width * r.scale > MAX_SIDE || r.height * r.scale > MAX_SIDE) throw `The picture can't be more than ${MAX_SIDE} pixels on a side.`
  return r
}

/**
 * A PNG of `rect` (CSS pixels, from the page's top-left corner), painted even where it is outside the viewport.
 * The window itself must be showing: a minimized window isn't painted, so there would be nothing to take.
 * The debugger is attached only for the call, and left alone if something else (DevTools) already holds it.
 * @param {Pick<import('electron').WebContents, 'debugger'>} wc
 * @param {Rect} rect
 * @returns {Promise<Buffer>}
 */
async function captureRect(wc, rect) {
  const { x, y, width, height, scale } = checkedRect(rect)
  const dbg = wc.debugger
  const attachedHere = !dbg.isAttached()
  if (attachedHere) {
    try {
      dbg.attach('1.3')
    } catch (e) {
      throw `Couldn't start the capture: ${e instanceof Error ? e.message : String(e)}`
    }
  }
  try {
    const shot = /** @type {{ data?: string }} */ (
      await dbg.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x, y, width, height, scale } })
    )
    if (!shot?.data) throw "The page didn't give a picture."
    return Buffer.from(shot.data, 'base64')
  } finally {
    if (attachedHere && dbg.isAttached()) dbg.detach()
  }
}

module.exports = { captureRect, checkedRect, MAX_SIDE }

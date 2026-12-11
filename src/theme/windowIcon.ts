// The window's icon (taskbar, Alt+Tab): the theme's own picture, or the mark in the
// theme's colors. It's drawn on a canvas at Windows' two icon sizes and handed to Rust
// (window_icon.rs). Icons Windows reads from files (shortcuts, the .exe) can't change
// and keep Tinkr's own.

import { invoke } from '@tauri-apps/api/core'
import { fitIcon } from './icon'
import { MARK_INSET, MARK_LETTER, MARK_LETTER_COLOR, MARK_PANES, MARK_PANE_COLOR, MARK_RADIUS, MARK_SCALE, MARK_SIZE, MARK_TILE_COLOR } from './mark'

interface MarkColors {
  tile: string
  letter: string
  pane: string
}

/** The theme's colors as values a canvas understands (it can't read `var(...)`). */
function readColors(): MarkColors {
  const probe = document.createElement('span')
  document.body.append(probe)
  const read = (value: string) => {
    probe.style.color = value
    return getComputedStyle(probe).color
  }
  const colors = { tile: read(MARK_TILE_COLOR), letter: read(MARK_LETTER_COLOR), pane: read(MARK_PANE_COLOR) }
  probe.remove()
  return colors
}

/** The mark as `size` x `size` RGBA bytes. */
function draw(size: number, colors: MarkColors): number[] {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.scale(size / MARK_SIZE, size / MARK_SIZE)
  ctx.fillStyle = colors.tile
  ctx.beginPath()
  ctx.roundRect(0, 0, MARK_SIZE, MARK_SIZE, MARK_RADIUS)
  ctx.fill()
  ctx.translate(MARK_INSET, MARK_INSET)
  ctx.scale(MARK_SCALE, MARK_SCALE)
  ctx.fillStyle = colors.pane
  for (const pane of MARK_PANES) ctx.fill(new Path2D(pane))
  ctx.fillStyle = colors.letter
  ctx.fill(new Path2D(MARK_LETTER))
  return Array.from(ctx.getImageData(0, 0, size, size).data)
}

/** A theme's picture as `size` x `size` RGBA bytes. */
function drawPicture(size: number, picture: HTMLImageElement, pixelated: boolean): number[] {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const at = fitIcon(picture.naturalWidth, picture.naturalHeight, size, pixelated)
  // Pixel art bigger than the icon still has to be smoothed down, or rows drop out.
  ctx.imageSmoothingEnabled = !pixelated || at.width < picture.naturalWidth
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, at.x, at.y, at.width, at.height)
  return Array.from(ctx.getImageData(0, 0, size, size).data)
}

let last = ''

/**
 * Redraw the window's icon if it would look different. Call after applying a theme, with
 * the theme's picture once it's loaded (icon.ts), or null for the mark.
 */
export async function updateWindowIcon(picture: HTMLImageElement | null = null, pixelated = false) {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return
  const colors = picture ? null : readColors()
  const scale = window.devicePixelRatio || 1
  const key = JSON.stringify([picture ? [picture.src, pixelated] : colors, scale])
  if (key === last) return
  last = key
  const pixels = (side: number) => (picture ? drawPicture(Math.round(side * scale), picture, pixelated) : draw(Math.round(side * scale), colors!))
  try {
    await invoke('set_window_icon', { small: pixels(16), big: pixels(32) })
  } catch (error) {
    last = ''
    console.warn('Could not set the window icon:', error)
  }
}

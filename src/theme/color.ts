// Reading design tokens as values, for things that can't use `var(...)`: the terminal
// and plugins' canvases.

export function cssVar(name: string, el?: HTMLElement) {
  // An element that isn't in the page has no computed style.
  return getComputedStyle(el?.isConnected ? el : document.documentElement).getPropertyValue(name).trim()
}

let pixel: CanvasRenderingContext2D | null = null

/**
 * A token's color as rgba(), whatever CSS syntax it's written in: paint one pixel with
 * it and read the pixel back (works for color-mix() in every engine).
 */
export function cssColor(name: string, el?: HTMLElement) {
  const value = cssVar(name, el)
  pixel ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!pixel || !value) return value
  pixel.clearRect(0, 0, 1, 1)
  pixel.fillStyle = '#000'
  pixel.fillStyle = value // an invalid color leaves the black in place
  pixel.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data
  return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`
}

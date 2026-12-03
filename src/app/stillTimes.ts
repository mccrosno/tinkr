/** When to keep a still: `count` moments spread from the start to the end, in milliseconds. */
export function stillTimes(length: number, count: number): number[] {
  // The last one is the final frame, which is kept anyway.
  return Array.from({ length: Math.max(0, count - 1) }, (_, i) => (length * i) / (count - 1))
}

import { describe, expect, test } from 'bun:test'
import { acceptsWithoutReview } from '../src/app/autoAccept'

describe('acceptsWithoutReview', () => {
  test('"never" keeps every change for review, whatever the mode', () => {
    for (const mode of ['default', 'auto', 'bypass', 'plan', null]) expect(acceptsWithoutReview('never', mode)).toBe(false)
  })
  test('"always" keeps none', () => {
    for (const mode of ['default', 'auto', 'bypass', 'plan', null]) expect(acceptsWithoutReview('always', mode)).toBe(true)
  })
  test('"auto" is only where the user has said not to be asked: Auto and Bypass', () => {
    expect(acceptsWithoutReview('auto', 'auto')).toBe(true)
    expect(acceptsWithoutReview('auto', 'bypass')).toBe(true)
    for (const mode of ['default', 'plan', null]) expect(acceptsWithoutReview('auto', mode)).toBe(false)
  })
})

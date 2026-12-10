import { describe, expect, test } from 'bun:test'
import { costInTranscript, TurnUsage } from '../src/turnUsage'

const result = (total: number, input = 10, output = 5) =>
  ({ type: 'result', total_cost_usd: total, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 } }) as any

describe('turn usage', () => {
  test("adds up a turn's rounds, and takes the cost the chat started with off the running total", () => {
    const used = new TurnUsage()
    used.startFrom(1)
    used.take({ type: 'assistant', message: { usage: { input_tokens: 999 } } } as any)
    used.take(result(1.25))
    used.take(result(1.5, 3, 2))
    expect(used.report()).toEqual({ turnCostUsd: 0.5, tokens: { input: 13, output: 7, cacheRead: 200, cacheWrite: 40 } })
  })

  test('a total that was not carried on is the cost of the turn', () => {
    const used = new TurnUsage()
    used.startFrom(2)
    used.take(result(0.25))
    expect(used.report().turnCostUsd).toBe(0.25)
  })

  test('says nothing without a result, and no tokens for a result that counted none', () => {
    expect(new TurnUsage().report()).toEqual({})
    const used = new TurnUsage()
    used.take({ type: 'result', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 } } as any)
    expect(used.report()).toEqual({ turnCostUsd: 0 })
  })

  test('reads the last saved total of a transcript', () => {
    const line = (total: number) => `{"type":"cost-state","sessionId":"s","totalCostUSD":${total}}`
    expect(costInTranscript(`${line(0.5)}\n{"type":"user"}\n${line(0.75)}\n{"type":"mode"}\n`)).toBe(0.75)
    expect(costInTranscript(line(0.5))).toBe(0.5)
    expect(costInTranscript('{"type":"user","text":"cost-state"}\n')).toBe(0)
    expect(costInTranscript('{"type":"cost-state","totalCo')).toBe(0)
  })
})

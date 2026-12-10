import { describe, expect, test } from 'bun:test'
import { parseFence } from '../shared/data/query'
import { BUILT_IN_BLOCKS } from '../src/chat/blocks/builtins'
import { parseCalc } from '../src/chat/blocks/calc'
import { CARD_HELP, cardHelp } from '../src/chat/blocks/cardHelp'
import { parseDashboard, sectionSource } from '../src/chat/blocks/dashboard'
import { CHART_OPTIONS } from '../src/chat/blocks/dataChart'
import { parseFlow } from '../src/chat/blocks/flowModel'
import { registerBlock } from '../src/chat/blocks/registry'
import { STATS_OPTIONS } from '../src/chat/blocks/statsData'

describe('card_help', () => {
  test('every built-in card with a format has help', () => {
    for (const { name } of BUILT_IN_BLOCKS.filter((b) => b.name !== 'math' && b.name !== 'next')) expect(Object.keys(CARD_HELP)).toContain(name)
  })

  test("the dashboard's example reads", () => {
    const example = CARD_HELP.dashboard!.split('\n\n')[0]!.split('\n').slice(1).join('\n')
    const dash = parseDashboard(example)
    expect(dash.sections.map((s) => s.name)).toEqual(['stats', 'chart', 'table'])
    for (const section of dash.sections) expect(parseFence(sectionSource(dash, section), [...CHART_OPTIONS, ...STATS_OPTIONS]).query.from).toBe('data/outages.csv')
  })

  test('the calc and flow forms it describes read', () => {
    expect(() => parseCalc('slider n "People" 1 10 2 step 1\nselect p "Plan" Basic=10 | *Pro=20\ntoggle y "Yearly" off\nout t "Total" = if(y, n * p * 10, n * p) "$"\nchart "Cost" t over n')).not.toThrow()
    expect(() => parseFlow('direction: right\nstart: A\ndecision: B\nA -> B\nB ->|yes| C\ngroup: Two | B | C')).not.toThrow()
  })

  test("a plugin's help is shown as its own words, and an unknown name is an error", () => {
    const added = registerBlock('maps', false, { name: 'atlas', help: 'Give "place:".', render() {} })
    expect(cardHelp().text).toContain('Added by plugins: atlas.')
    expect(cardHelp('atlas').text).toContain('Written by the plugin maps')
    expect(cardHelp('atlas').text).toContain('Give "place:".')
    added.dispose()
    expect(cardHelp('atlas').isError).toBe(true)
    expect(cardHelp('toString').isError).toBe(true)
  })
})

import { expect, test } from 'bun:test'
import { cardsIn } from '../src/app/exportCards'
import { blockState } from '../src/chat/blocks/state'
import { replyMarkdown } from '../src/chat/markdown'

const reply = [
  'Here:',
  '```table Sales',
  'from: sales.csv',
  'totals: total',
  '```',
  '```checklist',
  '[ ] one',
  '```',
  '```chart',
  'from: db:ops',
  'query: select 1',
  '```',
].join('\n')

test("an export gets a file card's data and what the user changed, and runs no database", async () => {
  blockState('checklist', '[ ] one').set([true])
  const read = async () => new TextEncoder().encode('region,total\nnorth,3\n')
  const cards = await cardsIn(replyMarkdown, reply, () => true, '/folder', read)
  expect(cards).toEqual([
    { name: 'table', title: 'Sales', state: null, csv: expect.stringContaining('north,3') },
    { name: 'checklist', title: '', state: [true], csv: null },
  ])
})

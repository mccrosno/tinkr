import { expect, test } from 'bun:test'
import { toolReadsOutside } from '../sidecar/src/outsideContent'
import { QUERY_DATA_TOOL } from '../sidecar/src/pluginTools'
import { decide, describeTool } from '../sidecar/src/tools'
import { queryDataTool } from '../src/app/queryDataTool'

const file = (text: string) => async () => new TextEncoder().encode(text)

test('answers with columns, counts and the rows', async () => {
  const report = await queryDataTool('from: a.csv\ntype: bar\ngroup: k\nvalue: sum(n) as total', '/p', file('k,n\n"x,y",1\nb,2\nb,3'))
  expect(report).toEqual({ text: 'a.csv: 3 rows. Result: 2 rows.\nColumns: k (text), total (number)\n\nk,total\nb,5\n"x,y",1', isError: false })
})

test('says when rows are left out, and reports mistakes', async () => {
  const many = await queryDataTool('from: a.csv', '/p', file(`n\n${'1\n'.repeat(80)}`))
  expect(many.text).toContain('only the first 50 rows')
  expect(await queryDataTool('from: a.csv', null)).toMatchObject({ isError: true })
  expect((await queryDataTool('from: a.csv\nwhere: nn > 1', '/p', file('n\n1'))).text).toContain('no column `nn`')
})

test('it only looks: never asked, allowed while planning, and quiet only inside the project', () => {
  expect(decide(QUERY_DATA_TOOL, { query: 'from: a.csv' }, '/p', '/plugins', true)).toEqual({ kind: 'allow' })
  expect(describeTool(QUERY_DATA_TOOL, { query: 'from: data/a.csv\nlimit: 1' })).toBe('data/a.csv')
  const here = process.cwd()
  expect(toolReadsOutside(QUERY_DATA_TOOL, { query: 'from: data/a.csv' }, here)).toBe(false)
  expect(toolReadsOutside(QUERY_DATA_TOOL, { query: 'rows:\na\n1' }, here)).toBe(false)
  expect(toolReadsOutside(QUERY_DATA_TOOL, { query: 'from: ../../a.csv' }, here)).toBe(true)
})

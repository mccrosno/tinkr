import { describe, expect, test } from 'bun:test'
import { calcChart, compileCalc, parseCalc, showResult, startValues, sweep, type SliderInput } from '../src/chat/blocks/calc'

/** The value of one formula with a slider `a` at 3. */
function value(formula: string) {
  const calc = parseCalc(`slider a "A" 0 10 3\nout "y" = ${formula}`)
  return compileCalc(calc)(startValues(calc))[0]!.value
}

const SLA = `select plan "Plan" Basic=100 | *Business=400
slider mins "Minutes down" 0 150 60 step 30
toggle holidays "Include holidays"
out down "Counted minutes" = mins * if(holidays, 1.5, 1)
out credit "Credit owed" = if(down > 30, plan * down / 300, 0) "$"
out "Uptime" = 100 - down / 43200 * 100 " %"
chart "Credit by minutes down" credit over mins`

describe('calc', () => {
  test('the format from before still reads the same', () => {
    const calc = parseCalc('slider p "Chance (%)" 1 100 17\nslider n "Tries" 1 30 4\nout "Hit" = 100 * (1 - (1 - p/100)^n) "%"')
    expect(calc.inputs[0]).toEqual({ kind: 'slider', id: 'p', label: 'Chance (%)', min: 1, max: 100, start: 17, step: 1 })
    expect(calc.outputs[0]).toMatchObject({ label: 'Hit', unit: '%' })
    expect(compileCalc(calc)(startValues(calc))[0]!.value).toBeCloseTo(52.54, 2)
    // Slider positions saved before are still used.
    expect(startValues(calc, { p: 50, n: 99 })).toEqual({ p: 50, n: 4 })
  })

  test('selects, toggles and outputs that use earlier outputs', () => {
    const calc = parseCalc(SLA)
    const work = compileCalc(calc)
    expect(startValues(calc)).toEqual({ plan: 'Business', mins: 60, holidays: false })
    expect(work(startValues(calc)).map((r) => r.value).slice(0, 2)).toEqual([60, 80])
    expect(work({ plan: 'Basic', mins: 60, holidays: true }).map((r) => r.value).slice(0, 2)).toEqual([90, 30])
    expect(startValues(calc, { plan: 'Gone', holidays: true, mins: 'x' })).toEqual({ plan: 'Business', mins: 60, holidays: true })
  })

  test('a select of words, and a unit that is not part of the formula', () => {
    const calc = parseCalc('select size "Size" Small | Large\nout "Boxes" = if(size = "Large", 4, 1) " boxes"\nout "Same" = size = "Large"\nout "Said" = if(size != \'Large\', "no", "yes")')
    expect(calc.outputs.map((o) => o.unit)).toEqual([' boxes', '', ''])
    const results = compileCalc(calc)({ size: 'Large' })
    expect(results.map((r, i) => showResult(r.value, calc.outputs[i]!.unit))).toEqual(['4 boxes', 'yes', 'yes'])
  })

  test('arithmetic in the usual order, with comparisons', () => {
    expect(value('1 + 2 * a')).toBe(7)
    expect(value('-2^2')).toBe(-4)
    expect(value('2^-1')).toBe(0.5)
    expect(value('2^3^2')).toBe(512)
    expect(value('max(1, a, 2) % 2')).toBe(1)
    expect(value('a >= 3 and not a > 3')).toBe(true)
    expect(showResult(value('1/0'), '$')).toBe('–')
  })

  test('nothing else is run', () => {
    for (const f of ['alert(1)', 'constructor', 'a.b', 'toString(1)', '1;2', '(1', 'a a', '__proto__', '('.repeat(100) + '1' + ')'.repeat(100), `1${' + 1'.repeat(600)}`]) {
      expect(() => value(f)).toThrow()
    }
  })

  test('text that joins itself stays short', () => {
    const lines = Array.from({ length: 15 }, (_, i) => `out t${i + 1} "x" = concat(t${i}, t${i}, t${i}, t${i}, t${i}, t${i}, t${i}, t${i})`)
    const calc = parseCalc(`slider a "A" 0 1 0\nout t0 "x" = "abcdefgh"\n${lines.join('\n')}`)
    expect((compileCalc(calc)(startValues(calc)).at(-1)!.value as string).length).toBe(200)
  })

  test('mistakes are said', () => {
    expect(() => parseCalc('slider p "x" 5 1 2\nout "y" = p')).toThrow('maximum')
    expect(() => parseCalc('slider p "x" 0 1 0\nslider p "y" 0 1 0\nout "z" = p')).toThrow('twice')
    expect(() => parseCalc('toggle if "x"\nout "z" = 1')).toThrow('formulas use')
    expect(() => parseCalc('out "z" = 1')).toThrow('no sliders')
    expect(() => parseCalc('toggle t "T"\nout y "Y" = 1\nchart y over t')).toThrow('slider or a select')
    expect(() => parseCalc('slider a "A" 0 1 0\nout "Y" = a\nchart y over a')).toThrow('no out line')
    expect(() => compileCalc(parseCalc('slider a "A" 0 1 0\nout "Y" = later\nout later "L" = 1'))).toThrow('No input or earlier out is named `later`')
    expect(() => parseCalc(`${Array.from({ length: 13 }, (_, i) => `toggle t${i} "T"`).join('\n')}\nout "z" = 1`)).toThrow('at most 12')
  })

  test('a chart goes across a slider with the other inputs as they are', () => {
    const calc = parseCalc(SLA)
    const chart = calcChart(calc, calc.charts[0]!, startValues(calc), compileCalc(calc))
    expect(chart).toEqual({ type: 'line', labels: ['0', '30', '60', '90', '120', '150'], series: [{ name: 'Credit owed', values: [0, 0, 80, 120, 160, 200] }] })
  })

  test('a chart over a select has a bar for each option, and gaps for no number', () => {
    const calc = parseCalc('select d "Divide by" 0 | Two=2\nout r "Result" = 10 / if(d = "0", 0, d)\nchart r over d')
    expect(calcChart(calc, calc.charts[0]!, startValues(calc), compileCalc(calc))).toMatchObject({ type: 'bar', labels: ['0', 'Two'], series: [{ values: [null, 5] }] })
  })

  test('a long slider is plotted at a limited number of places, ends included', () => {
    const slider: SliderInput = { kind: 'slider', id: 'a', label: 'A', min: 0, max: 100_000, start: 0, step: 1 }
    const places = sweep(slider)
    expect(places).toHaveLength(25)
    expect([places[0]!.value, places.at(-1)!.value]).toEqual([0, 100_000])
    expect(sweep({ ...slider, max: 1, step: 0.1 }).map((p) => p.label).slice(0, 4)).toEqual(['0', '0.1', '0.2', '0.3'])
  })
})

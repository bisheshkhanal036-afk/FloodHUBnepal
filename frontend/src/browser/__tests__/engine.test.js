import { describe, expect, it } from 'vitest'
import { breaksToRules } from '../../lib/classification'
import {
  checkRules, classTable, combine, decodeTable, equalBreaks, histogram, polygonMask, quantileBreaks,
} from '../engine'

const linear = { dtype: 'uint8', kind: 'linear', scale: 1, offset: 0, nodata: 255 }

describe('decodeTable', () => {
  it('undoes both packings and marks nodata', () => {
    expect(decodeTable({ ...linear, scale: 0.5, offset: -1 })[4]).toBe(1)
    const sqrt = decodeTable({ ...linear, kind: 'sqrt', scale: 2 })
    expect(sqrt[20]).toBe(100)
    expect(sqrt[255]).toBeNaN()
  })
})

describe('quantileBreaks', () => {
  it('matches numpy.percentile, ignoring nodata', () => {
    // np.percentile([1,2,3,4,10,20], [20,40,60,80]) -> [2, 3, 4, 10]
    const codes = Uint8Array.from([20, 255, 1, 10, 2, 4, 3])
    expect(quantileBreaks(codes, decodeTable(linear))).toEqual([2, 3, 4, 10])
  })
  it('interpolates between values', () => {
    // np.percentile([0, 10], [20,40,60,80]) -> [2, 4, 6, 8]
    const breaks = quantileBreaks(Uint8Array.from([0, 10]), decodeTable(linear))
    breaks.forEach((b, i) => expect(b).toBeCloseTo([2, 4, 6, 8][i], 10))
  })
  it('uses only cells inside the area, and returns null if there are none', () => {
    const codes = Uint8Array.from([5, 5, 200])
    expect(quantileBreaks(codes, decodeTable(linear), Uint8Array.from([1, 1, 0]))).toEqual([5, 5, 5, 5])
    expect(quantileBreaks(codes, decodeTable(linear), new Uint8Array(3))).toBeNull()
  })
})

describe('classTable', () => {
  it('includes the lower bound and excludes the upper one, like the backend', () => {
    const classes = classTable(decodeTable(linear), breaksToRules([10, 20, 30, 40], 'descending'))
    expect([classes[9], classes[10], classes[39], classes[40], classes[255]]).toEqual([5, 4, 2, 1, 0])
  })
  it('accepts gaps between categories, but refuses a cell that falls in one', () => {
    const rules = [{ min: 10, max: 10, min_inclusive: true, max_inclusive: true, risk_class: 1 }]
    const classes = classTable(decodeTable(linear), rules)
    const map = (codes, inside) => combine([{ codes: Uint8Array.from(codes), classes, weight: 1 }], inside)
    expect([...map([10, 255]).hazard]).toEqual([1, 0])
    expect(() => map([10, 20])).toThrow(/no class covers/)
    expect([...map([10, 20], Uint8Array.from([1, 0])).hazard]).toEqual([1, 0])
  })
})

describe('polygonMask', () => {
  const grid = { origin: [0, 100], resolution: 10, width: 10, height: 10 }
  const ring = (a, b) => [[a, a], [b, a], [b, b], [a, b], [a, a]]
  it('keeps cells whose centre is inside and respects holes', () => {
    const mask = polygonMask({ type: 'Polygon', coordinates: [ring(20, 80), ring(40, 60)] }, grid)
    expect(mask.reduce((a, b) => a + b)).toBe(36 - 4)
    expect(mask[5 * 10 + 5]).toBe(0)
    expect(mask[2 * 10 + 2]).toBe(1)
  })
  it('handles several parts and shapes that leave the grid', () => {
    const coordinates = [[ring(-50, 10)], [ring(90, 500)]]
    const mask = polygonMask({ type: 'MultiPolygon', coordinates }, grid)
    expect(mask.reduce((a, b) => a + b)).toBe(2)
    expect([mask[90], mask[9]]).toEqual([1, 1])
  })
})

describe('combine', () => {
  const classes = Uint8Array.from([0, 1, 2, 3, 4, 5])
  const layer = (codes, weight) => ({ codes: Uint8Array.from(codes), classes, weight })
  it('gives the weighted 0-1 score and leaves out cells missing any layer', () => {
    const { score, hazard } = combine([layer([5, 1, 5, 0], 0.75), layer([5, 1, 1, 5], 0.25)])
    expect([...score.slice(0, 3)]).toEqual([1, 0, 0.75])
    expect(score[3]).toBeNaN()
    expect([...hazard]).toEqual([5, 1, 4, 0])
  })
  it('rounds exact halves to the even class, as numpy does', () => {
    expect([...combine([layer([1, 2, 3, 4], 0.5), layer([2, 3, 4, 5], 0.5)]).hazard]).toEqual([2, 2, 4, 4])
  })
  it('refuses weights that do not add up to 1', () => {
    expect(() => combine([layer([1], 0.5)])).toThrow(/add up to 1/)
  })
})

it('equalBreaks splits the range evenly', () => {
  expect(equalBreaks(histogram(Uint8Array.from([10, 0, 255, 3]), decodeTable(linear)))).toEqual([2, 4, 6, 8])
})

describe('checkRules', () => {
  const rule = (min, max, extra) => ({ min, max, risk_class: 1, ...extra })
  const exact = { max_inclusive: true }
  it('accepts classes that meet, and separate codes', () => {
    expect(() => checkRules([rule(5, null), rule(null, 5)])).not.toThrow()
    expect(() => checkRules([rule(10, 10, exact), rule(50, 50, exact)])).not.toThrow()
  })
  it('refuses gaps, overlaps and an empty list', () => {
    expect(() => checkRules([rule(null, 5), rule(6, null)])).toThrow(/No class covers/)
    expect(() => checkRules([rule(null, 7), rule(6, null)])).toThrow(/overlap/)
    expect(() => checkRules([rule(null, 5, exact), rule(5, null)])).toThrow(/overlap/)
    expect(() => checkRules([])).toThrow(/empty/)
  })
})

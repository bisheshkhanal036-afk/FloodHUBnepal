import { describe, expect, it } from 'vitest'
import { jenksBreaks } from '../jenks'

describe('jenksBreaks', () => {
  it('gives the same breaks as jenkspy', () => {
    // jenkspy.jenks_breaks([1,1,2,3,3,3,10,11,12,30,31,55,56,58,90,91], 5) -> [1, 3, 12, 31, 58, 91]
    const values = [1, 2, 3, 10, 11, 12, 30, 31, 55, 56, 58, 90, 91]
    const counts = [2, 1, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
    expect(jenksBreaks({ values, counts })).toEqual([3, 12, 31, 58])
  })
  it('finds the lowest spread, checked against every possible split', () => {
    let seed = 7
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const spread = (cells) => {
      const n = cells.reduce((a, [, c]) => a + c, 0)
      const mean = cells.reduce((a, [v, c]) => a + v * c, 0) / n
      return cells.reduce((a, [v, c]) => a + c * (v - mean) ** 2, 0)
    }
    for (let round = 0; round < 20; round++) {
      let value = 0
      const cells = Array.from({ length: 10 }, () => [(value += 1 + Math.floor(random() * 20)), 1 + Math.floor(random() * 9)])
      let least = Infinity
      for (let a = 1; a < 7; a++) for (let b = a + 1; b < 8; b++) for (let c = b + 1; c < 9; c++) for (let d = c + 1; d < 10; d++) {
        least = Math.min(least, [[0, a], [a, b], [b, c], [c, d], [d, 10]].reduce((s, [i, j]) => s + spread(cells.slice(i, j)), 0))
      }
      const breaks = jenksBreaks({ values: cells.map(([v]) => v), counts: cells.map(([, c]) => c) })
      const edges = [-Infinity, ...breaks, Infinity]
      const found = [0, 1, 2, 3, 4].reduce((s, k) => s + spread(cells.filter(([v]) => v > edges[k] && v <= edges[k + 1])), 0)
      expect(found).toBeCloseTo(least, 8)
    }
  })
})

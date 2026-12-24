import { describe, expect, it } from 'vitest'
import { CANONICAL_CLUSTERS } from '../../config/criteria'
import { computeHierarchy, priorityVector } from '../ahp'

const items = ['a', 'b', 'c']
const good = [[1, 3, 5], [1 / 3, 1, 3], [1 / 5, 1 / 3, 1]]
const inconsistent = [[1, 9, 1 / 5], [1 / 9, 1, 5], [5, 1 / 5, 1]]
const equal = { items: CANONICAL_CLUSTERS, matrix: CANONICAL_CLUSTERS.map(() => [1, 1, 1, 1, 1]) }

describe('priorityVector', () => {
  it('matches the backend', () => {
    const result = priorityVector({ matrix: good, items })
    const weights = [0.6369855717447568, 0.2582849943744952, 0.10472943388074796]
    weights.forEach((w, i) => expect(result.eigenvector_weights[i]).toBeCloseTo(w, 12))
    expect(result.lambda_max).toBeCloseTo(3.0385110905581727, 12)
    expect(result.consistency_ratio).toBeCloseTo(0.03319921599842474, 12)
    expect(result).toMatchObject({ consistent: true, random_index: 0.58, worst_pairs: [] })
  })
  it('points at the judgments behind an inconsistent matrix', () => {
    const result = priorityVector({ matrix: inconsistent, items })
    expect(result.consistency_ratio).toBeCloseTo(3.6608759774673243, 10)
    expect(result.consistent).toBe(false)
    expect(result.worst_pairs).toHaveLength(3)
  })
  it('accepts one and two items', () => {
    expect(priorityVector({ matrix: [[1]], items: ['a'] })).toMatchObject({ eigenvector_weights: [1], consistency_ratio: 0 })
    expect(priorityVector({ matrix: [[1, 4], [0.25, 1]], items: ['a', 'b'] }).eigenvector_weights[0]).toBeCloseTo(0.8, 12)
  })
  it.each([
    ['not reciprocal', [[1, 3, 5], [1, 1, 3], [1 / 5, 1 / 3, 1]], /not reciprocal/],
    ['zero', [[1, 0, 5], [1, 1, 3], [1 / 5, 1 / 3, 1]], /not positive/],
    ['wrong diagonal', [[2, 3, 5], [1 / 3, 1, 3], [1 / 5, 1 / 3, 1]], /diagonal/],
    ['wrong size', [[1, 3], [1 / 3, 1]], /one row and one column/],
  ])('refuses a matrix that is %s', (_, matrix, message) => {
    expect(() => priorityVector({ matrix, items })).toThrow(message)
  })
})

describe('computeHierarchy', () => {
  it('multiplies cluster and criterion weights, and reports clusters left out', () => {
    const result = computeHierarchy({
      cluster_comparison: equal, within_cluster_comparisons: { Exposure: { items: ['x', 'y'], matrix: [[1, 4], [0.25, 1]] } },
    })
    expect(result.final_weights.x).toBeCloseTo(0.16, 12)
    expect(result.complete).toBe(false)
    expect(result.missing_clusters).toEqual(CANONICAL_CLUSTERS.filter((c) => c !== 'Exposure'))
  })
  it('rejects inconsistent judgments the way the page expects', () => {
    let error
    try {
      computeHierarchy({ cluster_comparison: equal, within_cluster_comparisons: { Exposure: { items, matrix: inconsistent } } })
    } catch (e) { error = e }
    expect(error).toMatchObject({ status: 422, code: 'ahp_consistency_check_failed' })
    expect(error.failures).toMatchObject([{ matrix: 'Exposure', threshold: 0.1, items }])
  })
  it('refuses unknown clusters', () => {
    const within = { Nonsense: { items: ['x'], matrix: [[1]] } }
    expect(() => computeHierarchy({ cluster_comparison: equal, within_cluster_comparisons: within })).toThrow(/Nonsense/)
    expect(() => computeHierarchy({ cluster_comparison: { items, matrix: good }, within_cluster_comparisons: {} })).toThrow(/canonical/)
  })
})

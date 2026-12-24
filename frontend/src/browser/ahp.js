// The weighting calculation, done in the visitor's browser. Mirrors backend/app/ahp.
import { ApiError } from '../api/apiError'
import { CANONICAL_CLUSTERS } from '../config/criteria'

const MAX_RATIO = 0.1
// Saaty's Random Index by matrix size; see backend/app/ahp/constants.py for sources.
const RANDOM_INDEX = [
  null, 0, 0, 0.58, 0.9, 1.12, 1.24, 1.32, 1.41, 1.45, 1.49, 1.51, 1.48, 1.56, 1.57, 1.59,
]

const invalid = (message) => new ApiError(message, { status: 422, code: 'ahp_validation_error' })
const isClose = (a, b, tolerance) => Math.abs(a - b) <= tolerance * Math.max(Math.abs(a), Math.abs(b))
const total = (values) => values.reduce((a, b) => a + b, 0)

function validateMatrix(matrix, items) {
  const n = items?.length
  if (!n || !Array.isArray(matrix) || matrix.length !== n || matrix.some((row) => row.length !== n)) {
    throw invalid(`The matrix must have one row and one column for each of: ${items?.join(', ')}`)
  }
  if (new Set(items).size !== n) throw invalid(`items must be unique; got ${items.join(', ')}`)
  if (n >= RANDOM_INDEX.length) throw invalid(`At most ${RANDOM_INDEX.length - 1} items can be compared, not ${n}`)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (!(matrix[i][j] > 0 && matrix[i][j] < Infinity)) {
        throw invalid(`matrix[${items[i]}][${items[j]}] = ${matrix[i][j]} is not positive; all pairwise comparison values must be > 0`)
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (!isClose(matrix[i][i], 1, 1e-6)) {
      throw invalid(`matrix[${items[i]}][${items[i]}] = ${matrix[i][i]}, diagonal entries must be 1`)
    }
    for (let j = i + 1; j < n; j++) {
      if (!isClose(matrix[i][j] * matrix[j][i], 1, 1e-4)) {
        throw invalid(`matrix[${items[i]}][${items[j]}]=${matrix[i][j]} and matrix[${items[j]}][${items[i]}]=${matrix[j][i]} are not reciprocal`)
      }
    }
  }
}

/** The principal eigenvector, summing to 1, and its eigenvalue. A positive matrix always converges. */
function principalEigenvector(matrix) {
  let weights = matrix.map(() => 1 / matrix.length)
  for (let step = 0; step < 100_000; step++) {
    const product = matrix.map((row) => total(row.map((a, j) => a * weights[j])))
    const lambda = total(product)
    const next = product.map((v) => v / lambda)
    const change = Math.max(...next.map((v, i) => Math.abs(v - weights[i])))
    weights = next
    if (change < 1e-15) break
  }
  return { weights, lambda: total(matrix.map((row) => total(row.map((a, j) => a * weights[j])))) }
}

/** The three judgments that fit the other ones least (Saaty, 2003). */
function worstPairs(matrix, weights, items) {
  const pairs = []
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const epsilon = matrix[i][j] * (weights[j] / weights[i])
      pairs.push({ item_i: items[i], item_j: items[j], judgment: matrix[i][j], epsilon })
    }
  }
  const deviation = ({ epsilon }) => Math.abs(Math.log(epsilon))
  return pairs.sort((a, b) => deviation(b) - deviation(a)).slice(0, 3)
}

export function priorityVector({ matrix, items }) {
  validateMatrix(matrix, items)
  const n = items.length
  const { weights, lambda } = principalEigenvector(matrix)
  const columns = matrix.map((_, j) => total(matrix.map((row) => row[j])))
  const ci = n > 1 ? (lambda - n) / (n - 1) : 0
  const ri = RANDOM_INDEX[n]
  const cr = ri ? ci / ri : 0
  const consistent = cr < MAX_RATIO
  return {
    items: [...items],
    matrix,
    eigenvector_weights: weights,
    approximate_weights: matrix.map((row) => total(row.map((a, j) => a / columns[j])) / n),
    lambda_max: lambda,
    consistency_index: ci,
    random_index: ri,
    consistency_ratio: cr,
    consistent,
    worst_pairs: consistent ? [] : worstPairs(matrix, weights, items),
  }
}

/** POST /api/ahp/compute. */
export function computeHierarchy({ cluster_comparison: clusters, within_cluster_comparisons: within }) {
  const known = CANONICAL_CLUSTERS.join(', ')
  if ([...clusters.items].sort().join() !== [...CANONICAL_CLUSTERS].sort().join()) {
    throw invalid(`cluster_comparison.items must be exactly the 5 canonical clusters ${known}; got ${clusters.items.join(', ')}`)
  }
  for (const name of Object.keys(within)) {
    if (!CANONICAL_CLUSTERS.includes(name)) {
      throw invalid(`within_cluster_comparisons key ${name} is not one of the 5 canonical clusters ${known}`)
    }
  }
  const clusterResult = priorityVector(clusters)
  const withinResults = Object.fromEntries(Object.entries(within).map(([name, m]) => [name, priorityVector(m)]))

  const failures = [['cluster_comparison', clusterResult], ...Object.entries(withinResults)]
    .filter(([, result]) => !result.consistent)
    .map(([matrix, { items, consistency_ratio, worst_pairs }]) => ({
      matrix, items, consistency_ratio, threshold: MAX_RATIO, worst_pairs,
    }))
  if (failures.length) {
    const summary = failures.map((f) => `${f.matrix}: CR=${f.consistency_ratio.toFixed(4)} (threshold 0.10)`).join('; ')
    throw new ApiError(`Inconsistent pairwise comparison matrix/matrices: ${summary}`, {
      status: 422, code: 'ahp_consistency_check_failed', failures,
    })
  }

  const finalWeights = {}
  for (const [name, { items, eigenvector_weights: weights }] of Object.entries(withinResults)) {
    const share = clusterResult.eigenvector_weights[clusterResult.items.indexOf(name)]
    items.forEach((id, i) => { finalWeights[id] = share * weights[i] })
  }
  const missing = CANONICAL_CLUSTERS.filter((name) => !(name in withinResults))
  return {
    cluster_comparison: clusterResult,
    within_cluster_comparisons: withinResults,
    final_weights: finalWeights,
    complete: missing.length === 0,
    missing_clusters: missing,
  }
}

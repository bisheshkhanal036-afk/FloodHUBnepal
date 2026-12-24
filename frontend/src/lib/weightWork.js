import { isDefaultMatrix } from './ahpMatrix'

function hasAhpWork(ahpMatrices) {
  return !isDefaultMatrix(ahpMatrices.cluster.matrix) || Object.values(ahpMatrices.withinCluster).some((m) => !isDefaultMatrix(m.matrix))
}

function hasManualWork(manualWeights) {
  const values = Object.values(manualWeights)
  if (values.length < 2) return false
  return values.some((v) => v !== values[0])
}

/** What switching to equal weights would throw away, in words; null when nothing would be lost. */
export function weightWork({ weightMode, ahpMatrices, manualWeights }) {
  if (weightMode === 'ahp' && hasAhpWork(ahpMatrices)) return 'AHP pairwise comparisons'
  if (weightMode === 'manual' && hasManualWork(manualWeights)) return 'typed weights'
  return null
}

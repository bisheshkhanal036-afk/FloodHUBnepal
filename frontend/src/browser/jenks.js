// Jenks natural breaks (Fisher's exact method) on a histogram.
//
// The backend runs jenkspy on 10,000 sampled cells. A packed layer has few distinct
// values, so here every cell counts. As in jenkspy, a break is the highest value of
// the class below it.

/** `values` lowest first, with `counts` cells each. Needs more distinct values than classes. */
export function jenksBreaks({ values, counts }, classes = 5) {
  const n = values.length
  const middle = values[n >> 1] // sums stay accurate when values are measured from here
  const weight = new Float64Array(n + 1)
  const sum = new Float64Array(n + 1)
  const squares = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    const v = values[i] - middle
    weight[i + 1] = weight[i] + counts[i]
    sum[i + 1] = sum[i] + counts[i] * v
    squares[i + 1] = squares[i] + counts[i] * v * v
  }
  // Squared deviation from their mean of the values from..to-1.
  const spread = (from, to) => {
    const s = sum[to] - sum[from]
    return squares[to] - squares[from] - (s * s) / (weight[to] - weight[from])
  }

  // best[j]: lowest total spread of the first j values in the classes so far.
  let best = Float64Array.from({ length: n + 1 }, (_, j) => (j ? spread(0, j) : 0))
  const starts = []
  for (let k = 2; k <= classes; k++) {
    const next = new Float64Array(n + 1)
    const start = new Int32Array(n + 1)
    // The best start of the last class never moves down as j grows, so halving works.
    const solve = (low, high, from, to) => {
      if (low > high) return
      const j = (low + high) >> 1
      let least = Infinity
      for (let i = Math.max(from, k - 1); i <= Math.min(to, j - 1); i++) {
        const total = best[i] + spread(i, j)
        if (total < least) [least, start[j]] = [total, i]
      }
      next[j] = least
      solve(low, j - 1, from, start[j])
      solve(j + 1, high, start[j], to)
    }
    solve(k, n, k - 1, n - 1)
    starts.push(start)
    best = next
  }

  const breaks = []
  for (let k = classes - 2, end = n; k >= 0; k--) {
    end = starts[k][end]
    breaks.unshift(values[end - 1])
  }
  return breaks
}

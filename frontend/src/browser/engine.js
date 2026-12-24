// The map calculation, done in the visitor's browser (experimental).
//
// Mirrors backend/app/overlay: breaks.py (Jenks is in jenks.js), data/reclassify.py,
// compute.py (weighted sum) and hazard_classes.py. Layers arrive as packed codes
// written by backend/scripts/export_browser_layers.py. With so few possible codes,
// every rule is worked out once per code and then looked up for each cell.

import { ApiError } from '../api/apiError'

const N_CLASSES = 5
const UNCOVERED = 255 // a value no rule covers; only a problem if a cell really has it

/** The real value behind every code of a packed layer. The nodata code becomes NaN. */
export function decodeTable({ dtype, kind, scale, offset, nodata }) {
  const table = new Float64Array(dtype === 'uint16' ? 65536 : 256)
  for (let code = 0; code < table.length; code++) {
    table[code] = kind === 'sqrt' ? (code / scale) ** 2 : offset + scale * code
  }
  table[nodata] = NaN
  return table
}

/** The distinct values of a layer, lowest first, and how many cells have each. */
export function histogram(codes, table, inside) {
  const perCode = new Uint32Array(table.length)
  for (let i = 0; i < codes.length; i++) if (!inside || inside[i]) perCode[codes[i]]++
  const values = []
  const counts = []
  let total = 0
  for (let code = 0; code < table.length; code++) {
    if (!perCode[code] || Number.isNaN(table[code])) continue
    values.push(table[code])
    counts.push(perCode[code])
    total += perCode[code]
  }
  return { values, counts, total }
}

/** Four breaks that split the range into five equal widths. */
export function equalBreaks({ values }) {
  const [low, high] = [values[0], values[values.length - 1]]
  return [1, 2, 3, 4].map((k) => low + (k * (high - low)) / N_CLASSES)
}

/** Four breaks that split the cells into five equal groups, as numpy.percentile does. */
export function quantiles({ values, counts, total }) {
  const valueAt = (rank) => {
    let i = 0
    for (let end = counts[0]; end <= rank; end += counts[i]) i++
    return values[i]
  }
  return [1, 2, 3, 4].map((k) => {
    const position = (k / N_CLASSES) * (total - 1)
    const low = Math.floor(position)
    const a = valueAt(low)
    const b = valueAt(Math.min(low + 1, total - 1))
    return a + (b - a) * (position - low)
  })
}

export function quantileBreaks(codes, table, inside) {
  const h = histogram(codes, table, inside)
  return h.total ? quantiles(h) : null
}

const bounds = (rule) => ({
  low: rule.min ?? -Infinity, high: rule.max ?? Infinity,
  lowIn: rule.min_inclusive ?? true, highIn: rule.max_inclusive ?? false,
})

/** Refuses rules that overlap or leave gaps, as reclassify.py does. Single codes may have gaps. */
export function checkRules(rules) {
  const fail = (message) => { throw new ApiError(message, { status: 422, code: 'overlay_data_error' }) }
  if (!rules?.length) fail('reclassification_rules is empty')
  const sorted = rules.map(bounds).sort((a, b) => a.low - b.low || 0)
  const categorical = sorted.some(({ low, high }) => low === high)
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1], sorted[i]]
    if (a.high > b.low || (a.high === b.low && a.highIn && b.lowIn)) fail(`Two classes overlap at ${b.low}`)
    if (!categorical && a.high < b.low) fail(`No class covers the values from ${a.high} to ${b.low}`)
  }
}

/** Risk class (1-5) for every code, 0 for nodata, or UNCOVERED. Rules have the backend's shape. */
export function classTable(table, rules) {
  const limits = rules.map(bounds)
  return Uint8Array.from(table, (value) => {
    if (Number.isNaN(value)) return 0
    const i = limits.findIndex(({ low, high, lowIn, highIn }) =>
      (lowIn ? value >= low : value > low) && (highIn ? value <= high : value < high))
    return i < 0 ? UNCOVERED : rules[i].risk_class
  })
}

/** Cells whose centre is inside a Polygon or MultiPolygon given in the grid's own coordinates. */
export function polygonMask(geometry, { origin: [ox, oy], resolution, width, height }) {
  const inside = new Uint8Array(width * height)
  const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]
  // Per row, where each boundary line crosses the row's centre.
  const crossings = Array.from({ length: height }, () => [])
  for (const ring of polygons.flat()) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x1, y1] = ring[i]
      const [x2, y2] = ring[i + 1]
      if (y1 === y2) continue
      const first = Math.max(0, Math.ceil((oy - Math.max(y1, y2)) / resolution - 0.5))
      const last = Math.min(height - 1, Math.floor((oy - Math.min(y1, y2)) / resolution - 0.5))
      for (let row = first; row <= last; row++) {
        const y = oy - (row + 0.5) * resolution
        if (y >= Math.min(y1, y2) && y < Math.max(y1, y2)) {
          crossings[row].push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1))
        }
      }
    }
  }
  crossings.forEach((xs, row) => {
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil((xs[i] - ox) / resolution - 0.5))
      const to = Math.min(width - 1, Math.floor((xs[i + 1] - ox) / resolution - 0.5))
      for (let col = from; col <= to; col++) inside[row * width + col] = 1
    }
  })
  return inside
}

// numpy.round sends exact halves to the even number; Math.round always goes up.
function roundHalfEven(value) {
  const floor = Math.floor(value)
  const rest = value - floor
  if (rest !== 0.5) return Math.round(value)
  return floor % 2 === 0 ? floor : floor + 1
}

/**
 * Weighted sum of the layers. Each layer is { codes, classes, weight }.
 * Returns the 0-1 score (NaN where any layer has no data or outside `inside`)
 * and the susceptibility class 1-5 (0 for no data).
 */
export function combine(layers, inside) {
  const total = layers.reduce((sum, { weight }) => sum + weight, 0)
  if (!(Math.abs(total - 1) <= 1e-6)) {
    throw new ApiError(`Weights must add up to 1, not ${total}`, { status: 422, code: 'overlay_validation_error' })
  }
  const size = layers[0].codes.length
  if (layers.some(({ codes }) => codes.length !== size)) throw new Error('Layers must be on the same grid')
  const score = new Float32Array(size)
  const hazard = new Uint8Array(size)
  for (let i = 0; i < size; i++) {
    score[i] = NaN
    if (inside && !inside[i]) continue
    let sum = 0
    let missing = false
    for (const { codes, classes, weight } of layers) {
      const c = classes[codes[i]]
      if (c === UNCOVERED) {
        throw new ApiError('A layer has a value that no class covers', { status: 422, code: 'overlay_data_error' })
      }
      if (c === 0) missing = true
      sum += weight * c
    }
    if (missing) continue
    score[i] = (sum - 1) / 4
    hazard[i] = Math.min(5, Math.max(1, roundHalfEven(score[i] * 4 + 1)))
  }
  return { score, hazard }
}

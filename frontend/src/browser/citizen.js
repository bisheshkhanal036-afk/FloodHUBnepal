// Citizen Mode's answer for one point, worked out in the visitor's browser.
//
// Mirrors backend/app/citizen: profile.py, service.py, context.py and models.py. All
// wording is in resources/citizen_text.json, copied from models.py and never edited here.
import proj4 from 'proj4'
import '../lib/proj' // defines EPSG:32645
import { roundHalfEven } from './analysis'
import { classTable, combine, decodeTable, quantileBreaks } from './engine'
import TEXT from './resources/citizen_text.json'
import WATERWAYS from './resources/ktm_waterways.json'

const toUtm = proj4('EPSG:4326', 'EPSG:32645')

export const PILOT_BBOX = [85.22, 27.6, 85.52, 27.82]

// How well this map matches recorded floods, measured on 23 December 2026 with the finished
// 30 m layers: each flooded cell counted once, ties averaged. 95% range about 0.68 to 0.82.
export const VALIDATION = {
  auc: 0.752,
  auc_holdout: null, // no independent test exists
  n_flood_points: 127,
  n_flood_cells: 43,
  inventory_years: '2011-2026',
}
const VALIDATION_TEXT = {
  en: {
    inventory_source: 'BIPAD / NDRRMA incident records, Government of Nepal',
    note: 'These records fall in only 43 map cells, and each cell is counted once. ' +
      "The map's settings were chosen using the same records, so this shows how well the map fits " +
      'past floods, not how well it would do on new ones.',
  },
  ne: {
    inventory_source: 'BIPAD / NDRRMA का घटना अभिलेख, नेपाल सरकार',
    note: 'यी अभिलेख नक्साका 43 वटा कोठामा मात्र पर्छन् र हरेक कोठा एक पटक मात्र गनिएको छ। ' +
      'नक्साका सेटिङ यिनै अभिलेख हेरेर छानिएका हुन्। ' +
      'त्यसैले यो अंकले नक्सा विगतका बाढीसँग कति मिल्छ भन्ने मात्र देखाउँछ, नयाँ बाढीमा कति मिल्छ भन्ने देखाउँदैन।',
  },
}

// Weights (%) from Chaudhary et al. (2024), except hand: that study does not use it, so it takes
// the study's weight for distance from rivers, by the team's own choice. See profile.py.
const CRITERIA = {
  hand: { weight: 8, ascending: false, unit: 'm', raises: 'hand_low', lowers: 'hand_high' },
  dem_elevation: { weight: 22, ascending: false, unit: 'm', raises: 'elevation_low', lowers: 'elevation_high' },
  dem_slope: { weight: 16, ascending: false, unit: '°', raises: 'slope_flat', lowers: 'slope_steep' },
  twi: { weight: 10, ascending: true, unit: '', raises: 'twi_high', lowers: 'twi_low' },
  drainage_density: { weight: 4, ascending: true, unit: 'km/km²', raises: 'drainage_high', lowers: 'drainage_low' },
}
export const CITIZEN_CRITERIA = Object.keys(CRITERIA)
const WEIGHT_TOTAL = CITIZEN_CRITERIA.reduce((total, id) => total + CRITERIA[id].weight, 0)
const weightOf = (id) => CRITERIA[id].weight / WEIGHT_TOTAL

const RISK_LEVEL = { 1: 'low', 2: 'low', 3: 'moderate', 4: 'high', 5: 'high' }
const MAX_RIVER_DISTANCE_M = 3000
const EARTH_RADIUS_M = 6371000

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, name) => values[name])
const radians = (degrees) => (degrees * Math.PI) / 180

function distanceM(lon1, lat1, lon2, lat2) {
  const a = Math.sin(radians(lat2 - lat1) / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lon2 - lon1) / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a))
}

/**
 * The valley's map; make it once and keep it. `grid` must cover PILOT_BBOX and nothing
 * more, because the classes come from the spread of values within it. `layers` has one
 * { codes, encoding } per id in CITIZEN_CRITERIA, `encoding` being the layer's manifest entry.
 */
export function preparePilot({ grid, layers }) {
  const criteria = CITIZEN_CRITERIA.map((id) => {
    const { codes, encoding } = layers[id]
    const table = decodeTable(encoding)
    const breaks = quantileBreaks(codes, table)
    if (!breaks) throw new Error(`${id} has no data in the Kathmandu Valley.`)
    for (let i = 1; i < breaks.length; i++) if (breaks[i] <= breaks[i - 1]) breaks[i] = breaks[i - 1] + 1e-6
    const edges = [null, ...breaks, null]
    const rules = [1, 2, 3, 4, 5].map((c, i) => ({
      min: edges[i], max: edges[i + 1], risk_class: CRITERIA[id].ascending ? c : 6 - c,
    }))
    const counts = new Uint32Array(table.length)
    for (const code of codes) counts[code]++
    return { id, codes, table, counts, classes: classTable(table, rules), weight: weightOf(id) }
  })
  return { grid, criteria, ...combine(criteria) }
}

/** Share of the valley at or below this value, 0-100. */
function codePercentile({ table, counts }, value) {
  let below = 0
  let total = 0
  for (let code = 0; code < table.length; code++) {
    if (Number.isNaN(table[code])) continue
    total += counts[code]
    if (table[code] <= value) below += counts[code]
  }
  return roundHalfEven((100 * below) / total)
}

function scorePercentile(scores, value) {
  let below = 0
  let total = 0
  for (const s of scores) {
    if (Number.isNaN(s)) continue
    total++
    if (s <= value) below++
  }
  return roundHalfEven((100 * below) / total)
}

/** The criteria that moved this cell's score, strongest first. */
function reasonsAt(pilot, cell, lang) {
  const found = []
  for (const criterion of pilot.criteria) {
    const { id, codes, table, classes, weight } = criterion
    const riskClass = classes[codes[cell]]
    if (riskClass === 3) continue
    const { raises, lowers, unit } = CRITERIA[id]
    const up = riskClass > 3
    const code = up ? raises : lowers
    const value = table[codes[cell]]
    const percentile = codePercentile(criterion, value)
    // Where the value sits in the valley; never 0% or 100%, which would sound absurd or absolute.
    const higher = percentile >= 50
    const share = Math.min(higher ? percentile : 100 - percentile, 99)
    const wording = higher ? 'criterion_percentile_higher' : 'criterion_percentile_lower'
    found.push([weight * Math.abs(riskClass - 3), {
      code,
      text: fill(TEXT.reason[code][lang], { value: roundHalfEven(value, 1).toFixed(1) }),
      value: roundHalfEven(value, 1),
      unit,
      severity: up ? 'raises' : 'lowers',
      criterion_id: id,
      criterion_label: TEXT.criterion_label[id][lang],
      percentile,
      percentile_text: fill(TEXT.context[wording][lang], { pct: share, inv: share }),
      risk_class: riskClass,
      weight: roundHalfEven(weight, 4),
    }])
  }
  const lowersLast = (reason) => (reason.severity === 'raises' ? 0 : 1)
  return found.sort(([a, x], [b, y]) => b - a || lowersLast(x) - lowersLast(y)).map(([, reason]) => reason)
}

/** The closest named river, for orientation only: distance to rivers is not part of the score. */
function nearestRiver(lon, lat, lang) {
  let name = null
  let nearest = Infinity
  for (const [river, points] of WATERWAYS) {
    for (const [x, y] of points) {
      const distance = distanceM(lon, lat, x, y)
      if (distance < nearest) [name, nearest] = [river, distance]
    }
  }
  if (nearest > MAX_RIVER_DISTANCE_M) return null
  const distance = roundHalfEven(nearest / 10) * 10
  return {
    name,
    distance_m: distance,
    text: fill(TEXT.context.river_context[lang], { name, dist: distance }),
    not_a_reason_text: TEXT.context.river_not_a_reason[lang],
  }
}

export const inPilotArea = (lon, lat) =>
  lon >= PILOT_BBOX[0] && lon <= PILOT_BBOX[2] && lat >= PILOT_BBOX[1] && lat <= PILOT_BBOX[3]

/** POST /api/citizen/assess. `pilot` comes from preparePilot and is not needed outside the valley. */
export function assess({ lat, lon, lang = 'en', pilot }) {
  const answer = {
    covered: false, lat, lon, lang,
    risk_level: null, risk_level_text: null, hazard_class: null, risk_score: null, summary: null, reasons: [],
    risk_percentile: -1, percentile_text: null, flood_history: null, nearest_river: null, how_it_works: null,
    message: TEXT.not_covered[lang],
    disclaimer: TEXT.disclaimer[lang],
    experimental_notice: TEXT.experimental_notice[lang],
    validation: null, cache_key: null,
  }
  if (!inPilotArea(lon, lat)) return answer
  const { grid, score, hazard } = pilot
  const [x, y] = toUtm.forward([lon, lat])
  const col = Math.trunc((x - grid.origin[0]) / grid.resolution)
  const row = Math.trunc((grid.origin[1] - y) / grid.resolution)
  if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) return answer
  const cell = row * grid.width + col
  if (Number.isNaN(score[cell])) return answer

  const level = RISK_LEVEL[hazard[cell]]
  const percentile = scorePercentile(score, score[cell])
  return {
    ...answer,
    covered: true,
    message: null,
    risk_level: level,
    risk_level_text: TEXT.risk_level[level][lang],
    hazard_class: hazard[cell],
    risk_score: roundHalfEven(score[cell], 4),
    summary: TEXT.risk_summary[level][lang],
    reasons: reasonsAt(pilot, cell, lang),
    risk_percentile: percentile,
    percentile_text: fill(TEXT.context.percentile[lang], { pct: Math.min(percentile, 99) }),
    flood_history: null, // BIPAD's records are left out until their licence allows republishing
    nearest_river: nearestRiver(lon, lat, lang),
    how_it_works: {
      text: fill(TEXT.context.how_it_works[lang], { n: CITIZEN_CRITERIA.length }),
      criteria: CITIZEN_CRITERIA.map((id) => ({
        id, label: TEXT.criterion_label[id][lang], weight_pct: roundHalfEven(100 * weightOf(id)),
      })),
    },
    validation: { ...VALIDATION, ...VALIDATION_TEXT[lang] },
  }
}

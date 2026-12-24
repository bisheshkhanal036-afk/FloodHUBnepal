// The checks and reports that follow a computed map, done in the visitor's browser.
//
// Mirrors backend/app/overlay: success_rate.py, frequency_ratio.py, validate.py,
// meteor_comparison.py, zonal_stats.py, report.py and shelters.py, and returns what
// those endpoints return. Rasters are typed arrays, row by row from the north-west:
// score has NaN and hazard has 0 where there is no data.
import proj4 from 'proj4'
import { ApiError } from '../api/apiError'
import '../lib/proj' // defines EPSG:32645

const toUtm = proj4('EPSG:4326', 'EPSG:32645')

export const HAZARD_LABELS = { 1: 'Very Low', 2: 'Low', 3: 'Moderate', 4: 'High', 5: 'Very High' }
const CLASSES = [1, 2, 3, 4, 5]
const HIGH_RISK = [4, 5]

const METEOR_FLOOD_TYPE = 'FD'
const METEOR_RETURN_PERIOD = '1in100'

export const SHELTER_MIN_AREA_M2 = 250
const SHELTER_TOP_N = 20

const invalid = (message, code = 'overlay_validation_error') => new ApiError(message, { status: 422, code })
const sortedUnique = (items) => [...new Set(items)].sort()
const sum = (items) => items.reduce((a, b) => a + b, 0)

/** Python's round(): exact halves go to the even digit, unlike Math.round and toFixed. */
export function roundHalfEven(value, digits = 0) {
  if (Math.abs(value * 2 ** (digits + 1)) % 2 !== 1) return Number(value.toFixed(digits))
  const low = Math.floor(value * 10 ** digits)
  return (low % 2 === 0 ? low : low + 1) / 10 ** digits
}

/**
 * Success-rate curve: rank cells by score, highest first, and see how much of the
 * flooding the top of the ranking holds. Many cells share a score; the flooding among
 * those is spread evenly over them, so where they lie on the map makes no difference.
 * The backend keeps them in row order instead, so its AUC can differ slightly.
 */
function successRate(score, flooded, noFloodHint, bins = 100) {
  if (score.length !== flooded.length) throw invalid('success_rate: the two rasters must be on the same grid')
  const counts = new Map() // score -> [cells, flooded cells]
  let valid = 0
  let nFlooded = 0
  for (let i = 0; i < score.length; i++) {
    const s = score[i]
    if (Number.isNaN(s)) continue
    let count = counts.get(s)
    if (!count) counts.set(s, (count = [0, 0]))
    count[0]++
    valid++
    if (flooded[i]) {
      count[1]++
      nFlooded++
    }
  }
  if (!valid) throw invalid('success_rate: this area has no cells with a valid score to compare')
  if (!nFlooded) throw invalid(`success_rate: zero observed-flooded pixels within this AOI's valid risk-surface area -- ${noFloodHint}`)

  const areas = Array.from({ length: bins + 1 }, (_, k) => (k === bins ? 1 : k * (1 / bins)))
  const curve = []
  let k = 0
  let ranked = 0
  let captured = 0
  for (const s of Float64Array.from(counts.keys()).sort().reverse()) {
    const [cells, wet] = counts.get(s)
    for (; k <= bins && roundHalfEven(areas[k] * valid) <= ranked + cells; k++) {
      const share = (roundHalfEven(areas[k] * valid) - ranked) / cells
      curve.push([areas[k], (captured + share * wet) / nFlooded])
    }
    ranked += cells
    captured += wet
  }
  let auc = 0
  for (let i = 1; i <= bins; i++) auc += ((curve[i][0] - curve[i - 1][0]) * (curve[i][1] + curve[i - 1][1])) / 2
  return { auc, curve, valid, nFlooded }
}

/** Share of each hazard class that flooded, and whether it never falls from class 1 to 5. */
function frequencyRatio(hazard, flooded) {
  const cells = new Array(6).fill(0)
  const wet = new Array(6).fill(0)
  for (let i = 0; i < hazard.length; i++) {
    cells[hazard[i]]++
    if (flooded[i]) wet[hazard[i]]++
  }
  const byClass = CLASSES.map((c) => ({
    hazard_class: c,
    hazard_label: HAZARD_LABELS[c],
    pixel_count: cells[c],
    flooded_pixel_count: wet[c],
    flooded_fraction: cells[c] ? wet[c] / cells[c] : null,
  }))
  const present = byClass.map((c) => c.flooded_fraction).filter((f) => f !== null)
  return { frequency_ratio: byClass, monotonic: present.every((f, i) => i === 0 || present[i - 1] <= f) }
}

/** POST /validate. `event` is { key, label, attribution }; `attribution` lists the map layers' sources. */
export function validate({ score, hazard, observed, event, attribution = [], cacheKey = null }) {
  const { auc, curve, valid, nFlooded } = successRate(
    score, observed, "this AOI likely doesn't overlap the validation event's own real flood extent")
  return {
    auc,
    curve,
    ...frequencyRatio(hazard, observed),
    n_valid_pixels: valid,
    n_observed_flooded_pixels: nFlooded,
    observed_flooded_fraction: nFlooded / valid,
    risk_surface_cache_key: cacheKey,
    event: event.key,
    event_label: event.label,
    attribution: sortedUnique([...attribution, event.attribution]),
  }
}

/** POST /validation-events/matches. `inside` marks the cells within the area; leave it out for a rectangle. */
export function matchEvents(events) {
  return events
    .map(({ key, observed, inside }) => {
      let count = 0
      for (let i = 0; i < observed.length; i++) if (observed[i] && (!inside || inside[i])) count++
      return { key, flooded_pixel_count: count }
    })
    .filter((match) => match.flooded_pixel_count)
    .sort((a, b) => b.flooded_pixel_count - a.flooded_pixel_count)
}

/** POST /compare-meteor. Agreement with another model, not a check against real floods. */
export function compareMeteor({ score, hazard, depth, attribution = [], meteorAttribution, cacheKey = null }) {
  const flooded = new Uint8Array(depth.length)
  for (let i = 0; i < depth.length; i++) if (depth[i] > 0) flooded[i] = 1 // never true for NaN
  const { auc, curve, valid, nFlooded } = successRate(
    score, flooded,
    "this AOI falls entirely outside METEOR's own modeled floodplain domain for the configured " +
    "flood_type/return_period (a real, expected result for terrain METEOR's own model never expects to " +
    "flood, e.g. a hillslope or ridge -- not a bug, and not evidence this app's own risk surface is wrong)")
  return {
    auc,
    curve,
    ...frequencyRatio(hazard, flooded),
    n_valid_pixels: valid,
    n_meteor_flooded_pixels: nFlooded,
    meteor_flooded_fraction: nFlooded / valid,
    risk_surface_cache_key: cacheKey,
    meteor_flood_type: METEOR_FLOOD_TYPE,
    meteor_return_period: METEOR_RETURN_PERIOD,
    attribution: sortedUnique([...attribution, ...(meteorAttribution ? [meteorAttribution] : [])]),
  }
}

/** Whether the submitted weights are the ones the pairwise matrices give (report.py). */
function consistencyWarning(finalWeights, ahp) {
  if (!ahp) return null
  const recomputed = ahp.final_weights
  const list = (from, notIn) =>
    `[${Object.keys(from).filter((id) => !(id in notIn)).sort().map((id) => `'${id}'`).join(', ')}]`
  const missing = list(finalWeights, recomputed)
  const extra = list(recomputed, finalWeights)
  if (missing !== '[]' || extra !== '[]') {
    return 'final_weights and the AHP breakdown recomputed from the submitted pairwise matrices ' +
      `cover different criteria (in final_weights but not the AHP breakdown: ${missing}; ` +
      `in the AHP breakdown but not final_weights: ${extra}) -- the weighting section shown ` +
      'may not fully explain the risk surface actually computed.'
  }
  const total = sum(Object.values(recomputed))
  if (total <= 0) return null
  let worst = null
  let largest = 0
  for (const id of Object.keys(finalWeights)) {
    const difference = Math.abs(finalWeights[id] - recomputed[id] / total)
    if (difference > largest) [worst, largest] = [id, difference]
  }
  if (largest <= 1e-6) return null
  return 'final_weights does not match the weights recomputed from the submitted AHP pairwise ' +
    `matrices (largest discrepancy: criterion '${worst}', submitted=${finalWeights[worst].toFixed(6)} ` +
    `vs recomputed=${(recomputed[worst] / total).toFixed(6)}) -- the risk surface was computed with ` +
    'final_weights as submitted, but the AHP breakdown shown may not be what actually produced it.'
}

/**
 * POST /report. `request` is that endpoint's body, `population` is people per km2 (NaN
 * where unknown) and `buildingCount` is buildings per cell. `ahp` is the pairwise result
 * when request.weighting.method is 'ahp'. `urls` is { riskSurface, hazardClasses, criteria: { id: url } }.
 * There are no building footprints, so `buildings` is null.
 */
export function buildReport({
  hazard, population, buildingCount, grid, request, ahp = null, areaKm2 = null,
  attribution = [], cacheKey = null, urls = {},
}) {
  const cellKm2 = grid.resolution ** 2 / 1e6
  const cells = new Array(6).fill(0)
  const people = new Array(6).fill(0)
  const buildings = new Array(6).fill(0)
  for (let i = 0; i < hazard.length; i++) {
    const c = hazard[i]
    cells[c]++
    if (population[i] > 0) people[c] += population[i] * cellKm2 // also skips NaN
    if (buildingCount[i] > 0) buildings[c] += buildingCount[i]
  }
  const zonal = CLASSES.map((c) => ({
    hazard_class: c,
    hazard_label: HAZARD_LABELS[c],
    area_km2: cells[c] * cellKm2,
    population: people[c],
    building_count: buildings[c],
  }))
  const total = (key, classes = CLASSES) => sum(classes.map((c) => zonal[c - 1][key]))
  const percent = (part, whole) => (whole ? (100 * part) / whole : 0)
  const totalBuildings = total('building_count')
  const totalPopulation = total('population')
  const highBuildings = total('building_count', HIGH_RISK)
  const highPopulation = total('population', HIGH_RISK)

  const { aoi, criteria, final_weights: finalWeights, weighting } = request
  const ahpResult = weighting.method === 'ahp' ? ahp : null
  const clusterOf = (id) =>
    Object.entries(ahpResult?.within_cluster_comparisons ?? {}).find(([, m]) => m.items.includes(id))?.[0] ?? null

  return {
    cache_key: cacheKey,
    generated_at: new Date().toISOString(),
    risk_surface_data_url: urls.riskSurface ?? null,
    hazard_classes_data_url: urls.hazardClasses ?? null,
    aoi: {
      bbox: aoi.bbox,
      polygon: aoi.polygon ?? null,
      area_km2: areaKm2,
      hybas_id: request.hybas_id ?? null,
      support_status: request.support_status ?? null,
    },
    criteria: criteria.map((c) => ({
      id: c.id,
      name: c.name ?? c.id,
      source: c.source,
      cluster: clusterOf(c.id),
      reclassification_rules: c.reclassification_rules.map((rule) => ({ min_inclusive: true, max_inclusive: false, ...rule })),
      data_url: urls.criteria?.[c.id] ?? null,
    })),
    weighting: {
      method: weighting.method,
      final_weights: finalWeights,
      ahp_cluster_comparison: ahpResult?.cluster_comparison ?? null,
      ahp_within_cluster_comparisons: ahpResult?.within_cluster_comparisons ?? null,
      consistency_warning: consistencyWarning(finalWeights, ahpResult),
    },
    zonal_stats: zonal,
    buildings: null,
    total_buildings: totalBuildings,
    total_population: totalPopulation,
    total_area_km2: total('area_km2'),
    high_risk_building_count: highBuildings,
    high_risk_building_pct: percent(highBuildings, totalBuildings),
    high_risk_population: highPopulation,
    high_risk_population_pct: percent(highPopulation, totalPopulation),
    attribution: sortedUnique(attribution),
  }
}

/** 0-1 within this area's own candidates; 0.5 where the value is unknown or all are equal. */
function normalize(values, higherIsBetter) {
  let low = Infinity
  let high = -Infinity
  for (const v of values) {
    if (v === null) continue
    low = Math.min(low, v)
    high = Math.max(high, v)
  }
  if (!(high > low)) return values.map(() => 0.5)
  return values.map((v) => {
    if (v === null) return 0.5
    const share = (v - low) / (high - low)
    return higherIsBetter ? share : 1 - share
  })
}

/**
 * POST /shelters. `buildings` holds the centre points (lon, lat) and footprint areas
 * (m2) of large buildings only; `buildingCount` (all buildings per cell) gives the
 * totals. `roadDistance` is metres and `population` people per km2, NaN where unknown.
 * `inside` marks the cells of the chosen area; without it the whole grid counts.
 * Each building takes the values of the one cell under its centre.
 */
export function findShelters({
  hazard, grid, inside, buildings, buildingCount, population, roadDistance,
  minArea = SHELTER_MIN_AREA_M2, topN = SHELTER_TOP_N,
  safetyWeight = 1, accessibilityWeight = 1, serviceWeight = 1,
  attribution = [], cacheKey = null, urls = {},
}) {
  const totalWeight = safetyWeight + accessibilityWeight + serviceWeight
  if (totalWeight <= 0) {
    throw invalid('At least one of safety_weight/accessibility_weight/service_weight must be positive', 'shelter_validation_error')
  }
  let total = 0
  for (let i = 0; i < buildingCount.length; i++) if ((!inside || inside[i]) && buildingCount[i] > 0) total += buildingCount[i]

  const known = (value) => (Number.isNaN(value) ? null : value)
  const kept = []
  let large = 0
  let highHazard = 0
  let noData = 0
  for (let i = 0; i < buildings.area.length; i++) {
    if (buildings.area[i] < minArea) continue
    const point = [buildings.lon[i], buildings.lat[i]]
    const [x, y] = toUtm.forward(point)
    const col = Math.floor((x - grid.origin[0]) / grid.resolution)
    const row = Math.floor((grid.origin[1] - y) / grid.resolution)
    if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue
    const cell = row * grid.width + col
    if (inside && !inside[cell]) continue
    large++
    const c = hazard[cell]
    if (c === 0) noData++
    else if (HIGH_RISK.includes(c)) highHazard++
    else kept.push({ point, area: buildings.area[i], c, road: known(roadDistance[cell]), density: known(population[cell]) })
  }

  const access = normalize(kept.map((b) => b.road), false)
  const service = normalize(kept.map((b) => b.density), true)
  const candidates = kept
    .map((b, i) => ({
      ...b,
      score: (safetyWeight * (1 - (b.c - 1) / 4) + accessibilityWeight * access[i] + serviceWeight * service[i]) / totalWeight,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map((b, i) => ({
      geometry: { type: 'Point', coordinates: b.point },
      footprint_area_m2: b.area,
      hazard_class: b.c,
      hazard_label: HAZARD_LABELS[b.c],
      distance_to_road_m: b.road,
      population_density: b.density,
      suitability_score: b.score,
      rank: i + 1,
    }))

  return {
    cache_key: cacheKey,
    risk_surface_data_url: urls.riskSurface ?? null,
    hazard_classes_data_url: urls.hazardClasses ?? null,
    candidates,
    total_buildings_in_aoi: Math.max(total, large),
    excluded_too_small: Math.max(total - large, 0),
    excluded_high_hazard: highHazard,
    excluded_no_data: noData,
    attribution: sortedUnique(attribution),
  }
}

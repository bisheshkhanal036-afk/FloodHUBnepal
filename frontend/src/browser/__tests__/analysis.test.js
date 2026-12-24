import { describe, expect, it } from 'vitest'
import proj4 from 'proj4'
import { buildReport, compareMeteor, findShelters, matchEvents, roundHalfEven, validate } from '../analysis'

const event = { key: 'e', label: 'Event', attribution: 'b' }
const f32 = (...values) => Float32Array.from(values)
const u8 = (...values) => Uint8Array.from(values)

describe('roundHalfEven', () => {
  it('matches Python on exact halves', () => {
    expect([0.5, 1.5, 2.5, 2.4].map((v) => roundHalfEven(v))).toEqual([0, 2, 2, 2])
    expect([2.25, 2.75, 1.15].map((v) => roundHalfEven(v, 1))).toEqual([2.2, 2.8, 1.1])
  })
})

describe('validate', () => {
  const run = (score, hazard, observed) => validate({ score, hazard, observed, event, attribution: ['c', 'a', 'c'], cacheKey: 'k' })

  it('matches the Python values and leaves out cells with no data', () => {
    const r = run(f32(1, 0.5, NaN, 0.25, 0), u8(5, 3, 0, 2, 1), u8(1, 0, 1, 1, 0))
    // success_rate.py on the same cells
    expect(r.auc).toBeCloseTo(0.625, 10)
    expect(r.curve).toHaveLength(101)
    expect(r.curve[0]).toEqual([0, 0])
    expect(r.curve[100]).toEqual([1, 1])
    expect(r).toMatchObject({
      n_valid_pixels: 4, n_observed_flooded_pixels: 2, observed_flooded_fraction: 0.5, monotonic: false,
      event: 'e', event_label: 'Event', risk_surface_cache_key: 'k', attribution: ['a', 'b', 'c'],
    })
    expect(r.frequency_ratio.map((c) => c.flooded_fraction)).toEqual([0, 1, 0, null, 1])
  })

  it('gives the same answer wherever tied cells lie on the map', () => {
    const tied = f32(0.5, 0.5, 0.5, 0.5)
    const first = run(tied, u8(3, 3, 3, 3), u8(1, 0, 0, 0)).auc
    const last = run(tied, u8(3, 3, 3, 3), u8(0, 0, 0, 1)).auc
    expect(first).toBeCloseTo(0.5, 10)
    expect(last).toBe(first)
  })

  it('refuses an area without flooding or without data, with the code the page knows', () => {
    const code = (...args) => { try { run(...args) } catch (error) { return [error.code, error.status] } }
    expect(code(f32(1, NaN), u8(5, 0), u8(0, 1))).toEqual(['overlay_validation_error', 422])
    expect(code(f32(NaN), u8(0), u8(1))).toEqual(['overlay_validation_error', 422])
  })
})

describe('matchEvents', () => {
  it('counts inside the area, largest first, and drops events without flooding', () => {
    expect(matchEvents([
      { key: 'one', observed: u8(1, 1, 1), inside: u8(1, 0, 0) },
      { key: 'none', observed: u8(0, 1, 0), inside: u8(1, 0, 1) },
      { key: 'two', observed: u8(1, 1, 0) },
    ])).toEqual([{ key: 'two', flooded_pixel_count: 2 }, { key: 'one', flooded_pixel_count: 1 }])
  })
})

describe('compareMeteor', () => {
  it('counts any positive depth as flooded, and missing depth as dry', () => {
    const r = compareMeteor({ score: f32(1, 0.5, 0), hazard: u8(5, 3, 1), depth: f32(0.1, NaN, 0), meteorAttribution: 'M' })
    expect(r).toMatchObject({
      n_meteor_flooded_pixels: 1, n_valid_pixels: 3, meteor_flood_type: 'FD', meteor_return_period: '1in100', attribution: ['M'],
    })
  })
})

const grid = { origin: [330000, 3070000], resolution: 30, width: 2, height: 2 }

describe('buildReport', () => {
  const request = {
    aoi: { bbox: [1, 2, 3, 4] },
    criteria: [{ id: 'hand', name: 'HAND', source: 'hand', reclassification_rules: [{ min: null, max: null, risk_class: 1 }] }],
    final_weights: { hand: 1 }, weighting: { method: 'equal' },
  }
  const rasters = { hazard: u8(5, 1, 0, 4), population: f32(1000, NaN, 5000, 2000), buildingCount: f32(2, 1, 9, 1), grid }

  it('adds up area, people and buildings by class', () => {
    const r = buildReport({ ...rasters, request })
    expect(r.zonal_stats.map((z) => z.building_count)).toEqual([1, 0, 0, 1, 2])
    expect(r.zonal_stats[4].population).toBeCloseTo(0.9, 6)
    expect(r.total_area_km2).toBeCloseTo(0.0027, 10)
    expect(r).toMatchObject({ total_buildings: 4, high_risk_building_count: 3, high_risk_building_pct: 75, high_risk_population_pct: 100 })
    expect(r.buildings).toBeNull()
  })

  it('names clusters and warns when the weights are not the ones the matrices give', () => {
    const ahp = { final_weights: { hand: 0.2, twi: 0.2 }, cluster_comparison: {}, within_cluster_comparisons: { Topography: { items: ['hand'] } } }
    const report = (weights) => buildReport({ ...rasters, ahp, request: { ...request, weighting: { method: 'ahp' }, final_weights: weights } })
    expect(report({ hand: 0.5, twi: 0.5 }).weighting.consistency_warning).toBeNull()
    expect(report({ hand: 0.5, twi: 0.5 }).criteria[0].cluster).toBe('Topography')
    expect(report({ hand: 0.6, twi: 0.4 }).weighting.consistency_warning).toContain('submitted=0.600000 vs recomputed=0.500000')
    expect(report({ hand: 1 }).weighting.consistency_warning).toContain("not final_weights: ['twi']")
  })
})

describe('findShelters', () => {
  const at = (col, row) => proj4('EPSG:32645', 'EPSG:4326').forward([330015 + col * 30, 3069985 - row * 30])
  const places = [at(0, 0), at(1, 0), at(0, 1), at(1, 1), at(0, 0), at(50, 50)]
  const area = [300, 400, 500, 600, 100, 900]
  const input = {
    grid, hazard: u8(1, 3, 4, 0), roadDistance: f32(100, 0, 0, 0), population: f32(10, NaN, 0, 0), buildingCount: f32(3, 2, 1, 1),
    buildings: { lon: places.map(([lon]) => lon), lat: places.map(([, lat]) => lat), area },
  }

  it('leaves out small, high-hazard, unmapped and outside buildings, and ranks the rest', () => {
    const r = findShelters(input)
    expect(r).toMatchObject({ total_buildings_in_aoi: 7, excluded_too_small: 3, excluded_high_hazard: 1, excluded_no_data: 1 })
    // Safety 1 and 0.5, road 0 and 1, people unknown for one, so 0.5 for both.
    expect(r.candidates.map((c) => [c.rank, c.footprint_area_m2, c.population_density])).toEqual([[1, 400, null], [2, 300, 10]])
    expect(r.candidates[0].suitability_score).toBeCloseTo(2 / 3, 10)
    expect(r.candidates[0].geometry).toEqual({ type: 'Point', coordinates: places[1] })
  })

  it('counts only buildings inside the chosen area', () => {
    const r = findShelters({ ...input, inside: u8(1, 1, 0, 0) })
    expect(r).toMatchObject({ total_buildings_in_aoi: 5, excluded_too_small: 3, excluded_high_hazard: 0, excluded_no_data: 0 })
  })

  it('returns only the top candidates, and refuses weights that add up to nothing', () => {
    expect(findShelters({ ...input, topN: 1 }).candidates).toHaveLength(1)
    expect(() => findShelters({ ...input, safetyWeight: 0, accessibilityWeight: 0, serviceWeight: 0 })).toThrow(/must be positive/)
  })
})

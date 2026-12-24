// Does the server's work away from the page, so it stays responsive. client.js sends
// { id, method, args } and gets back { id, progress }, then { id, result } or { id, error }.
import { STREAM_THRESHOLD_SOURCE_IDS } from '../config/criteria'
import { buildReport, compareMeteor, findShelters, matchEvents, validate } from './analysis'
import { computeHierarchy } from './ahp'
import { buildingTiles } from './buildings'
import { CITIZEN_CRITERIA, PILOT_BBOX, assess, inPilotArea, preparePilot } from './citizen'
import { fetchJson, findLayer, loadLayer, lookUp, openArea, readLayer } from './data'
import { checkRules, classTable, combine, equalBreaks, histogram, quantiles } from './engine'
import { jenksBreaks } from './jenks'
import { writeGeoTiff } from './tiff'
import { ApiError } from '../api/apiError'

const NODATA = -9999
const N_CLASSES = 5
// The stream size drainage_density and hand were prepared with, in the server's 10 m cells.
const STREAM_THRESHOLD_CELLS = 500

const invalid = (message) => new ApiError(message, { status: 422, code: 'overlay_validation_error' })

let base = null // the data folder's address
let manifest = null
let area = null // the last area opened, with the layers downloaded for it
let stored = null // the last map made
let pilot = null
let maps = 0
let reported = null // the map of the last report, whose buildings are shown

/** Runs `load` once and shares its result; a failure is forgotten so it can be tried again. */
function once(load) {
  let result = null
  return () => {
    result ??= load().catch((error) => {
      result = null
      throw error
    })
    return result
  }
}
const loadManifest = once(async () => { manifest = await fetchJson(new URL('manifest.json', base)) })
const loadEvents = once(() => fetchJson(new URL('floods/events.json', base)))

function areaFor({ bbox, polygon = null }) {
  const key = JSON.stringify([bbox, polygon])
  if (area?.key !== key) {
    area = { key, ...openArea(manifest, { bbox, polygon }) }
    stored = null // its map belongs to the previous area
  }
  return area
}

const layerOf = (where, id) => readLayer(base, manifest, where, id)

async function breaks({ aoi, source }) {
  const where = areaFor(aoi)
  const { codes, table } = await layerOf(where, source)
  const cells = histogram(codes, table, where.inside)
  if (!cells.total) throw invalid(`There is no ${source} data in this area.`)
  const equal = equalBreaks(cells)
  return {
    min: cells.values[0],
    max: cells.values[cells.values.length - 1],
    valid_pixel_count: cells.total,
    equal_interval: equal,
    quantile: quantiles(cells),
    jenks: cells.values.length > N_CLASSES ? jenksBreaks(cells) : equal,
  }
}

/** The same inputs always give the same text, whatever else the request carries. */
const inputsKey = ({ aoi, criteria, final_weights: weights }) => JSON.stringify([
  aoi.bbox, aoi.polygon ?? null,
  criteria.map((c) => [c.id, c.source, c.stream_threshold_cells ?? null, c.reclassification_rules, weights[c.id]]),
])

/** The map for these inputs: the last one if it matches, otherwise a new one. */
async function mapFor(request, notify = () => {}) {
  const { aoi, criteria, final_weights: weights, complete } = request
  if (!complete) throw invalid('The weights are incomplete.')
  if (!criteria?.length) throw invalid('Choose at least one criterion.')
  const ids = criteria.map((c) => c.id)
  if (new Set(ids).size !== ids.length || [...ids].sort().join() !== Object.keys(weights).sort().join()) {
    throw invalid('criteria and final_weights must refer to exactly the same set of ids: ' +
      `criteria=${ids.join(', ')}, weights=${Object.keys(weights).join(', ')}`)
  }
  for (const { source, reclassification_rules: rules } of criteria) {
    findLayer(manifest, source)
    checkRules(rules)
  }
  const where = areaFor(aoi)

  notify('Checking cache…')
  const inputs = inputsKey(request)
  if (stored?.inputs === inputs) return stored

  // All downloads start now. They are counted as they arrive; the other messages follow in order.
  const reading = criteria.map((c) => layerOf(where, c.source))
  let arrived = 0
  let waiting = true // false once the map has failed: nobody is listening any more
  reading.forEach((r) => r.then(
    () => waiting && notify(`${++arrived} of ${criteria.length} map layers downloaded`),
    () => { waiting = false },
  ))
  const layers = []
  for (const [i, criterion] of criteria.entries()) {
    notify(`Resolving ${criterion.id} (${i + 1}/${criteria.length}, source: ${criterion.source})…`)
    const { layer, codes, table } = await reading[i]
    layers.push({
      id: criterion.id, attribution: layer.attribution, codes,
      classes: classTable(table, criterion.reclassification_rules), weight: weights[criterion.id],
    })
    notify(`${criterion.id} resolved`)
  }
  notify(`Combining ${criteria.length} criteria into the risk surface…`)
  if (where.inside) notify("Masking to the basin's true shape…")
  const { score, hazard } = combine(layers, where.inside)

  notify('Writing the GeoTIFF…')
  const files = {
    risk: await writeGeoTiff(score.map((s) => (Number.isNaN(s) ? NODATA : s)), where.grid, NODATA),
    hazard: await writeGeoTiff(hazard, where.grid, 0),
  }
  const map = {
    inputs, area: where, layers, score, hazard, files,
    cacheKey: `map-${++maps}`,
    attribution: [...new Set(layers.map((l) => l.attribution))].sort(),
  }
  if (area === where) stored = map
  return map
}

async function compute(request, notify) {
  const map = await mapFor(request, notify)
  notify('Done.')
  const { grid } = map.area
  return {
    files: map.files,
    result: {
      cache_key: map.cacheKey,
      grid: {
        crs: grid.crs, resolution_m: grid.resolution, origin_x: grid.origin[0], origin_y: grid.origin[1],
        width: grid.width, height: grid.height,
      },
      nodata_value: NODATA,
      value_range: [0, 1],
      attribution: map.attribution,
      source_warnings: request.criteria
        .filter((c) => STREAM_THRESHOLD_SOURCE_IDS.includes(c.source) &&
          (c.stream_threshold_cells ?? STREAM_THRESHOLD_CELLS) !== STREAM_THRESHOLD_CELLS)
        .map((c) => ({
          criterion_id: c.id,
          message: `This version always uses a stream threshold of ${STREAM_THRESHOLD_CELLS} cells, ` +
            `so your value of ${c.stream_threshold_cells} was not used.`,
        })),
    },
  }
}

/** A layer's real values over the map's area, NaN where there are none. */
async function valuesOf(map, id) {
  const { codes, table } = await layerOf(map.area, id)
  return lookUp(codes, table)
}

async function report(request) {
  const map = await mapFor(request)
  const { method, ...matrices } = request.weighting
  const ahp = method === 'ahp' ? computeHierarchy(matrices) : null
  const files = { ...map.files }
  for (const { id, codes, classes } of map.layers) {
    const { inside, grid } = map.area
    const cells = lookUp(codes, classes, Uint8Array)
    if (inside) for (let i = 0; i < cells.length; i++) if (!inside[i]) cells[i] = 0
    files[id] = await writeGeoTiff(cells, grid, 0)
  }
  reported = { cacheKey: map.cacheKey, hazard: map.hazard, grid: map.area.grid }
  return {
    files,
    result: buildReport({
      hazard: map.hazard, grid: map.area.grid, request, ahp, areaKm2: map.area.areaKm2,
      population: await valuesOf(map, 'population_density'), buildingCount: await valuesOf(map, 'building_count'),
      attribution: creditsFor(map, 'population_density', 'building_count'), cacheKey: map.cacheKey,
    }),
  }
}

/** The map's own sources and those of the extra layers a result was made with. */
const creditsFor = (map, ...layers) => [...map.attribution, ...layers.map((id) => findLayer(manifest, id).attribution)]

async function shelters(request) {
  const map = await mapFor(request)
  const lists = await Promise.all(map.area.parts.map(({ id }) => fetchJson(new URL(`buildings/${id}.json`, base))))
  return {
    files: map.files,
    result: findShelters({
      hazard: map.hazard, grid: map.area.grid, inside: map.area.inside,
      buildings: Object.fromEntries(['lon', 'lat', 'area'].map((key) => [key, lists.flatMap((list) => list[key])])),
      buildingCount: await valuesOf(map, 'building_count'), population: await valuesOf(map, 'population_density'),
      roadDistance: await valuesOf(map, 'dist_to_road'),
      minArea: request.min_footprint_area_m2 ?? undefined, topN: request.top_n ?? undefined,
      safetyWeight: request.safety_weight, accessibilityWeight: request.accessibility_weight,
      serviceWeight: request.service_weight,
      attribution: creditsFor(map, 'population_density', 'building_count', 'dist_to_road'), cacheKey: map.cacheKey,
    }),
  }
}

async function matches(aoi) {
  const where = areaFor(aoi)
  const available = (await loadEvents()).filter(({ key }) => manifest.layers.some((l) => l.id === `observed_${key}`))
  // One event at a time, and none kept: this runs for every area chosen, before any map is made.
  const found = []
  for (const { key } of available) {
    found.push(...matchEvents([{ key, observed: await floodedCells(where, key), inside: where.inside }]))
  }
  return found.sort((a, b) => b.flooded_pixel_count - a.flooded_pixel_count)
}

/** 1 in every cell that a recorded event flooded. */
async function floodedCells(where, key) {
  const { codes, table } = await loadLayer(base, manifest, where, `observed_${key}`)
  return lookUp(codes, table.map((v) => (v > 0 ? 1 : 0)), Uint8Array)
}

async function validateMap(request) {
  const event = (await loadEvents()).find((e) => e.key === request.event)
  if (!event) throw invalid(`There is no recorded flood called "${request.event}".`)
  const map = await mapFor(request)
  return validate({
    score: map.score, hazard: map.hazard, observed: await floodedCells(map.area, event.key),
    event, attribution: map.attribution, cacheKey: map.cacheKey,
  })
}

async function meteor(request) {
  const map = await mapFor(request)
  return compareMeteor({
    score: map.score, hazard: map.hazard, depth: await valuesOf(map, 'flood_hazard_meteor'),
    attribution: map.attribution, meteorAttribution: findLayer(manifest, 'flood_hazard_meteor').attribution,
    cacheKey: map.cacheKey,
  })
}

const loadPilot = once(async () => {
  const where = openArea(manifest, { bbox: PILOT_BBOX })
  const layers = await Promise.all(CITIZEN_CRITERIA.map((id) => readLayer(base, manifest, where, id)))
  pilot = preparePilot({
    grid: where.grid,
    layers: Object.fromEntries(layers.map(({ layer, codes }) => [layer.id, { codes, encoding: layer }])),
  })
})

async function citizen({ lat, lon, lang = 'en' }) {
  if (inPilotArea(lon, lat)) await loadPilot()
  return assess({ lat, lon, lang, pilot })
}

const loadBuildings = once(async () => buildingTiles({
  base, index: await fetchJson(new URL('buildings/points.json', base)),
  origin: manifest.grid.origin, resolution: manifest.grid.resolution,
}))

/** A map tile of the last report's buildings; empty for an older report. */
async function buildings({ cacheKey, z, x, y }) {
  const map = reported
  if (map?.cacheKey !== cacheKey) return new ArrayBuffer(0)
  return (await loadBuildings())(map, z, x, y)
}

const METHODS = { buildings, breaks, compute, report, shelters, matches, validate: validateMap, meteor, citizen, preloadCitizen: loadPilot }

self.onmessage = async ({ data: { id, method, args, dataUrl } }) => {
  base = dataUrl
  try {
    await loadManifest()
    const result = await METHODS[method](args, (progress) => self.postMessage({ id, progress }))
    self.postMessage({ id, result })
  } catch (error) {
    const { message, status = 500, code = null, failures = null } = error
    self.postMessage({ id, error: { message, status, code, failures } })
  }
}

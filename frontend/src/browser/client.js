// Stands in for api/client.js in the version that needs no server: the same functions with
// the same results, worked out in the visitor's browser from the prepared data folder.
// vite.browser.config.js swaps the two files.
import { ApiError } from '../api/apiError'
import { computeHierarchy } from './ahp'
import { BROWSER_TOO_OLD, canWriteMaps } from '../lib/browserSupport'
import { fetchJson } from './data'

export const API_BASE_URL = ''

const DATA_URL = new URL(`${import.meta.env.BASE_URL}browser-data/nepal/`, window.location.href).href

let worker = null
let workers = 0 // how many were started
let lastId = 0
const waiting = new Map()

function startWorker() {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  const number = ++workers
  worker.onmessage = ({ data: { id, progress, result, error } }) => {
    const call = waiting.get(id)
    if (progress !== undefined) {
      call?.onProgress?.(progress)
      return
    }
    waiting.delete(id)
    if (error) {
      call.reject(new ApiError(error.message, error))
      return
    }
    // Every worker counts its maps from 1, so without this a new worker's first map would
    // be given the files of an earlier one.
    if (result?.files) result.result.cache_key = `${number}-${result.result.cache_key}`
    call.resolve(result)
  }
  // The worker itself failed, for example out of memory. The next call starts a new one.
  worker.onerror = () => {
    worker.terminate()
    worker = null
    for (const { reject } of waiting.values()) {
      reject(new ApiError('The calculation stopped unexpectedly. Try again, or choose a smaller area.', { status: 500 }))
    }
    waiting.clear()
  }
}

function run(method, args, onProgress) {
  if (!worker) startWorker()
  return new Promise((resolve, reject) => {
    const id = ++lastId
    waiting.set(id, { resolve, reject, onProgress })
    worker.postMessage({ id, method, args, dataUrl: DATA_URL })
  })
}

/** For the methods that make files: refuses at once what would only fail after every download. */
async function runForFiles(method, args, onProgress) {
  if (!canWriteMaps()) throw new ApiError(BROWSER_TOO_OLD, { status: 500, code: 'browser_not_supported' })
  return run(method, args, onProgress)
}

// Addresses of the files behind the last two maps; older ones are released. Two, because
// a report on the previous map can finish after a new map does.
const kept = []

function addressesFor(key, files) {
  let entry = kept.find((k) => k.key === key)
  if (!entry) {
    entry = { key, urls: {} }
    kept.push(entry)
    if (kept.length > 2) Object.values(kept.shift().urls).forEach((url) => URL.revokeObjectURL(url))
  }
  for (const [name, file] of Object.entries(files)) entry.urls[name] ??= URL.createObjectURL(file)
  return entry.urls
}

export async function computeAHP(payload) {
  return computeHierarchy(payload)
}

const place = (path, code) => fetchJson(new URL(`places/${path}`, DATA_URL), code)

export const listBasins = (level = 8) => place(`basins_${level}.json`, 'basins_unavailable')
export const getBasinAOI = (hybasId, level = 8) => place(`basins/${level}/${hybasId}.json`, 'basin_not_found')
export const listDistricts = () => place('districts.json', 'districts_unavailable')
export const getDistrictAOI = (pcode) => place(`districts/${pcode}.json`, 'district_not_found')

export async function computeOverlayStream(payload, onProgress) {
  const { result, files } = await runForFiles('compute', payload, onProgress)
  const urls = addressesFor(result.cache_key, files)
  return { ...result, data_url: urls.risk, hazard_classes_data_url: urls.hazard }
}

export async function fetchRiskSurfaceBytes(dataUrl) {
  try {
    return await (await fetch(dataUrl)).arrayBuffer()
  } catch {
    throw new ApiError('This map is no longer in memory. Compute it again.', { status: 404, code: 'risk_surface_not_found' })
  }
}

export const absoluteDataUrl = (url) => url

export const computeCriterionBreaks = (payload) => run('breaks', payload)

/** A follow-up that also returns the map's files. */
async function runWithFiles(method, payload) {
  const { result, files } = await runForFiles(method, payload)
  const urls = addressesFor(result.cache_key, files)
  return { ...result, risk_surface_data_url: urls.risk, hazard_classes_data_url: urls.hazard, urls }
}

export async function generateReport(payload) {
  const { urls, ...result } = await runWithFiles('report', payload)
  // The map asks for its buildings tile by tile, from the worker that made this report.
  const number = workers
  const cacheKey = result.cache_key.slice(`${number}-`.length)
  const getTile = async (z, x, y) => (number === workers && worker ? run('buildings', { cacheKey, z, x, y }) : new ArrayBuffer(0))
  return { ...result, buildings: { getTile }, criteria: result.criteria.map((c) => ({ ...c, data_url: urls[c.id] })) }
}

export async function identifyShelterSites(payload) {
  const { urls, ...result } = await runWithFiles('shelters', payload)
  return result
}

export async function listValidationEvents() {
  const events = await fetchJson(new URL('floods/events.json', DATA_URL))
  return events.map(({ key, label }) => ({ key, label }))
}

export const matchValidationEvents = (aoi) => run('matches', aoi)
export const validateRiskSurface = (payload) => run('validate', payload)
export const getValidationExtentGeoJSON = (event) =>
  fetchJson(new URL(`floods/${encodeURIComponent(event)}.geojson`, DATA_URL), 'validation_event_not_found')
export const compareToMeteor = (payload) => run('meteor', payload)
export const assessLocation = (payload) => run('citizen', payload)

/** Starts the valley's download (about 5 MB) before the first tap. A failure shows at the tap, which tries again. */
export const preloadCitizen = () => run('preloadCitizen', {}).catch(() => {})

// Reads the prepared data folder: its manifest, and any window of any layer.
//
// A layer is split into regions, one file each. Files are read by byte ranges, so an
// area costs only the tiles it touches.
import { fromUrl } from 'geotiff'
import proj4 from 'proj4'
import { ApiError } from '../api/apiError'
import { CRITERIA } from '../config/criteria'
import '../lib/proj' // defines EPSG:32645
import { decodeTable, polygonMask } from './engine'

/**
 * Largest area, as its bounding box: 16.7 million cells, enough for every district (Dolpa,
 * the widest, needs 14,650). The page's own limits are in lib/geo.js.
 */
export const MAX_AREA_KM2 = 15000

const toUtm = proj4('EPSG:4326', 'EPSG:32645')

export async function fetchJson(url, code = 'data_source_unavailable') {
  let response
  try {
    response = await fetch(url)
  } catch (error) {
    throw new ApiError(`The map data could not be downloaded (${error.message}). Check your connection and try again.`,
      { status: 503, code: 'data_source_unavailable' })
  }
  if (!response.ok) throw new ApiError(`The map data could not be loaded (${response.status}).`, { status: response.status, code })
  return response.json()
}

const invalid = (message) => new ApiError(message, { status: 422 })

const project = (coordinates) =>
  typeof coordinates[0] === 'number' ? toUtm.forward(coordinates.slice(0, 2)) : coordinates.map(project)

function ringArea(ring) {
  const [ox, oy] = ring[0] // measured from here to keep the sums accurate
  let twice = 0
  for (let i = 0; i < ring.length - 1; i++) {
    twice += (ring[i][0] - ox) * (ring[i + 1][1] - oy) - (ring[i + 1][0] - ox) * (ring[i][1] - oy)
  }
  return Math.abs(twice) / 2
}

/** Area in UTM, holes left out. */
function polygonAreaKm2({ type, coordinates }) {
  const polygons = type === 'MultiPolygon' ? coordinates : [coordinates]
  const areas = polygons.map(([outer, ...holes]) => holes.reduce((a, hole) => a - ringArea(hole), ringArea(outer)))
  return areas.reduce((a, b) => a + b, 0) / 1e6
}

/**
 * The part of the national grid that covers an area ({ bbox, polygon }), as aoi.py and
 * grid.py do. `inside` marks the cells within the polygon; null for a plain rectangle.
 */
export function openArea(manifest, { bbox, polygon }) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) {
    throw invalid('The area needs four numbers: west, south, east, north')
  }
  if (polygon && polygon.type !== 'Polygon' && polygon.type !== 'MultiPolygon') {
    throw invalid(`The area must be a Polygon or MultiPolygon, not ${polygon.type}`)
  }
  const [west, south, east, north] = bbox
  const corners = [[west, south], [west, north], [east, south], [east, north]].map((p) => toUtm.forward(p))
  const xs = corners.map(([x]) => x)
  const ys = corners.map(([, y]) => y)
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const boxKm2 = ((maxX - minX) * (maxY - minY)) / 1e6
  if (!(boxKm2 <= MAX_AREA_KM2)) {
    const what = polygon ? "the area's bounding box" : 'AOI area'
    throw invalid(`${what} ${boxKm2.toFixed(1)} km² exceeds the ${MAX_AREA_KM2} km² cap; choose a smaller area`)
  }

  const { crs, resolution, origin: [ox, oy] } = manifest.grid
  const col = Math.floor((minX - ox) / resolution)
  const row = Math.floor((oy - maxY) / resolution)
  const origin = [ox + col * resolution, oy - row * resolution]
  const grid = {
    crs, resolution, origin,
    width: Math.max(1, Math.ceil((maxX - origin[0]) / resolution)),
    height: Math.max(1, Math.ceil((origin[1] - minY) / resolution)),
  }
  const parts = manifest.regions.flatMap((region) => {
    const left = Math.max(col, region.col)
    const top = Math.max(row, region.row)
    const right = Math.min(col + grid.width, region.col + region.width)
    const bottom = Math.min(row + grid.height, region.row + region.height)
    if (left >= right || top >= bottom) return []
    return [{
      id: region.id,
      window: [left - region.col, top - region.row, right - region.col, bottom - region.row],
      col: left - col, row: top - row,
    }]
  })
  if (!parts.length) {
    throw new ApiError('This area is outside the map data, which covers Nepal.', { status: 422, code: 'overlay_validation_error' })
  }
  const shape = polygon && { type: polygon.type, coordinates: project(polygon.coordinates) }
  return {
    grid, parts, layers: new Map(),
    areaKm2: shape ? polygonAreaKm2(shape) : boxKm2,
    inside: shape ? polygonMask(shape, grid) : null,
  }
}

export function findLayer(manifest, id) {
  const layer = manifest.layers.find((l) => l.id === id)
  if (layer) return layer
  const criterion = CRITERIA.find((c) => c.id === id)
  throw new ApiError(
    criterion
      ? `${criterion.label} is not available in this version of Khola, which works without a server. Untick it to continue.`
      : `This version of Khola has no layer called "${id}".`,
    { status: 422, code: 'layer_not_included' })
}

const TRIES = 3
const OUT_OF_DATE = 'The map data has been updated since you opened this page. Reload the page to continue.'

/**
 * The windows to read: all of it for a rectangle; for a polygon, only what its tiles need in
 * each row of tiles. Files are stored in tiles, and a tile is downloaded whole or not at all.
 */
function windowsWithin([left, top, right, bottom], col, row, { grid, inside }, tileWidth, tileHeight) {
  if (!inside || !tileWidth || !tileHeight) return [[left, top, right, bottom]]
  const windows = []
  for (let from = top; from < bottom;) {
    const to = Math.min(bottom, (Math.floor(from / tileHeight) + 1) * tileHeight)
    let [first, last] = [Infinity, -1]
    for (let r = from; r < to; r++) {
      const start = (row + r - top) * grid.width + col - left
      for (let c = left; c < Math.min(right, first); c++) if (inside[start + c]) { first = c; break }
      for (let c = right - 1; c > last && c >= left; c--) if (inside[start + c]) { last = c; break }
    }
    if (last >= 0) {
      windows.push([
        Math.max(left, Math.floor(first / tileWidth) * tileWidth), from,
        Math.min(right, (Math.floor(last / tileWidth) + 1) * tileWidth), to,
      ])
    }
    from = to
  }
  return windows
}

/** What an area needs of one region's file: [{ window, cells }]. */
async function readPart(url, { window, col, row }, area, region) {
  let failure
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt) {
      await new Promise((resolve) => { setTimeout(resolve, 500 * attempt) })
      url.searchParams.set('again', `${Date.now()}`) // a new address, so that no cache answers
    }
    try {
      // Not kept open: the codes are cached, so the file's bytes would only take up memory.
      const image = await (await fromUrl(url.href, { cacheSize: Infinity })).getImage()
      if (image.getWidth() !== region.width || image.getHeight() !== region.height) {
        failure = new ApiError(OUT_OF_DATE, { status: 500, code: 'map_data_updated' })
        continue
      }
      const windows = windowsWithin(window, col, row, area, image.getTileWidth?.(), image.getTileHeight?.())
      return await Promise.all(windows.map(async (w) => ({ window: w, cells: (await image.readRasters({ window: w }))[0] })))
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

/** One layer's packed codes over the whole area, with nodata where no region reaches. Outside a polygon, cells may be nodata too. */
async function readCodes(base, manifest, layer, area) {
  const { grid, parts } = area
  const codes = new (layer.dtype === 'uint16' ? Uint16Array : Uint8Array)(grid.width * grid.height).fill(layer.nodata)
  await Promise.all(parts.map(async (part) => {
    const { id, window: [left, top], col, row } = part
    let pieces
    try {
      // A layer can live on another site: its own `base` then replaces the data folder's address.
      // The version keeps parts of an older file, still in the visitor's cache, out of this one.
      const url = new URL(`${layer.base ?? ''}layers/${layer.id}/${id}.tif?v=${manifest.built ?? 0}`, base)
      pieces = await readPart(url, part, area, manifest.regions.find((r) => r.id === id))
    } catch (error) {
      if (error.code === 'map_data_updated') throw error
      const reason = error.errors?.[0]?.message ?? error.message
      throw new ApiError(`The ${layer.id} map layer could not be downloaded, after ${TRIES} tries (${reason}). ` +
        'Check your connection and try again. If it keeps failing, reload the page.',
        { status: 503, code: 'data_source_unavailable' })
    }
    for (const { window, cells } of pieces) {
      if (cells.BYTES_PER_ELEMENT !== codes.BYTES_PER_ELEMENT) {
        throw new ApiError(OUT_OF_DATE, { status: 500, code: 'map_data_updated' })
      }
      const width = window[2] - window[0]
      for (let r = 0; r * width < cells.length; r++) {
        codes.set(cells.subarray(r * width, (r + 1) * width), (row + window[1] - top + r) * grid.width + col + window[0] - left)
      }
    }
  }))
  return codes
}

/** { layer, codes, table } for one layer over an area. Nothing keeps it. */
export async function loadLayer(base, manifest, area, id) {
  const layer = findLayer(manifest, id)
  return { layer, codes: await readCodes(base, manifest, layer, area), table: decodeTable(layer) }
}

/** loadLayer, but downloaded once and kept with the area. */
export function readLayer(base, manifest, area, id) {
  if (!area.layers.has(id)) {
    const reading = loadLayer(base, manifest, area, id)
    area.layers.set(id, reading)
    reading.catch(() => area.layers.delete(id)) // so that trying again downloads it again
  }
  return area.layers.get(id)
}

/** What `table` gives for each code, in a new array of type `Type`. (Type.from is ten times slower.) */
export function lookUp(codes, table, Type = Float32Array) {
  const cells = new Type(codes.length)
  for (let i = 0; i < codes.length; i++) cells[i] = table[codes[i]]
  return cells
}

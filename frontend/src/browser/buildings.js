// Every building as a dot coloured by its hazard class, as vector tiles for the map.
//
// The centre points are prepared by backend/scripts/pack_browser_site.py in square blocks
// of the national grid. A block is a zlib stream with, for its n points in Morton order,
// the four bytes of each step between Morton codes (all lowest bytes first), then n sizes.
import proj4 from 'proj4'
import { ApiError } from '../api/apiError'
import '../lib/proj' // defines EPSG:32645
import { HAZARD_LABELS } from './analysis'

const toUtm = proj4('EPSG:4326', 'EPSG:32645')

export const EXTENT = 4096
/** Side in metres that a dot stands for, by the smallest side of its group. */
const SIDES = [[40, 50], [20, 28], [12, 15], [8, 10], [0, 6]]
const MAX_BLOCKS = 48

const everySecondBit = (code) => {
  let v = code & 0x55555555
  v = (v | (v >>> 1)) & 0x33333333
  v = (v | (v >>> 2)) & 0x0f0f0f0f
  v = (v | (v >>> 4)) & 0x00ff00ff
  return (v | (v >>> 8)) & 0x0000ffff
}

/** { x, y, side }: whole metres east and south of the block's corner, and footprint side in half metres. */
export function decodeBlock(bytes) {
  const n = bytes.length / 5
  const [x, y] = [new Uint16Array(n), new Uint16Array(n)]
  let code = 0
  for (let i = 0; i < n; i++) {
    code += bytes[i] | (bytes[n + i] << 8) | (bytes[2 * n + i] << 16) | (bytes[3 * n + i] << 24)
    x[i] = everySecondBit(code)
    y[i] = everySecondBit(code >>> 1)
  }
  return { x, y, side: bytes.subarray(4 * n) }
}

async function readBlock(url) {
  let failure
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(response.status)
      const unpacked = response.body.pipeThrough(new DecompressionStream('deflate'))
      return decodeBlock(new Uint8Array(await new Response(unpacked).arrayBuffer()))
    } catch (error) {
      failure = error
    }
  }
  throw new ApiError(`Some buildings could not be downloaded (${failure.message}).`, { status: 503, code: 'data_source_unavailable' })
}

const mercator = ([lon, lat]) => [
  lon / 360 + 0.5,
  0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI),
]
const unMercator = (x, y) => [(x - 0.5) * 360, (Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) * 360) / Math.PI - 90]

/** Bytes of one vector tile. `groups` maps "class,side" to a flat list of tile x, y. */
function encodeTile(groups) {
  const varint = (out, value) => {
    let v = value
    while (v > 127) {
      out.push((v & 127) | 128)
      v >>>= 7
    }
    out.push(v)
  }
  const field = (out, number, body) => {
    varint(out, (number << 3) | 2)
    varint(out, body.length)
    for (let i = 0; i < body.length; i++) out.push(body[i])
  }
  const text = (s) => [...s].map((c) => c.charCodeAt(0))
  const layer = [15 << 3, 2] // version 2
  field(layer, 1, text('buildings'))
  const values = []
  const valueIndex = (v) => (values.includes(v) ? values.indexOf(v) : values.push(v) - 1)
  for (const [key, points] of groups) {
    const [hazard, side] = key.split(',').map(Number)
    const geometry = []
    varint(geometry, ((points.length / 2) << 3) | 1) // move to each point
    let [px, py] = [0, 0]
    for (let i = 0; i < points.length; i += 2) {
      const [dx, dy] = [points[i] - px, points[i + 1] - py]
      varint(geometry, (dx << 1) ^ (dx >> 31))
      varint(geometry, (dy << 1) ^ (dy >> 31))
      px = points[i]
      py = points[i + 1]
    }
    const feature = []
    field(feature, 2, [0, valueIndex(hazard), 1, valueIndex(side), 2, valueIndex(HAZARD_LABELS[hazard])])
    feature.push(3 << 3, 1) // points
    field(feature, 4, geometry)
    field(layer, 2, feature)
  }
  field(layer, 3, text('hazard_class'))
  field(layer, 3, text('side'))
  field(layer, 3, text('hazard_label'))
  for (const v of values) field(layer, 4, typeof v === 'string' ? [(1 << 3) | 2, v.length, ...text(v)] : [5 << 3, v])
  layer.push(5 << 3)
  varint(layer, EXTENT)
  const tile = []
  field(tile, 3, layer)
  return new Uint8Array(tile).buffer
}

/** Reads blocks as tiles need them. `base` is the data folder, `origin` the national grid's corner. */
export function buildingTiles({ base, index, origin, resolution }) {
  const { block_cells: size, blocks } = index
  const known = new Set(blocks)
  const kept = new Map() // the most recently used blocks, oldest first
  const span = size * resolution

  function block(name) {
    const reading = kept.get(name) ?? readBlock(new URL(`buildings/points/${name}.bin`, base))
    kept.delete(name)
    kept.set(name, reading)
    reading.catch(() => kept.delete(name)) // so that trying again downloads it again
    if (kept.size > MAX_BLOCKS) kept.delete(kept.keys().next().value)
    return reading
  }

  /** The tile's buildings that have a class on this map. */
  return async function tile({ hazard, grid }, z, x, y) {
    const scale = 2 ** z
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => toUtm.forward(unMercator((x + i) / scale, (y + j) / scale)))
    const xs = corners.map((c) => c[0])
    const ys = corners.map((c) => c[1])
    // The tile's edges bend slightly in UTM; 5 m covers it. Never beyond the map itself.
    const west = Math.max(Math.min(...xs) - 5, grid.origin[0])
    const east = Math.min(Math.max(...xs) + 5, grid.origin[0] + grid.width * resolution)
    const north = Math.min(Math.max(...ys) + 5, grid.origin[1])
    const south = Math.max(Math.min(...ys) - 5, grid.origin[1] - grid.height * resolution)
    const names = []
    for (let r = Math.floor((origin[1] - north) / span); r * span < origin[1] - south; r++) {
      for (let c = Math.floor((west - origin[0]) / span); c * span < east - origin[0]; c++) {
        if (west < east && south < north && known.has(`${c}_${r}`)) names.push([c, r])
      }
    }
    const groups = new Map()
    await Promise.all(names.map(async ([c, r]) => {
      const points = await block(`${c}_${r}`)
      const [left, top] = [origin[0] + c * span, origin[1] - r * span]
      // Across one block, UTM to Mercator is a plain stretch to within a metre.
      const at = (i, j) => mercator(toUtm.inverse([left + i * span, top - j * span]))
        .map((v, k) => (v * scale - (k ? y : x)) * EXTENT)
      const [a, b, d, e] = [at(0, 0), at(1, 0), at(0, 1), at(1, 1)]
      const firstCol = Math.round((left - grid.origin[0]) / resolution)
      const firstRow = Math.round((grid.origin[1] - top) / resolution)
      for (let i = 0; i < points.x.length; i++) {
        const u = (points.x[i] + 0.5) / span
        const v = (points.y[i] + 0.5) / span
        const tx = Math.floor((a[0] * (1 - u) + b[0] * u) * (1 - v) + (d[0] * (1 - u) + e[0] * u) * v)
        if (tx < 0 || tx >= EXTENT) continue
        const ty = Math.floor((a[1] * (1 - u) + b[1] * u) * (1 - v) + (d[1] * (1 - u) + e[1] * u) * v)
        if (ty < 0 || ty >= EXTENT) continue
        const col = firstCol + Math.floor(points.x[i] / resolution)
        const row = firstRow + Math.floor(points.y[i] / resolution)
        if (col < 0 || row < 0 || col >= grid.width || row >= grid.height) continue
        const level = hazard[row * grid.width + col]
        if (!level) continue
        const metres = points.side[i] / 2
        const key = `${level},${SIDES.find(([least]) => metres >= least)[1]}`
        const group = groups.get(key)
        if (group) group.push(tx, ty)
        else groups.set(key, [tx, ty])
      }
    }))
    return groups.size ? encodeTile(groups) : new ArrayBuffer(0)
  }
}

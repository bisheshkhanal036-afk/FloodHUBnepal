// Building dots: decoded from their blocks and drawn in the right place, by MapLibre's own tile reader.
import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import proj4 from 'proj4'
import { deflateSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import { buildingTiles, decodeBlock } from '../buildings'

const ORIGIN = [172650, 3388050]
const SPAN = 256 * 30
const spread = (v) => { let r = 0; for (let i = 0; i < 13; i++) r |= ((v >> i) & 1) << (2 * i); return r }

/** What pack_browser_site.py writes for [x, y, side in half metres] points. */
function encode(points) {
  const sorted = points.map(([x, y, side]) => [spread(x) | (spread(y) << 1), side]).sort((a, b) => a[0] - b[0])
  const steps = new Uint32Array(sorted.map(([code], i) => code - (i ? sorted[i - 1][0] : 0)))
  const bytes = new Uint8Array(steps.buffer)
  const planes = [0, 1, 2, 3].flatMap((b) => Array.from(steps, (_, i) => bytes[4 * i + b]))
  return Uint8Array.from([...planes, ...sorted.map(([, side]) => side)])
}

const random = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }

afterEach(() => vi.unstubAllGlobals())

it('decodes a block', () => {
  const { x, y, side } = decodeBlock(encode([[7679, 7679, 40], [0, 0, 1], [30, 1, 255]]))
  expect([...x]).toEqual([0, 30, 7679])
  expect([...y]).toEqual([0, 1, 7679])
  expect([...side]).toEqual([1, 255, 40])
})

it('puts every building in one tile, within 2 m of its place, with the class of its cell', async () => {
  const next = random(7)
  const blocks = {}
  for (const name of ['20_30', '21_30', '20_31', '21_31']) {
    blocks[name] = Array.from({ length: 300 }, () => [Math.floor(next() * SPAN), Math.floor(next() * SPAN), 20])
  }
  const fetched = []
  vi.stubGlobal('fetch', async (url) => {
    const name = String(url).match(/points\/(\w+)\.bin/)[1]
    fetched.push(name)
    return new Response(deflateSync(encode(blocks[name])))
  })
  // A map over the inner part of the four blocks, class 1 to 5 by column, with one column outside the area.
  const grid = { origin: [ORIGIN[0] + 20 * SPAN + 3000, ORIGIN[1] - 30 * SPAN - 3000], width: 300, height: 300 }
  const hazard = new Uint8Array(300 * 300).map((_, i) => (i % 300 === 50 ? 0 : 1 + ((i % 300) % 5)))
  const tile = buildingTiles({
    base: 'http://x/', index: { block_cells: 256, blocks: Object.keys(blocks) }, origin: ORIGIN, resolution: 30,
  })
  const toUtm = proj4('EPSG:4326', 'EPSG:32645')
  const wanted = Object.entries(blocks).flatMap(([name, points]) => {
    const [c, r] = name.split('_').map(Number)
    return points.map(([x, y]) => [ORIGIN[0] + c * SPAN + x + 0.5, ORIGIN[1] - r * SPAN - y - 0.5])
  }).map(([x, y]) => [x, y, Math.floor((x - grid.origin[0]) / 30), Math.floor((grid.origin[1] - y) / 30)])
    .filter(([, , c, r]) => c >= 0 && r >= 0 && c < 300 && r < 300 && c !== 50)

  const [lon, lat] = toUtm.inverse([grid.origin[0] + 4500, grid.origin[1] - 4500])
  const n = 2 ** 13
  const cx = Math.floor((lon / 360 + 0.5) * n)
  const cy = Math.floor((0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * n)
  const drawn = []
  for (let x = cx - 3; x <= cx + 3; x++) {
    for (let y = cy - 3; y <= cy + 3; y++) {
      const layer = new VectorTile(new Pbf(await tile({ hazard, grid }, 13, x, y))).layers.buildings
      for (let i = 0; i < (layer?.length ?? 0); i++) {
        const feature = layer.feature(i)
        expect(feature.properties.side).toBe(10)
        expect(feature.properties.hazard_label).toBe([, 'Very Low', 'Low', 'Moderate', 'High', 'Very High'][feature.properties.hazard_class])
        const { type, coordinates } = feature.toGeoJSON(x, y, 13).geometry
        for (const place of type === 'Point' ? [coordinates] : coordinates) {
          drawn.push([...toUtm.forward(place), feature.properties.hazard_class])
        }
      }
    }
  }
  expect(drawn).toHaveLength(wanted.length)
  for (const [x, y, col] of wanted) {
    const near = drawn.filter((d) => Math.hypot(d[0] - x, d[1] - y) < 2)
    expect(near.map((d) => d[2])).toContain(1 + (col % 5))
  }
  expect(fetched.sort()).toEqual(Object.keys(blocks).sort()) // each downloaded once
})

it('says so when a block cannot be downloaded, and tries again next time', async () => {
  let online = false
  vi.stubGlobal('fetch', async () => (online ? new Response(deflateSync(encode([[10, 10, 20]]))) : new Response('', { status: 500 })))
  const tile = buildingTiles({ base: 'http://x/', index: { block_cells: 256, blocks: ['0_0'] }, origin: ORIGIN, resolution: 30 })
  const map = { hazard: new Uint8Array(100).fill(3), grid: { origin: ORIGIN, width: 10, height: 10 } }
  const [lon, lat] = proj4('EPSG:4326', 'EPSG:32645').inverse([ORIGIN[0] + 10, ORIGIN[1] - 10])
  const at = [Math.floor((lon / 360 + 0.5) * 8192), Math.floor((0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * 8192)]
  await expect(tile(map, 13, ...at)).rejects.toMatchObject({ status: 503 })
  online = true
  expect((await tile(map, 13, ...at)).byteLength).toBeGreaterThan(0)
})

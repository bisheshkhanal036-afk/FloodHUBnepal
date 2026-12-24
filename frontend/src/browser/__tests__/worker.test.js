// The worker itself, with the data folder replaced by small made-up layers.
import { fromUrl } from 'geotiff'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('geotiff', () => ({ fromUrl: vi.fn() }))

const BOX = [83.9, 28.15, 84.04, 28.27]
const EVENTS = ['none', 'small', 'large'].map((key) => ({ key, label: key, attribution: key }))
const FLOODED = { none: 0, small: 5, large: 50 } // cells
const layer = (id, more) => ({ id, dtype: 'uint8', kind: 'linear', scale: 1, offset: 0, nodata: 255, attribution: id, ...more })
const manifest = {
  grid: { crs: 'EPSG:32645', resolution: 30, origin: [172650, 3173010], width: 2142, height: 2254 },
  regions: [{ id: 'r0', col: 0, row: 0, width: 2142, height: 2254 }],
  layers: [
    ...EVENTS.map(({ key }) => layer(`observed_${key}`)),
    layer('population_density', { dtype: 'uint16', kind: 'sqrt', scale: 40, nodata: 65535 }),
  ],
}

let reads
let open
let mostOpen
let call
beforeEach(async () => {
  reads = []
  open = mostOpen = 0
  const waiting = new Map()
  const self = { postMessage: ({ id, result, error }) => waiting.get(id)?.(error ? Promise.reject(error) : result) }
  vi.stubGlobal('self', self)
  vi.stubGlobal('fetch', async (url) => ({ ok: true, json: async () => (String(url).endsWith('manifest.json') ? manifest : EVENTS) }))
  fromUrl.mockImplementation(async (url) => ({ getImage: async () => ({ getWidth: () => 2142, getHeight: () => 2254, readRasters: async ({ window: [l, t, r, b] }) => {
    const id = url.match(/layers\/(\w+)\//)[1]
    reads.push(id)
    mostOpen = Math.max(mostOpen, ++open)
    await Promise.resolve()
    open--
    const size = (r - l) * (b - t)
    if (id === 'population_density') return [new Uint16Array(size).fill(65535).fill(40 * 400, 0, 10)]
    return [new Uint8Array(size).fill(1, 0, FLOODED[id.replace('observed_', '')])]
  } }) }))
  vi.resetModules()
  await import('../worker')
  let lastId = 0
  call = (method, args) => new Promise((resolve) => {
    waiting.set(++lastId, resolve)
    self.onmessage({ data: { id: lastId, method, args, dataUrl: 'http://x/data/' } })
  })
})
afterEach(() => vi.unstubAllGlobals())

it('finds matching floods one event at a time and keeps none of them in memory', async () => {
  const expected = [{ key: 'large', flooded_pixel_count: 50 }, { key: 'small', flooded_pixel_count: 5 }]
  expect(await call('matches', { bbox: BOX })).toEqual(expected)
  expect(mostOpen).toBe(1)
  expect(reads).toHaveLength(3)
  expect(await call('matches', { bbox: BOX })).toEqual(expected)
  expect(reads).toHaveLength(6) // read again, so not kept
})

it('decodes a 16-bit layer by the manifest, above what 8 bits could hold', async () => {
  const breaks = await call('breaks', { aoi: { bbox: BOX }, source: 'population_density' })
  expect(breaks).toMatchObject({ min: 160_000, max: 160_000, valid_pixel_count: 10 })
})

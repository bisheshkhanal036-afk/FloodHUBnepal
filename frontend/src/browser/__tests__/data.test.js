import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fromUrl } from 'geotiff'
import { MAX_AREA_KM2, findLayer, lookUp, openArea, readLayer } from '../data'

vi.mock('geotiff', () => ({ fromUrl: vi.fn() }))

const BOX = [83.9, 28.15, 84.04, 28.27]
const manifest = {
  grid: { crs: 'EPSG:32645', resolution: 30, origin: [172650, 3173010], width: 2142, height: 2254 },
  regions: [
    { id: 'west', col: 0, row: 0, width: 900, height: 2254 },
    { id: 'east', col: 900, row: 1400, width: 1242, height: 854 },
  ],
  layers: [{ id: 'twi', dtype: 'uint8', kind: 'linear', scale: 1, offset: 0, nodata: 255 }],
}

// Each cell of a test file holds a number that depends on its place on the national grid.
const codeAt = (col, row) => (col * 7 + row * 3) % 250
let cellsRead = 0
function serveRegions() {
  fromUrl.mockImplementation(async (url) => {
    const region = manifest.regions.find((r) => new URL(url).pathname.endsWith(`layers/twi/${r.id}.tif`))
    return { getImage: async () => ({ getWidth: () => region.width, getHeight: () => region.height, getTileWidth: () => 64, getTileHeight: () => 64, readRasters: async ({ window: [left, top, right, bottom] }) => {
      cellsRead += (right - left) * (bottom - top)
      const cells = new Uint8Array((right - left) * (bottom - top))
      for (let i = 0; i < cells.length; i++) {
        cells[i] = codeAt(region.col + left + (i % (right - left)), region.row + top + Math.floor(i / (right - left)))
      }
      return [cells]
    } }) }
  })
}

beforeEach(() => { fromUrl.mockReset() })

describe('openArea', () => {
  it('gives the grid the server gives for the same rectangle at 30 m', () => {
    // compute_aoi_grid(AOI(BOX).bounds_utm, 30)
    const { grid, areaKm2, inside } = openArea(manifest, { bbox: BOX })
    expect(grid).toEqual({ crs: 'EPSG:32645', resolution: 30, origin: [195540, 3131040], width: 470, height: 456 })
    expect(areaKm2).toBeCloseTo(192.18792622127518, 6)
    expect(inside).toBeNull()
  })
  it('measures a polygon without its hole and ignores heights', () => {
    const ring = (a, b) => [[a, 28.2, 0], [b, 28.2, 0], [b, 28.24, 0], [a, 28.24, 0], [a, 28.2, 0]]
    const area = (coordinates) => openArea(manifest, { bbox: BOX, polygon: { type: 'Polygon', coordinates } })
    const whole = area([ring(83.92, 84)])
    const holed = area([ring(83.92, 84), ring(83.95, 83.97)])
    expect(holed.areaKm2 / whole.areaKm2).toBeCloseTo(0.75, 4)
    const cells = (a) => a.inside.reduce((x, y) => x + y)
    expect(cells(holed) * 9e-4).toBeCloseTo(holed.areaKm2, 0)
  })
  it('refuses areas that are too large, malformed or outside Nepal', () => {
    expect(() => openArea(manifest, { bbox: [80, 26, 88, 30] })).toThrow(`exceeds the ${MAX_AREA_KM2} km² cap`)
    expect(() => openArea(manifest, { bbox: [80, 26, NaN, 30] })).toThrow(/four numbers/)
    expect(() => openArea(manifest, { bbox: BOX, polygon: { type: 'Point', coordinates: [84, 28] } })).toThrow(/Polygon/)
    expect(() => openArea(manifest, { bbox: [10, 10, 10.1, 10.1] })).toThrow(/outside the map data/)
  })
})

describe('readLayer', () => {
  it('joins regions and leaves nodata where none reaches', async () => {
    serveRegions()
    const area = openArea(manifest, { bbox: BOX })
    const { codes } = await readLayer('http://x/data/', manifest, area, 'twi')
    const { width, height, origin } = area.grid
    const [col, row] = [(origin[0] - 172650) / 30, (3173010 - origin[1]) / 30]
    const seen = { west: 0, east: 0, none: 0 }
    for (let i = 0; i < width * height; i++) {
      const [c, r] = [col + (i % width), row + Math.floor(i / width)]
      const where = c < 900 ? 'west' : r >= 1400 ? 'east' : 'none'
      seen[where]++
      if (codes[i] !== (where === 'none' ? 255 : codeAt(c, r))) throw new Error(`wrong cell ${c}, ${r}`)
    }
    expect(Math.min(...Object.values(seen))).toBeGreaterThan(0)
  })
  it('reads every cell inside a polygon, and skips tiles that lie wholly outside it', async () => {
    serveRegions()
    // A thin diagonal strip, across both regions.
    const ring = [[83.901, 28.151], [83.915, 28.151], [84.039, 28.269], [84.025, 28.269], [83.901, 28.151]]
    const area = openArea(manifest, { bbox: BOX, polygon: { type: 'Polygon', coordinates: [ring] } })
    cellsRead = 0
    const { codes } = await readLayer('http://x/data/', manifest, area, 'twi')
    const { width, height, origin } = area.grid
    const [col, row] = [(origin[0] - 172650) / 30, (3173010 - origin[1]) / 30]
    let checked = 0
    for (let i = 0; i < width * height; i++) {
      const [c, r] = [col + (i % width), row + Math.floor(i / width)]
      if (!area.inside[i] || (c >= 900 && r < 1400)) continue
      checked++
      if (codes[i] !== codeAt(c, r)) throw new Error(`wrong cell ${c}, ${r}`)
    }
    expect(checked).toBeGreaterThan(5000)
    expect(cellsRead).toBeLessThan(0.6 * width * height)
  })
  it('downloads a layer once, but tries again after a failure', async () => {
    fromUrl.mockRejectedValue(new Error('offline'))
    const area = openArea(manifest, { bbox: BOX })
    await expect(readLayer('http://x/data/', manifest, area, 'twi')).rejects.toMatchObject({ code: 'data_source_unavailable' })
    serveRegions()
    fromUrl.mockClear()
    const newer = { ...manifest, built: 6 }
    await readLayer('http://x/data/', newer, area, 'twi')
    await readLayer('http://x/data/', newer, area, 'twi')
    expect(fromUrl.mock.calls.filter(([url]) => url.includes('?v=6'))).toHaveLength(2) // one per region
  })
  it('gets past a download that fails once, by an address no cache knows', async () => {
    serveRegions()
    fromUrl.mockRejectedValueOnce(new Error('dropped'))
    await readLayer('http://x/data/', { ...manifest, built: 7 }, openArea(manifest, { bbox: BOX }), 'twi')
    const urls = fromUrl.mock.calls.map(([url]) => url).filter((url) => url.includes('?v=7'))
    expect(urls).toHaveLength(3)
    expect(urls.filter((url) => url.includes('&again='))).toHaveLength(1)
  })
  it('asks for a reload when the files are newer than the page, instead of drawing the wrong place', async () => {
    serveRegions()
    const area = openArea(manifest, { bbox: BOX })
    const old = { ...manifest, regions: manifest.regions.map((r) => ({ ...r, height: r.height - 100 })) }
    await expect(readLayer('http://x/data/', old, area, 'twi')).rejects.toMatchObject({ code: 'map_data_updated', message: /Reload/ })
  })
})

it.each([
  ['the data folder without a base', undefined, 'https://me.github.io/khola/data/layers/twi/'],
  ['a relative base, as stage_pages_site.py writes it', '../../khola-layers-1/', 'https://me.github.io/khola-layers-1/layers/twi/'],
  ['a root-relative base', '/khola-layers-1/', 'https://me.github.io/khola-layers-1/layers/twi/'],
  ['an absolute base', 'https://other.example/maps/', 'https://other.example/maps/layers/twi/'],
])('reads a layer from %s', async (_, base, folder) => {
  serveRegions()
  const split = { ...manifest, layers: [{ ...manifest.layers[0], ...(base && { base }) }] }
  await readLayer('https://me.github.io/khola/data/', split, openArea(split, { bbox: BOX }), 'twi')
  expect(fromUrl.mock.calls.map(([url]) => url).sort()).toEqual([`${folder}east.tif?v=0`, `${folder}west.tif?v=0`])
})

it('names the criterion that this version lacks', () => {
  expect(() => findLayer(manifest, 'ndvi')).toThrow(/NDVI.* is not available in this version/)
})

it('looks up values in an array of the wanted type', () => {
  expect(lookUp(Uint8Array.from([1, 0]), [5, NaN])).toEqual(Float32Array.from([NaN, 5]))
  expect(lookUp(Uint8Array.from([1, 0]), [5, 3], Uint8Array)).toEqual(Uint8Array.from([3, 5]))
})

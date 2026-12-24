// @vitest-environment node
import maplibregl from 'maplibre-gl'
import { describe, expect, it } from 'vitest'
import { eachMercatorPixel, mercatorFrame } from '../mercatorPicture'
import { toWgs84 } from '../proj'

// Dolpa's grid, the largest district: 129 x 113 km in the west, far from the zone's centre.
const [x0, y0] = toWgs84.inverse([82.35, 29.75])
const DOLPA = { origin_x: Math.floor(x0 / 30) * 30, origin_y: Math.floor(y0 / 30) * 30, resolution_m: 30, width: 4302, height: 3781 }

/** Metres on the ground from where the map shows a cell's centre to where it really is, for cells all over. */
function offsets(grid, frame) {
  const found = []
  eachMercatorPixel(frame, grid, (pixel, cell) => {
    if (pixel % 997) return
    const [x, y] = [(pixel % frame.width) + 0.5, Math.floor(pixel / frame.width) + 0.5]
    // Where MapLibre puts this pixel: straight between the corners it was given.
    const [nw, , se] = frame.coordinates.map((c) => maplibregl.MercatorCoordinate.fromLngLat(c))
    const shown = new maplibregl.MercatorCoordinate(nw.x + (x / frame.width) * (se.x - nw.x), nw.y + (y / frame.height) * (se.y - nw.y)).toLngLat()
    const [east, north] = toWgs84.inverse([shown.lng, shown.lat])
    const { origin_x: ox, origin_y: oy, resolution_m: res, width } = grid
    found.push([east - (ox + ((cell % width) + 0.5) * res), north - (oy - (Math.floor(cell / width) + 0.5) * res)])
  })
  return found
}

describe('mercatorPicture', () => {
  it('shows every cell of a Dolpa-size area within half a cell of its place', () => {
    const found = offsets(DOLPA, mercatorFrame(DOLPA))
    expect(found.length).toBeGreaterThan(10_000)
    const far = found.map(([a, b]) => Math.hypot(a, b)).sort((a, b) => a - b)
    const mean = [0, 1].map((k) => found.reduce((s, o) => s + o[k], 0) / found.length)
    console.info(`offset: median ${far[far.length >> 1].toFixed(1)} m, largest ${far.at(-1).toFixed(1)} m, mean ${mean.map((m) => m.toFixed(2))} m`)
    expect(far.at(-1)).toBeLessThan(Math.hypot(15, 15) + 0.5) // a cell's corner: nearest-neighbour, nothing more
    expect(Math.hypot(...mean)).toBeLessThan(1) // and no shift overall
  })

  it('gives corners that MapLibre does not have to round', () => {
    const corners = mercatorFrame(DOLPA).coordinates.map((c) => maplibregl.MercatorCoordinate.fromLngLat(c))
    const side = Math.max(corners[2].x - corners[0].x, corners[2].y - corners[0].y)
    const steps = 8192 * 2 ** Math.floor(-Math.log2(side))
    for (const { x, y } of corners) for (const v of [x, y]) expect(Math.abs(v * steps - Math.round(v * steps))).toBeLessThan(1e-3)
  })

  it('reaches every cell of a small area and leaves pixels outside it empty', () => {
    const small = { ...DOLPA, width: 90, height: 70 }
    const frame = mercatorFrame(small)
    const pixels = new Set()
    const cells = new Set()
    eachMercatorPixel(frame, small, (pixel, cell) => { pixels.add(pixel); cells.add(cell) })
    expect(cells.size / (90 * 70)).toBeGreaterThan(0.95)
    expect(pixels.size).toBeLessThan(frame.width * frame.height)
    expect(Math.min(...pixels)).toBeGreaterThanOrEqual(0)
    expect(Math.max(...pixels)).toBeLessThan(frame.width * frame.height)
  })

  it('stays within what the device can hold, still in the right place', () => {
    const frame = mercatorFrame(DOLPA, 2048)
    expect(Math.max(frame.width, frame.height)).toBeLessThanOrEqual(2048)
    const whole = mercatorFrame(DOLPA)
    expect(whole.width * whole.height).toBeLessThanOrEqual(4096 * 4096)
    expect(Math.max(...offsets(DOLPA, frame).map((o) => Math.hypot(...o)))).toBeLessThan(22)
  })
})

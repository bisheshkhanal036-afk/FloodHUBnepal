// Draws a UTM raster as a Web Mercator picture, the projection of the map under it.
//
// MapLibre stretches a picture between four corners. A UTM grid does not fit that way: a
// large district ended up as much as 330 m from its place. Here every pixel looks up the
// cell that is really under it. Only the picture changes: values and downloads stay in UTM.
import { fromArrayBuffer } from 'geotiff'
import { toWgs84 } from './proj'

const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6378137
// MapLibre rounds the corners to this many steps across the zoom level that holds the picture.
const TILE_STEPS = 8192
// Exact positions are worked out every so many pixels, and in between by interpolation.
const STEP = 32
// The largest canvas that Safari on a phone can hold.
const MAX_PIXELS = 4096 * 4096

// The world as a square from 0 to 1, with y downwards, as MapLibre has it.
const toMercator = ([lng, lat]) => [
  (180 + lng) / 360,
  (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2,
]
const toLngLat = ([x, y]) => [
  x * 360 - 180,
  (360 / Math.PI) * Math.atan(Math.exp((1 - 2 * y) * Math.PI)) - 90,
]

/** The upright Mercator rectangle around a grid, and the size of its picture: about one pixel per cell. */
export function mercatorFrame({ origin_x: ox, origin_y: oy, resolution_m: res, width, height }, maxSide = Infinity) {
  // The grid's edges are curves on the map, so points along them count, not only the corners.
  const edge = Array.from({ length: 33 }, (_, i) => i / 32)
  const points = edge.flatMap((t) => [[t, 0], [t, 1], [0, t], [1, t]])
    .map(([u, v]) => toMercator(toWgs84.forward([ox + u * width * res, oy - v * height * res])))
  const xs = points.map(([x]) => x)
  const ys = points.map(([, y]) => y)
  let [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  // Growing to whole steps can need the next zoom level, with larger steps, so do it twice.
  for (let i = 0; i < 2; i++) {
    const step = 2 ** -Math.max(0, Math.floor(-Math.log2(Math.max(right - left, bottom - top)))) / TILE_STEPS
    left = Math.floor(left / step) * step
    top = Math.floor(top / step) * step
    right = Math.ceil(right / step) * step
    bottom = Math.ceil(bottom / step) * step
  }
  const latitude = toLngLat([left, (top + bottom) / 2])[1]
  const cell = res / (EARTH_CIRCUMFERENCE_M * Math.cos((latitude * Math.PI) / 180))
  const [across, down] = [(right - left) / cell, (bottom - top) / cell]
  const shrink = Math.min(1, maxSide / Math.max(across, down), Math.sqrt(MAX_PIXELS / (across * down)))
  return {
    left, top, right, bottom,
    width: Math.max(1, Math.floor(across * shrink)),
    height: Math.max(1, Math.floor(down * shrink)),
    // Clockwise from the north-west, as MapLibre wants them.
    coordinates: [[left, top], [right, top], [right, bottom], [left, bottom]].map(toLngLat),
  }
}

/** Calls draw(pixel, cell) for every pixel of the picture that has a grid cell under its centre. */
export function eachMercatorPixel(frame, { origin_x: ox, origin_y: oy, resolution_m: res, width, height }, draw) {
  const pixelWidth = (frame.right - frame.left) / frame.width
  const pixelHeight = (frame.bottom - frame.top) / frame.height
  const nodes = Math.ceil(frame.width / STEP) + 1
  /** Column and row on the grid, as fractions, at every STEP-th pixel along one line. */
  const lineAt = (y) => {
    const line = new Float64Array(nodes * 2)
    for (let i = 0; i < nodes; i++) {
      const [east, north] = toWgs84.inverse(toLngLat([frame.left + i * STEP * pixelWidth, frame.top + y * pixelHeight]))
      line[2 * i] = (east - ox) / res
      line[2 * i + 1] = (oy - north) / res
    }
    return line
  }
  let above
  let below = lineAt(0)
  for (let y = 0; y < frame.height; y++) {
    if (y % STEP === 0) [above, below] = [below, lineAt(y + STEP)]
    const v = ((y % STEP) + 0.5) / STEP
    for (let x = 0; x < frame.width; x++) {
      const i = 2 * Math.floor(x / STEP)
      const u = ((x % STEP) + 0.5) / STEP
      const at = (k) => (1 - v) * ((1 - u) * above[k] + u * above[k + 2]) + v * ((1 - u) * below[k] + u * below[k + 2])
      const col = Math.floor(at(i))
      const row = Math.floor(at(i + 1))
      if (col >= 0 && row >= 0 && col < width && row < height) draw(y * frame.width + x, row * width + col)
    }
  }
}

/** A one-band GeoTIFF on `grid` as { dataUrl, coordinates } for a MapLibre image source. Nodata is transparent. */
export async function geoTiffToMercatorPicture(bytes, { grid, nodata, colorFn, maxSide }) {
  const image = await (await fromArrayBuffer(bytes)).getImage()
  const [raster] = await image.readRasters()
  const frame = mercatorFrame(grid, maxSide)
  const canvas = document.createElement('canvas')
  canvas.width = frame.width
  canvas.height = frame.height
  const context = canvas.getContext('2d')
  const picture = context.createImageData(frame.width, frame.height)
  eachMercatorPixel(frame, grid, (pixel, cell) => {
    if (raster[cell] === nodata) return
    const [r, g, b] = colorFn(raster[cell])
    const at = pixel * 4
    picture.data[at] = r
    picture.data[at + 1] = g
    picture.data[at + 2] = b
    picture.data[at + 3] = 255
  })
  context.putImageData(picture, 0, 0)
  return { dataUrl: canvas.toDataURL('image/png'), coordinates: frame.coordinates }
}

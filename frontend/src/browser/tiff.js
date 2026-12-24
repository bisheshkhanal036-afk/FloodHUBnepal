// Writes one band as a compressed GeoTIFF that GIS programs can open.

const ROWS_PER_STRIP = 256
const WRITERS = {
  2: (values) => new TextEncoder().encode(`${values}\0`),
  3: (values) => new Uint8Array(Uint16Array.from(values).buffer),
  4: (values) => new Uint8Array(Uint32Array.from(values).buffer),
  12: (values) => new Uint8Array(Float64Array.from(values).buffer),
}
const ITEM_BYTES = { 2: 1, 3: 2, 4: 4, 12: 8 }

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/** `cells` is a Uint8Array or Float32Array, row by row from the north-west. Returns a Blob. */
export async function writeGeoTiff(cells, { crs, origin, resolution, width, height }, nodata) {
  const strips = []
  for (let row = 0; row < height; row += ROWS_PER_STRIP) {
    strips.push(await deflate(cells.subarray(row * width, Math.min(height, row + ROWS_PER_STRIP) * width)))
  }
  const [SHORT, LONG, TEXT, DOUBLE] = [3, 4, 2, 12]
  const entries = [ // [tag, type, values], in tag order
    [256, LONG, [width]],
    [257, LONG, [height]],
    [258, SHORT, [cells.BYTES_PER_ELEMENT * 8]],
    [259, SHORT, [8]], // deflate
    [262, SHORT, [1]],
    [273, LONG, strips.map(() => 0)], // filled in below
    [277, SHORT, [1]],
    [278, LONG, [ROWS_PER_STRIP]],
    [279, LONG, strips.map((s) => s.length)],
    [339, SHORT, [cells instanceof Float32Array ? 3 : 1]],
    [33550, DOUBLE, [resolution, resolution, 0]],
    [33922, DOUBLE, [0, 0, 0, origin[0], origin[1], 0]],
    [34735, SHORT, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, Number(crs.split(':')[1])]],
    [42113, TEXT, String(nodata)],
  ]

  // Values longer than 4 bytes go after the list of tags.
  const listEnd = 8 + 2 + entries.length * 12 + 4
  const size = (type, values) => Math.ceil(WRITERS[type](values).length / 8) * 8
  const headerBytes = entries.reduce((sum, [, type, values]) => sum + size(type, values), Math.ceil(listEnd / 8) * 8)
  let next = headerBytes
  entries.find(([tag]) => tag === 273)[2] = strips.map((strip) => (next += strip.length) - strip.length)

  const header = new Uint8Array(headerBytes)
  const view = new DataView(header.buffer)
  view.setUint16(0, 0x4949, true) // little-endian
  view.setUint16(2, 42, true)
  view.setUint32(4, 8, true)
  view.setUint16(8, entries.length, true)
  let free = Math.ceil(listEnd / 8) * 8
  entries.forEach(([tag, type, values], i) => {
    const at = 10 + i * 12
    const bytes = WRITERS[type](values)
    view.setUint16(at, tag, true)
    view.setUint16(at + 2, type, true)
    view.setUint32(at + 4, bytes.length / ITEM_BYTES[type], true)
    if (bytes.length <= 4) header.set(bytes, at + 8)
    else {
      view.setUint32(at + 8, free, true)
      header.set(bytes, free)
      free += size(type, values)
    }
  })
  return new Blob([header, ...strips], { type: 'image/tiff' })
}

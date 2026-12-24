// @vitest-environment node
import { fromArrayBuffer } from 'geotiff'
import { describe, expect, it } from 'vitest'
import { writeGeoTiff } from '../tiff'

const read = async (blob) => (await fromArrayBuffer(await blob.arrayBuffer())).getImage()
const grid = (width, height) => ({ crs: 'EPSG:32645', origin: [172650, 3173010], resolution: 30, width, height })

describe('writeGeoTiff', () => {
  it('keeps the values, position and nodata of a map longer than one strip', async () => {
    const cells = Float32Array.from({ length: 3 * 600 }, (_, i) => (i % 7 ? i / 1800 : -9999))
    const image = await read(await writeGeoTiff(cells, grid(3, 600), -9999))
    expect([image.getWidth(), image.getHeight(), image.getGDALNoData()]).toEqual([3, 600, -9999])
    expect(image.getOrigin().slice(0, 2)).toEqual([172650, 3173010])
    expect(image.getResolution().slice(0, 2)).toEqual([30, -30])
    expect(image.getGeoKeys().ProjectedCSTypeGeoKey).toBe(32645)
    expect((await image.readRasters())[0]).toEqual(cells)
  })
  it('writes classes as single bytes', async () => {
    const cells = Uint8Array.from([0, 1, 2, 3, 4, 5])
    const image = await read(await writeGeoTiff(cells, grid(3, 2), 0))
    expect(image.getGDALNoData()).toBe(0)
    expect((await image.readRasters())[0]).toEqual(cells)
  })
})

import { describe, expect, it } from 'vitest'
import {
  approxBboxAreaKm2,
  approxPolygonAreaKm2,
  bboxToPolygon,
  cornersToBbox,
  pointsToBbox,
  polygonCentroid,
  ringToPolygon,
} from '../geo'

describe('cornersToBbox', () => {
  it('normalizes two corners regardless of drag direction', () => {
    expect(cornersToBbox([85.3, 27.7], [85.31, 27.71])).toEqual([85.3, 27.7, 85.31, 27.71])
    // Dragged the OTHER way (bottom-right to top-left) -- must produce the same bbox.
    expect(cornersToBbox([85.31, 27.71], [85.3, 27.7])).toEqual([85.3, 27.7, 85.31, 27.71])
  })
})

describe('bboxToPolygon', () => {
  it('produces a closed 5-point rectangular ring', () => {
    const polygon = bboxToPolygon([0, 0, 10, 20])
    expect(polygon.type).toBe('Polygon')
    const ring = polygon.coordinates[0]
    expect(ring).toHaveLength(5)
    expect(ring[0]).toEqual(ring[4]) // closed
    expect(ring).toEqual([
      [0, 0],
      [10, 0],
      [10, 20],
      [0, 20],
      [0, 0],
    ])
  })
})

describe('pointsToBbox', () => {
  it('computes the bounding box of arbitrary, unordered points', () => {
    const points = [
      [5, 5],
      [0, 10],
      [10, 0],
      [3, 3],
    ]
    expect(pointsToBbox(points)).toEqual([0, 0, 10, 10])
  })
})

describe('ringToPolygon', () => {
  it('closes an open ring by repeating the first point', () => {
    const ring = [
      [0, 0],
      [1, 0],
      [1, 1],
    ]
    const polygon = ringToPolygon(ring)
    const closed = polygon.coordinates[0]
    expect(closed).toHaveLength(4)
    expect(closed[3]).toEqual([0, 0])
  })

  it('leaves an already-closed ring unchanged (no duplicate extra point)', () => {
    const ring = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ]
    const polygon = ringToPolygon(ring)
    expect(polygon.coordinates[0]).toHaveLength(4)
  })
})

describe('polygonCentroid', () => {
  it('averages a Polygon exterior ring vertices', () => {
    const geometry = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
      ],
    }
    expect(polygonCentroid(geometry)).toEqual([5, 5])
  })

  it('uses only the FIRST polygon part of a MultiPolygon', () => {
    const geometry = {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
          ],
        ],
        [
          [
            [100, 100],
            [102, 100],
            [102, 102],
          ],
        ],
      ],
    }
    expect(polygonCentroid(geometry)).toEqual([1, 1])
  })
})

describe('approxBboxAreaKm2', () => {
  it('is roughly correct for a bbox spanning a known real distance near the equator', () => {
    // ~0.1 deg lng x 0.1 deg lat near the equator is roughly 11.1km x 11.1km.
    const area = approxBboxAreaKm2([0, 0, 0.1, 0.1])
    expect(area).toBeGreaterThan(100)
    expect(area).toBeLessThan(140)
  })

  it('shrinks the same lng/lat span further from the equator (cos(lat) scaling)', () => {
    const equatorArea = approxBboxAreaKm2([0, 0, 0.1, 0.1])
    const highLatArea = approxBboxAreaKm2([0, 60, 0.1, 60.1])
    expect(highLatArea).toBeLessThan(equatorArea)
  })
})

describe('approxPolygonAreaKm2', () => {
  it('returns 0 for fewer than 3 points', () => {
    expect(approxPolygonAreaKm2([])).toBe(0)
    expect(approxPolygonAreaKm2([[0, 0]])).toBe(0)
    expect(
      approxPolygonAreaKm2([
        [0, 0],
        [1, 1],
      ])
    ).toBe(0)
  })

  it('matches approxBboxAreaKm2 for a rectangle expressed as a ring', () => {
    const bbox = [0, 0, 0.1, 0.1]
    const ring = [
      [bbox[0], bbox[1]],
      [bbox[2], bbox[1]],
      [bbox[2], bbox[3]],
      [bbox[0], bbox[3]],
    ]
    expect(approxPolygonAreaKm2(ring)).toBeCloseTo(approxBboxAreaKm2(bbox), 5)
  })

  it('is unaffected by winding order (clockwise vs counter-clockwise)', () => {
    const ring = [
      [0, 0],
      [0.1, 0],
      [0.1, 0.1],
      [0, 0.1],
    ]
    const reversed = [...ring].reverse()
    expect(approxPolygonAreaKm2(ring)).toBeCloseTo(approxPolygonAreaKm2(reversed), 10)
  })
})

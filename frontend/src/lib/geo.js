// Client-side geometry helpers for the "draw a bbox" AOI path.
//
// AREA_CAP_KM2 mirrors schemas/aoi.schema.json's max_area_km2 default /
// backend/app/common/aoi.py's MAX_AREA_KM2 — kept as a literal constant
// here (not fetched from the backend) since it's a fixed schema default,
// not runtime config; the backend's own POST endpoints remain the
// authoritative check regardless of what this constant says.
export const AREA_CAP_KM2 = 1000.0

/**
 * Approximate area of a EPSG:4326 bbox in km^2, via an equirectangular
 * (flat-earth) approximation scaled by the bbox's mean latitude. This is
 * deliberately NOT the same UTM-reprojected calculation
 * backend/app/data/aoi.py's AOI.area_km2 performs (SPEC.md, "CRS
 * convention": area must be computed in EPSG:32645, never raw degrees)
 * -- doing that precisely in the browser would need a real UTM
 * projection of all 4 corners for a result that's only ever used here
 * as a fast pre-submit warning. The backend's own area-cap check (same
 * endpoints this app calls) is what actually enforces the cap; this is
 * just close enough to warn the user before they submit, not the
 * authority on whether a request will be accepted.
 */
export function approxBboxAreaKm2([minLng, minLat, maxLng, maxLat]) {
  const meanLatRad = ((minLat + maxLat) / 2) * (Math.PI / 180)
  const metersPerDegLng = 111_320 * Math.cos(meanLatRad)
  const metersPerDegLat = 110_540
  const widthM = (maxLng - minLng) * metersPerDegLng
  const heightM = (maxLat - minLat) * metersPerDegLat
  return Math.abs(widthM * heightM) / 1_000_000
}

/** Normalizes two arbitrary drag corners into [minLng, minLat, maxLng, maxLat]. */
export function cornersToBbox([lng1, lat1], [lng2, lat2]) {
  return [Math.min(lng1, lng2), Math.min(lat1, lat2), Math.max(lng1, lng2), Math.max(lat1, lat2)]
}

/** Bounding box (EPSG:4326) of an arbitrary array of [lng, lat] points -- a free-drawn polygon's own vertices, or an imported geometry's ring. */
export function pointsToBbox(points) {
  let minLng = Infinity
  let minLat = Infinity
  let maxLng = -Infinity
  let maxLat = -Infinity
  for (const [lng, lat] of points) {
    if (lng < minLng) minLng = lng
    if (lng > maxLng) maxLng = lng
    if (lat < minLat) minLat = lat
    if (lat > maxLat) maxLat = lat
  }
  return [minLng, minLat, maxLng, maxLat]
}

/**
 * Approximate area of an EPSG:4326 polygon ring in km^2, via the same
 * equirectangular (flat-earth) approximation `approxBboxAreaKm2` above
 * uses, scaled by the ring's own mean latitude, then the planar shoelace
 * formula on the resulting locally-projected meters. Same caveat as
 * approxBboxAreaKm2: a fast pre-submit warning only, never the
 * authoritative check (that's always the backend's own UTM-reprojected
 * AOI.area_km2 -- SPEC.md's CRS convention).
 */
export function approxPolygonAreaKm2(ring) {
  if (ring.length < 3) return 0
  const meanLatRad = (ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length) * (Math.PI / 180)
  const metersPerDegLng = 111_320 * Math.cos(meanLatRad)
  const metersPerDegLat = 110_540
  const projected = ring.map(([lng, lat]) => [lng * metersPerDegLng, lat * metersPerDegLat])

  let twiceArea = 0
  for (let i = 0; i < projected.length; i++) {
    const [x1, y1] = projected[i]
    const [x2, y2] = projected[(i + 1) % projected.length]
    twiceArea += x1 * y2 - x2 * y1
  }
  return Math.abs(twiceArea) / 2 / 1_000_000
}

/** A closed ring (first point repeated as last, if not already) as a GeoJSON Polygon, for map preview layers -- the free-drawn-polygon analog of bboxToPolygon above. */
export function ringToPolygon(ring) {
  const closed =
    ring.length > 0 &&
    (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])
      ? [...ring, ring[0]]
      : ring
  return { type: 'Polygon', coordinates: [closed] }
}

/** A bbox as a closed GeoJSON Polygon ring, for map preview/highlight layers. */
export function bboxToPolygon([minLng, minLat, maxLng, maxLat]) {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  }
}

/**
 * A cheap approximate centroid (plain average of the exterior ring's own
 * vertices, not a true area-weighted centroid) for a GeoJSON Polygon or
 * MultiPolygon -- good enough for placing a marker/highlight point on a
 * small building footprint (a shelter candidate's own geometry, which
 * this exists for), not precise enough for anything measurement-related.
 * MultiPolygon uses only its first polygon's exterior ring, since a real
 * building footprint from this app's own OSM source is never genuinely
 * multi-part.
 */
export function polygonCentroid(geometry) {
  const ring = geometry.type === 'MultiPolygon' ? geometry.coordinates[0][0] : geometry.coordinates[0]
  let sumLng = 0
  let sumLat = 0
  for (const [lng, lat] of ring) {
    sumLng += lng
    sumLat += lat
  }
  return [sumLng / ring.length, sumLat / ring.length]
}

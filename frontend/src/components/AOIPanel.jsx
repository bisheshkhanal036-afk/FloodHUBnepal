// AOI selection: "Draw area" (click-drag a rectangle on the map, handled
// by MapView) vs "Select basin" (fetch GET /api/basins once per level,
// click a polygon on the map) vs "Select district" (fetch GET
// /api/districts once, click a polygon on the map). This panel owns the
// tab toggle, the basin-level toggle, the basins/districts fetches
// (each triggered lazily -- only once the user actually opens that tab,
// so "Draw area" never waits on either), and the area-cap / selection
// summary text; MapView owns the actual map-canvas drawing/click
// interactions.
import { useEffect, useState } from 'react'
import shp from 'shpjs'
import { listBasins, listDistricts } from '../api/client'
import { AREA_CAP_KM2, GRID_CAP_KM2, approxBboxAreaKm2, approxPolygonAreaKm2, pointsToBbox } from '../lib/geo'
import { SUPPORT_STATUS_COLORS, SUPPORT_STATUS_LABELS, DISTRICT_FILL_COLOR } from '../lib/colorRamp'
import { useAppState } from '../state/AppStateContext'
import ErrorNotice from './ErrorNotice'
import ModeToggle from './ModeToggle'

const AOI_MODES = [
  ['draw', 'Draw area'],
  ['basin', 'Select basin'],
  ['district', 'Select district'],
]
const DRAW_SHAPES = [
  ['rectangle', 'Rectangle'],
  ['polygon', 'Polygon'],
]
const BASIN_LEVELS = [
  [8, 'Level 8 (coarser)'],
  [9, 'Level 9 (finer)'],
]

const MAX_IMPORT_MB = 10

/** Every [lng, lat] vertex in a Polygon's or MultiPolygon's coordinates, for its bounding box. */
const collectPoints = (geometry) => geometry.coordinates.flat(geometry.type === 'Polygon' ? 1 : 2)

/** Sum of each polygon part's own exterior-ring area -- unlike collectPoints, area genuinely needs each ring kept separate and in order (the shoelace formula), not one flattened bag of points. */
function polygonAreaKm2(geometry) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  return polygons.reduce((sum, rings) => sum + approxPolygonAreaKm2(rings[0]), 0)
}

/**
 * Parses an uploaded AOI file into a GeoJSON Polygon/MultiPolygon
 * geometry -- a plain .geojson/.json (JSON.parse, same trust level as
 * every other client-side GeoJSON this app already reads) or a zipped
 * Shapefile bundle (.zip containing .shp/.shx/.dbf, parsed client-side
 * via shpjs). A raw .shp alone is deliberately NOT accepted: a Shapefile
 * is a multi-file format (.shp/.shx/.dbf, usually .prj too) and a single
 * file input can't hand over the sibling files without a zip wrapper.
 * Takes only the FIRST polygon feature found -- an AOI is one shape, not
 * a multi-feature layer.
 */
export async function parseAOIFile(file) {
  if (file.size > MAX_IMPORT_MB * 1024 * 1024) throw new Error(`This file is larger than ${MAX_IMPORT_MB} MB. Simplify the outline and try again.`)
  const name = file.name.toLowerCase()
  let parsed
  if (name.endsWith('.zip')) {
    parsed = await shp(await file.arrayBuffer())
  } else if (name.endsWith('.geojson') || name.endsWith('.json')) {
    try {
      parsed = JSON.parse(await file.text())
    } catch {
      throw new Error('This file is not valid GeoJSON.')
    }
  } else {
    throw new Error('Unsupported file type -- upload a .geojson/.json file, or a zipped Shapefile (.zip containing .shp/.shx/.dbf).')
  }

  // shpjs returns a FeatureCollection normally, or an ARRAY of them if the
  // zip contained multiple layers -- take the first layer's first feature.
  const collection = Array.isArray(parsed) ? parsed[0] : parsed
  const feature =
    collection?.type === 'FeatureCollection'
      ? collection.features?.[0]
      : collection?.type === 'Feature'
        ? collection
        : { type: 'Feature', geometry: collection }

  const geometry = feature?.geometry
  if (!geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) {
    throw new Error(`No usable Polygon/MultiPolygon geometry found (got ${geometry?.type || 'nothing'}).`)
  }
  let points = []
  try {
    points = collectPoints(geometry)
  } catch {
    // Not nested as GeoJSON asks: refused below.
  }
  const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
  if (points.length < 4 || !points.every(isPoint)) throw new Error('The outline in this file is incomplete or damaged.')
  if (!points.every(([lng, lat]) => Math.abs(lng) <= 180 && Math.abs(lat) <= 90)) {
    throw new Error('The coordinates are not longitude and latitude. Export the file in WGS 84 (EPSG:4326).')
  }
  return geometry
}

export default function AOIPanel() {
  const { state, dispatch } = useAppState()
  const [importStatus, setImportStatus] = useState('idle') // idle | loading | error
  const [importError, setImportError] = useState(null)

  async function handleImportAOI(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // so re-selecting the SAME file after fixing/replacing it still fires onChange
    if (!file) return
    setImportStatus('loading')
    setImportError(null)
    try {
      const geometry = await parseAOIFile(file)
      const areaKm2 = polygonAreaKm2(geometry)
      if (areaKm2 > AREA_CAP_KM2) {
        dispatch({
          type: 'SET_AREA_WARNING',
          message: `Imported area is approximately ${areaKm2.toFixed(1)} km², which exceeds the ${AREA_CAP_KM2} km² cap.`,
        })
        setImportStatus('idle')
        return
      }
      const bbox = pointsToBbox(collectPoints(geometry))
      const boxKm2 = approxBboxAreaKm2(bbox)
      if (boxKm2 > GRID_CAP_KM2) {
        dispatch({
          type: 'SET_AREA_WARNING',
          message: `The rectangle around this outline is approximately ${boxKm2.toFixed(0)} km², which exceeds the ${GRID_CAP_KM2} km² cap.`,
        })
        setImportStatus('idle')
        return
      }
      dispatch({ type: 'SET_AOI', aoi: { bbox, polygon: geometry, source: 'upload' } })
      setImportStatus('idle')
    } catch (err) {
      setImportError(err)
      setImportStatus('error')
    }
  }

  function loadBasins() {
    dispatch({ type: 'BASINS_LOADING' })
    listBasins(state.basinLevel)
      .then((data) => dispatch({ type: 'BASINS_LOADED', data }))
      .catch((error) => dispatch({ type: 'BASINS_ERROR', error }))
  }

  function loadDistricts() {
    dispatch({ type: 'DISTRICTS_LOADING' })
    listDistricts()
      .then((data) => dispatch({ type: 'DISTRICTS_LOADED', data }))
      .catch((error) => dispatch({ type: 'DISTRICTS_ERROR', error }))
  }

  useEffect(() => {
    if (state.aoiMode !== 'basin' || state.basins.status !== 'idle') return
    loadBasins()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadBasins reads state.basinLevel fresh each call; the retry button below calls it directly instead of going through this effect
  }, [state.aoiMode, state.basinLevel, state.basins.status, dispatch])

  useEffect(() => {
    if (state.aoiMode !== 'district' || state.districts.status !== 'idle') return
    loadDistricts()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the retry button below calls loadDistricts directly instead of going through this effect
  }, [state.aoiMode, state.districts.status, dispatch])

  return (
    <div className="aoi-panel">
      <ModeToggle
        className="mode-toggle--triple"
        options={AOI_MODES}
        value={state.aoiMode}
        onChange={(mode) => dispatch({ type: 'SET_AOI_MODE', mode })}
      />

      {state.aoiMode === 'draw' && (
        <>
          <ModeToggle
            className="mode-toggle--sub"
            options={DRAW_SHAPES}
            value={state.drawShape}
            onChange={(shape) => dispatch({ type: 'SET_DRAW_SHAPE', shape })}
          />
          {state.drawShape === 'rectangle' ? (
            <p className="panel__hint">Click and drag on the map to draw a rectangular area (max {AREA_CAP_KM2} km²).</p>
          ) : (
            <>
              <p className="panel__hint">
                Click on the map to place each corner of a free-form area (max {AREA_CAP_KM2} km²). Click the first
                point again to close it, or press Esc to cancel.
              </p>
              <button
                type="button"
                className="link-button"
                onClick={() => dispatch({ type: 'REQUEST_FINISH_POLYGON' })}
              >
                Finish shape
              </button>
            </>
          )}
        </>
      )}
      {state.aoiMode === 'basin' && (
        <>
          <ModeToggle
            className="mode-toggle--sub"
            options={BASIN_LEVELS}
            value={state.basinLevel}
            onChange={(level) => dispatch({ type: 'SET_BASIN_LEVEL', level })}
          />
          {state.basins.status === 'loading' && <p className="panel__hint">Loading basins…</p>}
          {state.basins.status === 'error' && (
            <ErrorNotice error={state.basins.error} fallback="Could not load basins." onRetry={loadBasins} />
          )}
          {state.basins.status === 'loaded' && (
            <>
              <p className="panel__hint">Click a basin on the map to select it as the AOI.</p>
              <ul className="legend legend--inline">
                {Object.entries(SUPPORT_STATUS_LABELS).map(([status, label]) => (
                  <li key={status}>
                    <span className="legend__swatch" style={{ background: SUPPORT_STATUS_COLORS[status] }} />
                    {label}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      {state.aoiMode === 'district' && (
        <>
          {state.districts.status === 'loading' && <p className="panel__hint">Loading districts…</p>}
          {state.districts.status === 'error' && (
            <ErrorNotice error={state.districts.error} fallback="Could not load districts." onRetry={loadDistricts} />
          )}
          {state.districts.status === 'loaded' && (
            <>
              <p className="panel__hint">Click one of Nepal's 77 districts on the map to select it as the AOI.</p>
              <ul className="legend legend--inline">
                <li>
                  <span className="legend__swatch" style={{ background: DISTRICT_FILL_COLOR }} />
                  District
                </li>
              </ul>
            </>
          )}
        </>
      )}

      {/* Independent of the tabs above -- an alternative way to SET the
          AOI (a 4th input path alongside draw/basin/district), not a
          4th mode of its own: importing doesn't need a persistent "you
          are now in import mode" state the way drawing/clicking a
          basin does, it's a one-shot action that then behaves exactly
          like any other AOI (source: 'upload', mirrored end to end in
          MapView.jsx/AppStateContext.jsx alongside 'draw'). */}
      <div className="aoi-import">
        <label className="aoi-import__label" htmlFor="aoi-import-input">
          Or import an AOI
        </label>
        <input
          id="aoi-import-input"
          type="file"
          accept=".geojson,.json,.zip"
          onChange={handleImportAOI}
          disabled={importStatus === 'loading'}
        />
        <p className="panel__hint">GeoJSON (.geojson/.json), or a zipped Shapefile (.zip containing .shp/.shx/.dbf).</p>
        {importStatus === 'loading' && <p className="panel__hint">Reading file…</p>}
        {importStatus === 'error' && (
          <p className="field-error" role="alert">Could not use that file. {importError?.message}</p>
        )}
      </div>

      {state.areaWarning && <p className="field-error">{state.areaWarning}</p>}

      {state.aoi && (
        <div className="aoi-summary">
          <strong>AOI set</strong> (
          {state.aoi.source === 'basin'
            ? `basin ${state.aoi.basinId} (level ${state.aoi.basinLevel})`
            : state.aoi.source === 'district'
              ? `district ${state.aoi.districtPcode}`
              : state.aoi.source === 'upload'
                ? 'imported area'
                : state.aoi.polygon
                  ? 'drawn polygon' // determined from the AOI's OWN polygon field, not the current drawShape toggle -- which may have been flipped since this AOI was actually drawn
                  : 'drawn rectangle'}
          )
          <div className="aoi-summary__bbox">
            bbox: [{state.aoi.bbox.map((v) => v.toFixed(4)).join(', ')}]
          </div>
          <button type="button" className="link-button" onClick={() => dispatch({ type: 'CLEAR_AOI' })}>
            Clear AOI
          </button>
        </div>
      )}
    </div>
  )
}

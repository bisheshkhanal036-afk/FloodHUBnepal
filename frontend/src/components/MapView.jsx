// The map: basemap, draw-rectangle AOI interaction, basin polygon layer
// (color-coded by support_status, clickable), district polygon layer
// (flat-colored, clickable), and the computed risk surface rendered as a
// colorized raster overlay. All MapLibre-specific code lives here, kept
// separate from the panels so a future phase (shelter markers,
// vulnerability classes) can add its own layers here without touching
// the state/panel logic.
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useRef } from 'react'
import {
  API_BASE_URL,
  fetchRiskSurfaceBytes,
  getBasinAOI,
  getDistrictAOI,
  getValidationExtentGeoJSON,
  listValidationEvents,
} from '../api/client'
import { METEOR_FLOOD_NAME, METEOR_FLOOD_RETURN_PERIOD, METEOR_FLOOD_TYPE, METEOR_TILES } from '../config/meteorFlood'
import { hazardClassColor, riskValueToRgb, SUPPORT_STATUS_COLORS, DISTRICT_FILL_COLOR } from '../lib/colorRamp'
import {
  AREA_CAP_KM2,
  GRID_CAP_KM2,
  approxBboxAreaKm2,
  approxPolygonAreaKm2,
  bboxToPolygon,
  cornersToBbox,
  pointsToBbox,
  polygonCentroid,
  ringToPolygon,
} from '../lib/geo'
import { geoTiffToMercatorPicture } from '../lib/mercatorPicture'
import { prefersReducedMotion } from '../lib/reducedMotion'
import { useAppState } from '../state/AppStateContext'

const KATHMANDU_CENTER = [85.324, 27.7172]
const DEFAULT_ZOOM = 11

// 5 free, no-API-key raster basemaps -- every one of these was verified
// live during implementation (a real tile fetch returning a genuine
// 256x256 image, not an error page with a 200 status) before being added
// here, the same diligence this project already applied to the original
// OSM/CARTO-dark pair. Each has its own required attribution text (they
// differ -- Esri's and OpenTopoMap's licenses require different credit
// lines than OSM/CARTO's), shown via the source's own `attribution`
// field, which MapLibre's AttributionControl picks up automatically from
// whichever raster source is actually part of the map at the time --
// see the basemap-switching effect below for why the source is fully
// replaced (not just re-pointed via setTiles) when the style changes,
// specifically so that attribution swap actually happens.
const BASEMAPS = {
  street: {
    label: 'Street',
    tiles: [
      'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
      'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
    ],
    attribution: '© OpenStreetMap contributors',
  },
  light: {
    label: 'Light',
    // Was CARTO's basemaps.cartocdn.com/light_all -- CARTO discontinued
    // free/anonymous access to that endpoint (it now returns a 200 OK
    // "API KEY REQUIRED" watermark image instead of real tiles, verified
    // live -- not a network/config issue on this app's side). Esri's
    // Canvas World_Light_Gray_Base is the same style of muted gray
    // basemap, free, no key required (verified live: real street-level
    // tiles over Kathmandu, not a placeholder).
    tiles: [
      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Esri, HERE, Garmin, FAO, NOAA, USGS',
  },
  dark: {
    label: 'Dark',
    // Same CARTO deprecation as 'light' above -- swapped to Esri's
    // Canvas World_Dark_Gray_Base for the same reason.
    tiles: [
      'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Esri, HERE, Garmin, FAO, NOAA, USGS',
  },
  satellite: {
    label: 'Satellite',
    // Esri's own tile path order is z/row/col (i.e. {z}/{y}/{x} in
    // MapLibre's placeholder convention, not the usual {z}/{x}/{y}) --
    // verified live; using the standard order 404s.
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  },
  topo: {
    label: 'Topographic',
    tiles: [
      'https://a.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://b.tile.opentopomap.org/{z}/{x}/{y}.png',
      'https://c.tile.opentopomap.org/{z}/{x}/{y}.png',
    ],
    attribution: 'Map data: © OpenStreetMap contributors, SRTM | Map style: © OpenTopoMap (CC-BY-SA)',
  },
}
const BASEMAP_SOURCE = 'basemap'
const BASEMAP_LAYER = 'basemap'

function basemapSource(styleKey) {
  const { tiles, attribution } = BASEMAPS[styleKey]
  return { type: 'raster', tiles, tileSize: 256, attribution }
}

/**
 * Runs `fn` once the map's one-time setup is done. The draw-preview source
 * is added in the init effect's 'load' handler, so its presence means
 * 'load' has already fired. Don't use isStyleLoaded() for this: it is false
 * whenever any tile is loading, and waiting for 'load' then waits forever.
 */
function whenReady(map, fn) {
  if (map.getSource(DRAW_PREVIEW_SOURCE)) fn()
  else map.once('load', fn)
}

const visibility = (on) => (on ? 'visible' : 'none')

function setVisible(map, layerIds, on) {
  for (const id of layerIds) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility(on))
}

function removeSourceWithLayers(map, source, layerIds) {
  for (const id of layerIds) if (map.getLayer(id)) map.removeLayer(id)
  if (map.getSource(source)) map.removeSource(source)
}

/** The widest picture this device's graphics can hold. */
function maxPictureSide(map) {
  const canvas = map.getCanvas()
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
  return gl?.getParameter(gl.MAX_TEXTURE_SIZE) || 4096
}

/** The lowest layer above the basemap: reference layers go under everything the user interacts with. */
const firstOverlayId = (map) => map.getStyle().layers.find((l) => l.id !== BASEMAP_LAYER)?.id

const setIdleCursor = (map, aoiMode) => {
  map.getCanvas().style.cursor = aoiMode === 'draw' ? 'crosshair' : 'grab'
}

function showPopup(map, lngLat, html) {
  new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: '220px' })
    .setLngLat(lngLat)
    .setHTML(`<div style="font-size:13px">${html}</div>`)
    .addTo(map)
}

const featureCollection = (features) => ({ type: 'FeatureCollection', features })
const toFeature = (geometry, properties = {}) => ({ type: 'Feature', properties, geometry })

// METEOR Project's live Nepal flood hazard map, as an optional reference
// overlay -- NOT the same thing as the flood_hazard_meteor *criterion*
// (backend/app/overlay/sources.py), which reads the same organization's
// downloadable numeric GeoTIFFs instead. This overlay talks directly to
// METEOR's own public WMTS tile service (pre-styled RGB PNG, verified
// live during implementation: a real tile fetch at z=12/x=3018/y=1719
// returned a genuine flood-extent image tracing real river geometry
// near Kathmandu) -- fine for a visual reference layer, but not usable
// as numeric criterion input, which is exactly why the criterion source
// reads METEOR's separate downloadable GeoTIFF package instead (see
// backend/app/data/meteor_flood.py's module docstring).
//
// License verified directly against the flood map's own page HTML
// during implementation (not a summarized secondhand read, at explicit
// request to be completely sure): ODbL (Open Data Commons Open Database
// License) -- the same license OpenStreetMap itself uses, NOT the
// CC BY-NC-SA 4.0 that covers METEOR's separate Exposure Data product
// (an easy conflation this project's own first-pass research initially
// fell into, then corrected against the raw page source).
//
// Layer id convention verified live via WMTS GetCapabilities: 3 flood
// types x 10 return periods = 30 layers, named "{type}-{years}" (e.g.
// "fd-100"). Fixed to Fluvial (Defended), 1-in-100y -- not user-
// selectable -- at explicit request: this is the one combination that
// matches backend/app/data/config.py's own METEOR_FLOOD_TYPE/
// METEOR_FLOOD_RETURN_PERIOD defaults for the criterion (the only
// combination the criterion has local raw data for at all), so the map's
// own reference overlay always shows the same METEOR flavor the
// criterion itself would use, rather than letting the two silently
// diverge across 30 possible combinations.
const METEOR_FLOOD_ATTRIBUTION =
  'METEOR Project / Fathom (ODbL)'

// METEOR's server sends no CORS headers, which MapLibre needs to read tile pixels, so its tiles
// come through this app's own backend. The browser version has its own tiles instead.
const METEOR_FLOOD_TILES = import.meta.env.VITE_NO_SERVER
  ? {
      ...METEOR_TILES,
      tiles: [`${new URL(`${import.meta.env.BASE_URL}browser-data/nepal/meteor/`, window.location.href).href}{z}/{x}/{y}.png`],
    }
  : {
      tileSize: 256,
      tiles: [`${API_BASE_URL}/api/overlay/meteor_flood_tile/${METEOR_FLOOD_TYPE}/${METEOR_FLOOD_RETURN_PERIOD}/{z}/{x}/{y}.png`],
    }

const METEOR_FLOOD_SOURCE = 'meteor-flood'
const METEOR_FLOOD_LAYER = 'meteor-flood'

/** METEOR's map goes directly above the susceptibility map, which would otherwise hide it. */
function raiseMeteorFlood(map) {
  const ids = map.getStyle().layers.map((l) => l.id)
  const risk = ids.indexOf(RISK_SURFACE_LAYER)
  if (risk < 0 || ids.indexOf(METEOR_FLOOD_LAYER) < 0 || ids[risk + 1] === METEOR_FLOOD_LAYER) return
  map.moveLayer(METEOR_FLOOD_LAYER, ids[risk + 1])
}

/** A map control: `content` (a select or label) followed by a show/hide button. */
class ToggleControl {
  constructor({ content, className = '', title, icons, isOn, onToggle }) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'basemap-control__toggle'
    button.title = title
    const [iconOn, iconOff] = icons
    button.textContent = isOn ? iconOn : iconOff
    button.addEventListener('click', () => {
      onToggle()
      button.textContent = button.textContent === iconOn ? iconOff : iconOn
    })
    this._container = document.createElement('div')
    this._container.className = `maplibregl-ctrl maplibregl-ctrl-group basemap-control${className}`
    this._container.append(content, button)
  }

  onAdd() {
    return this._container
  }

  onRemove() {
    this._container.remove()
  }
}

function setOptions(select, options, value) {
  select.replaceChildren(...options.map(([key, label]) => new Option(label, key)))
  if (value) select.value = value
}

function createSelect(onChange, title = '') {
  const select = document.createElement('select')
  select.className = 'basemap-control__select'
  if (title) select.title = title
  select.addEventListener('change', () => onChange(select.value))
  return select
}

function basemapControl(dispatch, state) {
  const select = createSelect((style) => dispatch({ type: 'SET_BASEMAP_STYLE', style }))
  setOptions(select, Object.entries(BASEMAPS).map(([key, { label }]) => [key, label]), state.basemapStyle)
  return new ToggleControl({
    content: select,
    title: 'Show/hide basemap',
    icons: ['🗺️', '⬜'],
    isOn: state.basemapVisible,
    onToggle: () => dispatch({ type: 'TOGGLE_BASEMAP_VISIBLE' }),
  })
}

function meteorFloodControl(dispatch, state) {
  const label = document.createElement('span')
  label.className = 'basemap-control__label'
  // A phone has room for the short name only; the legend gives the full one.
  for (const [size, text] of [['long', METEOR_FLOOD_NAME], ['short', 'METEOR']]) {
    const name = document.createElement('span')
    name.className = `basemap-control__name--${size}`
    name.textContent = text
    label.append(name)
  }
  return new ToggleControl({
    content: label,
    className: ' meteor-flood-control',
    title: `Show/hide METEOR flood hazard reference overlay (${METEOR_FLOOD_NAME})`,
    icons: ['🌊', '〰️'],
    isOn: state.meteorFloodVisible,
    onToggle: () => dispatch({ type: 'TOGGLE_METEOR_FLOOD_VISIBLE' }),
  })
}

function validationExtentControl(dispatch, state, select) {
  return new ToggleControl({
    content: select,
    className: ' meteor-flood-control',
    title: 'Show/hide real observed flood extent overlay',
    icons: ['🛰️', '〰️'],
    isOn: state.validationExtentVisible,
    onToggle: () => dispatch({ type: 'TOGGLE_VALIDATION_EXTENT_VISIBLE' }),
  })
}

// A small live lng/lat/zoom readout, bottom-left next to MapLibre's own
// ScaleControl -- the kind of chrome a serious cartography tool (Mapbox
// Studio, QGIS) shows as a matter of course, and this app had none of
// before. Purely a readout (no interaction, nothing to dispatch) so it's
// a plain IControl that just re-renders its own text node on 'move' --
// no need to route through React state for something this cheap and
// map-internal.
class CoordinateReadoutControl {
  onAdd(map) {
    this._map = map
    const container = document.createElement('div')
    container.className = 'maplibregl-ctrl coord-readout'
    this._container = container
    this._update = () => {
      const c = map.getCenter()
      const lat = c.lat.toFixed(4)
      const lng = c.lng.toFixed(4)
      const zoom = map.getZoom().toFixed(2)
      container.textContent = `${lat}, ${lng}  ·  z${zoom}`
    }
    map.on('move', this._update)
    this._update()
    return container
  }

  onRemove() {
    this._map.off('move', this._update)
    this._container?.parentNode?.removeChild(this._container)
  }
}

const DRAW_PREVIEW_SOURCE = 'draw-preview'
const BASINS_SOURCE = 'basins'
const DISTRICTS_SOURCE = 'districts'
const RISK_SURFACE_SOURCE = 'risk-surface'
const BUILDINGS_SOURCE = 'buildings'
const BUILDINGS_LAYER = 'buildings-fill'
const RISK_SURFACE_LAYER = 'risk-surface-layer'
// The version without a server draws buildings as dots, from tiles made by the page itself.
const BUILDINGS_PROTOCOL = 'khola-buildings'
const BUILDINGS_DOTS_LAYER = 'buildings-dots'
const BUILDINGS_TILE_ZOOM = 13
// `side` is the footprint's side in metres. From zoom 18 a dot is as wide as its building.
const BUILDINGS_DOT_RADIUS = [
  'interpolate', ['exponential', 2], ['zoom'],
  13, ['max', 1.3, ['*', ['get', 'side'], 0.06]],
  18, ['*', ['get', 'side'], 1.9],
]
// Individual footprints are only legible once zoomed in enough to tell
// them apart -- at a city-wide view, tens of thousands of them (87,402
// in one already-verified real test case) is visual noise, not
// information, on top of which the hazard-class raster/zonal table
// already cover the zoomed-out picture. ~13 is roughly "individual
// buildings distinguishable" for this basemap set.
const BUILDINGS_MIN_ZOOM = 13
const SHELTERS_SOURCE = 'shelter-candidates'
const SHELTERS_FILL_LAYER = 'shelter-candidates-fill'
const SHELTERS_LABEL_LAYER = 'shelter-candidates-label'
// A gold/amber fill -- deliberately distinct from riskValueToRgb's own
// green-yellow-red hazard ramp (used by BUILDINGS_FILL_COLOR below and
// the risk-surface raster itself), so a shelter candidate reads as its
// own category of thing, never mistaken for one more hazard-class swatch.
const SHELTERS_FILL_COLOR = '#f5b301'
// A separate point source/layer, one feature per candidate at its own
// footprint's approximate centroid (lib/geo.js's polygonCentroid) --
// SHELTERS_FILL_LAYER alone (a real building's own small footprint
// polygon) can be genuinely hard to spot at anything but a close zoom,
// especially against a busy basemap; this animated "highlight" halo
// underneath it is what actually draws the eye to each candidate
// regardless of zoom level, the literal ask behind "make the shelters
// highlighted." Radius/opacity are animated by a small requestAnimationFrame
// loop (SHELTERS_HIGHLIGHT_ANIMATION_MS below) -- MapLibre's own paint
// properties have no CSS-keyframe equivalent for a canvas-rendered
// layer, so this is the one other place in this file (alongside
// useHeroScrollScale.js's own documented exception on the landing page)
// that ticks a paint property directly rather than relying on a CSS
// transition/animation.
const SHELTERS_HIGHLIGHT_SOURCE = 'shelter-candidates-highlight'
const SHELTERS_HIGHLIGHT_LAYER = 'shelter-candidates-highlight-pulse'
const SHELTERS_HIGHLIGHT_ANIMATION_MS = 1800
// Always the 'risk' scheme's own 5 class colors, same as every other hazard-class swatch in this app
// (ReportOverlay's zonal table/chart, CriterionSnapshot) -- deliberately
// NOT tied to state.riskColorScheme, which only ever re-colors the
// continuous risk-surface raster + its own legend, per that state
// field's own established scope.
const BUILDINGS_FILL_COLOR = [
  'match',
  ['coalesce', ['get', 'hazard_class'], 0],
  1, hazardClassColor(1),
  2, hazardClassColor(2),
  3, hazardClassColor(3),
  4, hazardClassColor(4),
  5, hazardClassColor(5),
  'rgba(140, 140, 140, 0.35)', // hazard_class null -- outside the AOI/grid, not a 6th real class
]
const VALIDATION_EXTENT_SOURCE = 'validation-extent'
const VALIDATION_EXTENT_LAYER = 'validation-extent'
// A real, live-caught bug: nepal_bipad_flood_points (backend/app/data/
// config.py) is a POINT inventory, not a polygon extent like
// nepal_2024_terai -- a 'fill' layer renders literally nothing for
// Point/MultiPoint geometries in MapLibre (fill only applies to
// polygons), so that event's own toggle silently did nothing visible on
// the map. Fixed with a SECOND layer on the same source, 'circle' type.
//
// A second real, live-reported bug, caught after the fix above shipped:
// unlike 'fill' (genuinely restricted to Polygon/MultiPolygon) and
// 'line', MapLibre's 'circle' layer type is NOT restricted to Point/
// MultiPoint -- it draws a circle at every VERTEX of whatever geometry
// is in the source, including every ring vertex of a Polygon/
// MultiPolygon. The original comment here assumed a circle layer was "a
// safe no-op over polygon geometries the exact same way fill is a no-op
// over points" -- that assumption was wrong, and every polygon-type
// event (nepal_2024_terai, nepal_2024_west_eosrs, nepal_2024_west_mbrsc,
// rasuwa_2026, the EMSR927 events, ...) was rendering a magenta
// point-marker circle at every one of its polygon's own vertices.
// Fixed with an explicit `filter` on each layer keyed on MapLibre's
// `geometry-type` expression (returns 'Point'/'LineString'/'Polygon'
// only -- geojson-vt flattens Multi* geometries into repeated single-
// part features before tiling, so there's no separate 'MultiPolygon'/
// 'MultiPoint' value to match), so each layer only ever draws its own
// intended geometry type regardless of what else the shared source
// holds -- correct now for the actual reason both layers can safely
// coexist on one source, not the previous (incorrect) reasoning.
const VALIDATION_EXTENT_POINTS_LAYER = 'validation-extent-points'
const SHELTERS_LAYERS = [SHELTERS_LABEL_LAYER, SHELTERS_FILL_LAYER, SHELTERS_HIGHLIGHT_LAYER]

/** Adds the clickable basin or district outlines; `config` carries what differs between the two. */
function addAreaLayers(map, stateRef, dispatch, data, config) {
  const { source, mode, idProperty, noSelection, fillColor, selectAction, fetchAOI, aoiFields } = config
  const fillLayer = `${source}-fill`
  const layout = { visibility: visibility(stateRef.current.aoiMode === mode) }
  map.addSource(source, { type: 'geojson', data })
  map.addLayer({ id: fillLayer, type: 'fill', source, layout, paint: { 'fill-color': fillColor, 'fill-opacity': 0.35 } })
  map.addLayer({
    id: `${source}-line`,
    type: 'line',
    source,
    layout,
    paint: { 'line-color': '#333333', 'line-width': 0.5 },
  })
  map.addLayer({
    id: `${source}-selected`,
    type: 'line',
    source,
    layout,
    paint: { 'line-color': '#111827', 'line-width': 3 },
    filter: ['==', ['get', idProperty], noSelection],
  })

  map.on('click', fillLayer, async (e) => {
    if (stateRef.current.aoiMode !== mode) return
    const { properties } = e.features[0]
    dispatch(selectAction(properties))
    try {
      const { bbox, polygon } = await fetchAOI(properties)
      const gridKm2 = approxBboxAreaKm2(bbox)
      if (gridKm2 > GRID_CAP_KM2) {
        dispatch({ type: 'CLEAR_AOI' })
        dispatch({
          type: 'SET_AREA_WARNING',
          message: `This ${mode} is too large to map in one go: it spans about ${Math.round(gridKm2).toLocaleString()} km², and the limit is ${GRID_CAP_KM2.toLocaleString()} km². Choose a smaller basin or draw part of it.`,
        })
        return
      }
      dispatch({ type: 'SET_AOI', aoi: { bbox, polygon, source: mode, ...aoiFields(properties) } })
    } catch (error) {
      dispatch({ type: 'SET_AREA_WARNING', message: error.message })
    }
  })
  map.on('mouseenter', fillLayer, () => {
    if (stateRef.current.aoiMode === mode) map.getCanvas().style.cursor = 'pointer'
  })
  map.on('mouseleave', fillLayer, () => setIdleCursor(map, stateRef.current.aoiMode))
}

const BASINS = {
  source: BASINS_SOURCE,
  mode: 'basin',
  idProperty: 'hybas_id',
  noSelection: -1,
  fillColor: ['match', ['get', 'support_status'], ...Object.entries(SUPPORT_STATUS_COLORS).flat(), '#999999'],
  selectAction: (p) => ({ type: 'SET_SELECTED_BASIN_ID', hybasId: p.hybas_id }),
  // The clicked feature's own level, not the current toggle, which may already have changed.
  fetchAOI: (p) => getBasinAOI(p.hybas_id, p.level),
  aoiFields: (p) => ({ basinId: p.hybas_id, basinLevel: p.level }),
}

const DISTRICTS = {
  source: DISTRICTS_SOURCE,
  mode: 'district',
  idProperty: 'pcode',
  noSelection: '',
  fillColor: DISTRICT_FILL_COLOR,
  selectAction: (p) => ({ type: 'SET_SELECTED_DISTRICT', pcode: p.pcode }),
  fetchAOI: (p) => getDistrictAOI(p.pcode),
  aoiFields: (p) => ({ districtPcode: p.pcode }),
}

/** Draws one area layer set, keeps its data current and highlights the selected area. */
function useAreaLayers(mapRef, stateRef, dispatch, config, data, selectedId) {
  useEffect(() => {
    const map = mapRef.current
    if (!data) return
    whenReady(map, () => {
      const existing = map.getSource(config.source)
      if (existing) existing.setData(data)
      else addAreaLayers(map, stateRef, dispatch, data, config)
    })
  }, [data, dispatch])

  useEffect(() => {
    const map = mapRef.current
    const layer = `${config.source}-selected`
    if (map.getLayer(layer)) map.setFilter(layer, ['==', ['get', config.idProperty], selectedId ?? config.noSelection])
  }, [selectedId])
}

export default function MapView() {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const stateRef = useRef(null)
  // setupDrawInteraction's own returned handle -- so the "draw mode
  // changed" effect below can reset an in-progress, abandoned polygon
  // (its vertices otherwise live only in that function's own closure,
  // invisible from here) whenever aoiMode/drawShape changes away from
  // active polygon drawing.
  const drawInteractionRef = useRef(null)
  // The observed-flood event picker, a plain DOM <select> filled by an effect below.
  const eventSelectRef = useRef(null)
  const loadedExtentEventRef = useRef(null)
  // The shelter-candidates highlight's own requestAnimationFrame handle
  // (SHELTERS_HIGHLIGHT_LAYER below) -- stopped and restarted whenever
  // the candidate set changes, and always cancelled on unmount, so it
  // can never keep ticking a paint property on a layer that no longer
  // exists.
  const shelterHighlightAnimRef = useRef(null)
  // Caches the risk-surface GeoTIFF's raw bytes, keyed by data_url --
  // switching color schemes (state.riskColorScheme) needs to re-decode
  // with a different colorFn, but not re-fetch bytes that haven't
  // changed; only a genuinely new compute result (a new data_url)
  // re-fetches.
  const riskBytesRef = useRef({ url: null, bytes: null })
  const { state, dispatch } = useAppState()
  stateRef.current = state

  // --- map init (once) ---
  useEffect(() => {
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: { [BASEMAP_SOURCE]: basemapSource(stateRef.current.basemapStyle) },
        layers: [{ id: BASEMAP_LAYER, type: 'raster', source: BASEMAP_SOURCE }],
      },
      center: KATHMANDU_CENTER,
      zoom: DEFAULT_ZOOM,
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl(), 'top-right')
    map.addControl(basemapControl(dispatch, stateRef.current), 'top-left')
    map.addControl(meteorFloodControl(dispatch, stateRef.current), 'top-left')
    eventSelectRef.current = createSelect(
      (event) => dispatch({ type: 'SET_VALIDATION_EVENT', event }),
      'Real observed flood event to overlay'
    )
    map.addControl(validationExtentControl(dispatch, stateRef.current, eventSelectRef.current), 'top-left')
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left')
    map.addControl(new CoordinateReadoutControl(), 'bottom-left')

    // Cursor feedback: 'grab' when idle in pan mode, 'grabbing' while
    // dragging the map, 'crosshair' in draw mode (set by the aoiMode
    // effect). dragstart/dragend only fire when dragPan is enabled, i.e.
    // never in draw mode, so no need to re-check the mode here.
    setIdleCursor(map, stateRef.current.aoiMode)
    map.on('dragstart', () => {
      map.getCanvas().style.cursor = 'grabbing'
    })
    map.on('dragend', () => {
      setIdleCursor(map, stateRef.current.aoiMode)
    })

    // --- Right-mouse-button drag pans the map. Works in every mode,
    // including 'draw' (where the LEFT button is reserved for drawing the
    // AOI rectangle) -- so the map can always be repositioned with the
    // right button. MapLibre's default right-drag (rotate/pitch) is
    // disabled so it doesn't fight this; the browser context menu is
    // suppressed over the map so a right-drag isn't interrupted. ---
    map.dragRotate.disable()
    const canvasContainer = map.getCanvasContainer()
    let rightPanLast = null
    const onContextMenu = (e) => e.preventDefault()
    const onRightDown = (e) => {
      if (e.button !== 2) return
      rightPanLast = [e.clientX, e.clientY]
      map.getCanvas().style.cursor = 'grabbing'
      e.preventDefault()
    }
    const onRightMove = (e) => {
      if (!rightPanLast) return
      const dx = e.clientX - rightPanLast[0]
      const dy = e.clientY - rightPanLast[1]
      rightPanLast = [e.clientX, e.clientY]
      // Move the view opposite the cursor delta -- same feel as grabbing
      // the map and dragging it. duration:0 keeps it 1:1 with the mouse.
      map.panBy([-dx, -dy], { duration: 0 })
    }
    const onRightUp = (e) => {
      if (e.button !== 2 || !rightPanLast) return
      rightPanLast = null
      setIdleCursor(map, stateRef.current.aoiMode)
    }
    canvasContainer.addEventListener('contextmenu', onContextMenu)
    canvasContainer.addEventListener('mousedown', onRightDown)
    window.addEventListener('mousemove', onRightMove)
    window.addEventListener('mouseup', onRightUp)

    map.on('load', () => {
      map.addSource(DRAW_PREVIEW_SOURCE, { type: 'geojson', data: featureCollection([]) })
      map.addLayer({
        id: 'draw-preview-fill',
        type: 'fill',
        source: DRAW_PREVIEW_SOURCE,
        paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.15 },
      })
      map.addLayer({
        id: 'draw-preview-line',
        type: 'line',
        source: DRAW_PREVIEW_SOURCE,
        paint: { 'line-color': '#2563eb', 'line-width': 2 },
      })

      drawInteractionRef.current = setupDrawInteraction(map, stateRef, dispatch)
    })

    return () => {
      canvasContainer.removeEventListener('contextmenu', onContextMenu)
      canvasContainer.removeEventListener('mousedown', onRightDown)
      window.removeEventListener('mousemove', onRightMove)
      window.removeEventListener('mouseup', onRightUp)
      map.remove()
      mapRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- init once; handlers read stateRef for live state
  }, [])

  // --- basemap style: fully remove + re-add the source/layer, not just
  // re-point the same source's tiles -- MapLibre's AttributionControl
  // tracks attribution per the sources actually present on the map, so
  // switching providers (each with its own required credit line) needs
  // a real source swap, not a setTiles() on a source whose `attribution`
  // metadata would otherwise stay pinned to whichever provider was first
  // loaded. ---
  useEffect(() => {
    const map = mapRef.current
    whenReady(map, () => {
      removeSourceWithLayers(map, BASEMAP_SOURCE, [BASEMAP_LAYER])
      map.addSource(BASEMAP_SOURCE, basemapSource(state.basemapStyle))
      map.addLayer(
        {
          id: BASEMAP_LAYER,
          type: 'raster',
          source: BASEMAP_SOURCE,
          layout: { visibility: visibility(stateRef.current.basemapVisible) },
        },
        firstOverlayId(map)
      )
    })
  }, [state.basemapStyle])

  // --- basemap visibility toggle -- a separate, cheap layout-property
  // flip, no source/layer churn (unlike the style-switch effect above). ---
  useEffect(() => {
    const map = mapRef.current
    whenReady(map, () => setVisible(map, [BASEMAP_LAYER], state.basemapVisible))
  }, [state.basemapVisible])

  // --- METEOR flood hazard reference overlay: source/layer created once
  // on mount, fixed to METEOR_FLOOD_TYPE/METEOR_FLOOD_RETURN_PERIOD
  // (no longer user-selectable, so nothing left that would need this to
  // re-run and swap the source/layer later). ---
  useEffect(() => {
    const map = mapRef.current
    whenReady(map, () => {
      map.addSource(METEOR_FLOOD_SOURCE, {
        type: 'raster',
        ...METEOR_FLOOD_TILES,
        attribution: METEOR_FLOOD_ATTRIBUTION,
      })
      map.addLayer(
        {
          id: METEOR_FLOOD_LAYER,
          type: 'raster',
          source: METEOR_FLOOD_SOURCE,
          paint: { 'raster-opacity': 0.85, 'raster-resampling': 'nearest' },
          layout: { visibility: visibility(stateRef.current.meteorFloodVisible) },
        },
        firstOverlayId(map)
      )
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- METEOR flood hazard overlay visibility toggle -- cheap layout-
  // property flip, same shape as the basemap visibility effect above. ---
  useEffect(() => {
    const map = mapRef.current
    whenReady(map, () => {
      setVisible(map, [METEOR_FLOOD_LAYER], state.meteorFloodVisible)
      raiseMeteorFlood(map)
    })
  }, [state.meteorFloodVisible])

  // --- real observed flood-extent overlay: fetch the events list once,
  // independent of whether the sidebar's own "Validate" step has ever
  // been reached (StepSection doesn't mount a locked step's content, so
  // ValidationPanel's own identical fetch-trigger effect wouldn't run
  // until a risk surface is already computed -- this overlay control, by
  // design, works standalone, the same way the METEOR control doesn't
  // wait on any other step either). Both effects share the same
  // idle-status guard, so whichever mounts first "wins" and the other is
  // a safe no-op, never a duplicate fetch. ---
  useEffect(() => {
    if (stateRef.current.validationEvents.status !== 'idle') return
    dispatch({ type: 'VALIDATION_EVENTS_LOADING' })
    listValidationEvents()
      .then((events) => dispatch({ type: 'VALIDATION_EVENTS_LOADED', events }))
      .catch((error) => dispatch({ type: 'VALIDATION_EVENTS_ERROR', error }))
    // Runs once on mount only (stateRef.current read fresh above, not a
    // dependency) -- re-fetching every time some unrelated bit of state
    // changes would be wasteful for a list that's static per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The event picker is plain DOM, so React state has to be pushed into it.
  useEffect(() => {
    const options = state.validationEvents.list.map(({ key, label }) => [key, label])
    setOptions(eventSelectRef.current, options, state.selectedValidationEvent)
  }, [state.validationEvents.list, state.selectedValidationEvent])

  // Real flood-extent GeoJSON: fetched when the layer is shown for a newly
  // selected event (some are too large to load unasked), added as a fill layer the same way basins/districts already
  // are. A distinct magenta from every other layer on this map (basins'
  // gray outline, districts' own fill, the risk surface's own ramp, and
  // METEOR's raster) so it never reads as any of those by accident.
  useEffect(() => {
    const map = mapRef.current
    const event = state.selectedValidationEvent
    if (!event || !state.validationExtentVisible || event === loadedExtentEventRef.current) return

    // Never leave the previous event's extent showing under the new event's name.
    loadedExtentEventRef.current = null
    map.getSource(VALIDATION_EXTENT_SOURCE)?.setData({ type: 'FeatureCollection', features: [] })
    let cancelled = false
    getValidationExtentGeoJSON(event)
      .then((geojson) => {
        if (cancelled) return
        loadedExtentEventRef.current = event
        whenReady(map, () => {
          const existing = map.getSource(VALIDATION_EXTENT_SOURCE)
          if (existing) {
            existing.setData(geojson)
            return
          }
          map.addSource(VALIDATION_EXTENT_SOURCE, { type: 'geojson', data: geojson })
          const beforeId = firstOverlayId(map)
          const layout = { visibility: visibility(stateRef.current.validationExtentVisible) }
          map.addLayer(
            {
              id: VALIDATION_EXTENT_LAYER,
              type: 'fill',
              source: VALIDATION_EXTENT_SOURCE,
              filter: ['==', ['geometry-type'], 'Polygon'],
              paint: { 'fill-color': '#e930c8', 'fill-opacity': 0.55 },
              layout,
            },
            beforeId
          )
          // Large and outlined: at the default size, sparse point records are easy to miss.
          map.addLayer(
            {
              id: VALIDATION_EXTENT_POINTS_LAYER,
              type: 'circle',
              source: VALIDATION_EXTENT_SOURCE,
              filter: ['==', ['geometry-type'], 'Point'],
              paint: {
                'circle-radius': 7,
                'circle-color': '#e930c8',
                'circle-opacity': 0.9,
                'circle-stroke-width': 1.5,
                'circle-stroke-color': '#ffffff',
              },
              layout,
            },
            beforeId
          )
        })
      })
      .catch(() => {
        // Optional reference layer: ValidationPanel reports the same failure if the user validates.
      })

    return () => {
      cancelled = true
    }
  }, [state.selectedValidationEvent, state.validationExtentVisible])

  // Plain visibility toggles. A layer that doesn't exist yet reads the current setting when it is created.
  useEffect(() => {
    setVisible(mapRef.current, [VALIDATION_EXTENT_LAYER, VALIDATION_EXTENT_POINTS_LAYER], state.validationExtentVisible)
  }, [state.validationExtentVisible])

  useEffect(() => {
    setVisible(mapRef.current, [RISK_SURFACE_LAYER], state.riskSurfaceVisible)
  }, [state.riskSurfaceVisible])

  useEffect(() => {
    setVisible(mapRef.current, [BUILDINGS_LAYER, BUILDINGS_DOTS_LAYER], state.buildingsLayerVisible)
  }, [state.buildingsLayerVisible])

  useEffect(() => {
    setVisible(mapRef.current, SHELTERS_LAYERS, state.sheltersLayerVisible)
  }, [state.sheltersLayerVisible])

  // --- draw mode: disable/enable normal map dragging so drag = draw, not pan ---
  useEffect(() => {
    const map = mapRef.current
    // The cursor is a plain DOM style on the canvas (which exists as soon
    // as the map does), so set it unconditionally — NOT inside the
    // isStyleLoaded()-guarded apply() below. isStyleLoaded() returns false
    // whenever raster basemap tiles are mid-load, so a guarded set would
    // often defer to a 'load' event that already fired and never run,
    // leaving the cursor stuck. '+' crosshair while selecting an area;
    // open-hand 'grab' while panning ('grabbing' during a drag comes from
    // the dragstart/dragend handlers in the init effect).
    setIdleCursor(map, state.aoiMode)
    // Double-click zoom would otherwise fire while placing polygon corners quickly.
    const action = state.aoiMode === 'draw' ? 'disable' : 'enable'
    map.dragPan[action]()
    map.doubleClickZoom[action]()

    // Leaving draw mode (or switching to rectangle) mid-polygon must not
    // leave an abandoned shape's vertices sitting in setupDrawInteraction's
    // own closure -- reset unconditionally; resetting an already-empty
    // in-progress polygon is a harmless no-op.
    drawInteractionRef.current?.resetPolygon()
  }, [state.aoiMode, state.drawShape])

  // --- explicit "Finish shape" button (AOIPanel.jsx) closes the
  // in-progress polygon -- see state.polygonFinishRequestId's own
  // comment for why a shared counter, not a direct call, is how a
  // sibling component reaches into setupDrawInteraction's closure.
  // Skips the initial mount (ref starts at the same value state already
  // has, so nothing was actually requested yet).
  const lastPolygonFinishRequestId = useRef(state.polygonFinishRequestId)
  useEffect(() => {
    if (state.polygonFinishRequestId === lastPolygonFinishRequestId.current) return
    lastPolygonFinishRequestId.current = state.polygonFinishRequestId
    drawInteractionRef.current?.finishPolygon()
  }, [state.polygonFinishRequestId])

  useAreaLayers(mapRef, stateRef, dispatch, BASINS, state.basins.data, state.selectedBasinId)
  useAreaLayers(mapRef, stateRef, dispatch, DISTRICTS, state.districts.data, state.selectedDistrictPcode)

  // Only the current mode's areas are shown; layers stay on the map once created.
  useEffect(() => {
    for (const { source, mode } of [BASINS, DISTRICTS]) {
      setVisible(mapRef.current, ['fill', 'line', 'selected'].map((part) => `${source}-${part}`), state.aoiMode === mode)
    }
  }, [state.aoiMode, state.basins.data, state.districts.data])

  // --- fit the view to the current AOI, and outline a drawn or imported one ---
  // The outline also covers AOIs restored from localStorage or imported, which no drag gesture has
  // drawn. Basins and districts have their own selected-area layers.
  useEffect(() => {
    const map = mapRef.current
    if (!state.aoi) return
    const { bbox, polygon, source } = state.aoi
    const [minLng, minLat, maxLng, maxLat] = bbox
    whenReady(map, () => {
      map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: 60, maxZoom: 14 })
      if (source === 'draw' || source === 'upload') {
        map.getSource(DRAW_PREVIEW_SOURCE).setData(featureCollection([toFeature(polygon || bboxToPolygon(bbox))]))
      }
    })
  }, [state.aoi])

  // --- risk surface raster overlay ---
  // Re-runs on a new compute result (state.overlay.result) or a changed
  // color scheme (state.riskColorScheme) -- either needs a fresh decode
  // with the current colorFn. Bytes are only re-fetched when data_url
  // itself changes (riskBytesRef), so switching schemes on an
  // already-loaded result just re-colors the same already-downloaded
  // GeoTIFF, not a network round trip.
  useEffect(() => {
    const map = mapRef.current
    const { result, status } = state.overlay
    if (!result) {
      // The area or criteria changed: the old picture no longer belongs to anything on the page.
      // While the same map is only being made again, it stays until the new one is ready.
      if (status !== 'loading') whenReady(map, () => removeSourceWithLayers(map, RISK_SURFACE_SOURCE, [RISK_SURFACE_LAYER]))
      return
    }

    let cancelled = false

    async function render() {
      let { bytes } = riskBytesRef.current
      if (riskBytesRef.current.url !== result.data_url) {
        bytes = await fetchRiskSurfaceBytes(result.data_url)
        if (cancelled) return
        riskBytesRef.current = { url: result.data_url, bytes }
      }
      const { dataUrl, coordinates } = await geoTiffToMercatorPicture(bytes, {
        grid: result.grid,
        maxSide: maxPictureSide(map),
        nodata: result.nodata_value,
        colorFn: (v) => riskValueToRgb(v, state.riskColorScheme),
      })
      if (cancelled) return

      whenReady(map, () => {
        removeSourceWithLayers(map, RISK_SURFACE_SOURCE, [RISK_SURFACE_LAYER])
        map.addSource(RISK_SURFACE_SOURCE, { type: 'image', url: dataUrl, coordinates })
        map.addLayer({
          id: RISK_SURFACE_LAYER,
          type: 'raster',
          source: RISK_SURFACE_SOURCE,
          layout: { visibility: visibility(stateRef.current.riskSurfaceVisible) },
          paint: { 'raster-opacity': 0.75 },
        })
        raiseMeteorFlood(map)
      })
    }

    render()
    return () => {
      cancelled = true
    }
  }, [state.overlay.result, state.overlay.status, state.riskColorScheme])

  // --- classified buildings overlay (state.report.result.buildings) ---
  // Unlike the risk-surface layer above, this data is already in memory
  // -- it's part of the POST /api/overlay/report response ReportOverlay
  // already reads, no separate fetch here. Removes+re-adds the source/
  // layer (not just setData) the same way the risk-surface layer does,
  // since a genuinely new report (different AOI/criteria) can arrive,
  // not just an update to the same one. Rendered above the risk-surface
  // raster (added with no beforeId, same as that layer) so individual
  // footprints stay visible on top of the colored raster rather than
  // being painted under it.
  useEffect(() => {
    const map = mapRef.current
    const buildings = state.report.result?.buildings
    if (!buildings) return

    whenReady(map, () => {
      removeSourceWithLayers(map, BUILDINGS_SOURCE, [BUILDINGS_LAYER, BUILDINGS_DOTS_LAYER])
      if (buildings.getTile) {
        maplibregl.addProtocol(BUILDINGS_PROTOCOL, async ({ url }) => {
          const [z, x, y] = url.split('//')[1].split('/').map(Number)
          return { data: await buildings.getTile(z, x, y) }
        })
        map.addSource(BUILDINGS_SOURCE, {
          type: 'vector', tiles: [`${BUILDINGS_PROTOCOL}://{z}/{x}/{y}`],
          minzoom: BUILDINGS_TILE_ZOOM, maxzoom: BUILDINGS_TILE_ZOOM,
        })
        map.addLayer({
          id: BUILDINGS_DOTS_LAYER,
          type: 'circle',
          source: BUILDINGS_SOURCE,
          'source-layer': 'buildings',
          minzoom: BUILDINGS_MIN_ZOOM,
          paint: {
            'circle-color': BUILDINGS_FILL_COLOR,
            'circle-radius': BUILDINGS_DOT_RADIUS,
            'circle-stroke-color': 'rgba(0, 0, 0, 0.55)',
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 13, 0.3, 16, 1],
          },
          layout: { visibility: visibility(stateRef.current.buildingsLayerVisible) },
        })
        return
      }
      map.addSource(BUILDINGS_SOURCE, { type: 'geojson', data: buildings })
      map.addLayer({
        id: BUILDINGS_LAYER,
        type: 'fill',
        source: BUILDINGS_SOURCE,
        minzoom: BUILDINGS_MIN_ZOOM,
        paint: {
          'fill-color': BUILDINGS_FILL_COLOR,
          'fill-opacity': 0.8,
          'fill-outline-color': 'rgba(0, 0, 0, 0.45)',
        },
        layout: { visibility: visibility(stateRef.current.buildingsLayerVisible) },
      })
    })
  }, [state.report.result])

  // --- shelter-site candidates (state.shelters.result.candidates) ---
  // Same remove+re-add shape as the classified-buildings layer above:
  // the response's `candidates` are a flat list of {geometry, ...
  // properties}, not already a GeoJSON FeatureCollection like /report's
  // `buildings` is, so this effect builds one client-side before handing
  // it to MapLibre. Rendered above the buildings layer (added with no
  // beforeId, same as every other overlay layer here) so candidates
  // stay visible even when the classified-buildings layer is also on.
  useEffect(() => {
    const map = mapRef.current
    const candidates = state.shelters.result?.candidates
    if (!candidates) return

    // Both layers carry the same properties, so clicking the halo or the footprint opens the same popup.
    const features = (geometryOf) =>
      featureCollection(candidates.map(({ geometry, ...properties }) => toFeature(geometryOf(geometry), properties)))

    whenReady(map, () => {
      cancelAnimationFrame(shelterHighlightAnimRef.current)
      removeSourceWithLayers(map, SHELTERS_SOURCE, [SHELTERS_LABEL_LAYER, SHELTERS_FILL_LAYER])
      removeSourceWithLayers(map, SHELTERS_HIGHLIGHT_SOURCE, [SHELTERS_HIGHLIGHT_LAYER])
      const shown = visibility(stateRef.current.sheltersLayerVisible)

      // Added first, so the halo sits beneath the building footprints.
      map.addSource(SHELTERS_HIGHLIGHT_SOURCE, { type: 'geojson', data: features((g) => ({ type: 'Point', coordinates: polygonCentroid(g) })) })
      // Added FIRST (beneath the fill/label layers added below) so the
      // pulsing halo reads as radiating out from behind each building
      // footprint, not painted over top of it.
      map.addLayer({
        id: SHELTERS_HIGHLIGHT_LAYER,
        type: 'circle',
        source: SHELTERS_HIGHLIGHT_SOURCE,
        paint: {
          'circle-color': SHELTERS_FILL_COLOR,
          'circle-radius': 14,
          'circle-opacity': 0.5,
          'circle-blur': 0.6,
        },
        layout: { visibility: shown },
      })

      map.addSource(SHELTERS_SOURCE, { type: 'geojson', data: features((g) => g) })
      map.addLayer({
        id: SHELTERS_FILL_LAYER,
        type: 'fill',
        source: SHELTERS_SOURCE,
        paint: { 'fill-color': SHELTERS_FILL_COLOR, 'fill-opacity': 0.85, 'fill-outline-color': 'rgba(0, 0, 0, 0.6)' },
        layout: { visibility: shown },
      })
      map.addLayer({
        id: SHELTERS_LABEL_LAYER,
        type: 'symbol',
        source: SHELTERS_SOURCE,
        layout: {
          'text-field': ['concat', '#', ['to-string', ['get', 'rank']]],
          'text-size': 12,
          'text-offset': [0, -1.2],
          visibility: shown,
        },
        paint: { 'text-color': '#7a4e00', 'text-halo-color': '#ffffff', 'text-halo-width': 1.5 },
      })

      // Runs regardless of current visibility -- ticking a hidden
      // layer's paint property is cheap, and this avoids a race between
      // this effect and the separate visibility-toggle effect below
      // over exactly when the layer first exists to animate.
      startShelterHighlightPulse(map, shelterHighlightAnimRef)
    })

    return () => cancelAnimationFrame(shelterHighlightAnimRef.current)
  }, [state.shelters.result])

  // --- click a shelter or building for its details; bound once, by layer id ---
  useEffect(() => {
    const map = mapRef.current
    const shelterPopup = (p) => {
      const area = p.footprint_area_m2 != null ? `${Math.round(p.footprint_area_m2)} m² footprint` : 'footprint area unknown'
      const road =
        p.distance_to_road_m != null ? `${Math.round(p.distance_to_road_m)} m to nearest road` : 'road distance unknown'
      return (
        `<strong>Shelter candidate #${p.rank}</strong><br/>Hazard: ${p.hazard_label}<br/>` +
        `${area}<br/>${road}<br/>Suitability: ${Math.round(p.suitability_score * 100)}%`
      )
    }
    const buildingPopup = (p) => {
      const label = p.hazard_label || (p.hazard_class == null ? 'No data at this location' : `Class ${p.hazard_class}`)
      return `<strong>Building</strong><br/>Hazard class: ${label}`
    }

    for (const [layerId, html] of [
      [SHELTERS_FILL_LAYER, shelterPopup],
      [SHELTERS_HIGHLIGHT_LAYER, shelterPopup],
      [BUILDINGS_LAYER, buildingPopup],
    ]) {
      map.on('click', layerId, (e) => showPopup(map, e.lngLat, html(e.features[0].properties)))
      map.on('mouseenter', layerId, () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', layerId, () => setIdleCursor(map, stateRef.current.aoiMode))
    }
    // No hover cursor for the dots: it would test up to 100,000 of them at every pointer move.
    map.on('click', BUILDINGS_DOTS_LAYER, (e) => showPopup(map, e.lngLat, buildingPopup(e.features[0].properties)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={containerRef} className="map-view" />
}

/** Animates the shelter halo; MapLibre has no CSS-keyframe equivalent. Static if the user prefers reduced motion. */
function startShelterHighlightPulse(map, animRef) {
  if (prefersReducedMotion()) {
    map.setPaintProperty(SHELTERS_HIGHLIGHT_LAYER, 'circle-radius', 12)
    map.setPaintProperty(SHELTERS_HIGHLIGHT_LAYER, 'circle-opacity', 0.4)
    return
  }

  const tick = (timestamp) => {
    // The layer is removed (and this same rAF handle cancelled) the
    // instant a new shelters result replaces this one -- this check is
    // a defensive second line, not the primary stop mechanism, in case
    // a frame was already queued the instant that happened.
    if (!map.getLayer(SHELTERS_HIGHLIGHT_LAYER)) return
    const phase = (timestamp % SHELTERS_HIGHLIGHT_ANIMATION_MS) / SHELTERS_HIGHLIGHT_ANIMATION_MS
    const wave = (Math.sin(phase * Math.PI * 2) + 1) / 2 // 0..1, smooth breathing rather than a linear sawtooth
    map.setPaintProperty(SHELTERS_HIGHLIGHT_LAYER, 'circle-radius', 10 + wave * 8)
    map.setPaintProperty(SHELTERS_HIGHLIGHT_LAYER, 'circle-opacity', 0.25 + wave * 0.35)
    animRef.current = requestAnimationFrame(tick)
  }
  animRef.current = requestAnimationFrame(tick)
}

// A click within this many CSS pixels of the polygon's own first vertex
// closes the ring -- generous enough to hit without pixel-perfect aim,
// tight enough not to close accidentally on a normal next-vertex click.
const POLYGON_CLOSE_PIXEL_RADIUS = 12

function setupDrawInteraction(map, stateRef, dispatch) {
  let startLngLat = null // rectangle mode: the drag's start corner
  let polygonVertices = [] // polygon mode: vertices placed so far, [lng, lat] each

  const showPreview = (...features) => map.getSource(DRAW_PREVIEW_SOURCE)?.setData(featureCollection(features))
  const clearPreview = () => showPreview()
  const isDrawing = (shape) => stateRef.current.aoiMode === 'draw' && stateRef.current.drawShape === shape

  function resetPolygon() {
    if (polygonVertices.length === 0) return
    polygonVertices = []
    clearPreview()
  }

  function rejectArea(areaKm2) {
    dispatch({
      type: 'SET_AREA_WARNING',
      message: `Drawn area is approximately ${areaKm2.toFixed(1)} km², which exceeds the ${AREA_CAP_KM2} km² cap. Draw a smaller area.`,
    })
    clearPreview()
  }

  function finishPolygon() {
    const vertices = polygonVertices
    polygonVertices = []
    clearPreview()
    // Fewer than 3 vertices isn't a real polygon -- a stray click or an
    // accidental early close-attempt, not a degenerate AOI to submit.
    if (vertices.length < 3) return

    const areaKm2 = approxPolygonAreaKm2(vertices)
    if (areaKm2 > AREA_CAP_KM2) {
      rejectArea(areaKm2)
      return
    }

    dispatch({ type: 'SET_AOI', aoi: { bbox: pointsToBbox(vertices), polygon: ringToPolygon(vertices), source: 'draw' } })
  }

  // --- rectangle mode: click-drag (unchanged from before polygon mode existed) ---

  map.on('mousedown', (e) => {
    if (!isDrawing('rectangle')) return
    // Left button only: the right button is reserved for panning the map
    // (see the right-drag handler in the init effect), so it must never
    // start drawing an AOI rectangle.
    if (e.originalEvent.button !== 0) return
    startLngLat = [e.lngLat.lng, e.lngLat.lat]
    e.preventDefault()
  })

  const onMove = (e) => {
    if (stateRef.current.drawShape === 'rectangle') {
      if (!startLngLat) return
      const bbox = cornersToBbox(startLngLat, [e.lngLat.lng, e.lngLat.lat])
      showPreview(toFeature(bboxToPolygon(bbox)))
      return
    }

    // Polygon mode: a rubber-band from the last placed vertex through
    // every earlier one to the current cursor position -- a LineString
    // while fewer than 3 points exist (a fill layer renders nothing for
    // that), a tentative closed ring once there are enough to preview
    // the actual shape being built.
    if (!isDrawing('polygon')) return
    if (polygonVertices.length === 0) return
    const preview = [...polygonVertices, [e.lngLat.lng, e.lngLat.lat]]
    showPreview(toFeature(preview.length >= 3 ? ringToPolygon(preview) : { type: 'LineString', coordinates: preview }))
  }
  map.on('mousemove', onMove)

  const onUp = (e) => {
    if (stateRef.current.drawShape !== 'rectangle' || !startLngLat) return
    const bbox = cornersToBbox(startLngLat, [e.lngLat.lng, e.lngLat.lat])
    startLngLat = null

    // A click without a real drag isn't a rectangle -- ignore it rather
    // than submitting a degenerate zero-area AOI.
    if (bbox[2] - bbox[0] < 1e-6 || bbox[3] - bbox[1] < 1e-6) {
      clearPreview()
      return
    }

    const areaKm2 = approxBboxAreaKm2(bbox)
    if (areaKm2 > AREA_CAP_KM2) {
      rejectArea(areaKm2)
      return
    }

    dispatch({ type: 'SET_AOI', aoi: { bbox, polygon: null, source: 'draw' } })
  }
  map.on('mouseup', onUp)

  // One finger draws. A second finger gives up the rectangle, so two still zoom the map.
  const cancelTouch = () => {
    if (!startLngLat) return
    startLngLat = null
    clearPreview()
  }
  map.on('touchstart', (e) => {
    if (e.points.length !== 1) return cancelTouch()
    if (isDrawing('rectangle')) startLngLat = [e.lngLat.lng, e.lngLat.lat]
  })
  map.on('touchmove', (e) => startLngLat && onMove(e))
  map.on('touchend', onUp)
  map.on('touchcancel', cancelTouch)

  // --- polygon mode: click to place each vertex; close by clicking near
  // the first vertex again, or via the sidebar's explicit "Finish shape"
  // button (AOIPanel.jsx, wired through state.polygonFinishRequestId --
  // see the effect below); Escape cancels the in-progress shape
  // entirely. Deliberately NOT double-click-to-finish: a real, found
  // bug -- a double-click fires two ordinary 'click' events before its
  // own 'dblclick' ever arrives, and this handler's own click logic
  // (finish-if-near-the-first-vertex, otherwise place a vertex) already
  // reacts to each of those two clicks on its own. Depending on exactly
  // where the double-click landed, that could finish the polygon TWICE
  // in a row (the second time with too few real vertices left,
  // discarding what the first click had just built) or leave a stray
  // extra vertex behind -- observed live as "double-clicking removes
  // the polygon altogether." An explicit button has no such race.
  map.on('click', (e) => {
    if (!isDrawing('polygon')) return
    if (polygonVertices.length >= 3) {
      const firstVertexPixel = map.project(polygonVertices[0])
      const distancePx = Math.hypot(firstVertexPixel.x - e.point.x, firstVertexPixel.y - e.point.y)
      if (distancePx <= POLYGON_CLOSE_PIXEL_RADIUS) {
        finishPolygon()
        return
      }
    }
    polygonVertices.push([e.lngLat.lng, e.lngLat.lat])
  })

  // map.on('keydown', ...), not window.addEventListener -- fires only
  // when the map canvas itself has focus, and (unlike a window
  // listener) is automatically torn down by map.remove(), so it can
  // never leak past this component's own lifetime.
  map.on('keydown', (e) => {
    if (!isDrawing('polygon')) return
    if (e.originalEvent.key === 'Escape') resetPolygon()
  })

  return { resetPolygon, finishPolygon }
}

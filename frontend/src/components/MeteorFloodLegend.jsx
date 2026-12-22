// Legend for the METEOR flood hazard reference overlay (see MapView.jsx).
//
// The image itself is METEOR's own real GetLegendGraphic (WMS, MapProxy)
// output, not a hand-drawn recreation -- fetched live so it can never
// drift from whatever styling the live overlay tiles actually use.
// GetCapabilities' own advertised LegendURL (verified live during
// implementation, WMS GetCapabilities) points at an internal hostname
// ("https://gem/mapproxy/...") that isn't publicly resolvable -- the
// query string past the host is otherwise correct, so this module
// rebuilds the same request against the public host
// (maps.meteor-project.org) that MapView.jsx's WMTS tiles already use.
import { METEOR_FLOOD_NAME, METEOR_LAYER_ID } from '../config/meteorFlood'
import { useAppState } from '../state/AppStateContext'

const LEGEND_URL =
  'https://maps.meteor-project.org/mapproxy/npl-flood/ows' +
  `?format=${encodeURIComponent('image/png')}&layer=${METEOR_LAYER_ID}` +
  '&sld_version=1.1.0&request=GetLegendGraphic&service=WMS&version=1.1.1&styles='

export default function MeteorFloodLegend() {
  const { state } = useAppState()
  if (!state.meteorFloodVisible) return null

  return (
    <div className="meteor-flood-legend">
      <p className="meteor-flood-legend__title">Flood depth (m) — {METEOR_FLOOD_NAME}</p>
      <img
        className="meteor-flood-legend__image"
        src={LEGEND_URL}
        alt={`METEOR flood hazard legend: ${METEOR_LAYER_ID}`}
        onError={(e) => {
          e.currentTarget.style.display = 'none'
        }}
      />
      <p className="meteor-flood-legend__attribution">METEOR Project / Fathom — ODbL</p>
    </div>
  )
}

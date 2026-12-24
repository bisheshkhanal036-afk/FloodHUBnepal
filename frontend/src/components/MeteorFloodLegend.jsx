// Legend for the METEOR flood hazard reference overlay (see MapView.jsx).
//
// The browser version has its own tiles and draws its own legend for them.
// With a server, the image is METEOR's own real GetLegendGraphic (WMS, MapProxy)
// output, not a hand-drawn recreation -- fetched live so it can never
// drift from whatever styling the live overlay tiles actually use.
// GetCapabilities' own advertised LegendURL (verified live during
// implementation, WMS GetCapabilities) points at an internal hostname
// ("https://gem/mapproxy/...") that isn't publicly resolvable -- the
// query string past the host is otherwise correct, so this module
// rebuilds the same request against the public host
// (maps.meteor-project.org) that MapView.jsx's WMTS tiles already use.
import { METEOR_DEPTHS, METEOR_FLOOD_NAME, METEOR_LAYER_ID } from '../config/meteorFlood'
import { useState } from 'react'
import { useAppState } from '../state/AppStateContext'

const LEGEND_URL =
  'https://maps.meteor-project.org/mapproxy/npl-flood/ows' +
  `?format=${encodeURIComponent('image/png')}&layer=${METEOR_LAYER_ID}` +
  '&sld_version=1.1.0&request=GetLegendGraphic&service=WMS&version=1.1.1&styles='

export default function MeteorFloodLegend() {
  const { state } = useAppState()
  // Closed at first on a phone, where it would cover a third of the map.
  const [startOpen] = useState(() => !window.matchMedia?.('(max-width: 720px)').matches)
  if (!state.meteorFloodVisible) return null

  return (
    <details className="meteor-flood-legend" open={startOpen}>
      <summary className="meteor-flood-legend__title">{METEOR_FLOOD_NAME}</summary>
      {import.meta.env.VITE_NO_SERVER ? (
        <ul className="meteor-flood-legend__depths">
          {METEOR_DEPTHS.map(([colour, label]) => (
            <li key={label}>
              <span style={{ background: colour }} aria-hidden="true" />
              {label}
            </li>
          ))}
        </ul>
      ) : (
        <img
          className="meteor-flood-legend__image"
          src={LEGEND_URL}
          alt={`METEOR flood hazard legend: ${METEOR_LAYER_ID}`}
          onError={(e) => {
            e.currentTarget.style.display = 'none'
          }}
        />
      )}
      <p className="meteor-flood-legend__attribution">A model, not a recorded flood. METEOR Project / Fathom, ODbL</p>
      {import.meta.env.VITE_NO_SERVER && (
        <p className="meteor-flood-legend__attribution">Zoomed out, it shows the deepest flood nearby. Zoom in for the 90 m detail.</p>
      )}
    </details>
  )
}

// Legend + reclassification breakdown + attribution + per-criterion
// warnings for the most recently computed risk surface. The raster
// itself is rendered on the map by MapView -- this panel is the
// accompanying "how was this number produced" detail the brief asks
// for (both the licensing attribution, and how each raster was
// reclassified), read from state.overlay.criteriaUsed/weightsUsed --
// a snapshot of exactly what was submitted for *this* result, not the
// live (possibly since-changed) criteria/weighting panels.
import { absoluteDataUrl } from '../api/client'
import { CRITERIA_BY_ID } from '../config/criteria'
import { RISK_COLOR_SCHEMES, RISK_COLOR_SCHEME_LABELS, riskLegendStops } from '../lib/colorRamp'
import { useAppState } from '../state/AppStateContext'
import AttributionList from './AttributionList'
import ReclassificationTable from './ReclassificationTable'

const ODBL_LAYERS = ['dist_to_river', 'dist_to_road', 'building_density', 'flood_hazard_meteor']
const mixesShareAlike = (criteria) => {
  const ids = (criteria ?? []).map((c) => c.id)
  return ids.includes('soil_infiltration') && ids.some((id) => ODBL_LAYERS.includes(id))
}

export default function ResultPanel() {
  const { state, dispatch } = useAppState()
  const { result, criteriaUsed, weightsUsed } = state.overlay
  if (!result) return null

  const legendStops = riskLegendStops(state.riskColorScheme)

  return (
    <div className="result-panel">
      <h4>Susceptibility map</h4>

      <p className="field-warning">
        This map has not been checked on the ground. Unless you changed them, its classes come from the spread of
        values in your area, not from flood research. How well it matches recorded floods varies a lot from place to
        place, and it is weakest on the plains.
      </p>

      <label className="result-panel__visibility-toggle">
        <input
          type="checkbox"
          checked={state.riskSurfaceVisible}
          onChange={() => dispatch({ type: 'TOGGLE_RISK_SURFACE_VISIBLE' })}
        />
        Show susceptibility on map
      </label>

      <div className="result-panel__scheme-picker">
        <label htmlFor="risk-color-scheme">Color scheme</label>
        <select
          id="risk-color-scheme"
          value={state.riskColorScheme}
          onChange={(e) => dispatch({ type: 'SET_RISK_COLOR_SCHEME', scheme: e.target.value })}
        >
          {RISK_COLOR_SCHEMES.map((scheme) => (
            <option key={scheme} value={scheme}>
              {RISK_COLOR_SCHEME_LABELS[scheme]}
            </option>
          ))}
        </select>
      </div>

      <div className="legend legend--ramp">
        <div
          className="legend__ramp-bar"
          style={{
            background: `linear-gradient(to right, ${legendStops.map((s) => `${s.color} ${s.value * 100}%`).join(', ')})`,
          }}
        />
        <div className="legend__ramp-ticks">
          {legendStops.map((stop) => (
            <span key={stop.value} className="legend__ramp-tick" style={{ left: `${stop.value * 100}%` }}>
              {stop.value.toFixed(2)}
            </span>
          ))}
        </div>
        <div className="legend__ramp-labels">
          <span>Lower susceptibility</span>
          <span>Higher susceptibility</span>
        </div>
      </div>

      <p className="panel__hint">
        Values compare places within your chosen area. They are not an absolute flood hazard, and the same place can
        get a different class in a different area.
      </p>

      <div className="result-panel__downloads">
        <a href={absoluteDataUrl(result.data_url)} download="khola-risk-surface.tif" className="result-panel__download-link">
          Download susceptibility map (.tif)
        </a>
        <a href={absoluteDataUrl(result.hazard_classes_data_url)} download="khola-hazard-classes.tif" className="result-panel__download-link">
          Download hazard classes (.tif)
        </a>
      </div>

      {import.meta.env.VITE_NO_SERVER && (
        <p className="panel__hint">
          The data behind these files keep their own licences, listed below.
          {mixesShareAlike(criteriaUsed) &&
            ' This map combines OpenStreetMap or METEOR data (ODbL) with OpenLandMap soil data (CC BY-SA 4.0). Both have share-alike terms that may conflict, so check them before you pass the files on.'}
        </p>
      )}

      {result.source_warnings.length > 0 && (
        <div className="result-panel__warnings">
          {result.source_warnings.map((w) => (
            <p className="field-warning" key={w.criterion_id}>
              <strong>{w.criterion_id}:</strong> {w.message}
            </p>
          ))}
        </div>
      )}

      {criteriaUsed && (
        <div className="reclassification">
          <h5>How each raster was reclassified</h5>
          {criteriaUsed.map((c) => {
            const criterion = CRITERIA_BY_ID[c.id]
            return (
              <details className="reclassification__criterion" key={c.id}>
                <summary>
                  {criterion.label}
                  <span className="reclassification__weight">
                    {' '}
                    — weight {((weightsUsed?.[c.id] || 0) * 100).toFixed(1)}%
                  </span>
                </summary>
                <ReclassificationTable criterion={criterion} rules={c.reclassification_rules} />
              </details>
            )
          })}
        </div>
      )}

      <AttributionList items={result.attribution} />
    </div>
  )
}

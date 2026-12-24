// The sidebar's own "7. Compare to METEOR" step: checks agreement
// between the just-computed risk surface and METEOR's own modeled flood
// hazard (POST /api/overlay/compare-meteor) -- a DELIBERATELY separate
// step/component from ValidationPanel.jsx, never the same "Validate"
// language or the same event picker, because this measures agreement
// between two independently-produced models, not real-world accuracy
// (see backend/app/overlay/meteor_comparison.py's own module docstring
// for the full reasoning, following this project's own earlier
// discussion establishing that distinction). Gated on state.overlay
// being loaded, same as ValidationPanel/ReportPanel.
import { useState } from 'react'
import { compareToMeteor } from '../api/client'
import { aucQuality } from '../lib/aucQuality'
import { formatFraction } from '../lib/formatFraction'
import { newRequestId, surfaceRequest, useAppState } from '../state/AppStateContext'
import AttributionList from './AttributionList'
import ErrorNotice from './ErrorNotice'
import FrequencyRatioChart from './FrequencyRatioChart'
import SuccessRateChart from './SuccessRateChart'

// The 3 flood types METEOR's own data actually distinguishes (FD/FU/P)
// -- a tiny label map, not shared/exported anywhere else, since this
// component only ever needs to *display* whichever one the backend's
// response says it actually compared against (config.METEOR_FLOOD_TYPE,
// fixed server-side, not caller-selectable).
const METEOR_FLOOD_TYPE_LABELS = { FD: 'Fluvial (Defended)', FU: 'Fluvial (Undefended)', P: 'Pluvial' }

function formatFloodType(type) {
  return METEOR_FLOOD_TYPE_LABELS[type?.toUpperCase()] || type
}

function formatReturnPeriod(period) {
  const match = /^(\d+)in(\d+)$/.exec(period || '')
  return match ? `1-in-${match[2]}y` : period
}

export default function MeteorComparisonPanel() {
  const { state, dispatch } = useAppState()
  const [expanded, setExpanded] = useState(false)

  if (state.overlay.status !== 'loaded') return null

  const { status, result, error } = state.meteorComparison
  // Comparing a map with one of its own inputs would look like agreement whatever the map is worth.
  const circular = !!state.overlay.criteriaUsed?.some((c) => c.id === 'flood_hazard_meteor')

  async function handleCompare() {
    // Same double-click/double-Enter guard ReportPanel's own
    // handleGenerateReport documents.
    if (status === 'loading' || circular) return
    const requestId = newRequestId()
    dispatch({ type: 'METEOR_COMPARISON_LOADING', requestId })
    try {
      dispatch({ type: 'METEOR_COMPARISON_LOADED', requestId, result: await compareToMeteor(surfaceRequest(state)) })
    } catch (err) {
      dispatch({ type: 'METEOR_COMPARISON_ERROR', requestId, error: err })
    }
  }

  return (
    <div className="validation-panel">
      <p className="panel__hint panel__hint--warning">
        This checks <strong>agreement with another model</strong> (METEOR/Fathom's own flood hazard map) — it is not
        a check against real-world accuracy. For that, see the <strong>Validate</strong> step above, which compares
        against a real, satellite-observed flood extent instead.
      </p>

      {circular && (
        <p className="field-warning">
          This map already uses METEOR as a criterion, so comparing it with METEOR would only check the map against
          itself. Compute a map without METEOR to compare them.
        </p>
      )}

      <button type="button" className="compute-button" disabled={status === 'loading' || circular} onClick={handleCompare}>
        {status === 'loading' ? 'Comparing…' : result ? 'Re-compare' : 'Compare to METEOR'}
      </button>

      {status === 'error' && <ErrorNotice error={error} fallback="Comparison failed." onRetry={handleCompare} />}

      {result && (
        <div className="validation-panel__result">
          <div className="validation-panel__auc">
            <span className="validation-panel__auc-value">{result.auc.toFixed(3)}</span>
            <span className="validation-panel__auc-label">
              AUC — <strong>{aucQuality(result.auc)}</strong> agreement
            </span>
          </div>

          <p className="panel__hint">
            METEOR models {formatFraction(result.meteor_flooded_fraction)} of this AOI's valid pixels as flooded (
            {result.n_meteor_flooded_pixels.toLocaleString()} of {result.n_valid_pixels.toLocaleString()} pixels
            compared) under {formatFloodType(result.meteor_flood_type)}, {formatReturnPeriod(result.meteor_return_period)}.
          </p>

          <SuccessRateChart curve={result.curve} capturedLabel="METEOR-modeled flooding" />

          <p className="panel__hint">
            <strong>Flooded share by class</strong>: of each hazard class's own pixels, what fraction METEOR also models as
            flooded — a well-behaved map should show this increasing from Very Low to Very High.
          </p>
          <FrequencyRatioChart byClass={result.frequency_ratio} monotonic={result.monotonic} />

          <button type="button" className="link-button" onClick={() => setExpanded((v) => !v)}>
            {expanded ? 'Hide' : 'Show'} data attribution
          </button>
          {expanded && (
            <AttributionList items={result.attribution} />
          )}
        </div>
      )}
    </div>
  )
}

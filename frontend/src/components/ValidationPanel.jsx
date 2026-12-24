// The sidebar's own "6. Validate" step: success-rate/AUC-checks the
// just-computed risk surface against a real, satellite-observed flood
// extent (POST /api/overlay/validate) -- never against another model's
// output (METEOR included; see backend/app/overlay/validate.py's own
// docstring for why that distinction was made deliberately, following
// this project's own earlier discussion on it -- METEOR agreement is
// its own separate step, MeteorComparisonPanel.jsx). Gated on
// state.overlay being loaded, same as ReportPanel -- this is a follow-up
// check on an EXISTING result, not a new computation of its own, and
// reuses that result's own criteriaUsed/weightsUsed snapshot rather than
// the live (possibly since-changed) criteria/weighting panels.
import { useEffect } from 'react'
import { listValidationEvents, validateRiskSurface } from '../api/client'
import { aucQuality } from '../lib/aucQuality'
import { formatFraction } from '../lib/formatFraction'
import { newRequestId, surfaceRequest, useAppState } from '../state/AppStateContext'
import AttributionList from './AttributionList'
import ErrorNotice from './ErrorNotice'
import FrequencyRatioChart from './FrequencyRatioChart'
import SuccessRateChart from './SuccessRateChart'

export default function ValidationPanel() {
  const { state, dispatch } = useAppState()
  const eventsReady = state.validationEvents.status === 'loaded'

  function loadValidationEvents() {
    dispatch({ type: 'VALIDATION_EVENTS_LOADING' })
    listValidationEvents()
      .then((events) => dispatch({ type: 'VALIDATION_EVENTS_LOADED', events }))
      .catch((error) => dispatch({ type: 'VALIDATION_EVENTS_ERROR', error }))
  }

  // Fetched once, not tied to any particular compute result -- the list
  // of what's available to validate against never changes per-AOI.
  useEffect(() => {
    if (state.validationEvents.status !== 'idle') return
    loadValidationEvents()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadValidationEvents is stable enough for this one-shot fetch; retry below calls it directly instead of going through this effect
  }, [state.validationEvents.status, dispatch])

  if (state.overlay.status !== 'loaded') return null

  const { status, result, error } = state.validation

  // If matching failed, `matches` is null and any event can still be tried.
  const matches = state.validationMatches.result
  const matching = state.validationMatches.status === 'loading' && !state.validationEventPicked
  const overlaps = !matches || matches.some((match) => match.key === state.selectedValidationEvent)
  let matchHint = null
  if (matching) matchHint = 'Finding the flood events that overlap this area…'
  else if (matches?.length === 0) matchHint = 'No recorded flood event overlaps this area, so it can’t be validated.'
  else if (!overlaps) matchHint = 'This event has no recorded flooding in this area. Choose one marked “overlaps this area”.'
  else if (matches && !state.validationEventPicked) {
    matchHint =
      matches.length === 1
        ? 'Selected automatically: the only recorded event that overlaps this area.'
        : `Selected automatically: the largest overlap of ${matches.length} recorded events in this area.`
  }

  async function handleValidate() {
    if (!state.selectedValidationEvent) return
    // Same double-click/double-Enter guard ReportPanel's own
    // handleGenerateReport documents -- the button's disabled attribute
    // already blocks this, this just closes the gap before that
    // re-render lands.
    if (status === 'loading') return
    const requestId = newRequestId()
    dispatch({ type: 'VALIDATION_LOADING', requestId })
    try {
      const request = { ...surfaceRequest(state), event: state.selectedValidationEvent }
      dispatch({ type: 'VALIDATION_LOADED', requestId, result: await validateRiskSurface(request) })
    } catch (err) {
      dispatch({ type: 'VALIDATION_ERROR', requestId, error: err })
    }
  }

  return (
    <div className="validation-panel">
      <p className="panel__hint">
        Checks this map against a real, satellite-observed flood extent — not another model's estimate.
      </p>

      {state.validationEvents.status === 'loading' && <p className="panel__hint">Loading available events…</p>}
      {state.validationEvents.status === 'error' && (
        <ErrorNotice
          error={state.validationEvents.error}
          fallback="Could not load validation events."
          onRetry={loadValidationEvents}
        />
      )}

      {eventsReady && state.validationEvents.list.length === 0 && (
        <p className="panel__hint">No real flood events are registered to validate against yet.</p>
      )}

      {eventsReady && state.validationEvents.list.length > 0 && (
        <>
          <div className="validation-panel__event-picker">
            <label htmlFor="validation-event">Event</label>
            <select
              id="validation-event"
              value={state.selectedValidationEvent || ''}
              onChange={(e) => dispatch({ type: 'SET_VALIDATION_EVENT', event: e.target.value })}
            >
              {state.validationEvents.list.map((ev) => (
                <option key={ev.key} value={ev.key}>
                  {ev.label}
                  {matches?.some((match) => match.key === ev.key) ? ' — overlaps this area' : ''}
                </option>
              ))}
            </select>
          </div>
          {matchHint && <p className="panel__hint">{matchHint}</p>}

          <button
            type="button"
            className="compute-button"
            disabled={status === 'loading' || !state.selectedValidationEvent || matching || !overlaps}
            onClick={handleValidate}
          >
            {status === 'loading' ? 'Validating…' : result ? 'Re-validate' : 'Validate'}
          </button>
        </>
      )}

      {status === 'error' && <ErrorNotice error={error} fallback="Validation failed." onRetry={handleValidate} />}

      {result && (
        <div className="validation-panel__result">
          <div className="validation-panel__auc">
            <span className="validation-panel__auc-value">{result.auc.toFixed(3)}</span>
            <span className="validation-panel__auc-label">
              AUC — <strong>{aucQuality(result.auc)}</strong>
            </span>
          </div>

          <p className="panel__hint">
            {formatFraction(result.observed_flooded_fraction)} of this AOI's valid pixels were actually flooded (
            {result.n_observed_flooded_pixels.toLocaleString()} of {result.n_valid_pixels.toLocaleString()} pixels
            compared) in {result.event_label}. For a point-inventory event this is a tiny number by design — one
            pixel per known occurrence location, not a filled extent.
          </p>

          <SuccessRateChart curve={result.curve} />

          <p className="panel__hint">
            <strong>Flooded share by class</strong>: of each hazard class's own pixels, what fraction really flooded — a
            well-behaved map should show this increasing from Very Low to Very High.
          </p>
          <FrequencyRatioChart byClass={result.frequency_ratio} monotonic={result.monotonic} />

          {result.attribution.some((a) => a.includes('non-commercial')) && (
            <p className="panel__hint">
              This flood outline is for non-commercial use only (CC BY-NC 4.0). The same applies to anything you make from it.
            </p>
          )}
          <AttributionList items={result.attribution} />
        </div>
      )}
    </div>
  )
}

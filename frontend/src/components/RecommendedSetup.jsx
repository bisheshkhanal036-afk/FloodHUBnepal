// One click to a sensible starting point: the recommended criteria with equal weights.
import { CRITERIA, CRITERIA_BY_ID, RECOMMENDED_CRITERIA } from '../config/criteria'
import { hasOwnClasses } from '../lib/classification'
import { weightWork } from '../lib/weightWork'
import { useAppState } from '../state/AppStateContext'

export default function RecommendedSetup() {
  const { state, dispatch } = useAppState()
  const customBreaks = Object.entries(state.classification).some(([id, entry]) => hasOwnClasses(CRITERIA_BY_ID[id], entry))
  const inUse = state.weightMode === 'equal' && !customBreaks &&
    CRITERIA.every((c) => !!state.criteriaEnabled[c.id] === RECOMMENDED_CRITERIA.includes(c.id))

  function use() {
    const lost = [weightWork(state), customBreaks && 'edited class breaks'].filter(Boolean).join(' and ')
    if (lost && !window.confirm(`The recommended setup will replace your ${lost}. Continue?`)) return
    dispatch({ type: 'USE_RECOMMENDED_SETUP' })
  }

  return (
    <div className="recommended-setup">
      <button type="button" className="recommended-setup__button" onClick={use} disabled={inUse}>
        {inUse ? '✓ Recommended setup selected' : 'Use recommended setup'}
      </button>
      <p className="panel__hint">
        {RECOMMENDED_CRITERIA.length} terrain, water and land criteria with equal weights. A sensible starting point,
        not the best weights for every place. Four of them describe closeness to water, so
        water counts for more than half of the score. Check the map against recorded floods in your area.
      </p>
    </div>
  )
}

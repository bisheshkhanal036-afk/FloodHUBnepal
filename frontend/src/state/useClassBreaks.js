// Works out the class breaks of every chosen criterion for the chosen area. The sidebar runs
// this, not the Criteria step: that step can be closed, and the map would then wait forever.
import { useEffect } from 'react'
import { computeCriterionBreaks } from '../api/client'
import { newRequestId, useAppState, useSelectedCriteriaIds } from './AppStateContext'

/** One response carries the breaks of every method, so changing method needs no second request. */
export function fetchClassBreaks({ aoi, streamThresholdCells }, dispatch, id) {
  if (!aoi) return
  const request = { id, requestId: newRequestId() }
  dispatch({ type: 'CLASSIFICATION_BREAKS_LOADING', ...request })
  computeCriterionBreaks({
    aoi: { bbox: aoi.bbox, polygon: aoi.polygon || null },
    source: id,
    stream_threshold_cells: streamThresholdCells,
  })
    .then((data) => dispatch({ type: 'CLASSIFICATION_BREAKS_LOADED', ...request, data }))
    .catch((error) => dispatch({ type: 'CLASSIFICATION_BREAKS_ERROR', ...request, error }))
}

export function useClassBreaks() {
  const { state, dispatch } = useAppState()
  const ids = useSelectedCriteriaIds()
  useEffect(() => {
    if (!state.aoi) return
    for (const id of ids) {
      const entry = state.classification[id]
      // Categorical criteria have no method. A new area or stream threshold makes the rest idle again.
      if (entry?.method && entry.method !== 'manual' && entry.fetch.status === 'idle') fetchClassBreaks(state, dispatch, id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nothing else in the state can make breaks idle
  }, [state.aoi, state.classification])
}

// Finds which recorded flood events overlap the AOI as soon as it is set,
// so the right one is already selected by the time a risk surface is ready
// to validate. Independent of the compute request, which it never delays.
import { useEffect } from 'react'
import { matchValidationEvents } from '../api/client'
import { useAppState } from './AppStateContext'

export function useValidationEventMatches() {
  const { state, dispatch } = useAppState()
  const { aoi } = state

  useEffect(() => {
    if (!aoi) return
    let stale = false
    const send = (action) => !stale && dispatch(action)
    send({ type: 'VALIDATION_MATCHES_LOADING' })
    matchValidationEvents({ bbox: aoi.bbox, polygon: aoi.polygon || null })
      .then((matches) => send({ type: 'VALIDATION_MATCHES_LOADED', matches }))
      .catch((error) => send({ type: 'VALIDATION_MATCHES_ERROR', error }))
    return () => {
      stale = true
    }
  }, [aoi, dispatch])
}

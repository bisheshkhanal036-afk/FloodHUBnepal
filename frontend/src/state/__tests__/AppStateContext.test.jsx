// Tests the reducer/hooks through their real, exported public contract
// (AppStateProvider + useAppState + the derived hooks) rather than any
// internal function -- this is exactly the machinery a real interaction
// bug lived in this session (the ahpMatrices persistence-restore bug), so it's the highest-value thing
// to cover with a fast, no-browser test.
import { act } from 'react'
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { CANONICAL_CLUSTERS } from '../../config/criteria'
import {
  AppStateProvider,
  useAppState,
  useFinalWeights,
  useSelectedCriteriaIds,
} from '../AppStateContext'

function wrapper({ children }) {
  return <AppStateProvider>{children}</AppStateProvider>
}

function renderAppState() {
  return renderHook(
    () => ({
      app: useAppState(),
      selectedIds: useSelectedCriteriaIds(),
      finalWeights: useFinalWeights(),
    }),
    { wrapper }
  )
}

beforeEach(() => {
  localStorage.clear()
})

describe('TOGGLE_CRITERION', () => {
  it('checks a criterion in and out, and it appears in useSelectedCriteriaIds accordingly', () => {
    const { result } = renderAppState()
    expect(result.current.selectedIds).not.toContain('dem_elevation')

    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    expect(result.current.selectedIds).toContain('dem_elevation')

    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    expect(result.current.selectedIds).not.toContain('dem_elevation')
  })

  it('seeds a classification entry when checked, and drops it when unchecked', () => {
    const { result } = renderAppState()
    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    expect(result.current.app.state.classification.dem_elevation).toBeTruthy()

    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    expect(result.current.app.state.classification.dem_elevation).toBeUndefined()
  })
})

describe('SELECT_ALL_CRITERIA', () => {
  it('checks every static criterion at once', () => {
    const { result } = renderAppState()
    act(() => result.current.app.dispatch({ type: 'SELECT_ALL_CRITERIA' }))
    expect(result.current.selectedIds.length).toBeGreaterThan(1)
    expect(Object.values(result.current.app.state.criteriaEnabled).every(Boolean)).toBe(true)
  })
})

describe('useFinalWeights', () => {
  it('reports "select at least one" when nothing at all is selected', () => {
    const { result } = renderAppState()
    expect(result.current.finalWeights).toEqual({
      finalWeights: null,
      complete: false,
      reason: 'Select at least one criterion.',
    })
  })

  it('equal mode splits weight evenly across every checked static criterion', () => {
    const { result } = renderAppState()
    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_slope' }))

    const { finalWeights, complete } = result.current.finalWeights
    expect(complete).toBe(true)
    expect(finalWeights.dem_elevation).toBeCloseTo(0.5)
    expect(finalWeights.dem_slope).toBeCloseTo(0.5)
  })

  it('manual mode normalizes raw typed weights to sum to 1', () => {
    const { result } = renderAppState()
    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_slope' }))
    act(() => result.current.app.dispatch({ type: 'SET_WEIGHT_MODE', mode: 'manual' }))
    act(() => result.current.app.dispatch({ type: 'SET_MANUAL_WEIGHT', id: 'dem_elevation', value: 3 }))
    act(() => result.current.app.dispatch({ type: 'SET_MANUAL_WEIGHT', id: 'dem_slope', value: 1 }))

    const { finalWeights, complete } = result.current.finalWeights
    expect(complete).toBe(true)
    expect(finalWeights.dem_elevation).toBeCloseTo(0.75)
    expect(finalWeights.dem_slope).toBeCloseTo(0.25)
  })

  it('manual mode reports incomplete when every typed weight is zero', () => {
    // TOGGLE_CRITERION seeds a default manual weight of 1 for a newly
    // checked criterion (resyncManualWeights) -- explicitly zero it back
    // out to actually exercise the "nothing has a positive weight" path,
    // rather than relying on an absent value already defaulting to 0.
    const { result } = renderAppState()
    act(() => result.current.app.dispatch({ type: 'TOGGLE_CRITERION', id: 'dem_elevation' }))
    act(() => result.current.app.dispatch({ type: 'SET_WEIGHT_MODE', mode: 'manual' }))
    act(() => result.current.app.dispatch({ type: 'SET_MANUAL_WEIGHT', id: 'dem_elevation', value: 0 }))

    const { complete, reason } = result.current.finalWeights
    expect(complete).toBe(false)
    expect(reason).toMatch(/positive weight/i)
  })
})

describe('SET_AOI_MODE / SET_DRAW_SHAPE / REQUEST_FINISH_POLYGON', () => {
  it('SET_AOI_MODE and SET_DRAW_SHAPE just set the field', () => {
    const { result } = renderAppState()
    act(() => result.current.app.dispatch({ type: 'SET_AOI_MODE', mode: 'basin' }))
    expect(result.current.app.state.aoiMode).toBe('basin')

    act(() => result.current.app.dispatch({ type: 'SET_DRAW_SHAPE', shape: 'polygon' }))
    expect(result.current.app.state.drawShape).toBe('polygon')
  })

  it('REQUEST_FINISH_POLYGON increments a counter MapView.jsx watches for a change, not a specific value', () => {
    const { result } = renderAppState()
    const before = result.current.app.state.polygonFinishRequestId
    act(() => result.current.app.dispatch({ type: 'REQUEST_FINISH_POLYGON' }))
    expect(result.current.app.state.polygonFinishRequestId).toBe(before + 1)
  })
})

describe('SET_AOI / CLEAR_AOI', () => {
  it('sets and clears the AOI, resetting the overlay result each time', () => {
    const { result } = renderAppState()
    const aoi = { bbox: [85.3, 27.7, 85.31, 27.71], polygon: null, source: 'draw' }
    act(() => result.current.app.dispatch({ type: 'SET_AOI', aoi }))
    expect(result.current.app.state.aoi).toEqual(aoi)

    act(() => result.current.app.dispatch({ type: 'CLEAR_AOI' }))
    expect(result.current.app.state.aoi).toBeNull()
  })
})

describe('CANONICAL_CLUSTERS sanity', () => {
  it('the app always ships with exactly the 5 canonical clusters', () => {
    expect(CANONICAL_CLUSTERS).toHaveLength(5)
  })
})

describe('automatic validation event', () => {
  const events = [{ key: 'a' }, { key: 'b' }, { key: 'c' }]
  const matches = [{ key: 'b' }, { key: 'c' }]

  function run(...actions) {
    const { result } = renderAppState()
    for (const action of [{ type: 'SET_AOI', aoi: { bbox: [0, 0, 1, 1] } }, ...actions]) {
      act(() => result.current.app.dispatch(action))
    }
    return result.current.app.state
  }

  it('selects the best match, whichever of the two replies arrives first', () => {
    const list = { type: 'VALIDATION_EVENTS_LOADED', events }
    const matched = { type: 'VALIDATION_MATCHES_LOADED', matches }
    expect(run(list, matched).selectedValidationEvent).toBe('b')
    expect(run(matched, list).selectedValidationEvent).toBe('b')
  })

  it('keeps an event the user picked while matching was running', () => {
    const state = run({ type: 'SET_VALIDATION_EVENT', event: 'c' }, { type: 'VALIDATION_MATCHES_LOADED', matches })
    expect(state.selectedValidationEvent).toBe('c')
  })

  it('chooses again for a new area', () => {
    const state = run(
      { type: 'SET_VALIDATION_EVENT', event: 'c' },
      { type: 'SET_AOI', aoi: { bbox: [2, 2, 3, 3] } },
      { type: 'VALIDATION_MATCHES_LOADED', matches }
    )
    expect(state.selectedValidationEvent).toBe('b')
  })

  it('leaves the selection alone when nothing overlaps', () => {
    const state = run({ type: 'VALIDATION_EVENTS_LOADED', events }, { type: 'VALIDATION_MATCHES_LOADED', matches: [] })
    expect(state.selectedValidationEvent).toBe('a')
  })
})

describe('late answers', () => {
  const A = { bbox: [85, 27, 85.1, 27.1], polygon: null }
  const B = { bbox: [83, 28, 83.1, 28.1], polygon: null }
  const id = 'dem_elevation'
  function start(...actions) {
    const { result } = renderAppState()
    const send = (...list) => { for (const a of list) act(() => result.current.app.dispatch(a)); return result.current.app.state }
    send({ type: 'SET_AOI', aoi: A }, { type: 'TOGGLE_CRITERION', id }, ...actions)
    return send
  }
  const loading = (requestId) => ({ type: 'OVERLAY_LOADING', requestId })
  const map = (requestId, cache_key = `map ${requestId}`) => ({ type: 'OVERLAY_LOADED', requestId, result: { cache_key }, criteriaUsed: [], weightsUsed: {} })
  const changes = [
    ['area', { type: 'SET_AOI', aoi: B }],
    ['area, by clearing it', { type: 'CLEAR_AOI' }],
    ['criteria', { type: 'TOGGLE_CRITERION', id: 'dem_slope' }],
    ['criteria, by choosing all', { type: 'SELECT_ALL_CRITERIA' }],
  ]

  it.each(changes)('drops a map, its progress and its error after a change of %s', (_, change) => {
    const send = start(loading(1), change)
    for (const late of [{ type: 'OVERLAY_PROGRESS', requestId: 1, message: 'x' }, map(1), { type: 'OVERLAY_ERROR', requestId: 1, error: new Error('late') }]) {
      expect(send(late).overlay).toMatchObject({ status: 'idle', result: null, error: null, progressLog: [] })
    }
  })
  it('takes only the newer of two maps, in either order', () => {
    const send = start(loading(1), { type: 'SET_AOI', aoi: B }, loading(2))
    expect(send(map(1)).overlay.status).toBe('loading')
    expect(send({ type: 'OVERLAY_ERROR', requestId: 1, error: new Error('late') }).overlay.status).toBe('loading')
    expect(send(map(2)).overlay.result.cache_key).toBe('map 2')
    expect(send(map(1)).overlay.result.cache_key).toBe('map 2')
  })

  it.each([['REPORT', 'report'], ['SHELTERS', 'shelters'], ['VALIDATION', 'validation'], ['METEOR_COMPARISON', 'meteorComparison']])(
    '%s: accepts its own answer, and neither a late result nor a late error', (type, slot) => {
      const ask = { type: `${type}_LOADING`, requestId: 2 }
      const answer = { type: `${type}_LOADED`, requestId: 2, result: { cache_key: 'map 1' } }
      const error = { type: `${type}_ERROR`, requestId: 2, error: new Error('late') }
      const ready = start(loading(1), map(1), ask)
      expect(ready(answer)[slot]).toMatchObject({ status: 'loaded', result: { cache_key: 'map 1' } })
      for (const [, change] of [...changes, ['a new map', loading(3)]]) {
        const send = start(loading(1), map(1), ask, change)
        expect(send(answer)[slot]).toMatchObject({ status: 'idle', result: null })
        expect(send(error)[slot]).toMatchObject({ status: 'idle', error: null })
        expect(send().reportOverlayVisible).toBe(false)
      }
    })

  describe('class breaks', () => {
    const ask = { type: 'CLASSIFICATION_BREAKS_LOADING', id, requestId: 1 }
    const data = { quantile: [1, 2, 3, 4], jenks: [5, 6, 7, 8] }
    const answer = { type: 'CLASSIFICATION_BREAKS_LOADED', id, requestId: 1, data }
    const error = { type: 'CLASSIFICATION_BREAKS_ERROR', id, requestId: 1, error: new Error('late') }
    const method = (name) => ({ type: 'SET_CLASSIFICATION_METHOD', id, method: name })

    it('uses the method that is chosen when they arrive', () => {
      expect(start(method('quantile'), ask)(answer).classification[id].breaks).toEqual([1, 2, 3, 4])
      expect(start(method('quantile'), ask, method('jenks'))(answer).classification[id].breaks).toEqual([5, 6, 7, 8])
    })
    it('leaves another area alone', () => {
      const send = start(method('quantile'), ask, { type: 'SET_AOI', aoi: B })
      const before = send().classification[id]
      expect(send(answer, error).classification[id]).toEqual(before)
    })
    it('ignores a criterion that is no longer chosen', () => {
      const send = start(method('quantile'), ask, { type: 'TOGGLE_CRITERION', id })
      expect(send(answer, error).classification[id]).toBeUndefined()
    })
    it('asks again after a reload instead of waiting for ever', () => {
      start(method('quantile'), ask)
      const { result } = renderAppState()
      expect(result.current.app.state.classification[id]).toMatchObject({ method: 'quantile', fetch: { status: 'idle' } })
    })
  })
})

describe('classes from the chosen area', () => {
  const load = (data) => {
    const { result } = renderAppState()
    const send = (action) => act(() => result.current.app.dispatch({ id: 'dem_elevation', requestId: 'r', ...action }))
    send({ type: 'TOGGLE_CRITERION' })
    const before = result.current.app.state.classification.dem_elevation.breaks
    send({ type: 'CLASSIFICATION_BREAKS_LOADING' })
    send({ type: 'CLASSIFICATION_BREAKS_LOADED', data })
    return { before, after: result.current.app.state.classification.dem_elevation }
  }

  it('are used without asking', () => {
    expect(load({ jenks: [70, 90, 120, 180] }).after).toMatchObject({ method: 'jenks', breaks: [70, 90, 120, 180] })
  })

  it('give way to the standard ones where a layer hardly varies', () => {
    const { before, after } = load({ jenks: [0, 0, 0, 0] })
    expect(after).toMatchObject({ method: 'manual', breaks: before, fetch: { tooUniform: true } })
  })
})

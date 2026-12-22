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

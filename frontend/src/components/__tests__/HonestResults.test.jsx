import { act, render, screen } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import { AppStateProvider, useAppState } from '../../state/AppStateContext'
import CriteriaPanel from '../CriteriaPanel'
import MeteorComparisonPanel from '../MeteorComparisonPanel'

let app
function Probe({ children }) {
  app = useAppState()
  return children
}
const show = (panel) => render(<AppStateProvider><Probe>{panel}</Probe></AppStateProvider>)
const computeWith = (...ids) => {
  act(() => app.dispatch({ type: 'OVERLAY_LOADING', requestId: 1 }))
  act(() => app.dispatch({
    type: 'OVERLAY_LOADED', requestId: 1, result: { source_warnings: [], attribution: [] },
    criteriaUsed: ids.map((id) => ({ id, reclassification_rules: [] })), weightsUsed: {},
  }))
}
beforeEach(() => localStorage.clear())

it('does not compare a map with METEOR when METEOR is one of its criteria', () => {
  show(<MeteorComparisonPanel />)
  computeWith('hand', 'flood_hazard_meteor')
  expect(screen.getByRole('button')).toBeDisabled()
  expect(screen.getByText(/against\s+itself/)).toBeInTheDocument()
  computeWith('hand')
  expect(screen.getByRole('button')).toBeEnabled()
})

it('names a layer that got fixed breaks because it hardly varies', () => {
  show(<CriteriaPanel />)
  act(() => app.dispatch({ type: 'SET_AOI', aoi: { bbox: [87.8, 26.4, 87.9, 26.5] } }))
  if (!app.state.criteriaEnabled.hand) act(() => app.dispatch({ type: 'TOGGLE_CRITERION', id: 'hand' }))
  act(() => app.dispatch({ type: 'CLASSIFICATION_BREAKS_LOADING', id: 'hand', requestId: 9 }))
  const flat = [0, 0, 0, 0]
  act(() => app.dispatch({
    type: 'CLASSIFICATION_BREAKS_LOADED', id: 'hand', requestId: 9,
    data: { jenks: flat, quantile: flat, equal_interval: flat, min: 0, max: 0, valid_pixel_count: 10 },
  }))
  expect(screen.getByText(/: hardly varies in your area/).textContent).toMatch(/Kathmandu Valley/)
})

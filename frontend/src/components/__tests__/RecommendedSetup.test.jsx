import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CRITERIA_BY_ID, RECOMMENDED_CRITERIA } from '../../config/criteria'
import { AppStateProvider, useAppState, useFinalWeights, useSelectedCriteriaIds } from '../../state/AppStateContext'
import RecommendedSetup from '../RecommendedSetup'

let app
function Probe() {
  app = { ...useAppState(), ids: useSelectedCriteriaIds(), ...useFinalWeights() }
  return <RecommendedSetup />
}
const button = () => screen.getByRole('button')

beforeEach(() => {
  localStorage.clear()
  render(<AppStateProvider><Probe /></AppStateProvider>)
})
afterEach(() => vi.restoreAllMocks())

it('selects exactly the recommended criteria, with equal weights', () => {
  act(() => app.dispatch({ type: 'TOGGLE_CRITERION', id: 'population_density' }))
  fireEvent.click(button())
  expect([...app.ids].sort()).toEqual([...RECOMMENDED_CRITERIA].sort())
  expect(Object.keys(app.state.classification).sort()).toEqual([...RECOMMENDED_CRITERIA].sort())
  for (const id of RECOMMENDED_CRITERIA) expect(app.finalWeights[id]).toBeCloseTo(1 / RECOMMENDED_CRITERIA.length, 10)
  expect(button()).toBeDisabled()
})

it('recommends no exposure layers and nothing that is missing from the browser version', () => {
  for (const id of RECOMMENDED_CRITERIA) expect(['Exposure', 'Infrastructure']).not.toContain(CRITERIA_BY_ID[id].cluster)
  for (const id of ['ndvi', 'recent_rainfall']) expect(RECOMMENDED_CRITERIA).not.toContain(id)
})

it('asks before replacing typed weights or edited classes', () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  fireEvent.click(button())
  expect(confirm).not.toHaveBeenCalled()
  act(() => app.dispatch({ type: 'SET_WEIGHT_MODE', mode: 'manual' }))
  act(() => app.dispatch({ type: 'SET_MANUAL_WEIGHT', id: 'hand', value: 9 }))
  act(() => app.dispatch({ type: 'SET_CLASSIFICATION_METHOD', id: 'hand', method: 'manual' }))
  fireEvent.click(button())
  expect(confirm.mock.calls[0][0]).toMatch(/typed weights and edited class breaks/)
  expect(app.state.weightMode).toBe('manual')
  confirm.mockReturnValue(true)
  fireEvent.click(button())
  expect(app.state.weightMode).toBe('equal')
  expect(app.state.classification.hand.method).toBe('jenks')
})

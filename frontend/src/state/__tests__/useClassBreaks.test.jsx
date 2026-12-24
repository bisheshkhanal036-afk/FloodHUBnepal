import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { computeCriterionBreaks } from '../../api/client'
import { AppStateProvider, useAppState } from '../AppStateContext'
import { useClassBreaks } from '../useClassBreaks'

vi.mock('../../api/client', async (original) => ({ ...(await original()), computeCriterionBreaks: vi.fn() }))

let app
function Probe() {
  app = useAppState()
  useClassBreaks()
  return null // the Criteria step is closed: nothing of it is on the page
}

beforeEach(() => {
  localStorage.clear()
  computeCriterionBreaks.mockReset().mockResolvedValue({
    jenks: [1, 2, 3, 4], quantile: [1, 2, 3, 4], equal_interval: [1, 2, 3, 4], min: 0, max: 5, valid_pixel_count: 9,
  })
})

it('works out the breaks once per area, whether or not the Criteria step is open', async () => {
  render(<AppStateProvider><Probe /></AppStateProvider>)
  act(() => app.dispatch({ type: 'USE_RECOMMENDED_SETUP' }))
  expect(computeCriterionBreaks).not.toHaveBeenCalled()
  for (const [n, east] of [[1, 85.4], [2, 85.5]]) {
    act(() => app.dispatch({ type: 'SET_AOI', aoi: { bbox: [85.2, 27.6, east, 27.8] } }))
    await waitFor(() => expect(app.state.classification.hand.fetch.status).toBe('loaded'))
    expect(computeCriterionBreaks).toHaveBeenCalledTimes(6 * n) // seven criteria, less land cover
  }
})

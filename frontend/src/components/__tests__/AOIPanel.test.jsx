// Real render through AppStateProvider (not a mocked context) -- the
// draw/polygon sub-toggle and its dispatches were exactly the kind of
// thing a real bug lived in this session (the double-click-finishes-a-
// polygon race), so exercising the real dispatch path end to end here
// is worth more than mocking useAppState away.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import AOIPanel, { parseAOIFile } from '../AOIPanel'
import { AppStateProvider } from '../../state/AppStateContext'

// listBasins/listDistricts are only ever called once aoiMode is
// 'basin'/'district' -- the default render (aoiMode: 'draw') never
// touches the network, but mock them anyway so a future click on those
// tabs during a test run doesn't make a real fetch() call.
vi.mock('../../api/client', () => ({
  listBasins: vi.fn().mockResolvedValue({ type: 'FeatureCollection', features: [] }),
  listDistricts: vi.fn().mockResolvedValue({ type: 'FeatureCollection', features: [] }),
}))

// shpjs pulls in real WASM/zip-parsing machinery not needed for this
// panel's own rendering/dispatch logic -- mocked out so this test file
// doesn't pay for it.
vi.mock('shpjs', () => ({ default: vi.fn() }))

function renderPanel() {
  return render(
    <AppStateProvider>
      <AOIPanel />
    </AppStateProvider>
  )
}

describe('AOIPanel', () => {
  it('defaults to "Draw area" / rectangle, with the rectangle hint shown', () => {
    renderPanel()
    expect(screen.getByRole('button', { name: 'Draw area' })).toHaveClass('mode-toggle__button--active')
    expect(screen.getByRole('button', { name: 'Rectangle' })).toHaveClass('mode-toggle__button--active')
    expect(screen.getByText(/click and drag on the map/i)).toBeInTheDocument()
  })

  it('switching to Polygon shows the polygon hint and a Finish shape button instead', async () => {
    renderPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Polygon' }))

    expect(screen.getByRole('button', { name: 'Polygon' })).toHaveClass('mode-toggle__button--active')
    expect(screen.getByText(/place each corner/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Finish shape' })).toBeInTheDocument()
    // The rectangle-specific hint must be gone, not just the polygon one added.
    expect(screen.queryByText(/click and drag on the map/i)).not.toBeInTheDocument()
  })

  it('switching to "Select basin" shows the level 8/9 sub-toggle', async () => {
    renderPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Select basin' }))

    expect(screen.getByRole('button', { name: /level 8/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /level 9/i })).toBeInTheDocument()
  })

  it('shows no AOI summary until one is actually set', () => {
    renderPanel()
    expect(screen.queryByText('AOI set')).not.toBeInTheDocument()
  })

  it('always shows the "Import AOI" file input regardless of the active tab', async () => {
    renderPanel()
    expect(screen.getByLabelText(/import an aoi/i)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Select district' }))
    expect(screen.getByLabelText(/import an aoi/i)).toBeInTheDocument()
  })
})

describe('parseAOIFile', () => {
  const read = (content, name = 'a.geojson') => parseAOIFile({ name, size: 100, text: async () => (typeof content === 'string' ? content : JSON.stringify(content)) })
  const square = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y]]] })

  it('reads an outline in longitude and latitude', async () => {
    expect(await read(square(85, 27))).toEqual(square(85, 27))
  })

  it.each([
    ['null', null, /No usable/],
    ['no features', { type: 'FeatureCollection', features: [] }, /No usable/],
    ['text that is not JSON', 'hello', /not valid GeoJSON/],
    ['metres instead of degrees', square(333000, 3066000), /WGS 84/],
    ['missing numbers', { type: 'Polygon', coordinates: [[[85, null], [86, 27], [86, 28], [85, 27]]] }, /damaged/],
    ['no corners', { type: 'Polygon' }, /damaged/],
  ])('explains what is wrong with %s', async (_, content, message) => {
    await expect(read(content)).rejects.toThrow(message)
  })

  it('refuses a huge file without reading it', async () => {
    await expect(parseAOIFile({ name: 'a.json', size: 11 * 1024 * 1024 })).rejects.toThrow(/larger than 10 MB/)
  })
})

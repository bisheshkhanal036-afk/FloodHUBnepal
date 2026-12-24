import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ModeSelect from '../ModeSelect'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('warns about a browser that cannot make maps, only in the version without a server', () => {
  vi.stubGlobal('CompressionStream', undefined)
  const { unmount } = render(<ModeSelect />)
  expect(screen.queryByRole('alert')).toBeNull()
  unmount()
  vi.stubEnv('VITE_NO_SERVER', '1')
  render(<ModeSelect />)
  expect(screen.getByRole('alert')).toHaveTextContent(/too old to make maps/)
})

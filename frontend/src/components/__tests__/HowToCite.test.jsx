import fs from 'node:fs'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import HowToCite from '../HowToCite'

it('copies the citation with the DOI of all versions', async () => {
  const writeText = vi.fn().mockResolvedValue()
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  render(<HowToCite />)
  fireEvent.click(screen.getByRole('button', { name: 'Copy citation' }))
  expect(await screen.findByText('Copied')).toBeInTheDocument()
  expect(writeText.mock.calls[0][0]).toMatch(/^Khanal, B., Roka, A., & Thapa, A\. \(2026\)\. Khola: .* https:\/\/doi\.org\/10\.5281\/zenodo\.25592972$/)
  vi.unstubAllGlobals()
})

it('names the same version DOI as CITATION.cff', () => {
  render(<HowToCite />)
  const doi = /^doi: (.+)$/m.exec(fs.readFileSync('../CITATION.cff', 'utf8'))[1].trim()
  expect(screen.getByRole('link', { name: doi })).toHaveAttribute('href', `https://doi.org/${doi}`)
})

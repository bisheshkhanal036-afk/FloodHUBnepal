import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

vi.mock('../../config/teamContacts', () => ({ TEAM_CONTACTS: { 1: { email: 'a@example.com' }, 3: { email: 'c@example.com' } } }))
import ContactButton from '../ContactButton'

it('opens a window with every address, copies them, and closes', async () => {
  const writeText = vi.fn().mockResolvedValue()
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  render(<ContactButton />)
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Contact the team' }))
  expect(screen.getByText('a@example.com')).toHaveAttribute('href', 'mailto:a@example.com')
  fireEvent.click(screen.getByText('Copy addresses'))
  expect(await screen.findByText('Copied')).toBeInTheDocument()
  expect(writeText).toHaveBeenCalledWith('a@example.com, c@example.com')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  vi.unstubAllGlobals()
})

it('speaks Nepali', () => {
  render(<ContactButton lang="ne" />)
  expect(screen.getByRole('button')).toHaveTextContent('सम्पर्क')
})

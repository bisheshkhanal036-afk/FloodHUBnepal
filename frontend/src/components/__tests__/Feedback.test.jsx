import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.resetModules(); vi.doUnmock('../../config/teamContacts') })

const show = async (contacts, props) => {
  vi.doMock('../../config/teamContacts', () => ({ TEAM_CONTACTS: contacts }))
  const { default: Feedback } = await import('../Feedback')
  render(<Feedback {...props} />)
}

it('offers e-mail to everyone with an address, and GitHub', async () => {
  await show({ 1: { email: 'a@example.com' }, 3: { email: 'c@example.com' } })
  expect(screen.getByText('Email the team')).toHaveAttribute('href', 'mailto:a@example.com,c@example.com?subject=Khola%3A%20feedback')
  expect(screen.getByText('Report it on GitHub')).toHaveAttribute('href', expect.stringMatching(/issues\/new$/))
})

it('offers only GitHub without addresses, in Nepali too', async () => {
  await show({}, { lang: 'ne' })
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getByRole('link')).toHaveTextContent('GitHub मा जानकारी दिनुहोस्')
})

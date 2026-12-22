import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import ErrorNotice from '../ErrorNotice'

describe('ErrorNotice', () => {
  it('renders the friendly headline and hides the detail behind a collapsed <details>', () => {
    render(<ErrorNotice error={{ code: 'data_source_unavailable', message: 'raw backend detail' }} />)
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument()
    expect(screen.getByText('raw backend detail')).toBeInTheDocument()
    expect(screen.getByText('Details').closest('details')).not.toHaveAttribute('open')
  })

  it('renders no Retry button when onRetry is not supplied', () => {
    render(<ErrorNotice error={{ message: 'x' }} fallback="Failed." />)
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('calls onRetry when the Retry button is clicked', async () => {
    const onRetry = vi.fn()
    render(<ErrorNotice error={{ message: 'x' }} fallback="Failed." onRetry={onRetry} />)

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('uses a custom retryLabel when supplied', () => {
    render(<ErrorNotice error={{ message: 'x' }} fallback="Failed." onRetry={() => {}} retryLabel="Choose a file" />)
    expect(screen.getByRole('button', { name: 'Choose a file' })).toBeInTheDocument()
  })
})

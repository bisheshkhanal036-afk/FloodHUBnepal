import { describe, expect, it } from 'vitest'
import { friendlyErrorMessage } from '../friendlyError'

describe('friendlyErrorMessage', () => {
  it('falls back to the caller-supplied fallback for a null/undefined error', () => {
    expect(friendlyErrorMessage(null, 'Custom fallback.')).toEqual({ headline: 'Custom fallback.', detail: null })
    expect(friendlyErrorMessage(undefined)).toEqual({ headline: 'Something went wrong.', detail: null })
  })

  it('gives a distinct headline for a network failure (status 0), never the generic fallback', () => {
    const error = { status: 0, message: 'Failed to fetch' }
    const { headline, detail } = friendlyErrorMessage(error, 'This should not be shown.')
    expect(headline).toMatch(/reach the backend/i)
    expect(detail).toBe('Failed to fetch')
  })

  it('maps a known backend error code to its friendly headline', () => {
    const error = { code: 'data_source_unavailable', message: 'raw backend detail', status: 503 }
    const { headline, detail } = friendlyErrorMessage(error)
    expect(headline).toMatch(/temporarily unavailable/i)
    expect(detail).toBe('raw backend detail') // the real message is never discarded, only demoted to detail
  })

  it('falls back to the caller-supplied fallback for an UNMAPPED backend error code', () => {
    const error = { code: 'some_brand_new_code_this_file_does_not_know_about', message: 'raw detail', status: 422 }
    const { headline, detail } = friendlyErrorMessage(error, 'A specific fallback for this screen.')
    expect(headline).toBe('A specific fallback for this screen.')
    expect(detail).toBe('raw detail')
  })

  it('falls back to the generic UNMAPPED_FALLBACK when neither a mapped code nor a caller fallback exists', () => {
    const error = { code: 'totally_unknown', message: 'raw detail', status: 422 }
    const { headline } = friendlyErrorMessage(error, null)
    expect(headline).toBe('The request to the server failed.')
  })

  it('omits detail when the raw message is identical to the headline (nothing new to show)', () => {
    const error = { code: 'data_source_unavailable', message: 'One of the data sources this needs is temporarily unavailable.' }
    const { detail } = friendlyErrorMessage(error)
    expect(detail).toBeNull()
  })

  it('degrades gracefully for a plain JS Error with no code/status at all', () => {
    const error = new Error('a plain error, not an ApiError')
    const { headline, detail } = friendlyErrorMessage(error, 'Fallback.')
    expect(headline).toBe('Fallback.')
    expect(detail).toBe('a plain error, not an ApiError')
  })
})

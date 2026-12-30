import { describe, expect, it } from 'vitest'
import { validPostal, validateAndNormalizePhone } from './validation'
import { messageForError } from './supabase'

describe('country-aware phone validation', () => {
  it('normalizes common Nigerian local mobile formats to E.164', () => {
    expect(validateAndNormalizePhone('08031234567', 'NG')).toBe('+2348031234567')
    expect(validateAndNormalizePhone('+2348123456789', 'NG')).toBe('+2348123456789')
  })

  it('accepts UK and US numbers and rejects malformed numbers', () => {
    expect(validateAndNormalizePhone('020 7946 0056', 'GB')).toBe('+442079460056')
    expect(validateAndNormalizePhone('+14155552671', 'US')).toBe('+14155552671')
    expect(validateAndNormalizePhone('123', 'NG')).toBeNull()
  })
})

describe('country-aware postal validation', () => {
  it('validates UK postcodes and US ZIP / ZIP+4', () => {
    expect(validPostal('GB', 'SW1A 1AA')).toBe(true)
    expect(validPostal('GB', 'no postcode')).toBe(false)
    expect(validPostal('US', '10001')).toBe(true)
    expect(validPostal('US', '90210-1234')).toBe(true)
    expect(validPostal('US', '1234')).toBe(false)
  })
})

describe('safe user-facing error messages', () => {
  it('maps database permission errors to a friendly message', () => {
    expect(messageForError({ code: '42501', message: 'internal policy text' })).toMatch(/permission/i)
  })

  it('never returns unknown database details', () => {
    expect(messageForError({ code: 'XX000', message: 'internal database host and query details' })).toBe('Something went wrong. Please try again.')
  })
})

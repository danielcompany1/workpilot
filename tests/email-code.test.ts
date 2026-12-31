import { describe, expect, it } from 'vitest'
import { cleanEmailCode, isEmailCode } from '../src/lib/validation'

describe('email verification codes', () => {
  it('keeps every digit of 6 and 8 digit codes, including a leading zero', () => {
    expect(cleanEmailCode('012345')).toBe('012345')
    expect(cleanEmailCode(' 0123 4567 ')).toBe('01234567')
    expect(isEmailCode('012345')).toBe(true)
    expect(isEmailCode('01234567')).toBe(true)
  })
  it('rejects codes that are too short or not numeric', () => {
    expect(isEmailCode('12345')).toBe(false)
    expect(isEmailCode('12345a')).toBe(false)
  })
})

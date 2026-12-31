import { isValidPhoneNumber, parsePhoneNumber } from 'libphonenumber-js/max'
import { z } from 'zod'
import type { CountryCode } from './countries'

export function validateAndNormalizePhone(phone: string, defaultCountry: CountryCode) {
  try {
    if (!isValidPhoneNumber(phone, defaultCountry)) return null
    return parsePhoneNumber(phone, defaultCountry).number
  } catch { return null }
}

export function formatPhoneForDisplay(phone: string) {
  try { return parsePhoneNumber(phone)?.formatNational() || phone } catch { return phone }
}

export const emailSchema = z.string().trim().email('Enter a valid email address.')
export const passwordSchema = z.string().min(8, 'Use at least 8 characters.').regex(/[A-Za-z]/, 'Include at least one letter.').regex(/[0-9]/, 'Include at least one number.')

export function validPostal(country: CountryCode, value: string) {
  if (country === 'GB') return /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(value.trim())
  if (country === 'US') return /^\d{5}(-\d{4})?$/.test(value.trim())
  return value.trim().length >= 2
}

/** Supabase can be set to send email codes of 6 to 10 digits, so accept any of them. */
export const EMAIL_CODE_MAX_LENGTH = 10
export const cleanEmailCode = (value: string) => value.replace(/\D/g, '').slice(0, EMAIL_CODE_MAX_LENGTH)
export const isEmailCode = (value: string) => /^\d{6,10}$/.test(value)

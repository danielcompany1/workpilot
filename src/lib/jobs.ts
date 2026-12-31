import { countries, type CountryCode } from './countries'
import { messageForError, requireSupabase, supabaseUrl } from './supabase'

export type JobStatus = 'open' | 'taken' | 'completed' | 'cancelled' | 'expired'
export type PublicJob = {
  id: string; category_id: string; service: string; description: string; city_id: string; city: string; state: string; country_code: CountryCode; area: string
  preferred_at: string | null; budget_minor: number | null; currency: 'GBP' | 'USD' | 'NGN'; status: JobStatus; published_at: string; expires_at: string; offers_count: number; photos: string[]
}
export type JobOffer = { id: string; business_name: string; business_phone: string | null; price_minor: number; message: string; earliest_at: string; status: string; rating: number | null; reviews: number; completed_jobs: number }
export type MyJob = PublicJob & { removed: boolean; include_nearby: boolean; address: string; matched: number; rating: number | null; offers: JobOffer[] }
export type NearbyJob = PublicJob & { unread: boolean; my_offer: { id: string; price_minor: number; message: string; earliest_at: string; status: string } | null }
export type JobOptions = { services: { id: string; name: string; aliases: string[] }[]; cities: { id: string; name: string; state: string; country_code: CountryCode }[] }

// P0001 messages are written for people by our own database functions.
export function jobError(error: unknown) {
  const value = error as { code?: unknown; message?: unknown } | null
  if (value?.code === 'P0001' && typeof value.message === 'string') return value.message
  if (error instanceof JobRequestError) return error.message
  if (value?.code === 'PGRST202') return 'Job posts are not switched on yet. Please try again later.'
  return messageForError(error)
}
export class JobRequestError extends Error {}

export async function jobRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await requireSupabase().rpc(name, args)
  if (error) throw error
  return data as T
}

export async function jobFunction<T>(form: FormData): Promise<T> {
  const { data, error } = await requireSupabase().functions.invoke('job-posts', { body: form })
  if (!error) return data as T
  const response = (error as { context?: unknown }).context
  if (response instanceof Response) {
    const body = await response.json().catch(() => null) as { error?: unknown } | null
    if (typeof body?.error === 'string') throw new JobRequestError(body.error)
  }
  throw new JobRequestError('We could not reach the job service. Your details are still here. Check your connection and try again.')
}

export const loadJobOptions = () => jobRpc<JobOptions>('get_job_options')
export const timezoneFor = (country: CountryCode) => countries[country].timezone || 'America/New_York'
export const photoUrl = (path: string) => `${supabaseUrl}/storage/v1/object/public/job-post-photos/${path}`

export function jobMoney(minor: number, currency: PublicJob['currency']) {
  return new Intl.NumberFormat(currency === 'NGN' ? 'en-NG' : currency === 'GBP' ? 'en-GB' : 'en-US', { style: 'currency', currency, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100)
}
export function jobTime(value: string, country: CountryCode) {
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezoneFor(country) }).format(new Date(value))
}
export function timeAgo(value: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60_000))
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} hr ago`
  const days = Math.floor(minutes / 1440)
  return `${days} day${days === 1 ? '' : 's'} ago`
}
export function toMinor(value: string) {
  const amount = Number(value.replace(/[,\s]/g, ''))
  return value.trim() && Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null
}

// Redrawing the picture keeps it upright, makes it smaller and drops location data
// before it leaves the phone. The server strips metadata again.
export async function preparePhoto(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Photo could not be read')
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close()
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
  if (!blob) throw new Error('Photo could not be read')
  return new File([blob], 'photo.jpg', { type: 'image/jpeg' })
}

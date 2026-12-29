import { createClient } from '@supabase/supabase-js'

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
const configuredSiteUrl = typeof __SITE_URL__ === 'string' ? __SITE_URL__.trim() : ''
export const siteUrl = (configuredSiteUrl || (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '')

export function siteUrlFor(path: string) {
  const safePath = path.startsWith('/') ? path : `/${path}`
  return `${siteUrl}${safePath}`
}

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey && !supabaseUrl.includes('YOUR_PROJECT'))
export const supabase = isSupabaseConfigured ? createClient(supabaseUrl!, supabaseAnonKey!) : null

export function requireSupabase() {
  if (!supabase) throw new Error('Connect a Supabase project by filling in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local.')
  return supabase
}

export function messageForError(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null) {
    const result = error as { code?: unknown; message?: unknown }
    if (result.code === '42501') {
      return 'The database denied access. Apply all pending WorkPilot Supabase migrations, then refresh. If this continues, check that this account is an active member of the workspace.'
    }
    if (result.code === '42703' || result.code === 'PGRST204') {
      return 'The database is missing a WorkPilot field. Apply all pending Supabase migrations, then refresh.'
    }
    if (typeof result.message === 'string' && result.message.trim()) return result.message
  }
  return 'Something went wrong. Please try again.'
}

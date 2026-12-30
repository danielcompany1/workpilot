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
if (isSupabaseConfigured && typeof window !== 'undefined') {
  try {
    const projectRef = new URL(supabaseUrl!).hostname.split('.')[0]
    window.localStorage.removeItem(`sb-${projectRef}-auth-token`)
  } catch {
    // A browser may disable persistent storage; Supabase will report auth errors safely.
  }
}
export const supabase = isSupabaseConfigured ? createClient(supabaseUrl!, supabaseAnonKey!, {
  auth: typeof window === 'undefined' ? undefined : { storage: window.sessionStorage, storageKey: 'workpilot-auth-token' },
}) : null

export function requireSupabase() {
  if (!supabase) throw new Error('Connect a Supabase project by filling in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local.')
  return supabase
}

export function messageForError(error: unknown) {
  if (typeof error === 'object' && error !== null) {
    const result = error as { code?: unknown; message?: unknown }
    if (result.code === '42501') {
      return 'You do not have permission to do that in this workspace. Check your team role or ask an owner for help.'
    }
    if (result.code === '42703' || result.code === 'PGRST204') {
      return 'This WorkPilot update is not ready in the database yet. Apply the latest Supabase migration, then refresh.'
    }
    if (result.code === '23505') return 'That value is already in use. Choose a different one and try again.'
    if (result.code === '23503') return 'Choose a related record from this workspace and try again.'
    if (result.code === '23514' || result.code === '22P02') return 'One of the details is not valid. Check the form and try again.'
    if (result.code === 'PGRST116') return 'That record could not be found. Refresh the page and try again.'
  }
  if (error instanceof Error && error.message.startsWith('Connect a Supabase project')) return error.message
  return 'Something went wrong. Please try again.'
}

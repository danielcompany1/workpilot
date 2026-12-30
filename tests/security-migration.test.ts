import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = readFileSync(resolve(process.cwd(), 'supabase/migrations/202612290004_workpilot_security_hardening.sql'), 'utf8')
const bookingFunction = readFileSync(resolve(process.cwd(), 'supabase/functions/submit-booking/index.ts'), 'utf8')
const httpHelpers = readFileSync(resolve(process.cwd(), 'supabase/functions/_shared/http.ts'), 'utf8')
const adminFunction = readFileSync(resolve(process.cwd(), 'supabase/functions/admin-user-management/index.ts'), 'utf8')
const app = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8')
const dashboard = readFileSync(resolve(process.cwd(), 'src/pages/DashboardPage.tsx'), 'utf8')
const supabaseClient = readFileSync(resolve(process.cwd(), 'src/lib/supabase.ts'), 'utf8')
const coreMigration = readFileSync(resolve(process.cwd(), 'supabase/migrations/202612100001_workpilot_core.sql'), 'utf8')

describe('security hardening migration and public endpoints', () => {
  it('requires assignments to belong to an active member of the same business', () => {
    expect(migration).toContain('public.is_active_business_member(business_id,user_id)')
    expect(migration).toContain('public.is_active_business_member(jobs.business_id,a.user_id)')
  })

  it('enforces same-business finance references without rewriting historical data', () => {
    expect(migration).toContain('quotes_customer_same_business_fk')
    expect(migration).toContain('payments_invoice_same_business_fk')
    expect(migration.match(/references public\.(customers|quotes|invoices)\(business_id,id\) not valid/g)?.length).toBe(5)
  })

  it('guards derived invoice totals and serializes overlapping booking writes', () => {
    expect(migration).toContain('guard_invoice_payment_fields')
    expect(migration).toContain("set_config('workpilot.payment_recalc','on',true)")
    expect(migration).toContain('pg_advisory_xact_lock')
    expect(migration).toContain('b.preferred_at<new.ends_at and b.ends_at>new.preferred_at')
  })

  it('keeps standard removal recoverable and limits permanent deletion to unverified accounts without workspaces', () => {
    expect(adminFunction).toContain('account_removed_at: new Date().toISOString()')
    expect(adminFunction).toContain('updateUserById(userId, { ban_duration:')
    expect(adminFunction).toContain("z.enum(['suspend', 'restore', 'delete'])")
    expect(adminFunction).toContain('if (!pendingUser.email_confirmed_at)')
    expect(adminFunction).toContain(".from('businesses')")
    expect(adminFunction).toContain('auth.admin.deleteUser(userId, false)')
    expect(adminFunction).toContain('Transfer that workspace to another owner first; no account was deleted.')
    expect(dashboard).toContain("manageUser.mutate({action:'delete',pending,userId:user.user_id})")
    expect(dashboard).toContain('Deploy the latest Supabase admin function to permanently delete its Auth login.')
  })

  it('requires active platform administrators for sensitive RPCs', () => {
    expect(migration.match(/not public\.is_current_user_active\(\)/g)?.length).toBeGreaterThanOrEqual(6)
    expect(migration).toContain('admin_set_plan_price')
    expect(migration).toContain('admin_archive_business')
  })

  it('uses bounded public request bodies and checks uploaded image signatures', () => {
    expect(httpHelpers).toContain('readBoundedBytes')
    expect(bookingFunction).toContain('MAX_FORM_BYTES')
    expect(bookingFunction).toContain('hasValidImageSignature')
    expect(bookingFunction).toContain("request.headers.get('cf-connecting-ip')")
  })

  it('removes wildcard CORS and reloads the PostgREST schema', () => {
    expect(httpHelpers).toContain('CORS_ALLOWED_ORIGINS')
    expect(httpHelpers).not.toContain("'Access-Control-Allow-Origin': '*'")
    expect(migration).toContain("notify pgrst,'reload schema'")
  })

  it('redirects signed-out visitors and fails closed when account access cannot be checked', () => {
    expect(app).toContain('<Navigate to="/login"')
    expect(app).toContain("state: 'unavailable'")
    expect(app).toContain("accountAccess.state !== 'active'")
  })

  it('keeps browser auth out of persistent local storage and clears cache on account switches', () => {
    expect(supabaseClient).toContain('storage: window.sessionStorage')
    expect(supabaseClient).toContain('window.localStorage.removeItem')
    expect(app).toContain('queryClient.clear()')
  })

  it('scopes public booking service lookups to the requested business and applies a rate limit', () => {
    expect(bookingFunction).toContain(".eq('business_id', business.id)")
    expect(bookingFunction).toContain("client.rpc('check_booking_rate_limit'")
    expect(bookingFunction).toContain("existing.customer_email.toLowerCase() !== normalizedEmail")
  })

  it('does not expose raw booking failures or render user HTML through an unsafe sink', () => {
    expect(bookingFunction).toContain("{ error: 'We could not send your booking request. Please try again.' }")
    expect(bookingFunction).not.toContain('error.message')
    expect(app).not.toContain('dangerouslySetInnerHTML')
  })

  it('does not grant users permission to change their own platform role', () => {
    expect(coreMigration).toContain('grant update(full_name,country_code,onboarding_draft) on public.profiles to authenticated')
    expect(coreMigration).not.toMatch(/grant update\([^)]*platform_role[^)]*\) on public\.profiles to authenticated/i)
  })

  it('rejects unsupported methods and disallowed browser origins on the public booking endpoint', () => {
    expect(bookingFunction).toContain("request.method !== 'POST'")
    expect(bookingFunction).toContain('if (!isAllowedOrigin(request))')
  })
})

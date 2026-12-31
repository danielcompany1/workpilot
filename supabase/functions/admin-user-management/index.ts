import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { z } from 'npm:zod@4.6.7'
import { isAllowedOrigin, preflight, readBoundedJson, respond } from '../_shared/http.ts'

// suspend / restore: reversible. remove: block, anonymise, keep business records.
// delete: permanent, only for an unverified account without a business.
const requestSchema = z.object({
  action: z.enum(['suspend', 'restore', 'remove', 'delete']),
  user_id: z.string().uuid(),
})
const BLOCKED = '876000h'

type ActionError = { code?: string; message?: string; status?: number }

// The real error goes to the function log only. No email addresses or tokens.
function logFailure(requestId: string, step: string, error: unknown) {
  const value = (error ?? {}) as ActionError
  console.error(JSON.stringify({ fn: 'admin-user-management', requestId, step, code: value.code ?? value.status ?? 'unknown', message: value.message ?? String(error) }))
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return preflight(request)
  if (request.method !== 'POST') return respond(request, 405, { error: 'Method not allowed.' })
  if (!isAllowedOrigin(request)) return respond(request, 403, { error: 'This request origin is not allowed.' })

  const requestId = crypto.randomUUID()
  const fail = (status: number, step: string, error: unknown, message: string) => {
    logFailure(requestId, step, error)
    // P0001 is raised by our own SQL with wording that is safe to show.
    const own = error as ActionError
    return own?.code === 'P0001' && own.message
      ? respond(request, 409, { error: own.message })
      : respond(request, status, { error: `${message} (Ref ${requestId.slice(0, 8)})` })
  }

  const url = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceRoleKey) return fail(503, 'config', { code: 'missing_env', message: 'SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set' }, 'Account actions are not configured on the server.')
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]
  if (!token) return respond(request, 401, { error: 'Sign in with a platform administrator account.' })

  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
  try {
    const { data: authData, error: authError } = await admin.auth.getUser(token)
    if (authError || !authData.user) return respond(request, 401, { error: 'Your session has expired. Log in and try again.' })
    const actorId = authData.user.id

    const { data: actor, error: actorError } = await admin.from('profiles')
      .select('platform_role,account_suspended,account_removed_at').eq('id', actorId).maybeSingle()
    if (actorError) return fail(500, 'load-admin', actorError, 'We could not check your administrator access.')
    if (actor?.platform_role !== 'admin' || actor.account_suspended || actor.account_removed_at) {
      return respond(request, 403, { error: 'Platform administrator access is required.' })
    }

    let body: unknown
    try { body = await readBoundedJson(request) } catch { return respond(request, 400, { error: 'Send a valid account action.' }) }
    const parsed = requestSchema.safeParse(body)
    if (!parsed.success) return respond(request, 400, { error: 'Choose a valid user action.' })
    const { action, user_id: userId } = parsed.data
    const apply = (dryRun: boolean) => admin.rpc('admin_apply_account_action', { p_actor: actorId, p_target: userId, p_action: action, p_dry_run: dryRun })

    // Check every rule before changing anything.
    const { error: ruleError } = await apply(true)
    if (ruleError) return fail(500, 'check-rules', ruleError, 'We could not check this account. Nothing was changed.')

    if (action === 'delete') {
      const { error } = await admin.auth.admin.deleteUser(userId, false)
      if (error) return fail(500, 'auth-delete', error, 'This user could not be deleted because other records still depend on the account.')
      const { error: auditError } = await admin.rpc('admin_log_account_deletion', { p_actor: actorId, p_target: userId })
      if (auditError) logFailure(requestId, 'audit-delete', auditError)
      return respond(request, 200, { ok: true, deleted: true })
    }

    if (action === 'restore') {
      const { error: unbanError } = await admin.auth.admin.updateUserById(userId, { ban_duration: 'none' })
      if (unbanError) return fail(500, 'auth-unban', unbanError, 'Sign-in could not be restored. Nothing was changed.')
      const { error } = await apply(false)
      if (error) return fail(500, 'restore', error, 'Sign-in was restored but the account is still suspended. Try again.')
      return respond(request, 200, { ok: true })
    }

    const { error: banError } = await admin.auth.admin.updateUserById(userId, { ban_duration: BLOCKED })
    if (banError) return fail(500, 'auth-ban', banError, 'Sign-in could not be blocked. Nothing was changed.')

    if (action === 'remove') {
      const { data: current, error: loadError } = await admin.auth.admin.getUserById(userId)
      if (loadError) return fail(500, 'auth-load', loadError, 'Sign-in is blocked, but the removal did not finish. Try again.')
      const cleared = Object.fromEntries(Object.keys(current.user?.user_metadata ?? {}).map(key => [key, null]))
      const { error } = await admin.auth.admin.updateUserById(userId, {
        email: `removed-${userId}@removed.invalid`, email_confirm: true, user_metadata: cleared,
      })
      if (error) return fail(500, 'auth-anonymise', error, 'Sign-in is blocked, but personal details were not cleared. Try again.')
    }

    const { error } = await apply(false)
    if (error) return fail(500, action, error, 'Sign-in is blocked, but the action did not finish. Try again.')
    return respond(request, 200, { ok: true })
  } catch (error) {
    return fail(500, 'unexpected', error, 'The account action could not be completed. Please try again.')
  }
})

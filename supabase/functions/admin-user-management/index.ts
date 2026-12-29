import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { z } from 'npm:zod@3.24.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const requestSchema = z.object({
  action: z.enum(['suspend', 'restore', 'delete']),
  user_id: z.string().uuid(),
})

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return respond(405, { error: 'Method not allowed.' })

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = request.headers.get('authorization')
  if (!url || !anonKey || !serviceRoleKey || !authorization?.startsWith('Bearer ')) {
    return respond(401, { error: 'Sign in with a platform administrator account.' })
  }

  const accessToken = authorization.slice('Bearer '.length)
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    const { data: authData, error: authError } = await userClient.auth.getUser(accessToken)
    if (authError || !authData.user) return respond(401, { error: 'Your session has expired. Log in and try again.' })

    const { data: actor, error: actorError } = await adminClient
      .from('profiles')
      .select('platform_role,account_suspended,account_removed_at')
      .eq('id', authData.user.id)
      .maybeSingle()
    if (actorError || actor?.platform_role !== 'admin' || actor.account_suspended || actor.account_removed_at) {
      return respond(403, { error: 'Platform administrator access is required.' })
    }

    const parsed = requestSchema.safeParse(await request.json())
    if (!parsed.success) return respond(400, { error: 'Choose a valid user action.' })
    const { action, user_id: userId } = parsed.data
    if (userId === authData.user.id) return respond(400, { error: 'You cannot suspend or remove your own administrator account.' })

    const { data: target, error: targetError } = await adminClient
      .from('profiles')
      .select('id,platform_role,account_suspended,account_removed_at')
      .eq('id', userId)
      .maybeSingle()
    if (targetError || !target) return respond(404, { error: 'That account could not be found.' })
    if (target.account_removed_at) return respond(409, { error: 'That account has already been removed.' })
    if (target.platform_role === 'admin') return respond(403, { error: 'A platform administrator account cannot be managed from this screen.' })

    if (action === 'suspend') {
      const { error: profileError } = await adminClient.from('profiles').update({ account_suspended: true }).eq('id', userId)
      if (profileError) return respond(500, { error: 'The account status could not be updated. Please try again.' })
      const { error: banError } = await adminClient.auth.admin.updateUserById(userId, { ban_duration: '876000h' })
      if (banError) return respond(500, { error: 'The account is blocked from app data, but sign-in could not be disabled. Refresh the list or contact support.' })
      await writeAudit(adminClient, authData.user.id, userId, 'user.suspended')
      return respond(200, { ok: true })
    }

    if (action === 'restore') {
      const { error: unbanError } = await adminClient.auth.admin.updateUserById(userId, { ban_duration: 'none' })
      if (unbanError) return respond(500, { error: 'The account could not be reactivated. Please try again.' })
      const { error: profileError } = await adminClient.from('profiles').update({ account_suspended: false }).eq('id', userId).is('account_removed_at', null)
      if (profileError) return respond(500, { error: 'Sign-in was restored, but the account status did not finish updating. Refresh the list before retrying.' })
      await writeAudit(adminClient, authData.user.id, userId, 'user.reactivated')
      return respond(200, { ok: true })
    }

    const { error: suspendError } = await adminClient.from('profiles').update({ account_suspended: true }).eq('id', userId)
    if (suspendError) return respond(500, { error: 'The account could not be prepared for removal. Please try again.' })
    const { error: deleteError } = await adminClient.auth.admin.deleteUser(userId, true)
    if (deleteError) return respond(500, { error: 'The account is blocked, but removal did not finish. Refresh the list or contact support.' })
    const { error: removedError } = await adminClient.from('profiles')
      .update({ account_suspended: true, account_removed_at: new Date().toISOString(), full_name: '' })
      .eq('id', userId)
    if (removedError) return respond(500, { error: 'Sign-in is blocked, but the removal status did not finish updating. Refresh the list before retrying.' })
    await writeAudit(adminClient, authData.user.id, userId, 'user.removed')
    return respond(200, { ok: true })
  } catch (error) {
    console.error('admin-user-management failed', error)
    return respond(500, { error: 'The account action could not be completed. Please try again.' })
  }
})

async function writeAudit(client: ReturnType<typeof createClient>, actorId: string, userId: string, action: string) {
  const { error } = await client.from('audit_logs').insert({
    actor_id: actorId,
    action,
    entity_type: 'user',
    entity_id: userId,
    metadata: { target_user_id: userId },
  })
  if (error) console.error('Could not record user administration audit event.')
}

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}

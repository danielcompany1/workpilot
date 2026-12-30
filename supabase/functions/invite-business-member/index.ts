import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { z } from 'npm:zod@4.6.7'
import { preflight, readBoundedJson, respond } from '../_shared/http.ts'

const bodySchema = z.object({
  business_id: z.string().uuid(),
  email: z.string().trim().email().max(254),
  full_name: z.string().trim().min(2).max(120),
  role: z.enum(['manager', 'staff']),
})

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return preflight(request)
  if (request.method !== 'POST') return respond(request, 405, { error: 'Use POST to invite a team member.' })

  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = request.headers.get('authorization')
  if (!url || !anonKey || !serviceRoleKey || !authorization?.startsWith('Bearer ')) {
    return respond(request, 401, { error: 'Sign in as a business owner or manager to invite a teammate.' })
  }

  try {
    let body: unknown
    try { body = await readBoundedJson(request) } catch { return respond(request, 400, { error: 'Send a valid team invitation.' }) }
    const parsed = bodySchema.safeParse(body)
    if (!parsed.success) return respond(request, 400, { error: 'Enter a valid email address and choose Manager or Staff.' })
    const { business_id: businessId, email: rawEmail, full_name: fullName, role } = parsed.data
    const email = rawEmail.trim().toLowerCase()
    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const adminClient = createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    const { data: authData, error: authError } = await userClient.auth.getUser(authorization.slice('Bearer '.length))
    if (authError || !authData.user) return respond(request, 401, { error: 'Your sign-in has expired. Log in and try again.' })

    const { data: actorProfile, error: actorProfileError } = await adminClient
      .from('profiles').select('account_suspended,account_removed_at').eq('id', authData.user.id).maybeSingle()
    if (actorProfileError || !actorProfile || actorProfile.account_suspended || actorProfile.account_removed_at) {
      return respond(request, 403, { error: 'This account cannot manage the team right now.' })
    }

    const { data: business, error: businessError } = await adminClient
      .from('businesses').select('id,is_suspended,deleted_at').eq('id', businessId).maybeSingle()
    if (businessError || !business) return respond(request, 404, { error: 'That workspace could not be found.' })
    if (business.is_suspended || business.deleted_at) return respond(request, 403, { error: 'Reactivate this workspace before inviting a teammate.' })

    const { data: actorMembership, error: membershipError } = await adminClient
      .from('business_members').select('role,invite_status').eq('business_id', businessId).eq('user_id', authData.user.id).maybeSingle()
    if (membershipError || !actorMembership || actorMembership.invite_status !== 'active' || !['owner', 'manager'].includes(actorMembership.role)) {
      return respond(request, 403, { error: 'Only an active workspace owner or manager can invite teammates.' })
    }

    let targetUser = await findUserByEmail(adminClient, email)
    if (targetUser?.id === authData.user.id) return respond(request, 409, { error: 'You are already a member of this workspace.' })
    if (targetUser) {
      const { data: targetProfile } = await adminClient.from('profiles')
        .select('account_suspended,account_removed_at').eq('id', targetUser.id).maybeSingle()
      if (targetProfile?.account_suspended || targetProfile?.account_removed_at) {
        return respond(request, 409, { error: 'That account cannot be added while it is suspended or removed.' })
      }
      const { data: existingMembership, error: existingMembershipError } = await adminClient.from('business_members')
        .select('id').eq('business_id', businessId).eq('user_id', targetUser.id).maybeSingle()
      if (existingMembershipError) return respond(request, 500, { error: 'We could not check the current team. Please try again.' })
      if (existingMembership) return respond(request, 409, { error: 'That person is already part of this team.' })
    } else {
      const siteUrl = Deno.env.get('SITE_URL')?.trim().replace(/\/+$/, '')
      const { data: invite, error: inviteError } = await adminClient.auth.admin.inviteUserByEmail(email, {
        ...(siteUrl ? { redirectTo: `${siteUrl}/app` } : {}),
        data: { full_name: fullName },
      })
      if (inviteError) {
        targetUser = await findUserByEmail(adminClient, email)
        if (!targetUser) {
          console.error('Could not send a WorkPilot team invitation.')
          return respond(request, 400, { error: 'The invitation could not be sent. Check the email address and try again.' })
        }
      } else {
        targetUser = invite.user
      }
    }

    const { data: targetProfile, error: targetProfileError } = await adminClient.from('profiles')
      .select('account_suspended,account_removed_at').eq('id', targetUser.id).maybeSingle()
    if (targetProfileError || targetProfile?.account_suspended || targetProfile?.account_removed_at) {
      return respond(request, 409, { error: 'That account is not currently eligible to join this workspace.' })
    }

    const { error: insertError } = await adminClient.from('business_members').insert({
      business_id: businessId,
      user_id: targetUser.id,
      role,
      invite_status: 'active',
      invited_email: email,
    })
    if (insertError) {
      console.error('Could not add a WorkPilot team membership.')
      return respond(request, 500, { error: 'The account was found, but team access could not be saved. Please try again.' })
    }
    return respond(request, 200, {
      ok: true,
      invited: !targetUser.email_confirmed_at,
      message: targetUser.email_confirmed_at ? 'Member added to your team.' : 'Invitation email sent. The member can join after confirming their email.',
    })
  } catch (error) {
    console.error('invite-business-member failed', error instanceof Error ? error.name : 'unknown error')
    return respond(request, 500, { error: 'The invitation could not be completed. Please try again.' })
  }
})

async function findUserByEmail(client: ReturnType<typeof createClient>, email: string) {
  for (let page = 1; page <= 100; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 500 })
    if (error) return null
    const user = data.users.find(item => item.email?.toLowerCase() === email)
    if (user) return user
    if (data.users.length < 500) return null
  }
  return null
}

import { createClient } from '@supabase/supabase-js'
import { buildWelcomeEmail, isValidEmailAddress } from './_lib/welcome-email.mjs'
import { sendGmailWelcome } from './_lib/gmail-smtp.mjs'

function respond(response, status, body) {
  response.statusCode = status
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}

function configuredOrigin() {
  const raw = process.env.SITE_URL?.trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return null
    return url.origin
  } catch {
    return null
  }
}

async function sendWithResend({ to, from, subject, html, text }) {
  const key = process.env.RESEND_API_KEY
  if (!key || !process.env.EMAIL_FROM) throw new Error('Resend is not configured')
  const result = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, text }),
    signal: AbortSignal.timeout(8_000),
  })
  if (!result.ok) throw new Error('Email provider rejected the message')
}

async function sendWelcome(user, siteUrl) {
  const email = user.email
  if (!isValidEmailAddress(email)) throw new Error('Verified account email is invalid')
  const name = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : ''
  const content = buildWelcomeEmail({ name, siteUrl, supportEmail: process.env.SUPPORT_EMAIL })
  if ((process.env.MAIL_PROVIDER || 'gmail').trim().toLowerCase() === 'resend') {
    await sendWithResend({ to: email, from: process.env.EMAIL_FROM, ...content })
    return
  }
  const smtpUser = process.env.GMAIL_SMTP_USER?.trim()
  if (!isValidEmailAddress(smtpUser)) throw new Error('Gmail sender is not configured')
  await sendGmailWelcome({
    to: email,
    from: smtpUser,
    username: smtpUser,
    appPassword: process.env.GMAIL_SMTP_APP_PASSWORD,
    host: process.env.GMAIL_SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.GMAIL_SMTP_PORT || 587),
    siteHost: new URL(siteUrl).hostname,
    ...content,
  })
}

export default async function handler(request, response) {
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST')
    return respond(response, 405, { error: 'Method not allowed.' })
  }

  const siteUrl = configuredOrigin()
  if (!siteUrl || request.headers.origin !== siteUrl) return respond(response, 403, { error: 'Request not allowed.' })

  const authorization = request.headers.authorization || ''
  const match = authorization.match(/^Bearer ([^\s]+)$/)
  if (!match) return respond(response, 401, { error: 'Please verify your email before continuing.' })

  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY
  if (!supabaseUrl || !anonKey) return respond(response, 503, { error: 'Welcome email service is not configured.' })

  try {
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: authData, error: authError } = await authClient.auth.getUser(match[1])
    const user = authData.user
    if (authError || !user || !user.email_confirmed_at) return respond(response, 403, { error: 'Please verify your email before continuing.' })

    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${match[1]}` } },
    })
    const { data: claimed, error: claimError } = await userClient.rpc('claim_workpilot_welcome_email')
    if (claimError) return respond(response, 503, { error: 'Welcome email service is not available right now.' })
    if (claimed === 'sent') return respond(response, 200, { sent: true })
    if (claimed === 'sending') return respond(response, 202, { sent: false })
    if (claimed !== 'claimed') return respond(response, 503, { error: 'Welcome email could not be sent right now.' })

    try {
      await sendWelcome(user, siteUrl)
      await userClient.rpc('finish_workpilot_welcome_email', { delivery_status: 'sent' })
      return respond(response, 200, { sent: true })
    } catch {
      await userClient.rpc('finish_workpilot_welcome_email', { delivery_status: 'failed' })
      return respond(response, 503, { error: 'Welcome email could not be sent right now.' })
    }
  } catch {
    return respond(response, 503, { error: 'Welcome email could not be sent right now.' })
  }
}

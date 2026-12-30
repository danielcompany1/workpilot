import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { isValidPhoneNumber, parsePhoneNumber } from 'npm:libphonenumber-js@1.11.20/max'
import { z } from 'npm:zod@4.6.7'
import { isAllowedOrigin, preflight, readBoundedFormData, respond } from '../_shared/http.ts'

const MAX_FORM_BYTES = 26 * 1024 * 1024
const schema = z.object({
  business_id: z.string().uuid(),
  service_id: z.string().uuid(),
  idempotency_key: z.string().uuid(),
  customer_name: z.string().trim().min(2).max(120),
  customer_email: z.string().trim().email().max(254),
  customer_phone: z.string().min(7).max(20),
  customer_country: z.enum(['GB', 'US', 'NG']),
  preferred_at: z.string().datetime(),
  service_address: z.string().max(500).optional().default(''),
  notes: z.string().max(3000).optional().default(''),
})

type Business = { id: string; name: string; slug: string; owner_id: string; country_code: string; service_model: string; email: string | null; is_published: boolean; is_suspended: boolean }
type Service = { id: string; name: string; duration_minutes: number; is_active: boolean }
type Settings = { timezone: string; booking_notice_hours: number; booking_horizon_days: number }

const sha256 = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))).map(byte => byte.toString(16).padStart(2, '0')).join('')
const clean = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] || character))

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return preflight(request)
  if (request.method !== 'POST') return respond(request, 405, { error: 'Method not allowed.' })
  if (!isAllowedOrigin(request)) return respond(request, 403, { error: 'This request origin is not allowed.' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceRoleKey) return respond(request, 500, { error: 'Booking service is not configured.' })

  const client = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const uploadedPaths: string[] = []
  let createdBookingId: string | undefined
  let businessId: string | undefined
  let idempotencyKey: string | undefined
  let normalizedEmail: string | undefined

  try {
    let form: FormData
    try {
      form = await readBoundedFormData(request, MAX_FORM_BYTES)
    } catch (error) {
      return respond(request, error instanceof RangeError ? 413 : 400, { error: error instanceof RangeError ? 'The booking request is too large.' : 'Send a valid booking request.' })
    }

    const input = Object.fromEntries(['business_id', 'service_id', 'idempotency_key', 'customer_name', 'customer_email', 'customer_phone', 'customer_country', 'preferred_at', 'service_address', 'notes'].map(key => [key, form.get(key) || '']))
    const parsed = schema.safeParse(input)
    if (!parsed.success) return respond(request, 400, { error: parsed.error.issues[0]?.message || 'Check the booking details and try again.' })
    const data = parsed.data
    businessId = data.business_id
    idempotencyKey = data.idempotency_key
    normalizedEmail = data.customer_email.trim().toLowerCase()

    let phone: string
    try {
      if (!isValidPhoneNumber(data.customer_phone)) return respond(request, 400, { error: 'Enter a valid international phone number.' })
      phone = parsePhoneNumber(data.customer_phone).number
    } catch {
      return respond(request, 400, { error: 'Enter a valid international phone number.' })
    }

    const preferred = new Date(data.preferred_at)
    if (Number.isNaN(preferred.getTime()) || preferred.getTime() < Date.now() + 60 * 60 * 1000 || preferred.getTime() > Date.now() + 366 * 24 * 60 * 60 * 1000) {
      return respond(request, 400, { error: 'Choose a date at least one hour from now and within the next year.' })
    }

    const photos = [...form.entries()].filter(([key, value]) => key.startsWith('photo_') && value instanceof File).map(([, value]) => value as File)
    if (photos.length > 5) return respond(request, 400, { error: 'Choose up to 5 photos.' })
    if (photos.some(file => file.size < 1 || file.size > 5 * 1024 * 1024 || !validImageMetadata(file))) {
      return respond(request, 400, { error: 'Photos must be JPG, PNG or WebP images under 5 MB.' })
    }
    for (const file of photos) {
      if (!(await hasValidImageSignature(file))) return respond(request, 400, { error: 'A photo file does not match its image type. Choose a JPG, PNG or WebP image.' })
    }

    const forwarded = request.headers.get('cf-connecting-ip') || request.headers.get('x-real-ip') || 'unknown'
    const rateKey = await sha256(`${data.business_id}:${forwarded.trim().slice(0, 128)}`)
    const { data: allowed, error: rateError } = await client.rpc('check_booking_rate_limit', { p_key: rateKey })
    if (rateError) throw rateError
    if (!allowed) return respond(request, 429, { error: 'Too many booking attempts. Please try again in about 15 minutes.' })

    const { data: business, error: businessError } = await client.from('businesses')
      .select('id,name,slug,owner_id,country_code,service_model,email,is_published,is_suspended')
      .eq('id', data.business_id).maybeSingle()
    if (businessError || !business || !business.is_published || business.is_suspended) {
      return respond(request, 404, { error: 'This business is not accepting online booking requests.' })
    }

    const { data: service, error: serviceError } = await client.from('services')
      .select('id,name,duration_minutes,is_active').eq('id', data.service_id).eq('business_id', business.id).maybeSingle()
    if (serviceError || !service?.is_active) return respond(request, 400, { error: 'Choose an available service.' })
    if (business.service_model !== 'visit' && !data.service_address.trim()) return respond(request, 400, { error: 'Add the address where service is needed.' })

    const { data: settings, error: settingsError } = await client.from('business_settings')
      .select('timezone,booking_notice_hours,booking_horizon_days').eq('business_id', business.id).single()
    if (settingsError || !settings) throw settingsError || new Error('Business settings missing')
    const now = Date.now()
    if (preferred.getTime() < now + (settings.booking_notice_hours || 0) * 60 * 60 * 1000 || preferred.getTime() > now + (settings.booking_horizon_days || 90) * 24 * 60 * 60 * 1000) {
      return respond(request, 400, { error: 'Choose a date within this business’s booking window.' })
    }

    const localParts = new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(preferred)
    const part = (key: string) => localParts.find(item => item.type === key)?.value || ''
    const weekdays: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }
    const requestedDay = weekdays[part('weekday')]
    const requestedMinute = Number(part('hour')) * 60 + Number(part('minute'))
    const { data: hours } = await client.from('business_hours').select('is_open,open_time,close_time,break_start,break_end')
      .eq('business_id', business.id).eq('day_of_week', requestedDay).maybeSingle()
    const minuteOf = (value: string | null) => value ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null
    if (!hours?.is_open || requestedMinute < minuteOf(hours.open_time)! || requestedMinute + service.duration_minutes > minuteOf(hours.close_time)!) {
      return respond(request, 400, { error: 'Choose a preferred time within the business’s working hours.' })
    }
    const breakStart = minuteOf(hours.break_start)
    const breakEnd = minuteOf(hours.break_end)
    if (breakStart !== null && breakEnd !== null && requestedMinute < breakEnd && requestedMinute + service.duration_minutes > breakStart) {
      return respond(request, 400, { error: 'That preferred time overlaps the business’s break. Please choose another time.' })
    }
    const { data: blocked } = await client.from('blocked_dates').select('id').eq('business_id', business.id)
      .lt('starts_at', new Date(preferred.getTime() + service.duration_minutes * 60000).toISOString())
      .gt('ends_at', preferred.toISOString()).limit(1)
    if (blocked?.length) return respond(request, 400, { error: 'The business is unavailable at that time. Please choose another date.' })

    const { data: existing, error: existingError } = await client.from('bookings')
      .select('id,reference,acknowledgement_sent,customer_email').eq('business_id', business.id)
      .eq('idempotency_key', data.idempotency_key).maybeSingle()
    if (existingError) throw existingError
    const statusToken = await sha256(`${data.idempotency_key}:${serviceRoleKey}:workpilot-status`)
    if (existing) {
      if (existing.customer_email.toLowerCase() !== normalizedEmail) return respond(request, 409, { error: 'That booking request cannot be reopened with these details.' })
      let emailSent = existing.acknowledgement_sent
      if (!emailSent) emailSent = await sendAcknowledgement(business, service, existing.reference, data.customer_name, normalizedEmail, statusToken)
      if (emailSent && !existing.acknowledgement_sent) await client.from('bookings').update({ acknowledgement_sent: true }).eq('id', existing.id)
      return respond(request, 200, { reference: existing.reference, status_token: statusToken, email_sent: emailSent })
    }

    const { data: customer, error: customerError } = await client.from('customers').upsert({
      business_id: business.id, name: data.customer_name.trim(), email: normalizedEmail, phone, country_code: data.customer_country,
    }, { onConflict: 'business_id,email' }).select('id').single()
    if (customerError) throw customerError

    const bookingId = crypto.randomUUID()
    for (let index = 0; index < photos.length; index += 1) {
      const file = photos[index]
      const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-90) || `photo-${index}`
      const path = `${business.id}/${bookingId}/${crypto.randomUUID()}-${safeName}`
      const { error: uploadError } = await client.storage.from('booking-photos').upload(path, file, { contentType: file.type, upsert: false })
      if (uploadError) throw uploadError
      uploadedPaths.push(path)
    }

    const reference = `WP-${crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase()}`
    const { error: insertError } = await client.from('bookings').insert({
      id: bookingId, business_id: business.id, customer_id: customer.id, service_id: service.id,
      reference, idempotency_key: data.idempotency_key, status_token_hash: await sha256(statusToken),
      customer_name: data.customer_name.trim(), customer_email: normalizedEmail, customer_phone: phone,
      customer_country: data.customer_country, service_name: service.name,
      service_address: data.service_address.trim() || null, notes: data.notes.trim() || null,
      preferred_at: preferred.toISOString(),
    })
    if (insertError) throw insertError
    createdBookingId = bookingId

    if (uploadedPaths.length) {
      const { error: photoError } = await client.from('booking_photos').insert(uploadedPaths.map((path, index) => ({
        business_id: business.id, booking_id: bookingId, storage_path: path, mime_type: photos[index].type, file_size: photos[index].size,
      })))
      if (photoError) throw photoError
    }

    const emailSent = await sendAcknowledgement(business, service, reference, data.customer_name, normalizedEmail, statusToken)
    if (emailSent) await client.from('bookings').update({ acknowledgement_sent: true }).eq('id', bookingId)
    try { await sendProviderEmail(client, business, service, reference, data.customer_name, normalizedEmail, preferred, settings.timezone) }
    catch (error) { console.error('Provider email failed', error instanceof Error ? error.name : 'unknown error') }
    try { await sendProviderPush(client, business.id, bookingId, reference, data.customer_name, service.name, preferred) }
    catch (error) { console.error('Provider push failed', error instanceof Error ? error.name : 'unknown error') }
    return respond(request, 201, { reference, status_token: statusToken, email_sent: emailSent })
  } catch (error) {
    if (createdBookingId) {
      await client.from('notifications').delete().eq('entity_id', createdBookingId)
      await client.from('audit_logs').delete().eq('entity_id', createdBookingId)
      await client.from('bookings').delete().eq('id', createdBookingId)
    }
    if (uploadedPaths.length) await client.storage.from('booking-photos').remove(uploadedPaths)
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
    console.error('submit-booking failed', code || (error instanceof Error ? error.name : 'unknown error'))
    if (code === '23P01') return respond(request, 409, { error: 'That time was just booked. Choose another time.' })
    if (code === '23505' && businessId && idempotencyKey && normalizedEmail) {
      const { data: duplicate } = await client.from('bookings').select('reference,acknowledgement_sent,customer_email')
        .eq('business_id', businessId).eq('idempotency_key', idempotencyKey).maybeSingle()
      if (duplicate?.customer_email.toLowerCase() === normalizedEmail) {
        const statusToken = await sha256(`${idempotencyKey}:${serviceRoleKey}:workpilot-status`)
        return respond(request, 200, { reference: duplicate.reference, status_token: statusToken, email_sent: duplicate.acknowledgement_sent })
      }
    }
    return respond(request, 500, { error: 'We could not send your booking request. Please try again.' })
  }
})

function validImageMetadata(file: File) {
  const extension = file.name.split('.').pop()?.toLowerCase()
  return (file.type === 'image/jpeg' && ['jpg', 'jpeg'].includes(extension || ''))
    || (file.type === 'image/png' && extension === 'png')
    || (file.type === 'image/webp' && extension === 'webp')
}

async function hasValidImageSignature(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  if (file.type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (file.type === 'image/png') return bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => bytes[index] === byte)
  if (file.type === 'image/webp') return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  return false
}

async function sendAcknowledgement(business: Business, service: Service, reference: string, customerName: string, customerEmail: string, statusToken: string) {
  const apiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('EMAIL_FROM')
  const appUrl = Deno.env.get('SITE_URL')?.trim().replace(/\/+$/, '')
  if (!apiKey || !from || !appUrl) return false
  const statusUrl = `${appUrl}/booking/${statusToken}`
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [customerEmail], subject: `Booking request received · ${business.name}`, html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17213a"><h1 style="font-size:22px">Your request is with ${clean(business.name)}</h1><p>Hi ${clean(customerName)}, we received your request for <b>${clean(service.name)}</b>.</p><p>Reference: <b>${reference}</b></p><p>The business will confirm the appointment with you. You can check the request status using the secure link below.</p><p><a href="${statusUrl}" style="display:inline-block;background:#3867f4;color:#fff;padding:12px 16px;border-radius:7px;text-decoration:none">View booking status</a></p></div>` }),
    })
    if (!response.ok) { console.error('Customer acknowledgement email failed', response.status); return false }
    return true
  } catch (error) {
    console.error('Customer acknowledgement email failed', error instanceof Error ? error.name : 'unknown error')
    return false
  }
}

async function sendProviderEmail(client: ReturnType<typeof createClient>, business: Business, service: Service, reference: string, customerName: string, customerEmail: string, preferred: Date, timezone: string) {
  const apiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('EMAIL_FROM')
  if (!apiKey || !from) return
  let recipient = business.email
  if (!recipient) {
    const { data } = await client.auth.admin.getUserById(business.owner_id)
    recipient = data.user?.email || null
  }
  if (!recipient) return
  const appUrl = Deno.env.get('SITE_URL')?.trim().replace(/\/+$/, '')
  if (!appUrl) return
  const preferredLocal = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short', timeZone: timezone }).format(preferred)
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [recipient], subject: `New booking request · ${business.name}`, html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17213a"><h1 style="font-size:22px">New booking request</h1><p>${clean(business.name)} received a new booking request.</p><p><b>Customer:</b> ${clean(customerName)}<br><b>Service:</b> ${clean(service.name)}<br><b>Preferred date:</b> ${clean(preferredLocal)}<br><b>Email:</b> ${clean(customerEmail)}<br><b>Reference:</b> ${reference}</p><p><a href="${appUrl}/app/bookings">Open WorkPilot bookings</a></p></div>` }),
    })
    if (!response.ok) console.error('Provider notification email failed', response.status)
  } catch (error) { console.error('Provider notification email failed', error instanceof Error ? error.name : 'unknown error') }
}

async function sendProviderPush(client: ReturnType<typeof createClient>, businessId: string, bookingId: string, reference: string, customerName: string, serviceName: string, preferred: Date) {
  const { data: members } = await client.from('business_members').select('user_id').eq('business_id', businessId).eq('invite_status', 'active').in('role', ['owner', 'manager'])
  const userIds = (members || []).map((row: { user_id: string }) => row.user_id)
  if (!userIds.length) return
  const { data: tokens } = await client.from('device_tokens').select('expo_push_token,user_id').in('user_id', userIds).eq('notifications_enabled', true).or(`business_id.eq.${businessId},business_id.is.null`)
  const { data: prefs } = await client.from('notification_preferences').select('user_id,push_enabled,booking_updates').in('user_id', userIds).eq('business_id', businessId)
  const preferenceMap = new Map((prefs || []).map((row: { user_id: string; push_enabled: boolean; booking_updates: boolean }) => [row.user_id, row]))
  const messages = (tokens || []).filter((row: { user_id: string; expo_push_token: string }) => {
    const preference = preferenceMap.get(row.user_id)
    return !preference || (preference.push_enabled && preference.booking_updates)
  }).map((row: { user_id: string; expo_push_token: string }) => ({
    to: row.expo_push_token, sound: 'default', title: 'New booking request',
    body: `${customerName} · ${serviceName} · ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(preferred)}`,
    data: { type: 'booking.created', bookingId, reference, url: `workpilot://booking/${bookingId}` },
  }))
  if (!messages.length) return
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(messages) })
    if (!response.ok) console.error('Expo push delivery failed', response.status)
  } catch (error) { console.error('Expo push delivery failed', error instanceof Error ? error.name : 'unknown error') }
}

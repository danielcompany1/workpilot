import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.4'
import { z } from 'npm:zod@4.6.7'
import { isAllowedOrigin, preflight, readBoundedFormData, respond } from '../_shared/http.ts'
import { stripImageMetadata, type CleanImage } from '../_shared/image-metadata.ts'
import { createMailer, escapeHtml } from '../_shared/mailer.ts'

const MAX_FORM_BYTES = 26 * 1024 * 1024
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const BUCKET = 'job-post-photos'
const actionSchema = z.enum(['create', 'include_nearby', 'repost'])

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined

function logFailure(step: string, error: unknown) {
  const value = (error ?? {}) as { code?: string; message?: string }
  console.error(JSON.stringify({ fn: 'job-posts', step, code: value.code ?? 'unknown', message: value.message ?? String(error) }))
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return preflight(request)
  if (request.method !== 'POST') return respond(request, 405, { error: 'Method not allowed.' })
  if (!isAllowedOrigin(request)) return respond(request, 403, { error: 'This request origin is not allowed.' })
  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !anonKey || !serviceRoleKey) return respond(request, 503, { error: 'Job posting is not configured on the server.' })
  const authorization = request.headers.get('authorization')
  const token = authorization?.match(/^Bearer (\S+)$/)?.[1]
  if (!token) return respond(request, 401, { error: 'Verify your email address to continue.' })

  const options = { auth: { persistSession: false, autoRefreshToken: false } }
  const admin = createClient(url, serviceRoleKey, options)
  // Database rules run as the customer, so this function cannot bypass them.
  const customer = createClient(url, anonKey, { ...options, global: { headers: { Authorization: authorization! } } })

  try {
    const { data: authData, error: authError } = await admin.auth.getUser(token)
    if (authError || !authData.user) return respond(request, 401, { error: 'Your session has expired. Verify your email again.' })

    let form: FormData
    try { form = await readBoundedFormData(request, MAX_FORM_BYTES) }
    catch (error) { return respond(request, error instanceof RangeError ? 413 : 400, { error: error instanceof RangeError ? 'The photos are too large.' : 'Send a valid request.' }) }
    const action = actionSchema.safeParse(form.get('action'))
    if (!action.success) return respond(request, 400, { error: 'Send a valid request.' })
    // Hidden field. People never see it, so a value means an automated form filler.
    if (form.get('website')) return respond(request, 400, { error: 'Your job could not be posted. Try again.' })

    const databaseError = (step: string, error: { code?: string; message?: string }) => {
      logFailure(step, error)
      return error.code === 'P0001' && error.message
        ? respond(request, 400, { error: error.message })
        : respond(request, 500, { error: 'Something went wrong on our side. Your job was not posted. Please try again.' })
    }

    if (action.data !== 'create') {
      const jobId = z.string().uuid().safeParse(form.get('job_id'))
      if (!jobId.success) return respond(request, 400, { error: 'That job was not found.' })
      const { data, error } = await customer.rpc(action.data === 'repost' ? 'repost_job_post' : 'include_nearby_cities', { p_job: jobId.data })
      if (error) return databaseError(action.data, error)
      deliverAlerts(admin)
      return respond(request, 200, action.data === 'repost' ? data : { id: jobId.data, matched: data })
    }

    let payload: unknown
    try { payload = JSON.parse(String(form.get('payload') || '')) } catch { return respond(request, 400, { error: 'Check the job details and try again.' }) }
    const files = form.getAll('photo').filter((value): value is File => value instanceof File)
    if (files.length > 5) return respond(request, 400, { error: 'Choose up to 5 photos.' })
    const photos: CleanImage[] = []
    for (const file of files) {
      if (file.size > MAX_PHOTO_BYTES) return respond(request, 400, { error: 'Each photo must be smaller than 5 MB.' })
      const clean = stripImageMetadata(new Uint8Array(await file.arrayBuffer()))
      if (!clean) return respond(request, 400, { error: 'Photos must be valid JPG, PNG or WebP images.' })
      photos.push(clean)
    }

    const { data: created, error: createError } = await customer.rpc('create_job_post', { payload })
    if (createError) return databaseError('create', createError)

    // The job is already saved. A photo problem is reported but never loses the job.
    let photosSaved = 0
    for (const photo of photos) {
      const path = `${created.id}/${crypto.randomUUID()}.${photo.extension}`
      const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, photo.bytes, { contentType: photo.mime, upsert: false })
      if (uploadError) { logFailure('photo-upload', uploadError); continue }
      const { error: rowError } = await admin.from('job_post_photos').insert({ job_post_id: created.id, storage_path: path })
      if (rowError) { logFailure('photo-row', rowError); await admin.storage.from(BUCKET).remove([path]); continue }
      photosSaved += 1
    }
    deliverAlerts(admin)
    return respond(request, 201, { ...created, photos_failed: photos.length - photosSaved })
  } catch (error) {
    logFailure('unexpected', error)
    return respond(request, 500, { error: 'Something went wrong on our side. Please try again.' })
  }
})

// In-app alerts are already saved with the job. Emails go out after the response.
function deliverAlerts(admin: SupabaseClient) {
  const work = sendAlertEmails(admin).catch(error => logFailure('alerts', error))
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work)
}

type Alert = { alert_id: string; email: string; service: string; city: string; area: string; description: string; job_id: string }

async function sendAlertEmails(admin: SupabaseClient) {
  const siteUrl = Deno.env.get('SITE_URL')?.trim().replace(/\/+$/, '')
  const mailer = await createMailer()
  // Not configured: leave the queue untouched so nothing is lost.
  if (!mailer || !siteUrl) { logFailure('mailer', { code: 'missing_env', message: 'Email settings or SITE_URL are not set' }); return }
  try {
    const { data, error } = await admin.rpc('claim_job_alert_emails', { p_limit: 50 })
    if (error) throw error
    for (const alert of (data || []) as Alert[]) {
      let status = 'sent'
      const link = `${siteUrl}/app/nearby-jobs`
      const place = `${alert.area}, ${alert.city}`
      try {
        await mailer.send({
          to: alert.email,
          subject: `New ${alert.service} job in ${alert.city}`,
          text: `New ${alert.service} job in ${place}\n\n${alert.description}\n\nSend an offer: ${link}`,
          html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17213a"><h1 style="font-size:22px">New ${escapeHtml(alert.service)} job</h1><p><b>${escapeHtml(place)}</b></p><p>${escapeHtml(alert.description)}</p><p><a href="${escapeHtml(link)}" style="display:inline-block;background:#3867f4;color:#fff;padding:12px 16px;border-radius:7px;text-decoration:none">View job and send an offer</a></p><p style="color:#78839a;font-size:12px">You get these because you are set to Available in WorkPilot. Switch to Unavailable in Nearby jobs to stop them.</p></div>`,
        })
      } catch (error) { status = 'failed'; logFailure('alert-email', error) }
      const { error: saveError } = await admin.from('job_alert_deliveries').update({ status, updated_at: new Date().toISOString() }).eq('alert_id', alert.alert_id).eq('channel', 'email')
      if (saveError) logFailure('alert-status', saveError)
    }
  } finally { mailer.close() }
}

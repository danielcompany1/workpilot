import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createClientMock } = vi.hoisted(() => ({ createClientMock: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: createClientMock }))

import handler from './send-welcome-email.mjs'

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name] = value },
    end(value) { this.body = value },
  }
}

const request = () => ({
  method: 'POST',
  headers: {
    origin: 'https://workpilot-alpha.vercel.app',
    authorization: 'Bearer short-lived-user-token',
  },
})

describe('welcome email endpoint', () => {
  beforeEach(() => {
    vi.stubEnv('SITE_URL', 'https://workpilot-alpha.vercel.app')
    vi.stubEnv('SUPABASE_URL', 'https://project.supabase.co')
    vi.stubEnv('SUPABASE_ANON_KEY', 'public-anon-key')
    vi.stubEnv('MAIL_PROVIDER', 'resend')
    vi.stubEnv('RESEND_API_KEY', 'test-resend-key')
    vi.stubEnv('EMAIL_FROM', 'WorkPilot <verified@example.com>')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))
    createClientMock.mockReset()
  })

  it('rejects a cross-origin request before verifying the bearer token', async () => {
    const response = responseRecorder()
    await handler({ ...request(), headers: { ...request().headers, origin: 'https://attacker.example' } }, response)
    expect(response.statusCode).toBe(403)
    expect(createClientMock).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not claim or send a welcome email for an unverified account', async () => {
    createClientMock.mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1', email: 'owner@example.com' } }, error: null }) },
    })
    const response = responseRecorder()
    await handler(request(), response)
    expect(response.statusCode).toBe(403)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends once after verification and skips another request after the private claim exists', async () => {
    let claimed = false
    const rpc = vi.fn(async name => {
      if (name === 'claim_workpilot_welcome_email') {
        if (claimed) return { data: 'sent', error: null }
        claimed = true
        return { data: 'claimed', error: null }
      }
      return { data: true, error: null }
    })
    createClientMock.mockReturnValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: {
        id: 'user-1', email: 'owner@example.com', email_confirmed_at: '2026-12-30T10:00:00.000Z',
        user_metadata: { full_name: 'Jamie Taylor' },
      } }, error: null }) },
      rpc,
    })
    const first = responseRecorder()
    await handler(request(), first)
    expect(first.statusCode).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('finish_workpilot_welcome_email', { delivery_status: 'sent' })

    const second = responseRecorder()
    await handler(request(), second)
    expect(second.statusCode).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

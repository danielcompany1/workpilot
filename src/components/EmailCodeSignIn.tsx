import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { emailSchema } from '../lib/validation'
import { requireSupabase } from '../lib/supabase'

const COOLDOWN = 60
function codeError(error: unknown) {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  if (code === 'otp_expired') return 'That code is wrong or has expired. Check it, or request a new one.'
  if (code.includes('rate_limit')) return 'Too many attempts. Wait a minute, then try again.'
  if (code === 'user_banned') return 'This account has been suspended. Contact WorkPilot support.'
  if (code === 'email_address_invalid') return 'Enter a valid email address.'
  return 'We could not complete that. Check your connection and try again.'
}

/** Customers verify an email with a six-digit code. No password is needed. */
export function EmailCodeSignIn({ name = '', onVerified }: { name?: string; onVerified?: () => void }) {
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setTimeout(() => setCooldown(value => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [cooldown])

  async function sendCode() {
    setError('')
    const parsed = emailSchema.safeParse(email)
    if (!parsed.success) { setError('Enter a valid email address.'); return }
    setBusy(true)
    try {
      const { error: sendError } = await requireSupabase().auth.signInWithOtp({ email: parsed.data, options: { shouldCreateUser: true, ...(name.trim() ? { data: { full_name: name.trim() } } : {}) } })
      if (sendError) throw sendError
      setSent(true); setCode(''); setCooldown(COOLDOWN)
    } catch (caught) { setError(codeError(caught)) } finally { setBusy(false) }
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!sent) { await sendCode(); return }
    setError('')
    if (!/^\d{6}$/.test(code)) { setError('Enter the six-digit code from your email.'); return }
    setBusy(true)
    try {
      const { data, error: verifyError } = await requireSupabase().auth.verifyOtp({ email: email.trim(), token: code, type: 'email' })
      if (verifyError || !data.session) throw verifyError
      onVerified?.()
    } catch (caught) { setError(codeError(caught)) } finally { setBusy(false) }
  }

  return <form className="form-stack" onSubmit={submit}>
    <label>Email address<input type="email" autoComplete="email" value={email} onChange={event => { setEmail(event.target.value); setSent(false) }} placeholder="you@example.com" required disabled={busy}/></label>
    {sent && <label>6-digit code<input className="otp-input" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" disabled={busy}/><small className="field-hint">We sent it to {email.trim()}. Check spam if you do not see it.</small></label>}
    {error && <div className="alert alert-error" role="alert">{error}</div>}
    <button className="button button-primary" disabled={busy}>{busy ? 'Please wait…' : sent ? 'Verify email' : 'Send me a code'} <ArrowRight size={16}/></button>
    {sent && <button type="button" className="button button-outline" disabled={busy || cooldown > 0} onClick={() => void sendCode()}>{cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}</button>}
  </form>
}

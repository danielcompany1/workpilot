import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Check, ShieldCheck } from 'lucide-react'
import { createClient } from '@supabase/supabase-js'
import { Brand } from '../components/Brand'
import { emailSchema } from '../lib/validation'
import { isSupabaseConfigured, supabaseAnonKey, supabaseUrl } from '../lib/supabase'

const RESEND_COOLDOWN_SECONDS = 60

function authCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return ''
  return String((error as { code?: unknown }).code ?? '')
}

export function AuthConfirmPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const initialEmail = typeof (location.state as { email?: unknown } | null)?.email === 'string'
    ? (location.state as { email: string }).email
    : ''
  const initialCooldown = typeof (location.state as { resendCooldown?: unknown } | null)?.resendCooldown === 'number'
    ? Math.max(0, Math.min(RESEND_COOLDOWN_SECONDS, Math.floor((location.state as { resendCooldown: number }).resendCooldown)))
    : 0
  const [phase, setPhase] = useState<'entry' | 'verifying' | 'success' | 'invalid'>('entry')
  const [secondsLeft, setSecondsLeft] = useState(5)
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState('')
  const [verifyMessage, setVerifyMessage] = useState('')
  const [welcomeEmailIssue, setWelcomeEmailIssue] = useState(false)
  const [resending, setResending] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(initialCooldown)
  const [resendNotice, setResendNotice] = useState('')
  const [leaving, setLeaving] = useState(false)
  const started = useRef(false)
  const mounted = useRef(true)
  const redirectStarted = useRef(false)
  const verifier = useMemo(() => {
    if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) return null
    return createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  }, [])

  useEffect(() => {
    mounted.current = true
    const params = new URLSearchParams(window.location.search)
    const tokenHash = params.get('token_hash')
    if (!tokenHash || started.current) return () => { mounted.current = false }
    started.current = true
    if (!verifier || params.get('type') !== 'email') {
      setPhase('invalid')
      return () => { mounted.current = false }
    }

    setPhase('verifying')
    void verifier.auth.verifyOtp({ token_hash: tokenHash, type: 'email' }).then(async ({ data, error }) => {
      if (!mounted.current) return
      if (error || !data.user || !data.session) {
        setPhase('invalid')
        return
      }
      await finishVerification(data.user.email ?? '', data.session.access_token)
    }).catch(() => {
      if (mounted.current) setPhase('invalid')
    })
    return () => { mounted.current = false }
  }, [verifier])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setTimeout(() => setResendCooldown(value => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendCooldown])

  async function finishVerification(verifiedEmail: string, accessToken: string) {
    if (!mounted.current) return
    setEmail(verifiedEmail)
    try {
      const response = await fetch('/api/send-welcome-email', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!response.ok) setWelcomeEmailIssue(true)
    } catch {
      setWelcomeEmailIssue(true)
    } finally {
      if (verifier) {
        try { await verifier.auth.signOut({ scope: 'local' }) } catch { /* verification client never persists sessions */ }
      }
    }
    if (mounted.current) setPhase('success')
  }

  async function goToLogin() {
    if (redirectStarted.current) return
    redirectStarted.current = true
    setLeaving(true)
    if (verifier) {
      try { await verifier.auth.signOut({ scope: 'local' }) } catch { /* no persistent verification session */ }
    }
    navigate('/login', { replace: true })
  }

  useEffect(() => {
    if (phase !== 'success') return
    setSecondsLeft(5)
    const interval = window.setInterval(() => setSecondsLeft(value => Math.max(0, value - 1)), 1000)
    const timeout = window.setTimeout(() => { void goToLogin() }, 5000)
    return () => {
      window.clearInterval(interval)
      window.clearTimeout(timeout)
    }
  }, [phase])

  async function verifyCode(event: React.FormEvent) {
    event.preventDefault()
    setVerifyMessage('')
    setResendNotice('')
    const emailResult = emailSchema.safeParse(email)
    if (!emailResult.success) {
      setVerifyMessage('Enter the email address you used to create your account.')
      return
    }
    if (!/^\d{6}$/.test(code)) {
      setVerifyMessage('Enter the six-digit code from your email.')
      return
    }
    if (!verifier) {
      setVerifyMessage('Email verification is temporarily unavailable. Please try again later.')
      return
    }

    setPhase('verifying')
    try {
      const { data, error } = await verifier.auth.verifyOtp({ email: emailResult.data, token: code, type: 'email' })
      if (error || !data.user || !data.session) {
        const errorCode = authCode(error)
        if (errorCode === 'otp_expired' || errorCode === 'expired_token') {
          // Supabase uses this same code for a mistyped code, so let people try again.
          setPhase('entry')
          setCode('')
          setVerifyMessage('That code is wrong or has expired. Check the latest email and try again, or request a new code.')
        } else {
          setPhase('entry')
          setVerifyMessage('That code didn’t match. Check your email and try again.')
        }
        return
      }
      await finishVerification(data.user.email ?? emailResult.data, data.session.access_token)
    } catch {
      setPhase('entry')
      setVerifyMessage('We couldn’t verify the code because of a connection issue. Check your connection and try again.')
    }
  }

  async function resendCode() {
    setResendNotice('')
    setVerifyMessage('')
    const emailResult = emailSchema.safeParse(email)
    if (!emailResult.success) {
      setVerifyMessage('Enter the email address you used to create your account.')
      return
    }
    if (!verifier) {
      setVerifyMessage('Email verification is temporarily unavailable. Please try again later.')
      return
    }
    setResending(true)
    try {
      const { error } = await verifier.auth.resend({ type: 'signup', email: emailResult.data })
      if (error) {
        const errorCode = authCode(error)
        setVerifyMessage(errorCode === 'user_already_confirmed'
          ? 'This email is already verified. You can log in now.'
          : errorCode === 'over_email_send_rate_limit' || errorCode === 'email_send_rate_limit_exceeded'
            ? 'A code was sent recently. Wait a little before requesting another one.'
            : 'We couldn’t send a new code right now. Please wait a moment and try again.')
        return
      }
      setCode('')
      setPhase('entry')
      setResendCooldown(RESEND_COOLDOWN_SECONDS)
      setResendNotice('If this email is waiting for verification, a new six-digit code is on its way.')
    } catch {
      setVerifyMessage('We couldn’t send a new code because of a connection issue. Please try again.')
    } finally {
      setResending(false)
    }
  }

  async function submitResend(event: React.FormEvent) {
    event.preventDefault()
    await resendCode()
  }

  return <div className="auth-layout"><aside className="auth-aside"><Brand light /><div className="auth-aside-copy"><div className="auth-orbit"><span>W</span><i /><i /><i /></div><p className="eyebrow">GOOD WORK STARTS HERE</p><h2>Spend more time<br />doing what you do best.</h2><p>Keep bookings, customers and your day in one clear place.</p></div><span className="auth-aside-foot"><ShieldCheck size={15} /> Your business data is kept private</span></aside><main className="auth-main confirm-main"><div className="confirm-brand"><Brand /></div><section className="auth-card confirm-card" aria-live="polite">
    {phase === 'entry' && <><span className="eyebrow">SECURE ACCOUNT SETUP</span><h1>Verify your email address</h1><p className="auth-subtitle">We’ve sent a 6-digit verification code to your email address. Enter it below to activate your account.</p><form className="form-stack confirm-resend-form" onSubmit={verifyCode}><label>Email address<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@yourbusiness.com" required disabled={resending} /></label><label>6-digit verification code<input className="otp-input" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" aria-describedby="otp-help" required disabled={resending} /></label><small id="otp-help" className="field-hint">You can paste the full code from your email.</small>{verifyMessage && <div className="alert alert-error" role="alert">{verifyMessage}</div>}{resendNotice && <div className="alert alert-info" role="status">{resendNotice}</div>}<button className="button button-primary confirm-action" type="submit" disabled={resending || code.length !== 6}>Verify email <ArrowRight size={17} /></button></form><button className="button button-outline confirm-action" type="button" onClick={() => void resendCode()} disabled={resending || resendCooldown > 0}>{resending ? 'Sending…' : resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : 'Resend verification code'}</button><Link className="button button-outline confirm-action" to="/register">Back to registration</Link></>}
    {phase === 'verifying' && <><span className="confirm-icon confirm-icon-loading"><span className="spinner" /></span><span className="eyebrow">SECURE ACCOUNT SETUP</span><h1>Verifying your email...</h1><p className="auth-subtitle">We’re checking your code. This only takes a moment.</p></>}
    {phase === 'success' && <><span className="confirm-icon confirm-icon-success"><Check size={30} strokeWidth={3} /></span><span className="eyebrow">YOU’RE ALL SET</span><h1>Email verified successfully</h1><p className="auth-subtitle">Your Workpilot account is ready. You can now log in to access your dashboard.</p>{welcomeEmailIssue && <p className="confirm-help" role="status">Your email is verified. We couldn’t send the welcome email just now, but you can still log in.</p>}<p className="confirm-countdown">Taking you to login in <strong>{secondsLeft}</strong> {secondsLeft === 1 ? 'second' : 'seconds'}.</p><button className="button button-primary confirm-action" type="button" onClick={() => void goToLogin()} disabled={leaving}>{leaving ? 'Opening login…' : 'Go to login now'} <ArrowRight size={17} /></button></>}
    {phase === 'invalid' && <><span className="confirm-icon confirm-icon-error"><ShieldCheck size={27} /></span><span className="eyebrow">EMAIL CONFIRMATION</span><h1>We couldn’t verify that code</h1><p className="auth-subtitle">{verifyMessage || 'This code may have expired or already been used. Request a new code to continue, or go to login if your email is already verified.'}</p><form className="form-stack confirm-resend-form" onSubmit={submitResend}><label>Email address<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@yourbusiness.com" required disabled={resending} /></label>{verifyMessage && <div className="alert alert-error" role="alert">{verifyMessage}</div>}{resendNotice && <div className="alert alert-info" role="status">{resendNotice}</div>}<button className="button button-primary confirm-action" type="submit" disabled={resending || resendCooldown > 0}>{resending ? 'Sending…' : resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : 'Resend verification code'} <ArrowRight size={17} /></button></form><Link className="button button-outline confirm-action" to="/login">Go to login</Link><Link className="button button-outline confirm-action" to="/register">Back to registration</Link></>}
  </section></main></div>
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Check, ShieldCheck } from 'lucide-react'
import { createClient } from '@supabase/supabase-js'
import { Brand } from '../components/Brand'
import { isSupabaseConfigured, siteUrlFor, supabaseAnonKey, supabaseUrl } from '../lib/supabase'

const RESEND_COOLDOWN_SECONDS = 30

export function AuthConfirmPage() {
  const navigate = useNavigate()
  const [phase, setPhase] = useState<'verifying' | 'success' | 'invalid'>('verifying')
  const [secondsLeft, setSecondsLeft] = useState(5)
  const [email, setEmail] = useState('')
  const [resending, setResending] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)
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
    if (!started.current) {
      started.current = true
      const params = new URLSearchParams(window.location.search)
      const tokenHash = params.get('token_hash')
      const type = params.get('type')

      if (!verifier || !tokenHash || type !== 'email') {
        setPhase('invalid')
      } else {
        void verifier.auth.verifyOtp({ token_hash: tokenHash, type: 'email' }).then(async ({ data, error: verifyError }) => {
          if (!mounted.current) {
            if (data.session) await verifier.auth.signOut()
            return
          }
          if (verifyError || !data.user) {
            setPhase('invalid')
            return
          }
          if (data.user.email) setEmail(data.user.email)
          setPhase('success')
        }).catch(async () => {
          if (!mounted.current) return
          setPhase('invalid')
        })
      }
    }
    return () => { mounted.current = false }
  }, [verifier])

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setTimeout(() => setResendCooldown(value => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendCooldown])

  async function goToLogin() {
    if (redirectStarted.current) return
    redirectStarted.current = true
    setLeaving(true)
    if (verifier) {
      try { await verifier.auth.signOut() } catch { /* the verification-only session is not persisted */ }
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

  async function resendConfirmation(event: React.FormEvent) {
    event.preventDefault()
    setResendNotice('')
    try {
      if (!verifier || !email.trim()) {
        setResendNotice('Enter the email address you used to create your account.')
        return
      }
      setResending(true)
      const { error } = await verifier.auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: siteUrlFor('/auth/confirm') },
      })
      if (error) throw error
      setResendNotice('If an account for that address is waiting for confirmation, a new email is on its way.')
      setResendCooldown(RESEND_COOLDOWN_SECONDS)
    } catch {
      setResendNotice('We could not send a new confirmation email right now. Please wait a moment and try again.')
    } finally {
      setResending(false)
    }
  }

  return <div className="auth-layout"><aside className="auth-aside"><Brand light /><div className="auth-aside-copy"><div className="auth-orbit"><span>W</span><i /><i /><i /></div><p className="eyebrow">GOOD WORK STARTS HERE</p><h2>Spend more time<br />doing what you do best.</h2><p>Keep bookings, customers and your day in one clear place.</p></div><span className="auth-aside-foot"><ShieldCheck size={15} /> Your business data is kept private</span></aside><main className="auth-main confirm-main"><div className="confirm-brand"><Brand /></div><section className="auth-card confirm-card" aria-live="polite">
    {phase === 'verifying' && <><span className="confirm-icon confirm-icon-loading"><span className="spinner" /></span><span className="eyebrow">SECURE ACCOUNT SETUP</span><h1>Verifying your email...</h1><p className="auth-subtitle">We’re checking your confirmation link. This only takes a moment.</p></>}
    {phase === 'success' && <><span className="confirm-icon confirm-icon-success"><Check size={30} strokeWidth={3} /></span><span className="eyebrow">YOU’RE ALL SET</span><h1>Email verified successfully</h1><p className="auth-subtitle">Your Workpilot account is ready. You can now log in to access your dashboard.</p><p className="confirm-countdown">Taking you to login in <strong>{secondsLeft}</strong> {secondsLeft === 1 ? 'second' : 'seconds'}.</p><button className="button button-primary confirm-action" type="button" onClick={() => void goToLogin()} disabled={leaving}>{leaving ? 'Opening login…' : 'Go to login now'} <ArrowRight size={17} /></button></>}
    {phase === 'invalid' && <><span className="confirm-icon confirm-icon-error"><ShieldCheck size={27} /></span><span className="eyebrow">EMAIL CONFIRMATION</span><h1>This link can’t be used</h1><p className="auth-subtitle">The confirmation link may have expired or already been used. Request a new email to continue, or go to login if you have already confirmed your account.</p><form className="form-stack confirm-resend-form" onSubmit={resendConfirmation}><label>Email address<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@yourbusiness.com" required disabled={resending} /></label>{resendNotice && <div className="alert alert-info" role="status">{resendNotice}</div>}<button className="button button-primary confirm-action" type="submit" disabled={resending || resendCooldown > 0}>{resending ? 'Sending…' : resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : 'Resend confirmation email'} <ArrowRight size={17} /></button></form><Link className="button button-outline confirm-action" to="/login">Go to login</Link></>}
  </section></main></div>
}

import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { ZodError } from 'zod'
import { Brand } from '../components/Brand'
import { countries, type CountryCode } from '../lib/countries'
import { emailSchema, passwordSchema } from '../lib/validation'
import { isSupabaseConfigured, requireSupabase, siteUrlFor, supabase } from '../lib/supabase'

const RESEND_COOLDOWN_SECONDS = 60

function getAuthErrorCode(error: unknown) {
  if (typeof error !== 'object' || error === null || !('code' in error)) return ''
  return String((error as { code?: unknown }).code ?? '')
}

function authErrorMessage(error: unknown) {
  const code = getAuthErrorCode(error)
  if (code === 'email_not_confirmed') return 'Please verify your email address before logging in. Check your inbox and spam folder, or request a new confirmation email below.'
  if (code === 'invalid_credentials') return 'The email or password was not recognized. Check your details and try again.'
  if (code === 'email_exists' || code === 'user_already_exists') return 'An account may already use this email. Log in or reset your password to continue.'
  if (code === 'user_banned') return 'This account has been suspended. Contact WorkPilot support for help.'
  if (code === 'over_email_send_rate_limit' || code === 'email_send_rate_limit_exceeded') return 'Too many emails have been requested. Wait a little while and try again.'
  if (code === 'invalid_email') return 'Enter a valid email address and try again.'
  if (error instanceof ZodError) return error.issues[0]?.message || 'Check the information you entered.'
  if (error instanceof Error && error.constructor === Error) return error.message
  return 'Something went wrong. Please try again.'
}

function parseEmail(value: string) {
  const result = emailSchema.safeParse(value)
  if (!result.success) throw new Error('Enter a valid email address.')
  return result.data
}

function parsePassword(value: string) {
  const result = passwordSchema.safeParse(value)
  if (!result.success) throw new Error(result.error.issues[0]?.message || 'Check your password and try again.')
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const navigate = useNavigate()
  const location = useLocation()
  const authRedirectState = location.state as { emailVerificationRequired?: boolean; email?: string; from?: unknown } | null
  // Only in-app paths are accepted, so this can never redirect to another site.
  const from = authRedirectState?.from
  const returnTo = typeof from === 'string' && /^\/(app|admin|onboarding)([/?]|$)/.test(from) ? from : '/app'
  const wasRedirectedForVerification = Boolean(authRedirectState?.emailVerificationRequired)
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [resending, setResending] = useState(false)
  const [error, setError] = useState(wasRedirectedForVerification ? 'Please verify your email address before opening your workspace. Enter the six-digit code from your inbox or request a new code below.' : '')
  const [notice, setNotice] = useState('')
  const [forgot, setForgot] = useState(false)
  const [confirmationNeeded, setConfirmationNeeded] = useState(wasRedirectedForVerification)
  const [confirmationEmail, setConfirmationEmail] = useState('')
  const [resendCooldown, setResendCooldown] = useState(0)
  const [resetMode, setResetMode] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery')
  const [form, setForm] = useState({ name: '', email: authRedirectState?.email || '', password: '', confirm: '', country: 'GB' as CountryCode })
  const update = (key: keyof typeof form, value: string) => setForm(previous => ({ ...previous, [key]: value }))

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setTimeout(() => setResendCooldown(seconds => Math.max(0, seconds - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendCooldown])

  useEffect(() => {
    if (!supabase) return
    const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
      if (event === 'PASSWORD_RECOVERY') setResetMode(true)
    })
    return () => subscription.unsubscribe()
  }, [])

  async function resendConfirmation(emailValue: string) {
    setError('')
    setNotice('')
    try {
      const email = parseEmail(emailValue)
      const client = requireSupabase()
      setResending(true)
      const { error: resendError } = await client.auth.resend({
        type: 'signup',
        email,
      })
      if (resendError) throw resendError
      setNotice(`If an account for ${email} is waiting for confirmation, a new email is on its way.`)
      setResendCooldown(RESEND_COOLDOWN_SECONDS)
    } catch (caught) {
      setError(getAuthErrorCode(caught) ? 'We could not send a new confirmation email right now. Please wait a moment and try again.' : authErrorMessage(caught))
    } finally {
      setResending(false)
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setConfirmationNeeded(false)

    try {
      if (!isSupabaseConfigured) throw new Error('WorkPilot needs a Supabase project before accounts can be created. Add the project URL and anon key to .env.local.')
      const client = requireSupabase()
      if (resetMode) {
        parsePassword(form.password)
        if (form.password !== form.confirm) throw new Error('The passwords do not match.')
        setBusy(true)
        const { error: updateError } = await client.auth.updateUser({ password: form.password })
        if (updateError) throw updateError
        setNotice('Your password has been updated.')
        window.setTimeout(() => navigate('/app'), 800)
        return
      }

      const email = parseEmail(form.email)
      if (forgot) {
        setBusy(true)
        const { error: resetError } = await client.auth.resetPasswordForEmail(email, { redirectTo: siteUrlFor('/login') })
        if (resetError) throw resetError
        setNotice('Password reset instructions are on their way. Check your inbox.')
      } else if (mode === 'register') {
        parsePassword(form.password)
        if (form.password !== form.confirm) throw new Error('The passwords do not match.')
        const fullName = form.name.trim()
        if (!fullName) throw new Error('Enter your full name to continue.')
        setBusy(true)
        const { data, error: signUpError } = await client.auth.signUp({
          email,
          password: form.password,
          options: {
            data: { full_name: fullName, country_code: form.country },
          },
        })
        if (signUpError) throw signUpError
        // Supabase hides duplicates by returning a user with no identities and sending no code.
        if (data.user && data.user.identities?.length === 0) throw new Error('An account may already use this email. Log in or reset your password to continue.')
        if (data.session || data.user?.email_confirmed_at) {
          await client.auth.signOut()
          throw new Error('Email confirmation is not enabled for this Supabase project. Enable email confirmations before allowing new accounts to continue.')
        }
        setForm(previous => ({ ...previous, email }))
        setConfirmationEmail(email)
        setResendCooldown(RESEND_COOLDOWN_SECONDS)
      } else {
        if (!form.password) throw new Error('Enter your password.')
        setBusy(true)
        const { data: loginData, error: loginError } = await client.auth.signInWithPassword({ email, password: form.password })
        if (loginError) {
          if (getAuthErrorCode(loginError) === 'email_not_confirmed') {
            setConfirmationNeeded(true)
            throw new Error('Please verify your email address before logging in. Check your inbox and spam folder, or request a new confirmation email below.')
          }
          throw loginError
        }
        if (!loginData.user?.email_confirmed_at) {
          await client.auth.signOut()
          setConfirmationNeeded(true)
          throw new Error('Please verify your email address before logging in. Enter the six-digit code from your inbox, or request a new code below.')
        }
        navigate(returnTo)
      }
    } catch (caught) {
      setError(authErrorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  const title = resetMode ? 'Choose a new password' : forgot ? 'Reset your password' : mode === 'register' ? 'Create your account' : 'Good to see you again.'
  const subtitle = resetMode ? 'Choose a secure password for your WorkPilot account.' : forgot ? 'Enter the email address connected to your account.' : mode === 'register' ? 'Start with your account. You can set up your business next.' : 'Log in to get back to your WorkPilot workspace.'

  if (confirmationEmail) {
    return <div className="auth-layout"><aside className="auth-aside"><Brand light /><div className="auth-aside-copy"><div className="auth-orbit"><span>W</span><i /><i /><i /></div><p className="eyebrow">GOOD WORK STARTS HERE</p><h2>Spend more time<br />doing what you do best.</h2><p>Keep bookings, customers and your day in one clear place.</p></div><span className="auth-aside-foot"><ShieldCheck size={15} /> Your business data is kept private</span></aside><main className="auth-main"><section className="auth-card"><Brand /><div className="confirm-icon confirm-icon-success"><ShieldCheck size={27} /></div><span className="eyebrow">ONE QUICK STEP</span><h1>Check your inbox</h1><p className="auth-subtitle">We sent a 6-digit verification code to <strong className="confirmation-address">{confirmationEmail}</strong>. Enter it to verify your email address.</p><p className="confirm-help">If you don’t see it in a few minutes, check your spam or junk folder.</p>{error && <div className="alert alert-error" role="alert">{error}</div>}{notice && <div className="alert alert-success" role="status">{notice}</div>}<Link className="button button-primary confirm-action" to="/auth/confirm" state={{ email: confirmationEmail, resendCooldown }}>Enter verification code <ArrowRight size={17} /></Link><button className="button button-outline confirm-action" type="button" onClick={() => void resendConfirmation(confirmationEmail)} disabled={resending || resendCooldown > 0}>{resending ? 'Sending…' : resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : 'Resend verification code'}</button><Link className="button button-outline confirm-action" to="/login">Go to login</Link></section></main></div>
  }

  return <div className="auth-layout"><aside className="auth-aside"><Brand light /><div className="auth-aside-copy"><div className="auth-orbit"><span>W</span><i /><i /><i /></div><p className="eyebrow">GOOD WORK STARTS HERE</p><h2>Spend more time<br />doing what you do best.</h2><p>Keep bookings, customers and your day in one clear place.</p></div><span className="auth-aside-foot"><ShieldCheck size={15} /> Your business data is kept private</span></aside><main className="auth-main"><Link to="/" className="back-home"><ArrowLeft size={16} /> Back to home</Link><section className="auth-card"><span className="eyebrow">{resetMode || forgot ? 'ACCOUNT RECOVERY' : mode === 'register' ? 'YOUR WORK, BETTER ORGANISED' : 'WELCOME BACK'}</span><h1>{title}</h1><p className="auth-subtitle">{subtitle}</p>
    <form className="form-stack" onSubmit={submit}>
      {mode === 'register' && !forgot && !resetMode && <label>Full name<input autoComplete="name" value={form.name} onChange={event => update('name', event.target.value)} placeholder="e.g. Jamie Taylor" required disabled={busy} /></label>}
      {!resetMode && <label>Email address<input type="email" autoComplete="email" value={form.email} onChange={event => update('email', event.target.value)} placeholder="you@yourbusiness.com" required disabled={busy} /></label>}
      {!forgot && <label>{resetMode ? 'New password' : 'Password'}<span className="password-field"><input type={showPassword ? 'text' : 'password'} autoComplete={mode === 'register' || resetMode ? 'new-password' : 'current-password'} value={form.password} onChange={event => update('password', event.target.value)} placeholder="At least 8 characters" required disabled={busy} /><button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)} disabled={busy}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></span>{(mode === 'register' || resetMode) && <small className="field-hint">Use at least 8 characters, with a number and a letter.</small>}</label>}
      {(mode === 'register' || resetMode) && !forgot && <label>Confirm password<input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={form.confirm} onChange={event => update('confirm', event.target.value)} placeholder="Enter your password again" required disabled={busy} /></label>}
      {mode === 'register' && !forgot && !resetMode && <label>Where is your business based?<select value={form.country} onChange={event => update('country', event.target.value)} disabled={busy}>{Object.entries(countries).map(([code, country]) => <option value={code} key={code}>{country.name}</option>)}</select><small className="field-hint">You can change regional settings during setup.</small></label>}
      {mode === 'login' && !forgot && !resetMode && <button type="button" className="forgot-link" onClick={() => { setForgot(true); setError(''); setNotice('') }} disabled={busy}>Forgot password?</button>}
      {error && <div className="alert alert-error" role="alert">{error}</div>}{notice && <div className="alert alert-success" role="status">{notice}</div>}
      {confirmationNeeded && <><Link className="button button-outline confirm-action" to="/auth/confirm" state={{ email: form.email, resendCooldown }}>Enter verification code <ArrowRight size={17} /></Link><button type="button" className="button button-outline confirm-action" onClick={() => void resendConfirmation(form.email)} disabled={busy || resending || resendCooldown > 0}>{resending ? 'Sending…' : resendCooldown > 0 ? `Resend available in ${resendCooldown}s` : 'Resend verification code'}</button></>}
      <button className="button button-primary auth-submit" type="submit" disabled={busy || resending}>{busy ? 'Please wait…' : resetMode ? 'Update password' : forgot ? 'Send reset link' : mode === 'register' ? 'Create account' : 'Log in'} {!busy && <ArrowRight size={17} />}</button>
    </form>
    <div className="auth-switch">{resetMode ? <Link to="/login">Back to log in</Link> : forgot ? <button onClick={() => { setForgot(false); setNotice('') }} disabled={busy}>Back to log in</button> : mode === 'register' ? <>Already have an account? <Link to="/login">Log in</Link></> : <>New to WorkPilot? <Link to="/register">Create an account</Link></>}</div>
    {!isSupabaseConfigured && <div className="setup-hint"><b>Cloud setup required</b><span>Authentication is powered by Supabase. Add the project keys in <code>.env.local</code> to enable account access.</span></div>}
  </section><span className="auth-legal">By continuing, you agree to our <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.</span></main></div>
}

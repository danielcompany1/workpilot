import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { Brand } from '../components/Brand'
import { countries, type CountryCode } from '../lib/countries'
import { emailSchema, passwordSchema } from '../lib/validation'
import { isSupabaseConfigured, messageForError, requireSupabase, supabase } from '../lib/supabase'

export function AuthPage({ mode }: { mode: 'login'|'register' }) {
  const navigate=useNavigate()
  const [showPassword,setShowPassword]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const [forgot,setForgot]=useState(false)
  const [resetMode,setResetMode]=useState(()=>new URLSearchParams(window.location.hash.slice(1)).get('type')==='recovery')
  const [form,setForm]=useState({name:'',email:'',password:'',confirm:'',country:'GB' as CountryCode})
  const update=(key:keyof typeof form,value:string)=>setForm(prev=>({...prev,[key]:value}))

  useEffect(()=>{if(!supabase)return;const {data:{subscription}}=supabase.auth.onAuthStateChange(event=>{if(event==='PASSWORD_RECOVERY')setResetMode(true)});return()=>subscription.unsubscribe()},[])

  async function submit(event:React.FormEvent){
    event.preventDefault();setError('');setNotice('')
    try{
      if(!isSupabaseConfigured)throw new Error('WorkPilot needs a Supabase project before accounts can be created. Add the project URL and anon key to .env.local.')
      const client=requireSupabase()
      if(resetMode){
        passwordSchema.parse(form.password)
        if(form.password!==form.confirm)throw new Error('The passwords do not match.')
        setBusy(true)
        const {error:updateError}=await client.auth.updateUser({password:form.password})
        if(updateError)throw updateError
        setNotice('Your password has been updated.')
        window.setTimeout(()=>navigate('/app'),800)
        return
      }
      const email=emailSchema.parse(form.email)
      if(forgot){
        setBusy(true)
        const {error:resetError}=await client.auth.resetPasswordForEmail(email,{redirectTo:`${window.location.origin}/login`})
        if(resetError)throw resetError
        setNotice('Password reset instructions are on their way. Check your inbox.')
      }else if(mode==='register'){
        passwordSchema.parse(form.password)
        if(form.password!==form.confirm)throw new Error('The passwords do not match.')
        if(!form.name.trim())throw new Error('Enter your full name to continue.')
        setBusy(true)
        const {data,error:signUpError}=await client.auth.signUp({email,password:form.password,options:{data:{full_name:form.name.trim(),country_code:form.country},emailRedirectTo:`${window.location.origin}/onboarding`}})
        if(signUpError)throw signUpError
        if(!data.session)setNotice('Check your email to verify your account. You can continue to onboarding once verified.')
        else navigate('/onboarding')
      }else{
        if(!form.password)throw new Error('Enter your password.')
        setBusy(true)
        const {error:loginError}=await client.auth.signInWithPassword({email,password:form.password})
        if(loginError)throw loginError
        navigate('/app')
      }
    }catch(e){setError(messageForError(e))}finally{setBusy(false)}
  }

  const title=resetMode?'Choose a new password':forgot?'Reset your password':mode==='register'?'Create your account':'Good to see you again.'
  const subtitle=resetMode?'Choose a secure password for your WorkPilot account.':forgot?'Enter the email address connected to your account.':mode==='register'?'Start with your account. You can set up your business next.':'Log in to get back to your WorkPilot workspace.'
  return <div className="auth-layout"><aside className="auth-aside"><Brand light/><div className="auth-aside-copy"><div className="auth-orbit"><span>W</span><i/><i/><i/></div><p className="eyebrow">GOOD WORK STARTS HERE</p><h2>Spend more time<br/>doing what you do best.</h2><p>Keep bookings, customers and your day in one clear place.</p></div><span className="auth-aside-foot"><ShieldCheck size={15}/> Your business data is kept private</span></aside><main className="auth-main"><Link to="/" className="back-home"><ArrowLeft size={16}/> Back to home</Link><section className="auth-card"><span className="eyebrow">{resetMode||forgot?'ACCOUNT RECOVERY':mode==='register'?'YOUR WORK, BETTER ORGANISED':'WELCOME BACK'}</span><h1>{title}</h1><p className="auth-subtitle">{subtitle}</p>
    <form className="form-stack" onSubmit={submit}>
      {mode==='register'&&!forgot&&!resetMode&&<label>Full name<input autoComplete="name" value={form.name} onChange={e=>update('name',e.target.value)} placeholder="e.g. Jamie Taylor" required/></label>}
      {!resetMode&&<label>Email address<input type="email" autoComplete="email" value={form.email} onChange={e=>update('email',e.target.value)} placeholder="you@yourbusiness.com" required/></label>}
      {!forgot&&<label>{resetMode?'New password':'Password'}<span className="password-field"><input type={showPassword?'text':'password'} autoComplete={mode==='register'||resetMode?'new-password':'current-password'} value={form.password} onChange={e=>update('password',e.target.value)} placeholder="At least 8 characters" required/><button type="button" aria-label={showPassword?'Hide password':'Show password'} onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={17}/>:<Eye size={17}/>}</button></span>{(mode==='register'||resetMode)&&<small className="field-hint">Use at least 8 characters, with a number and a letter.</small>}</label>}
      {(mode==='register'||resetMode)&&!forgot&&<label>Confirm password<input type={showPassword?'text':'password'} autoComplete="new-password" value={form.confirm} onChange={e=>update('confirm',e.target.value)} placeholder="Enter your password again" required/></label>}
      {mode==='register'&&!forgot&&!resetMode&&<label>Where is your business based?<select value={form.country} onChange={e=>update('country',e.target.value)}>{Object.entries(countries).map(([code,country])=><option value={code} key={code}>{country.name}</option>)}</select><small className="field-hint">You can change regional settings during setup.</small></label>}
      {mode==='login'&&!forgot&&!resetMode&&<button type="button" className="forgot-link" onClick={()=>{setForgot(true);setError('');setNotice('')}}>Forgot password?</button>}
      {error&&<div className="alert alert-error" role="alert">{error}</div>}{notice&&<div className="alert alert-success" role="status">{notice}</div>}
      <button className="button button-primary auth-submit" type="submit" disabled={busy}>{busy?'Please wait…':resetMode?'Update password':forgot?'Send reset link':mode==='register'?'Create account':'Log in'} <ArrowRight size={17}/></button>
    </form>
    <div className="auth-switch">{resetMode?<Link to="/login">Back to log in</Link>:forgot?<button onClick={()=>{setForgot(false);setNotice('')}}>Back to log in</button>:mode==='register'?<>Already have an account? <Link to="/login">Log in</Link></>:<>New to WorkPilot? <Link to="/register">Create an account</Link></>}</div>
    {!isSupabaseConfigured&&<div className="setup-hint"><b>Cloud setup required</b><span>Authentication is powered by Supabase. Add the project keys in <code>.env.local</code> to enable account access.</span></div>}
  </section><span className="auth-legal">By continuing, you agree to our <a href="mailto:hello@workpilot.app?subject=Terms">Terms</a> and <a href="mailto:hello@workpilot.app?subject=Privacy">Privacy Policy</a>.</span></main></div>
}

import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { Brand } from './components/Brand'
import { supabase } from './lib/supabase'
const MarketingPage = lazy(() => import('./pages/MarketingPage').then(module => ({ default: module.MarketingPage })))
const AuthPage = lazy(() => import('./pages/AuthPage').then(module => ({ default: module.AuthPage })))
const AuthConfirmPage = lazy(() => import('./pages/AuthConfirmPage').then(module => ({ default: module.AuthConfirmPage })))
const OnboardingPage = lazy(() => import('./pages/OnboardingPage').then(module => ({ default: module.OnboardingPage })))
const BookingPage = lazy(() => import('./pages/BookingPage').then(module => ({ default: module.BookingPage })))
const DashboardPage = lazy(() => import('./pages/DashboardPage').then(module => ({ default: module.DashboardPage })))
const PostJobPage = lazy(() => import('./pages/JobsPages').then(module => ({ default: module.PostJobPage })))
const JobsFeedPage = lazy(() => import('./pages/JobsPages').then(module => ({ default: module.JobsFeedPage })))
const JobDetailPage = lazy(() => import('./pages/JobsPages').then(module => ({ default: module.JobDetailPage })))
const MyJobsPage = lazy(() => import('./pages/JobsPages').then(module => ({ default: module.MyJobsPage })))
const FeaturesPage = lazy(() => import('./pages/SitePages').then(module => ({ default: module.FeaturesPage })))
const PricingPage = lazy(() => import('./pages/SitePages').then(module => ({ default: module.PricingPage })))
const TermsPage = lazy(() => import('./pages/SitePages').then(module => ({ default: module.TermsPage })))
const PrivacyPage = lazy(() => import('./pages/SitePages').then(module => ({ default: module.PrivacyPage })))
const NotFoundPage = lazy(() => import('./pages/SitePages').then(module => ({ default: module.NotFoundPage })))

type AuthValue = { session: Session | null; ready: boolean }
const AuthContext = createContext<AuthValue>({ session: null, ready: false })
export const useAuth = () => useContext(AuthContext)

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, ready } = useAuth()
  const location = useLocation()
  const [accountAccess, setAccountAccess] = useState<{ userId: string; state: 'active' | 'suspended' | 'removed' | 'unavailable' } | null>(null)

  useEffect(() => {
    if (!session || !supabase) {
      setAccountAccess(null)
      return
    }
    if (!session.user.email_confirmed_at) {
      setAccountAccess(null)
      void supabase.auth.signOut({ scope: 'local' })
      return
    }
    const client = supabase
    let current = true
    const userId = session.user.id
    setAccountAccess(null)
    const checkAccess = async () => {
      const { data, error } = await client.from('profiles').select('account_suspended,account_removed_at').eq('id', userId).maybeSingle()
      if (!current) return
      if (error || !data) {
        setAccountAccess({ userId, state: 'unavailable' })
      } else if (data.account_removed_at) {
        setAccountAccess({ userId, state: 'removed' })
      } else if (data.account_suspended) {
        setAccountAccess({ userId, state: 'suspended' })
      } else {
        setAccountAccess({ userId, state: 'active' })
      }
    }
    void checkAccess()
    const timer = window.setInterval(() => void checkAccess(), 30_000)
    return () => { current = false; window.clearInterval(timer) }
  }, [session?.user.id])

  if (!ready) return <div className="auth-loading"><span className="spinner" /> Loading WorkPilot</div>
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  if (!session.user.email_confirmed_at) return <Navigate to="/login" replace state={{ emailVerificationRequired: true, email: session.user.email }} />
  if (!accountAccess || accountAccess.userId !== session.user.id) return <div className="auth-loading"><span className="spinner" /> Checking account access</div>
  if (accountAccess.state !== 'active') return <div className="auth-layout"><main className="auth-main"><section className="panel account-access-message"><Brand/><span className="eyebrow">ACCOUNT ACCESS</span><h1>{accountAccess.state === 'removed' ? 'This account was removed' : accountAccess.state === 'suspended' ? 'This account is suspended' : 'Account access is unavailable'}</h1><p>{accountAccess.state === 'removed' ? 'This WorkPilot account has been removed. Contact WorkPilot support if you believe this was a mistake.' : accountAccess.state === 'suspended' ? 'This WorkPilot account is currently suspended. Contact WorkPilot support for help.' : 'We could not check this account right now. Refresh the page, or contact WorkPilot support if this continues.'}</p><button className="button button-outline" onClick={() => void supabase?.auth.signOut()}>Log out</button></section></main></div>
  return <>{children}</>
}

export default function App() {
  const queryClient = useQueryClient()
  const previousUserId = useRef<string | null | undefined>(undefined)
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(!supabase)
  useEffect(() => {
    if (!supabase) return
    let active = true
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      setSession(error ? null : data.session)
      setReady(true)
    }).catch(() => { if (active) { setSession(null); setReady(true) } })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, value) => { setSession(value); setReady(true) })
    return () => { active = false; subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    const userId = session?.user.id ?? null
    if (previousUserId.current !== undefined && previousUserId.current !== userId) queryClient.clear()
    previousUserId.current = userId
  }, [session?.user.id, queryClient])

  return <AuthContext.Provider value={{ session, ready }}><Suspense fallback={<div className="auth-loading"><span className="spinner"/> Loading WorkPilot</div>}><Routes>
    <Route path="/" element={<MarketingPage />} />
    <Route path="/pricing" element={<PricingPage />} />
    <Route path="/features" element={<FeaturesPage />} />
    <Route path="/about" element={<MarketingPage section="about" />} />
    <Route path="/contact" element={<MarketingPage section="contact" />} />
    <Route path="/terms" element={<TermsPage />} />
    <Route path="/privacy" element={<PrivacyPage />} />
    <Route path="/login" element={<AuthPage mode="login" />} />
    <Route path="/register" element={<AuthPage mode="register" />} />
    <Route path="/auth/confirm" element={<AuthConfirmPage />} />
    <Route path="/onboarding" element={<RequireAuth><OnboardingPage /></RequireAuth>} />
    <Route path="/post-job" element={<PostJobPage />} />
    <Route path="/jobs" element={<JobsFeedPage />} />
    <Route path="/jobs/:id" element={<JobDetailPage />} />
    <Route path="/my-jobs" element={<MyJobsPage />} />
    <Route path="/b/:slug" element={<BookingPage />} />
    <Route path="/booking/:reference" element={<BookingPage statusOnly />} />
    <Route path="/app/*" element={<RequireAuth><DashboardPage /></RequireAuth>} />
    <Route path="/admin/*" element={<RequireAuth><DashboardPage admin /></RequireAuth>} />
    <Route path="*" element={<NotFoundPage />} />
  </Routes></Suspense></AuthContext.Provider>
}

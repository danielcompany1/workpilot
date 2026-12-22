import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { supabase } from './lib/supabase'
const MarketingPage = lazy(() => import('./pages/MarketingPage').then(module => ({ default: module.MarketingPage })))
const AuthPage = lazy(() => import('./pages/AuthPage').then(module => ({ default: module.AuthPage })))
const AuthConfirmPage = lazy(() => import('./pages/AuthConfirmPage').then(module => ({ default: module.AuthConfirmPage })))
const OnboardingPage = lazy(() => import('./pages/OnboardingPage').then(module => ({ default: module.OnboardingPage })))
const BookingPage = lazy(() => import('./pages/BookingPage').then(module => ({ default: module.BookingPage })))
const DashboardPage = lazy(() => import('./pages/DashboardPage').then(module => ({ default: module.DashboardPage })))

type AuthValue = { session: Session | null; ready: boolean }
const AuthContext = createContext<AuthValue>({ session: null, ready: false })
export const useAuth = () => useContext(AuthContext)

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, ready } = useAuth()
  const location = useLocation()
  if (!ready) return <div className="auth-loading"><span className="spinner" /> Loading WorkPilot</div>
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  return <>{children}</>
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(!supabase)
  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true) })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, value) => { setSession(value); setReady(true) })
    return () => subscription.unsubscribe()
  }, [])

  return <AuthContext.Provider value={{ session, ready }}><Suspense fallback={<div className="auth-loading"><span className="spinner"/> Loading WorkPilot</div>}><Routes>
    <Route path="/" element={<MarketingPage />} />
    <Route path="/pricing" element={<MarketingPage section="pricing" />} />
    <Route path="/features" element={<MarketingPage section="features" />} />
    <Route path="/about" element={<MarketingPage section="about" />} />
    <Route path="/contact" element={<MarketingPage section="contact" />} />
    <Route path="/login" element={<AuthPage mode="login" />} />
    <Route path="/register" element={<AuthPage mode="register" />} />
    <Route path="/auth/confirm" element={<AuthConfirmPage />} />
    <Route path="/onboarding" element={<RequireAuth><OnboardingPage /></RequireAuth>} />
    <Route path="/b/:slug" element={<BookingPage />} />
    <Route path="/booking/:reference" element={<BookingPage statusOnly />} />
    <Route path="/app/*" element={<RequireAuth><DashboardPage /></RequireAuth>} />
    <Route path="/admin/*" element={<RequireAuth><DashboardPage admin /></RequireAuth>} />
    <Route path="*" element={<MarketingPage />} />
  </Routes></Suspense></AuthContext.Provider>
}

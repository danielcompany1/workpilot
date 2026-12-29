import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ArrowUpRight, CalendarDays, Check, ClipboardList, Clock3, FileText, Menu, Users } from 'lucide-react'
import { Brand } from '../components/Brand'
import { countries, type CountryCode } from '../lib/countries'
import { isSupabaseConfigured, requireSupabase } from '../lib/supabase'

type PublicPlan = { id: string; code: string; name: string; description: string | null; display_order: number }
type PublicPrice = { plan_id: string; currency: string; monthly_minor: number; yearly_minor: number }

const featureCards = [
  { icon: CalendarDays, title: 'Bookings and calendar', text: 'Let customers request a time, review requests in one place, and keep the day’s schedule visible to your team.' },
  { icon: Users, title: 'Customer records', text: 'Keep contact details, booking history and useful notes together in your workspace.' },
  { icon: ClipboardList, title: 'Flexible job tracking', text: 'Create jobs for any kind of work, choose a status and priority, and record the address and notes.' },
  { icon: FileText, title: 'Quotes and invoices', text: 'Prepare estimates and invoices, connect payments, and keep business expenses organised.' },
  { icon: Clock3, title: 'Team workflows', text: 'Invite managers and staff to a workspace so the people doing the work can stay in sync.' },
  { icon: Check, title: 'A clear business overview', text: 'See upcoming work, booking requests, and key activity from a single dashboard.' },
]

export function FeaturesPage() {
  return <SitePage>
    <main className="site-content site-features-page">
      <section className="site-hero wrap"><span className="eyebrow">WORKPILOT FEATURES</span><h1>The details behind good work, together.</h1><p>Run bookings, customers, jobs and the business admin around them in one workspace built for service businesses.</p><div className="hero-actions"><Link className="button button-primary" to="/register">Start your free account <ArrowRight size={16}/></Link><Link className="text-link" to="/pricing">See plans <ArrowUpRight size={15}/></Link></div></section>
      <section className="wrap site-feature-grid">{featureCards.map(({ icon: Icon, title, text }) => <article className="feature-card" key={title}><div className="feature-icon"><Icon size={20}/></div><h2>{title}</h2><p>{text}</p></article>)}</section>
      <section className="wrap site-cta"><div><span className="eyebrow">READY WHEN YOU ARE</span><h2>Give your work a calmer home.</h2><p>Set up your workspace and add the tools your business needs as you grow.</p></div><Link className="button button-primary" to="/register">Create an account <ArrowRight size={16}/></Link></section>
    </main>
  </SitePage>
}

export function PricingPage() {
  const [country, setCountry] = useState<CountryCode | ''>('')
  const plans = useQuery({
    queryKey: ['public-plans', country],
    enabled: isSupabaseConfigured,
    queryFn: async () => {
      const client = requireSupabase()
      const { data: planRows, error } = await client.from('plans').select('id,code,name,description,display_order').eq('is_active', true).order('display_order')
      if (error) throw error
      if (!country) return { plans: (planRows || []) as PublicPlan[], prices: [] as PublicPrice[] }
      const { data: priceRows, error: priceError } = await client.from('plan_prices').select('plan_id,currency,monthly_minor,yearly_minor').eq('country_code', country)
      if (priceError) throw priceError
      return { plans: (planRows || []) as PublicPlan[], prices: (priceRows || []) as PublicPrice[] }
    },
  })

  return <SitePage>
    <main className="site-content site-pricing-page">
      <section className="site-hero wrap"><span className="eyebrow">SIMPLE, FLEXIBLE PRICING</span><h1>Start small. Grow when you’re ready.</h1><p>Choose your country to see current prices. WorkPilot loads prices from its plan catalogue.</p><label className="pricing-country">Country<select value={country} onChange={event => setCountry(event.target.value as CountryCode | '')}><option value="">Select a country</option>{Object.entries(countries).map(([code, item]) => <option value={code} key={code}>{item.name}</option>)}</select></label></section>
      <section className="wrap site-pricing-content">
        {plans.isError ? <div className="alert alert-error">Plans are unavailable right now. Please try again later.</div> : !isSupabaseConfigured ? <div className="pricing-not-configured">Plan details are temporarily unavailable.</div> : plans.isLoading ? <div className="pricing-not-configured">Loading plans…</div> : plans.data?.plans.length ? <div className="pricing-grid">{plans.data.plans.map(plan => {
          const price = plans.data?.prices.find(item => item.plan_id === plan.id)
          const amount = price && country ? new Intl.NumberFormat(country === 'GB' ? 'en-GB' : country === 'NG' ? 'en-NG' : 'en-US', { style: 'currency', currency: price.currency, minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(price.monthly_minor / 100) : null
          const description = plan.description || `WorkPilot ${plan.name} plan for your service business.`
          return <article className={`price-card ${plan.code === 'professional' ? 'price-featured' : ''}`} key={plan.id}>
            {plan.code === 'professional' && <span className="popular-tag">MOST POPULAR</span>}
            <span className="plan-name">{plan.name}</span><p>{description}</p>
            <div className="plan-price">{country ? amount ? <>{amount}<small> / month</small></> : 'Coming soon' : 'Select a country'}</div>
            {price && country ? <Link className={`button ${plan.code === 'professional' ? 'button-primary' : 'button-outline'}`} to={`/register?plan=${encodeURIComponent(plan.code)}&country=${encodeURIComponent(country)}`}>Choose {plan.name} <ArrowRight size={16}/></Link> : <button className="button button-outline" type="button" disabled>{country ? 'Coming soon' : 'Choose a country'}</button>}
            <ul><li><Check size={15}/>Booking and business tools</li><li><Check size={15}/>Plan limits shown before signup</li><li><Check size={15}/>Manage your workspace in WorkPilot</li></ul>
          </article>
        })}</div> : <div className="pricing-not-configured">Plans will appear here when available.</div>}
        <p className="pricing-footnote">If a plan has no price for your country, it will be marked Coming soon until a price is added.</p>
      </section>
    </main>
  </SitePage>
}

export function TermsPage() {
  return <LegalPage title="Terms of service" eyebrow="WORKPILOT TERMS" updated="December 29, 2026">
    <p>These terms describe the basic rules for using WorkPilot. By creating an account or using the service, you agree to these terms. If you do not agree, do not use WorkPilot.</p>
    <h2>What WorkPilot provides</h2><p>WorkPilot provides online tools for service businesses to manage business profiles, bookings, customers, jobs, team access, quotes, invoices, payments and expenses. Features may change as the service develops.</p>
    <h2>Your account and workspace</h2><p>Provide accurate account and business details, keep your sign-in credentials secure, and make sure people you invite have permission to use the workspace. You are responsible for activity performed through your account and for choosing appropriate team roles.</p>
    <h2>Customer information</h2><p>Only add customer information that you are allowed to use for your business. You are responsible for your communications with customers and for keeping the information you enter accurate and appropriate.</p>
    <h2>Acceptable use</h2><p>Do not misuse the service, attempt to access another workspace, interfere with the platform, or use WorkPilot to break the law or infringe another person’s rights.</p>
    <h2>Plans and billing</h2><p>Plan features, prices and limits are shown in WorkPilot when configured for your country. Paid plan terms will be displayed before purchase. A plan may be unavailable in a country until pricing is published.</p>
    <h2>Availability and account closure</h2><p>We work to keep WorkPilot available but cannot promise uninterrupted access. You can stop using your account at any time. WorkPilot may restrict access if an account or workspace is suspended or used in a way that breaks these terms.</p>
    <h2>Questions</h2><p>Contact <a href="mailto:hello@workpilot.app">hello@workpilot.app</a> with questions about these terms.</p>
  </LegalPage>
}

export function PrivacyPage() {
  return <LegalPage title="Privacy policy" eyebrow="YOUR PRIVACY" updated="December 29, 2026">
    <p>This page explains the information WorkPilot handles when people create accounts and use the service. Businesses using WorkPilot are responsible for their own customer information and notices.</p>
    <h2>Information in WorkPilot</h2><p>Depending on how you use the service, WorkPilot stores account details such as your name and email, business profile and location details, team roles, customer contact details, booking requests, job schedules and notes, and quote, invoice, payment and expense records. Authentication also uses technical sign-in and session information.</p>
    <h2>How information is used</h2><p>Information is used to create and secure accounts, operate workspaces, process bookings, show business records to authorised workspace members, send service messages, provide support and maintain the service.</p>
    <h2>Who can see it</h2><p>Workspace information is restricted by account access and workspace roles. Customers may see the business profile and booking information that a business publishes. WorkPilot service providers may process information where needed to host, secure or operate the service.</p>
    <h2>Storage and retention</h2><p>WorkPilot uses Supabase for authentication and application data and Vercel for hosting. Information is retained while needed to provide the service, meet record-keeping needs or handle security and support issues. Deleting a user account may not delete business records that the workspace still needs.</p>
    <h2>Your choices and requests</h2><p>You can update business profile information in Settings and request help with account or privacy questions by emailing <a href="mailto:hello@workpilot.app">hello@workpilot.app</a>. A business customer may also need to handle requests about information that they entered into their workspace.</p>
    <h2>Changes to this page</h2><p>We may update this page when the service or its data practices change. The date at the top shows the latest revision.</p>
  </LegalPage>
}

export function NotFoundPage() {
  return <SitePage><main className="site-content site-not-found wrap"><span className="eyebrow">PAGE NOT FOUND</span><h1>We couldn’t find that page.</h1><p>Check the address or return to the WorkPilot homepage.</p><Link className="button button-primary" to="/">Go to WorkPilot <ArrowRight size={16}/></Link></main></SitePage>
}

function LegalPage({ title, eyebrow, updated, children }: { title: string; eyebrow: string; updated: string; children: React.ReactNode }) {
  return <SitePage><main className="site-content site-legal-page wrap"><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p className="legal-updated">Last updated {updated}</p><article className="panel legal-copy">{children}</article></main></SitePage>
}

function SitePage({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false)
  return <div className="marketing"><header className="marketing-nav wrap"><Brand/><button className="menu-toggle" aria-label="Toggle navigation" onClick={() => setMenuOpen(value => !value)}><Menu size={21}/></button><nav className={menuOpen ? 'nav-links nav-open' : 'nav-links'}><Link to="/features">Features</Link><Link to="/pricing">Pricing</Link><Link to="/about">About</Link><Link to="/contact">Contact</Link><Link className="nav-login" to="/login">Log in</Link><Link className="button button-primary button-small" to="/register">Start for free <ArrowRight size={16}/></Link></nav></header>{children}<footer className="footer"><div className="wrap footer-inner"><div><Brand/><p>A clearer way to run your service business.</p></div><div className="footer-links"><div><b>Product</b><Link to="/features">Features</Link><Link to="/pricing">Pricing</Link></div><div><b>Company</b><Link to="/about">About</Link><Link to="/contact">Contact</Link></div><div><b>Get started</b><Link to="/register">Create an account</Link><Link to="/login">Log in</Link></div><div><b>Legal</b><Link to="/terms">Terms</Link><Link to="/privacy">Privacy</Link></div></div><span className="copyright">© {new Date().getFullYear()} WorkPilot. Built for good work.</span></div></footer></div>
}

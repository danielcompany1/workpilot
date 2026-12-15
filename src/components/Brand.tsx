import { Link } from 'react-router-dom'
import { ArrowUpRight, BriefcaseBusiness } from 'lucide-react'

export function Brand({ light = false }: { light?: boolean }) {
  return <Link to="/" className={`brand ${light ? 'brand-light' : ''}`} aria-label="WorkPilot home"><span className="brand-mark"><BriefcaseBusiness size={19} strokeWidth={2.4} /></span><span>workpilot</span><span className="brand-dot">.</span></Link>
}
export function AppLink({ to, children }: { to: string; children: React.ReactNode }) { return <Link className="arrow-link" to={to}>{children}<ArrowUpRight size={16} /></Link> }

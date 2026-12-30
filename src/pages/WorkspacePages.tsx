import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Eye, Mail, Plus, Save, Users, X } from 'lucide-react'
import { countries } from '../lib/countries'
import type { Business } from '../lib/types'
import { messageForError, requireSupabase, siteUrl } from '../lib/supabase'

type FinancialKind = 'quotes' | 'invoices' | 'payments' | 'expenses'
type FinancialRecord = Record<string, any> & { id: string; created_at: string }
type TeamMember = { user_id: string; full_name: string; email: string | null; role: 'owner' | 'manager' | 'staff'; invite_status: string; created_at: string }

const financialNames: Record<FinancialKind, string> = { quotes: 'Quote', invoices: 'Invoice', payments: 'Payment', expenses: 'Expense' }
const financialStatuses: Record<FinancialKind, string[]> = {
  quotes: ['draft', 'sent', 'accepted', 'declined', 'expired', 'converted'],
  invoices: ['draft', 'sent', 'overdue', 'void'],
  payments: ['pending', 'received', 'refunded', 'failed'],
  expenses: [],
}

export function FinancialRecordsPage({ kind, business, canManage }: { kind: FinancialKind; business: Business; canManage: boolean }) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<FinancialRecord | null>(null)
  const [viewing, setViewing] = useState<FinancialRecord | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const currency = business.currency || countries[business.country_code].currency
  const records = useQuery({
    queryKey: ['financial-records', kind, business.id],
    enabled: canManage,
    queryFn: async () => {
      const { data, error } = await requireSupabase().from(kind).select('*').eq('business_id', business.id).order('created_at', { ascending: false }).limit(500)
      if (error) throw error
      return (data || []) as FinancialRecord[]
    },
  })
  const customers = useQuery({
    queryKey: ['finance-customers', business.id], enabled: canManage,
    queryFn: async () => {
      const { data, error } = await requireSupabase().from('customers').select('id,name,email').eq('business_id', business.id).order('name')
      if (error) throw error
      return data || []
    },
  })
  const invoices = useQuery({
    queryKey: ['finance-invoices', business.id], enabled: canManage && kind === 'payments',
    queryFn: async () => {
      const { data, error } = await requireSupabase().from('invoices').select('id,number,total_minor,currency').eq('business_id', business.id).order('created_at', { ascending: false })
      if (error) throw error
      return data || []
    },
  })
  const customerName = (id: string | null) => customers.data?.find((item: any) => item.id === id)?.name || '—'
  const heading = financialNames[kind]

  if (!canManage) return <section className="panel list-panel"><div className="alert alert-info">An active owner or manager can view and manage {kind} for this workspace.</div></section>
  return <>
    <div className="page-heading"><div><span className="eyebrow">BUSINESS MANAGEMENT</span><h1>{kind}</h1><p>{kind === 'quotes' ? 'Prepare estimates and keep customer decisions together.' : kind === 'invoices' ? 'Create invoices and track what has been paid.' : kind === 'payments' ? 'Record customer payments and connect them to invoices.' : 'Track the costs of running your business.'}</p></div><button className="button button-primary" onClick={() => setCreateOpen(true)}><Plus size={16}/> Add {heading.toLowerCase()}</button></div>
    <section className="panel list-panel finance-panel"><div className="finance-table-wrap">
      {records.isLoading ? <FinanceLoading/> : records.isError ? <div className="alert alert-error">{friendlyFinanceError(records.error)}</div> : records.data?.length ? <div className="responsive-table"><table><thead><tr>{kind === 'expenses' ? <><th>Category</th><th>Description</th><th>Amount</th><th>Spent on</th><th>Actions</th></> : kind === 'payments' ? <><th>Reference</th><th>Customer</th><th>Method</th><th>Status</th><th>Amount</th><th>Received</th><th>Actions</th></> : <><th>Number</th><th>Customer</th><th>Status</th><th>Total</th><th>{kind === 'quotes' ? 'Valid until' : 'Due date'}</th><th>Actions</th></>}</tr></thead><tbody>{records.data.map(record => <tr key={record.id}>
        {kind === 'expenses' ? <><td><b>{record.category}</b></td><td>{record.description}</td><td>{formatAmount(record.amount_minor, record.currency)}</td><td>{record.spent_on || '—'}</td></> : kind === 'payments' ? <><td>{record.reference || '—'}</td><td>{customerName(record.customer_id)}</td><td>{record.method?.replace(/_/g, ' ')}</td><td><FinanceStatus status={record.status}/></td><td>{formatAmount(record.amount_minor, record.currency)}</td><td>{new Date(record.received_at).toLocaleDateString()}</td></> : <><td><b>{record.number}</b></td><td>{customerName(record.customer_id)}</td><td><FinanceStatus status={record.status}/></td><td>{formatAmount(record.total_minor, record.currency)}</td><td>{kind === 'quotes' ? record.valid_until || '—' : record.due_at || '—'}</td></>}
        <td><div className="row-actions finance-row-actions"><button className="view-action" onClick={() => setViewing(record)}><Eye size={13}/> View</button><button className="complete-action" onClick={() => setEditing(record)}>Edit</button></div></td>
      </tr>)}</tbody></table></div> : <FinanceEmpty kind={kind} onAdd={() => setCreateOpen(true)}/>}
    </div></section>
    {(createOpen || editing) && <FinanceForm kind={kind} business={business} customers={customers.data || []} invoices={invoices.data || []} record={editing} onClose={() => { setCreateOpen(false); setEditing(null) }} onSaved={() => { setCreateOpen(false); setEditing(null); void queryClient.invalidateQueries({ queryKey: ['financial-records', kind, business.id] }); void queryClient.invalidateQueries({ queryKey: ['finance-invoices', business.id] }) }}/>}
    {viewing && <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && setViewing(null)}><section className="modal-card finance-detail-modal" role="dialog" aria-modal="true" aria-labelledby="finance-detail-title"><div className="modal-heading"><div><span className="eyebrow">{heading.toUpperCase()} DETAILS</span><h2 id="finance-detail-title">{viewing.number || viewing.reference || viewing.description || heading}</h2></div><button className="icon-button" onClick={() => setViewing(null)} aria-label="Close"><X size={17}/></button></div><dl className="finance-detail-grid">{Object.entries(viewing).filter(([key,value]) => key !== 'id' && value !== null && value !== '').map(([key,value]) => <div key={key}><dt>{key.replace(/_/g, ' ')}</dt><dd>{key.endsWith('_minor') ? formatAmount(Number(value), viewing.currency || currency) : key === 'customer_id' ? customerName(String(value)) : String(value)}</dd></div>)}</dl><div className="modal-actions"><button className="button button-outline" onClick={() => setViewing(null)}>Close</button><button className="button button-primary" onClick={() => { setViewing(null); setEditing(viewing) }}>Edit {heading.toLowerCase()}</button></div></section></div>}
  </>
}

function FinanceForm({ kind, business, customers, invoices, record, onClose, onSaved }: { kind: FinancialKind; business: Business; customers: any[]; invoices: any[]; record: FinancialRecord | null; onClose: () => void; onSaved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const currency = business.currency || countries[business.country_code].currency
  const recordAmount = record ? (kind === 'quotes' || kind === 'invoices' ? record.total_minor : record.amount_minor) : null
  const defaultDate = new Date().toISOString().slice(0, 10)
  const [form, setForm] = useState({
    number: record?.number || `${kind === 'quotes' ? 'Q' : 'INV'}-${Date.now()}`,
    category: record?.category || '', description: record?.description || '',
    amount: recordAmount === null ? '' : (Number(recordAmount) / 100).toFixed(2),
    customerId: record?.customer_id || '', invoiceId: record?.invoice_id || '',
    status: record?.status || (kind === 'payments' ? 'received' : 'draft'), method: record?.method || 'bank_transfer',
    date: (kind === 'quotes' ? record?.valid_until : kind === 'invoices' ? record?.due_at : kind === 'payments' ? record?.received_at?.slice(0, 10) : record?.spent_on) || defaultDate,
    reference: record?.reference || '', notes: record?.notes || '',
  })
  const patch = (key: keyof typeof form, value: string) => setForm(current => ({ ...current, [key]: value }))
  async function save(event: React.FormEvent) {
    event.preventDefault(); setError('')
    const numericAmount = Number(form.amount)
    if (!form.amount || !Number.isFinite(numericAmount) || numericAmount < 0 || (kind === 'payments' && numericAmount <= 0)) { setError(kind === 'payments' ? 'Enter a payment amount greater than zero.' : 'Enter a valid amount.'); return }
    if ((kind === 'quotes' || kind === 'invoices') && !form.number.trim()) { setError(`Enter a ${headingFor(kind).toLowerCase()} number.`); return }
    if (kind === 'expenses' && (!form.category.trim() || !form.description.trim())) { setError('Add an expense category and description.'); return }
    const minor = Math.round(numericAmount * 100)
    if (!Number.isSafeInteger(minor) || minor > 9_000_000_000_000) { setError('Enter an amount below the supported limit.'); return }
    if (kind === 'invoices' && record && minor < Number(record.amount_paid_minor || 0)) { setError('The invoice total cannot be lower than payments already recorded.'); return }
    const common = { business_id: business.id, currency, notes: form.notes.trim() || null }
    let values: Record<string, unknown>
    if (kind === 'quotes') values = { ...common, number: form.number.trim(), customer_id: form.customerId || null, status: form.status, subtotal_minor: minor, tax_minor: 0, total_minor: minor, valid_until: form.date || null }
    else if (kind === 'invoices') values = { ...common, number: form.number.trim(), customer_id: form.customerId || null, status: form.status, subtotal_minor: minor, tax_minor: 0, total_minor: minor, issued_at: record?.issued_at || defaultDate, due_at: form.date || null }
    else if (kind === 'payments') values = { ...common, amount_minor: minor, customer_id: form.customerId || null, invoice_id: form.invoiceId || null, method: form.method, status: form.status, reference: form.reference.trim() || null, received_at: new Date(`${form.date}T12:00:00`).toISOString() }
    else values = { business_id: business.id, category: form.category.trim(), description: form.description.trim(), amount_minor: minor, currency, spent_on: form.date || defaultDate }
    setBusy(true)
    try {
      const client = requireSupabase()
      const query = record ? client.from(kind).update(values).eq('id', record.id).eq('business_id', business.id) : client.from(kind).insert({ ...values, created_by: (await client.auth.getUser()).data.user?.id })
      const { error: saveError } = await query
      if (saveError) throw saveError
      onSaved()
    } catch (saveError) { setError(friendlyFinanceError(saveError)) } finally { setBusy(false) }
  }
  const heading = headingFor(kind)
  return <div className="modal-backdrop" role="presentation" onMouseDown={event => event.target === event.currentTarget && !busy && onClose()}><section className="modal-card finance-form-modal" role="dialog" aria-modal="true" aria-labelledby="finance-form-title"><div className="modal-heading"><div><span className="eyebrow">{record ? 'UPDATE RECORD' : 'NEW RECORD'}</span><h2 id="finance-form-title">{record ? `Edit ${heading.toLowerCase()}` : `Create ${heading.toLowerCase()}`}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close" disabled={busy}><X size={17}/></button></div><form className="form-stack" onSubmit={save}>
    {(kind === 'quotes' || kind === 'invoices') && <label>{kind === 'quotes' ? 'Quote number' : 'Invoice number'}<input value={form.number} onChange={event => patch('number', event.target.value)} required/></label>}
    {(kind === 'quotes' || kind === 'invoices' || kind === 'payments') && <label>Customer <span className="optional-label">Optional</span><select value={form.customerId} onChange={event => patch('customerId', event.target.value)}><option value="">No linked customer</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name} · {customer.email}</option>)}</select></label>}
    {kind === 'payments' && <label>Invoice <span className="optional-label">Optional</span><select value={form.invoiceId} onChange={event => patch('invoiceId', event.target.value)}><option value="">No linked invoice</option>{invoices.map(invoice => <option key={invoice.id} value={invoice.id}>{invoice.number} · {formatAmount(invoice.total_minor, invoice.currency)}</option>)}</select></label>}
    {kind === 'expenses' && <><label>Category<input value={form.category} onChange={event => patch('category', event.target.value)} placeholder="Materials, travel, equipment…" required/></label><label>Description<input value={form.description} onChange={event => patch('description', event.target.value)} required/></label></>}
    <label>Amount ({currency})<input inputMode="decimal" value={form.amount} onChange={event => patch('amount', event.target.value)} placeholder="0.00" required/></label>
    {(kind === 'quotes' || kind === 'payments' || (kind === 'invoices' && !['paid', 'part_paid'].includes(record?.status || ''))) && <label>Status<select value={form.status} onChange={event => patch('status', event.target.value)}>{financialStatuses[kind].map(status => <option key={status} value={status}>{status.replace(/_/g, ' ')}</option>)}</select></label>}
    {kind === 'invoices' && ['paid', 'part_paid'].includes(record?.status || '') && <div className="alert alert-info">Invoice payment status is updated from recorded payments.</div>}
    {kind === 'payments' && <label>Method<select value={form.method} onChange={event => patch('method', event.target.value)}>{['cash','bank_transfer','card_elsewhere','stripe','paystack','flutterwave','other'].map(method => <option key={method} value={method}>{method.replace(/_/g, ' ')}</option>)}</select></label>}
    <label>{kind === 'quotes' ? 'Valid until' : kind === 'invoices' ? 'Due date' : kind === 'payments' ? 'Received date' : 'Spent on'}<input type="date" value={form.date} onChange={event => patch('date', event.target.value)} required/></label>
    {kind !== 'expenses' && <label>Notes <span className="optional-label">Optional</span><textarea rows={3} value={form.notes} onChange={event => patch('notes', event.target.value)} placeholder="Add context for this record"/></label>}
    {error && <div className="alert alert-error" role="alert">{error}</div>}
    <div className="modal-actions"><button className="button button-outline" type="button" onClick={onClose} disabled={busy}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : record ? 'Save changes' : `Create ${heading.toLowerCase()}`} <Check size={15}/></button></div>
  </form></section></div>
}

export function TeamPage({ businessId, canManage }: { businessId: string; canManage: boolean }) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<'manager' | 'staff'>('staff')
  const [notice, setNotice] = useState('')
  const members = useQuery({ queryKey: ['business-team', businessId], enabled: canManage, queryFn: async () => {
    const { data, error } = await requireSupabase().rpc('get_business_team', { target_business: businessId })
    if (error) throw error
    return (data || []) as TeamMember[]
  } })
  const invite = useMutation({ mutationFn: async () => {
    const { data, error } = await requireSupabase().functions.invoke('invite-business-member', { body: { business_id: businessId, email: email.trim(), full_name: fullName.trim(), role } })
    if (error) throw error
    return data as { message: string }
  }, onSuccess: data => { setNotice(data.message); setEmail(''); setFullName(''); void queryClient.invalidateQueries({ queryKey: ['business-team', businessId] }) } })
  if (!canManage) return <section className="panel list-panel"><div className="alert alert-info">An active owner or manager can view team details and invite members.</div></section>
  return <><div className="page-heading"><div><span className="eyebrow">WORKSPACE PEOPLE</span><h1>Team</h1><p>Invite teammates and manage their workspace roles.</p></div></div>{notice && <div className="alert alert-success team-notice">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss"><X size={14}/></button></div>}{invite.error && <div className="alert alert-error team-notice">{friendlyFinanceError(invite.error)}</div>}<section className="panel team-panel"><div className="panel-heading"><div><h2>Invite a teammate</h2><p>New accounts receive an email invitation. Existing WorkPilot accounts are added to this workspace.</p></div></div><form className="team-invite-form" onSubmit={event => { event.preventDefault(); invite.mutate() }}><label>Full name<input value={fullName} onChange={event => setFullName(event.target.value)} placeholder="Teammate name" minLength={2} maxLength={120} required/></label><label>Email address<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="teammate@example.com" required/></label><label>Role<select value={role} onChange={event => setRole(event.target.value as 'manager' | 'staff')}><option value="staff">Staff</option><option value="manager">Manager</option></select></label><button className="button button-primary" disabled={invite.isPending || !email.trim() || !fullName.trim()}><Mail size={15}/>{invite.isPending ? 'Sending…' : 'Invite member'}</button></form></section><section className="panel list-panel team-list-panel"><div className="panel-heading"><div><h2>Workspace members</h2><p>{members.data?.length || 0} people in this workspace</p></div></div>{members.isLoading ? <FinanceLoading/> : members.isError ? <div className="alert alert-error">{friendlyFinanceError(members.error)}</div> : members.data?.length ? <div className="responsive-table"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Invitation</th><th>Date joined</th></tr></thead><tbody>{members.data.map(member => <tr key={member.user_id}><td><b>{member.full_name || 'Team member'}</b></td><td>{member.email || 'Email unavailable'}</td><td><span className="role-pill">{member.role}</span></td><td>{member.invite_status}</td><td>{new Date(member.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</td></tr>)}</tbody></table></div> : <div className="finance-empty"><Users size={20}/><h3>No team members found</h3></div>}</section></>
}

type BusinessForm = { name: string; category: string; description: string; email: string; phone: string; service_model: string; address_line1: string; address_line2: string; area: string; city: string; region: string; postal_code: string; lga: string; service_areas: string }
export function BusinessSettingsPage({ business, isOwner, onSaved, onCopy }: { business: Business; isOwner: boolean; onSaved: () => void; onCopy: () => void }) {
  const [form, setForm] = useState<BusinessForm>(() => businessFormFrom(business))
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  useEffect(() => setForm(businessFormFrom(business)), [business])
  const patch = (key: keyof BusinessForm, value: string) => setForm(current => ({ ...current, [key]: value }))
  async function save(event: React.FormEvent) {
    event.preventDefault(); setError(''); setNotice('')
    if (!form.name.trim() || !form.category.trim()) { setError('Add your business name and business type.'); return }
    setBusy(true)
    try {
      const { error: saveError } = await requireSupabase().from('businesses').update({
        name: form.name.trim(), category: form.category.trim(), description: form.description.trim() || null,
        email: form.email.trim() || null, phone: form.phone.trim() || null, service_model: form.service_model,
        address_line1: form.address_line1.trim(), address_line2: form.address_line2.trim() || null,
        area: form.area.trim() || null, city: form.city.trim(), region: form.region.trim(),
        postal_code: form.postal_code.trim() || null, lga: form.lga.trim() || null,
        service_areas: form.service_areas.split(',').map(value => value.trim()).filter(Boolean),
      }).eq('id', business.id)
      if (saveError) throw saveError
      setNotice('Business profile saved.')
      onSaved()
    } catch (saveError) { setError(friendlyFinanceError(saveError)) } finally { setBusy(false) }
  }
  const country = countries[business.country_code]
  return <><div className="page-heading"><div><span className="eyebrow">WORKSPACE PREFERENCES</span><h1>Settings</h1><p>Keep your public business profile and booking details current.</p></div></div>{notice && <div className="alert alert-success team-notice">{notice}</div>}{error && <div className="alert alert-error team-notice">{error}</div>}<section className="panel business-settings-panel"><div className="panel-heading"><div><h2>Business profile</h2><p>{isOwner ? 'Update the details customers see on your booking page.' : 'Only the business owner can edit these details.'}</p></div><span className="status-pill status-active">{country.name}</span></div><form className="business-settings-form" onSubmit={save}><div className="form-grid"><label>Business name<input value={form.name} onChange={event => patch('name', event.target.value)} disabled={!isOwner || busy} required/></label><label>Business type<input value={form.category} onChange={event => patch('category', event.target.value)} disabled={!isOwner || busy} required/></label><label>Business email<input type="email" value={form.email} onChange={event => patch('email', event.target.value)} disabled={!isOwner || busy}/></label><label>Business phone<input value={form.phone} onChange={event => patch('phone', event.target.value)} disabled={!isOwner || busy}/></label><label className="full-field">Description<textarea rows={3} value={form.description} onChange={event => patch('description', event.target.value)} disabled={!isOwner || busy}/></label><label>How you serve customers<select value={form.service_model} onChange={event => patch('service_model', event.target.value)} disabled={!isOwner || busy}><option value="travel">Travel to customers</option><option value="visit">Customers visit my business</option><option value="both">Both</option></select></label><label>Address line 1<input value={form.address_line1} onChange={event => patch('address_line1', event.target.value)} disabled={!isOwner || busy}/></label><label>Address line 2<input value={form.address_line2} onChange={event => patch('address_line2', event.target.value)} disabled={!isOwner || busy}/></label><label>Area<input value={form.area} onChange={event => patch('area', event.target.value)} disabled={!isOwner || busy}/></label><label>City<input value={form.city} onChange={event => patch('city', event.target.value)} disabled={!isOwner || busy}/></label><label>{country.regionLabel}<input value={form.region} onChange={event => patch('region', event.target.value)} disabled={!isOwner || busy}/></label><label>{country.postalLabel}<input value={form.postal_code} onChange={event => patch('postal_code', event.target.value)} disabled={!isOwner || busy}/></label>{business.country_code === 'NG' && <label>LGA<input value={form.lga} onChange={event => patch('lga', event.target.value)} disabled={!isOwner || busy}/></label>}<label className="full-field">Service areas <small>Separate areas with commas</small><input value={form.service_areas} onChange={event => patch('service_areas', event.target.value)} disabled={!isOwner || busy || form.service_model === 'visit'}/></label></div>{isOwner && <div className="modal-actions"><button className="button button-primary" disabled={busy}><Save size={15}/>{busy ? 'Saving…' : 'Save profile'}</button></div>}</form></section><section className="panel booking-link-panel settings-booking-panel"><span className="link-icon"><Plus size={18}/></span><h2>Booking page</h2><p>Your public booking link uses the WorkPilot site URL.</p><div className="public-url">{siteUrl}/b/{business.slug}</div><button className="button button-primary" onClick={onCopy}>Copy booking link</button></section></>
}

function FinanceEmpty({ kind, onAdd }: { kind: FinancialKind; onAdd: () => void }) { return <div className="finance-empty"><span className="empty-icon"><Plus size={16}/></span><h3>No {kind} yet</h3><p>Create a {headingFor(kind).toLowerCase()} to start keeping this work in WorkPilot.</p><button className="button button-primary" onClick={onAdd}>Add {headingFor(kind).toLowerCase()}</button></div> }
function FinanceLoading() { return <div className="loading-rows"><i/><i/><i/></div> }
function FinanceStatus({ status }: { status: string }) { return <span className={`status-pill status-${status}`}>{status.replace(/_/g, ' ')}</span> }
function headingFor(kind: FinancialKind) { return financialNames[kind] }
function formatAmount(amount: number | null | undefined, currency: string) { return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(amount || 0) / 100) }
function businessFormFrom(business: Business): BusinessForm { return { name: business.name || '', category: business.category || '', description: business.description || '', email: business.email || '', phone: business.phone || '', service_model: business.service_model || 'both', address_line1: business.address_line1 || '', address_line2: business.address_line2 || '', area: business.area || '', city: business.city || '', region: business.region || '', postal_code: business.postal_code || '', lga: business.lga || '', service_areas: (business.service_areas || []).join(', ') } }
function friendlyFinanceError(error: unknown) {
  const value = error as { code?: unknown; message?: unknown }
  if (value?.code === '42501') return 'You do not have permission for this action in this workspace.'
  if (value?.code === '23505') return 'That record number is already in use. Choose a different number.'
  if (value?.code === '23503') return 'Choose a customer, invoice or service from this workspace.'
  if (value?.code === '23514') return 'One of the values is outside the allowed range. Check the amount, status and dates.'
  if (value?.code === '42703' || value?.code === 'PGRST204') return 'The database is missing a WorkPilot update. Apply pending Supabase migrations and refresh.'
  return messageForError(error) || 'That change could not be saved. Check the details and try again.'
}

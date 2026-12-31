import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, BriefcaseBusiness, CalendarDays, Check, Flag, ImagePlus, Lock, MapPin, Search, Star, X } from 'lucide-react'
import { useAuth } from '../App'
import { Brand } from '../components/Brand'
import { EmailCodeSignIn } from '../components/EmailCodeSignIn'
import { countries, guessCountry, type CountryCode } from '../lib/countries'
import { jobError, jobFunction, jobMoney, jobRpc, jobTime, loadJobOptions, photoUrl, preparePhoto, timeAgo, timezoneFor, toMinor, type JobOptions, type MyJob, type PublicJob } from '../lib/jobs'
import { supabase } from '../lib/supabase'
import { getLocalDateTime, localDateTimeToUtc } from '../lib/time'
import { validateAndNormalizePhone } from '../lib/validation'

const useJobOptions = () => useQuery({ queryKey: ['job-options'], queryFn: loadJobOptions, staleTime: 3_600_000 })

function Shell({ children, narrow = false }: { children: React.ReactNode; narrow?: boolean }) {
  const { session } = useAuth()
  return <div className="public-booking-shell jobs-shell"><header><Brand/><nav className="jobs-nav"><Link to="/jobs">Browse jobs</Link><Link to="/my-jobs">My jobs</Link>{session && <button className="quiet-button" onClick={() => void supabase?.auth.signOut()}>Log out</button>}<Link className="button button-primary button-small" to="/post-job">Post a job</Link></nav></header><main className={narrow ? 'jobs-main jobs-main-narrow' : 'jobs-main'}>{children}</main></div>
}
const Pill = ({ status }: { status: string }) => <span className={`status-pill job-status-${status}`}>{status}</span>
function CityOptions({ options }: { options?: JobOptions }) {
  const groups = useMemo(() => {
    const map = new Map<string, JobOptions['cities']>()
    options?.cities.forEach(city => map.set(`${city.state}, ${countries[city.country_code].name}`, [...(map.get(`${city.state}, ${countries[city.country_code].name}`) || []), city]))
    return [...map]
  }, [options])
  return <>{groups.map(([label, cities]) => <optgroup label={label} key={label}>{cities.map(city => <option value={city.id} key={city.id}>{city.name}</option>)}</optgroup>)}</>
}
function JobFacts({ job }: { job: PublicJob }) {
  return <div className="job-facts"><span><MapPin size={14}/>{job.area}, {job.city}</span><span><CalendarDays size={14}/>{job.preferred_at ? jobTime(job.preferred_at, job.country_code) : 'As soon as possible'}</span><span><b>{job.budget_minor ? `Budget ${jobMoney(job.budget_minor, job.currency)}` : 'Open to offers'}</b></span></div>
}
function Photos({ job }: { job: PublicJob }) {
  return job.photos.length ? <div className="job-photos">{job.photos.map((path, index) => <a key={path} href={photoUrl(path)} target="_blank" rel="noreferrer"><img loading="lazy" src={photoUrl(path)} alt={`Job photo ${index + 1}`}/></a>)}</div> : null
}

// ------------------------------------------------------------------ Post a job
const DRAFT_KEY = 'workpilot_job_draft'
const blank = { service: '', description: '', country: guessCountry(), state: '', city: '', area: '', address: '', asap: true, date: '', budget: '', name: '', phone: '', website: '' }
function readDraft() {
  try {
    const draft = { ...blank, ...JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}') as Partial<typeof blank> }
    // Older drafts stored the state as "NG|Osun".
    const [code, state] = draft.state.split('|')
    if (state) { draft.state = state; if (code in countries) draft.country = code as CountryCode }
    return draft.country in countries ? draft : { ...draft, country: blank.country, state: '', city: '' }
  } catch { return blank }
}

export function PostJobPage() {
  const { session } = useAuth(); const options = useJobOptions()
  const [form, setForm] = useState(readDraft); const [photos, setPhotos] = useState<File[]>([])
  const [step, setStep] = useState<'write' | 'verify' | 'done'>('write'); const [busy, setBusy] = useState(false); const [error, setError] = useState('')
  const [result, setResult] = useState<{ id: string; matched: number; photos_failed?: number } | null>(null); const [nearby, setNearby] = useState<number | null>(null)
  const set = (key: keyof typeof blank, value: string | boolean) => setForm(previous => ({ ...previous, [key]: value }))
  useEffect(() => { if (step !== 'done') try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...form, website: '' })) } catch { /* private browsing */ } }, [form, step])
  const previews = useMemo(() => photos.map(file => URL.createObjectURL(file)), [photos])
  useEffect(() => () => previews.forEach(url => URL.revokeObjectURL(url)), [previews])
  const countryCities = (options.data?.cities || []).filter(city => city.country_code === form.country)
  const states = [...new Set(countryCities.map(city => city.state))]
  const cities = countryCities.filter(city => city.state === form.state)
  const regionLabel = form.country === 'GB' ? 'Region' : 'State'
  const city = cities.find(item => item.id === form.city)
  const timezone = timezoneFor(form.country)

  async function addPhotos(files: File[]) {
    setError('')
    if (photos.length + files.length > 5) { setError('Choose up to 5 photos.'); return }
    try { const ready = await Promise.all(files.map(preparePhoto)); setPhotos(previous => [...previous, ...ready]) }
    catch { setError('One of those photos could not be read. Choose a JPG, PNG or WebP image.') }
  }
  function check() {
    if (!form.service) return 'Choose the service you need.'
    if (form.description.trim().length < 20) return 'Describe the job in at least 20 characters.'
    if (!city) return `Choose your ${regionLabel.toLowerCase()} and city.`
    if (form.area.trim().length < 2) return 'Enter the area.'
    if (form.address.trim().length < 5) return 'Enter the exact address. It stays private.'
    if (!form.asap && !form.date) return 'Choose a date and time, or “As soon as possible”.'
    if (form.budget && !toMinor(form.budget)) return 'Enter the budget as a number, or leave it empty.'
    if (form.name.trim().length < 2) return 'Enter your name.'
    if (!validateAndNormalizePhone(form.phone, city.country_code)) return `Enter a valid ${countries[city.country_code].name} phone number.`
    return ''
  }
  async function publish() {
    setError(''); setBusy(true)
    try {
      const body = new FormData()
      body.set('action', 'create'); body.set('website', form.website)
      body.set('payload', JSON.stringify({ category_id: form.service, city_id: form.city, area: form.area, description: form.description, address: form.address, name: form.name,
        phone: validateAndNormalizePhone(form.phone, city!.country_code), preferred_at: form.asap ? null : localDateTimeToUtc(form.date, timezone), budget_minor: toMinor(form.budget) }))
      photos.forEach(file => body.append('photo', file, file.name))
      setResult(await jobFunction(body)); setStep('done'); localStorage.removeItem(DRAFT_KEY); window.scrollTo(0, 0)
    } catch (caught) { setError(jobError(caught)); setStep('write') } finally { setBusy(false) }
  }
  function submit(event: React.FormEvent) {
    event.preventDefault(); const problem = check()
    if (problem) { setError(problem); return }
    if (session) void publish(); else { setError(''); setStep('verify'); window.scrollTo(0, 0) }
  }
  async function includeNearby() {
    setBusy(true); setError('')
    try { const body = new FormData(); body.set('action', 'include_nearby'); body.set('job_id', result!.id); setNearby((await jobFunction<{ matched: number }>(body)).matched) }
    catch (caught) { setError(jobError(caught)) } finally { setBusy(false) }
  }

  if (step === 'done' && result) {
    const matched = nearby ?? result.matched
    return <Shell narrow><section className="panel job-done"><div className="success-mark"><Check size={26}/></div><h1>Your job is live</h1>
      {matched > 0 ? <p>We alerted <b>{matched}</b> available provider{matched === 1 ? '' : 's'}. Offers will appear in My jobs.</p> : <p>No available provider in {nearby === null ? city?.name || 'your city' : 'your state'} offers this service yet. Your job is saved and stays open, and providers can still find it.</p>}
      {!!result.photos_failed && <div className="alert alert-info">{result.photos_failed} photo{result.photos_failed === 1 ? '' : 's'} could not be saved. The job itself was posted.</div>}
      {matched === 0 && nearby === null && <button className="button button-outline" disabled={busy} onClick={() => void includeNearby()}>{busy ? 'Checking…' : `Include nearby cities in ${city?.state || 'my state'}`}</button>}
      {error && <div className="alert alert-error" role="alert">{error}</div>}<Link className="button button-primary" to="/my-jobs">Go to My jobs <ArrowRight size={16}/></Link></section></Shell>
  }
  if (step === 'verify') return <Shell narrow><section className="panel job-verify"><h1>Verify your email to publish</h1><p>Your job is saved. We use this email to show you offers, and never show it publicly.</p>
    {busy ? <div className="booking-loading"><span className="spinner"/> Publishing your job…</div> : <EmailCodeSignIn name={form.name} onVerified={() => void publish()}/>}<button className="quiet-button" disabled={busy} onClick={() => setStep('write')}>Back to my job</button></section></Shell>

  return <Shell narrow><div className="page-heading"><div><h1>Post a job</h1><p>Say what you need. Providers near you send offers, and you choose one.</p></div></div>
    {options.isError && <div className="alert alert-error">{jobError(options.error)}</div>}
    <form className="panel form-stack public-form job-post-form" onSubmit={submit} noValidate>
      <h2>The job</h2>
      <label>Service needed<select value={form.service} onChange={event => set('service', event.target.value)}><option value="">Select a service</option>{options.data?.services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>Description<textarea rows={4} maxLength={2000} value={form.description} onChange={event => set('description', event.target.value)} placeholder="What needs doing? Include size, quantity or style."/><small className="field-hint">This is public. Leave out phone numbers, emails and your address.</small></label>
      <label className="photo-upload"><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { void addPhotos(Array.from(event.target.files || [])); event.target.value = '' }}/><span className="upload-button"><ImagePlus size={17}/> Add photos <small>Optional · up to 5</small></span></label>
      {photos.length > 0 && <div className="job-photos">{previews.map((url, index) => <span key={url}><img src={url} alt={`Selected photo ${index + 1}`}/><button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => setPhotos(photos.filter((_, position) => position !== index))}><X size={13}/></button></span>)}</div>}
      <h2>Where and when</h2>
      <div className="form-grid"><label className="full-field">Country<select value={form.country} onChange={event => setForm(previous => ({ ...previous, country: event.target.value as CountryCode, state: '', city: '' }))}>{Object.entries(countries).map(([code, item]) => <option key={code} value={code}>{item.name}</option>)}</select></label>
        <label>{regionLabel}<select value={form.state} onChange={event => setForm(previous => ({ ...previous, state: event.target.value, city: '' }))}><option value="">Select a {regionLabel.toLowerCase()}</option>{states.map(state => <option key={state} value={state}>{state}</option>)}</select></label>
        <label>City<select value={form.city} disabled={!form.state} onChange={event => set('city', event.target.value)}><option value="">Select a city</option>{cities.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="full-field">Area<input value={form.area} maxLength={100} onChange={event => set('area', event.target.value)} placeholder={form.country === 'NG' ? 'e.g. Oke Fia' : form.country === 'GB' ? 'e.g. Camden' : 'e.g. Midtown'}/></label>
        <label className="full-field"><span className="private-label"><Lock size={12}/> Exact address (private)</span><input autoComplete="street-address" value={form.address} maxLength={500} onChange={event => set('address', event.target.value)}/><small className="field-hint">Shared only with the provider you choose.</small></label></div>
      <fieldset className="job-when"><legend>Preferred time</legend><label><input type="radio" name="when" checked={form.asap} onChange={() => set('asap', true)}/> As soon as possible</label><label><input type="radio" name="when" checked={!form.asap} onChange={() => set('asap', false)}/> Choose a date and time</label></fieldset>
      {!form.asap && <label>Date and time<input type="datetime-local" min={getLocalDateTime(new Date(Date.now() + 3_600_000), timezone)} value={form.date} onChange={event => set('date', event.target.value)}/></label>}
      <label>Budget ({countries[form.country].symbol}) <span className="optional-label">Optional</span><input inputMode="decimal" value={form.budget} onChange={event => set('budget', event.target.value)} placeholder="e.g. 5000"/></label>
      <h2>Your contact details</h2>
      <div className="form-grid"><label>Your name<input autoComplete="name" value={form.name} maxLength={120} onChange={event => set('name', event.target.value)}/></label><label>Phone number<input type="tel" autoComplete="tel" value={form.phone} onChange={event => set('phone', event.target.value)} placeholder={form.country === 'NG' ? '08031234567' : form.country === 'GB' ? '07123 456789' : '(555) 555-0123'}/></label></div>
      <small className="field-hint"><Lock size={11}/> Private until you accept an offer.</small>
      <label className="job-trap" aria-hidden="true">Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={event => set('website', event.target.value)}/></label>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
      <button className="button button-primary" disabled={busy || options.isLoading}>{busy ? 'Publishing…' : session ? 'Publish job' : 'Continue'} <ArrowRight size={16}/></button>
    </form></Shell>
}

// ------------------------------------------------------------------ Public feed
export function JobsFeedPage() {
  const options = useJobOptions(); const [text, setText] = useState(''); const [filters, setFilters] = useState({ search: '', service: '', city: '', date: '', budget: '' })
  useEffect(() => { const timer = window.setTimeout(() => setFilters(previous => ({ ...previous, search: text })), 350); return () => window.clearTimeout(timer) }, [text])
  const feed = useInfiniteQuery({ queryKey: ['open-jobs', filters], initialPageParam: null as PublicJob | null,
    queryFn: ({ pageParam }) => jobRpc<PublicJob[]>('list_open_jobs', { p_search: filters.search || null, p_service: filters.service || null, p_city: filters.city || null, p_date: filters.date || null, p_budget_min: toMinor(filters.budget), p_before: pageParam?.published_at ?? null, p_before_id: pageParam?.id ?? null }),
    getNextPageParam: page => page.length === 20 ? page[19] : undefined })
  const jobs = feed.data?.pages.flat() || []; const filtered = Object.values(filters).some(Boolean)
  const set = (key: keyof typeof filters, value: string) => setFilters(previous => ({ ...previous, [key]: value }))
  return <Shell><div className="page-heading"><div><h1>Open jobs</h1><p>Newest first. Contact details are shared only after an offer is accepted.</p></div></div>
    <div className="panel job-filters"><label className="search-control"><Search size={16}/><input aria-label="Search jobs" value={text} onChange={event => setText(event.target.value)} placeholder="Search jobs"/></label>
      <label>Service<select value={filters.service} onChange={event => set('service', event.target.value)}><option value="">All services</option>{options.data?.services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label>City<select value={filters.city} onChange={event => set('city', event.target.value)}><option value="">All cities</option><CityOptions options={options.data}/></select></label>
      <label>Date<input type="date" value={filters.date} onChange={event => set('date', event.target.value)}/></label>
      <label>Minimum budget<input inputMode="decimal" value={filters.budget} onChange={event => set('budget', event.target.value)} placeholder="Any"/></label></div>
    {feed.isLoading ? <div className="booking-loading"><span className="spinner"/> Loading jobs…</div> : feed.isError ? <div className="alert alert-error">{jobError(feed.error)} <button className="quiet-button" onClick={() => void feed.refetch()}>Try again</button></div>
      : jobs.length ? <><div className="public-job-list">{jobs.map(job => <Link className="panel public-job-card" to={`/jobs/${job.id}`} key={job.id}><div className="job-title-row"><h2>{job.service}</h2><Pill status={job.status}/></div><p>{job.description.length > 150 ? `${job.description.slice(0, 150).trimEnd()}…` : job.description}</p><JobFacts job={job}/><footer><span>{timeAgo(job.published_at)}</span><span>{job.offers_count} offer{job.offers_count === 1 ? '' : 's'}</span></footer></Link>)}</div>{feed.hasNextPage && <button className="button button-outline job-more" disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>{feed.isFetchingNextPage ? 'Loading…' : 'Show more jobs'}</button>}</>
        : <div className="panel empty-state"><span className="empty-icon"><BriefcaseBusiness/></span><h3>{filtered ? 'No jobs match these filters' : 'No open jobs right now'}</h3><p>{filtered ? 'Try another city or service, or clear a filter.' : 'Need something done? Post the first one.'}</p>{!filtered && <Link className="button button-primary" to="/post-job">Post a job</Link>}</div>}
  </Shell>
}

export function JobDetailPage() {
  const { id = '' } = useParams(); const { session } = useAuth(); const navigate = useNavigate(); const [reporting, setReporting] = useState(false); const [reason, setReason] = useState('')
  const job = useQuery({ queryKey: ['public-job', id], enabled: /^[0-9a-f-]{36}$/i.test(id), queryFn: () => jobRpc<PublicJob | null>('get_public_job', { p_job: id }) })
  const report = useMutation({ mutationFn: () => jobRpc('report_job_post', { p_job: id, p_reason: reason }), onSuccess: () => setReporting(false) })
  if (job.isLoading) return <Shell narrow><div className="booking-loading"><span className="spinner"/> Loading job…</div></Shell>
  if (!job.data) return <Shell narrow><div className="panel empty-state"><h3>{job.isError ? 'This job could not be loaded' : 'This job is not available'}</h3><p>{job.isError ? jobError(job.error) : 'It may have been removed.'}</p><Link className="button button-outline" to="/jobs">Browse open jobs</Link></div></Shell>
  const item = job.data
  return <Shell narrow><article className="panel job-detail"><div className="job-title-row"><h1>{item.service} in {item.city}</h1><Pill status={item.status}/></div><JobFacts job={item}/><p className="job-description">{item.description}</p><Photos job={item}/>
    <p className="field-hint">Posted {timeAgo(item.published_at)} · {item.offers_count} offer{item.offers_count === 1 ? '' : 's'}</p>
    {item.status === 'open' ? <button className="button button-primary" onClick={() => { const target = `/app/nearby-jobs?job=${item.id}`; navigate(session ? target : '/login', session ? undefined : { state: { from: target } }) }}>Send an offer <ArrowRight size={16}/></button> : <div className="alert alert-info">This job is no longer taking offers.</div>}
    {report.isSuccess ? <p className="field-hint">Thanks. Our team will review this job.</p> : reporting ? (session ? <form className="form-stack" onSubmit={event => { event.preventDefault(); report.mutate() }}><label>What is wrong with this job?<textarea rows={2} maxLength={500} value={reason} onChange={event => setReason(event.target.value)}/></label>{report.error && <div className="alert alert-error">{jobError(report.error)}</div>}<button className="button button-outline" disabled={report.isPending || reason.trim().length < 5}>Send report</button></form> : <><p>Verify your email to report this job.</p><EmailCodeSignIn/></>) : <button className="quiet-button" onClick={() => setReporting(true)}><Flag size={12}/> Report this job</button>}
  </article></Shell>
}

// ------------------------------------------------------------------ My jobs
export function MyJobsPage() {
  const { session, ready } = useAuth(); const client = useQueryClient(); const [editing, setEditing] = useState<string | null>(null)
  const jobs = useQuery({ queryKey: ['my-jobs', session?.user.id], enabled: !!session, refetchInterval: 60_000, queryFn: () => jobRpc<MyJob[]>('get_my_jobs') })
  const action = useMutation({ mutationFn: async ({ name, args }: { name: string; args: Record<string, unknown> }) => {
    if (name !== 'repost' && name !== 'include_nearby') return jobRpc(name, args)
    const body = new FormData(); body.set('action', name); body.set('job_id', String(args.p_job)); return jobFunction(body)
  }, onSettled: () => client.invalidateQueries({ queryKey: ['my-jobs'] }) })
  const run = (name: string, args: Record<string, unknown>, question?: string) => { if (!question || window.confirm(question)) action.mutate({ name, args }) }
  if (!ready) return <Shell narrow><div className="booking-loading"><span className="spinner"/> Loading…</div></Shell>
  if (!session) return <Shell narrow><section className="panel job-verify"><h1>See your jobs</h1><p>Enter the email you used to post. We will send you a code.</p><EmailCodeSignIn/></section></Shell>
  return <Shell><div className="page-heading"><div><h1>My jobs</h1><p>Compare offers and choose a provider.</p></div></div>
    {action.error && <div className="alert alert-error" role="alert">{jobError(action.error)}</div>}
    {jobs.isLoading ? <div className="booking-loading"><span className="spinner"/> Loading your jobs…</div> : jobs.isError ? <div className="alert alert-error">{jobError(jobs.error)}</div> : !jobs.data?.length ? <div className="panel empty-state"><span className="empty-icon"><BriefcaseBusiness/></span><h3>You have not posted a job yet</h3><p>Offers from providers will show here.</p><Link className="button button-primary" to="/post-job">Post a job</Link></div>
      : <div className="my-job-list">{jobs.data.map(job => <article className="panel job-detail" key={job.id}><div className="job-title-row"><h2>{job.service} in {job.city}</h2><Pill status={job.removed ? 'removed' : job.status}/></div><JobFacts job={job}/><p className="job-description">{job.description}</p><Photos job={job}/>
        {job.removed ? <div className="alert alert-info">Our team removed this job because it broke the posting rules.</div> : <>
          {job.status === 'open' && job.matched === 0 && <div className="alert alert-info"><span>No available provider in {job.include_nearby ? 'your state' : job.city} offers this yet. The job stays open until {jobTime(job.expires_at, job.country_code)}.</span>{!job.include_nearby && <button className="quiet-button" disabled={action.isPending} onClick={() => run('include_nearby', { p_job: job.id })}>Include nearby cities</button>}</div>}
          {job.offers.length > 0 ? <div className="responsive-table offer-table"><table><thead><tr><th>Provider</th><th>Price</th><th>Rating</th><th>Completed jobs</th><th>Earliest time</th><th>Message</th><th/></tr></thead><tbody>{job.offers.map(offer => <tr key={offer.id}><td><b>{offer.business_name}</b>{offer.business_phone && <small><a href={`tel:${offer.business_phone}`}>{offer.business_phone}</a></small>}</td><td data-label="Price">{jobMoney(offer.price_minor, job.currency)}</td><td data-label="Rating">{offer.rating ? <><Star size={12}/> {offer.rating} ({offer.reviews})</> : 'No ratings yet'}</td><td data-label="Completed jobs">{offer.completed_jobs}</td><td data-label="Earliest time">{jobTime(offer.earliest_at, job.country_code)}</td><td className="offer-message">{offer.message}</td><td>{offer.status === 'accepted' ? <span className="status-pill job-status-taken">Accepted</span> : job.status === 'open' && <button className="button button-primary button-small" disabled={action.isPending} onClick={() => run('accept_job_offer', { p_offer: offer.id }, `Accept ${offer.business_name} for ${jobMoney(offer.price_minor, job.currency)}? They will get your phone, email and address. Other offers will close.`)}>Accept</button>}</td></tr>)}</tbody></table></div> : job.status === 'open' && <p className="field-hint">No offers yet.</p>}
          {job.status === 'completed' && <div className="job-rating"><span>{job.rating ? 'Your rating' : 'Rate this provider'}</span>{[1, 2, 3, 4, 5].map(value => <button key={value} aria-label={`${value} star${value === 1 ? '' : 's'}`} aria-pressed={job.rating === value} className={(job.rating || 0) >= value ? 'on' : ''} disabled={action.isPending} onClick={() => run('rate_job', { p_job: job.id, p_rating: value })}><Star size={18}/></button>)}</div>}
          {editing === job.id ? <EditJob job={job} onClose={() => { setEditing(null); void client.invalidateQueries({ queryKey: ['my-jobs'] }) }}/> : <div className="job-row-actions">{job.status === 'open' && <><button className="button button-outline button-small" onClick={() => setEditing(job.id)}>Edit</button><button className="button button-outline button-small" disabled={action.isPending} onClick={() => run('cancel_job_post', { p_job: job.id }, 'Cancel this job? All offers will close.')}>Cancel job</button></>}{(job.status === 'cancelled' || job.status === 'expired') && <button className="button button-outline button-small" disabled={action.isPending} onClick={() => run('repost', { p_job: job.id })}>Post again</button>}</div>}
        </>}</article>)}</div>}
  </Shell>
}

function EditJob({ job, onClose }: { job: MyJob; onClose: () => void }) {
  const timezone = timezoneFor(job.country_code)
  const [form, setForm] = useState({ description: job.description, area: job.area, address: job.address, date: job.preferred_at ? getLocalDateTime(new Date(job.preferred_at), timezone) : '', budget: job.budget_minor ? String(job.budget_minor / 100) : '' })
  const set = (key: keyof typeof form, value: string) => setForm(previous => ({ ...previous, [key]: value }))
  const save = useMutation({ mutationFn: () => jobRpc('update_job_post', { p_job: job.id, payload: { ...form, preferred_at: form.date ? localDateTimeToUtc(form.date, timezone) : null, budget_minor: toMinor(form.budget) } }), onSuccess: onClose })
  return <form className="form-stack" onSubmit={event => { event.preventDefault(); save.mutate() }}><label>Description<textarea rows={3} maxLength={2000} value={form.description} onChange={event => set('description', event.target.value)}/></label><div className="form-grid"><label>Area<input value={form.area} onChange={event => set('area', event.target.value)}/></label><label>Exact address (private)<input value={form.address} onChange={event => set('address', event.target.value)}/></label><label>Date and time <span className="optional-label">Empty means as soon as possible</span><input type="datetime-local" value={form.date} onChange={event => set('date', event.target.value)}/></label><label>Budget ({countries[job.country_code].symbol})<input inputMode="decimal" value={form.budget} onChange={event => set('budget', event.target.value)}/></label></div>{save.error && <div className="alert alert-error">{jobError(save.error)}</div>}<div className="job-row-actions"><button className="button button-primary button-small" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save changes'}</button><button type="button" className="button button-outline button-small" onClick={onClose}>Close</button></div></form>
}

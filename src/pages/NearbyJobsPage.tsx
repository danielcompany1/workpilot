import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BriefcaseBusiness, CalendarDays, MapPin, X } from 'lucide-react'
import { countries, type CountryCode } from '../lib/countries'
import { jobError, jobMoney, jobRpc, jobTime, loadJobOptions, photoUrl, timeAgo, timezoneFor, toMinor, type NearbyJob, type PublicJob } from '../lib/jobs'
import { getLocalDateTime, localDateTimeToUtc } from '../lib/time'
import type { Business } from '../lib/types'

type Settings = { saved: boolean; is_available: boolean; services: string[]; cities: { city_id: string; areas: string[] }[] }

export function NearbyJobsPage({ business }: { business: Business }) {
  const client = useQueryClient(); const [params, setParams] = useSearchParams(); const linkedId = params.get('job')
  const [showSettings, setShowSettings] = useState(false)
  const settings = useQuery({ queryKey: ['job-settings', business.id], queryFn: () => jobRpc<Settings>('get_provider_job_settings', { p_business: business.id }) })
  const jobs = useQuery({ queryKey: ['nearby-jobs', business.id], refetchInterval: 60_000, queryFn: () => jobRpc<NearbyJob[]>('get_nearby_jobs', { p_business: business.id }) })
  // A job opened from the public page may be outside the saved cities.
  const linked = useQuery({ queryKey: ['public-job', linkedId], enabled: !!linkedId, queryFn: () => jobRpc<PublicJob | null>('get_public_job', { p_job: linkedId }) })
  const seen = useMutation({ mutationFn: () => jobRpc('mark_nearby_jobs_seen', { p_business: business.id }), onSuccess: () => { void client.invalidateQueries({ queryKey: ['nearby-unread', business.id] }); void client.invalidateQueries({ queryKey: ['notifications', business.id] }) } })
  useEffect(() => { if (jobs.data?.some(job => job.unread)) seen.mutate() }, [jobs.dataUpdatedAt])
  const save = useMutation({ mutationFn: (value: Settings) => jobRpc('save_provider_job_settings', { p_business: business.id, p_available: value.is_available, p_services: value.services, p_cities: value.cities }), onSuccess: () => { setShowSettings(false); void client.invalidateQueries({ queryKey: ['job-settings', business.id] }); void client.invalidateQueries({ queryKey: ['nearby-jobs', business.id] }) } })
  const current = settings.data; const rows = jobs.data || []
  const extra = linked.data && !rows.some(job => job.id === linked.data!.id) ? { ...linked.data, unread: false, my_offer: null } as NearbyJob : null
  const refresh = () => { void client.invalidateQueries({ queryKey: ['nearby-jobs', business.id] }); if (linkedId) setParams({}) }

  return <><div className="page-heading"><div><h1>Nearby jobs</h1><p>Jobs from customers that match your services and cities.</p></div>
    {current && <div className="availability"><span className={`status-pill ${current.is_available ? 'status-active' : 'job-status-expired'}`}>{current.is_available ? 'Available' : 'Unavailable'}</span><button className="button button-outline button-small" disabled={save.isPending} onClick={() => !current.is_available && (!current.saved || !current.services.length || !current.cities.length) ? setShowSettings(true) : save.mutate({ ...current, is_available: !current.is_available })}>{save.isPending ? 'Saving…' : current.is_available ? 'Go unavailable' : 'Go available'}</button><button className="button button-outline button-small" onClick={() => setShowSettings(!showSettings)}>Services and cities</button></div>}</div>
    {settings.isError && <div className="alert alert-error">{jobError(settings.error)}</div>}{save.error && <div className="alert alert-error" role="alert">{jobError(save.error)}</div>}
    {current && !current.is_available && !showSettings && <div className="alert alert-info">You are unavailable, so you will not get new job alerts.</div>}
    {current && showSettings && <SettingsForm initial={current} country={business.country_code} busy={save.isPending} onSave={value => save.mutate(value)} onClose={() => setShowSettings(false)}/>}
    {jobs.isLoading ? <div className="loading-rows"><i/><i/><i/></div> : jobs.isError ? <div className="alert alert-error">{jobError(jobs.error)}</div> : !rows.length && !extra ? <div className="panel empty-state"><span className="empty-icon"><BriefcaseBusiness/></span><h3>No matching jobs right now</h3><p>{current?.cities.length ? 'New jobs in your cities will show here.' : 'Choose your services and cities to see jobs.'}</p></div>
      : <div className="my-job-list">{(extra ? [extra, ...rows] : rows).map(job => <NearbyCard key={job.id} job={job} business={business} open={job.id === linkedId} onChanged={refresh}/>)}</div>}</>
}

function SettingsForm({ initial, country: homeCountry, busy, onSave, onClose }: { initial: Settings; country: CountryCode; busy: boolean; onSave: (value: Settings) => void; onClose: () => void }) {
  const [country, setCountry] = useState<CountryCode>(homeCountry)
  const options = useQuery({ queryKey: ['job-options'], queryFn: loadJobOptions, staleTime: 3_600_000 })
  const [value, setValue] = useState<Settings>({ ...initial, is_available: initial.saved ? initial.is_available : true })
  const [areas, setAreas] = useState<Record<string, string>>(() => Object.fromEntries(initial.cities.map(city => [city.city_id, city.areas.join(', ')])))
  if (options.isLoading) return <div className="panel"><div className="loading-rows"><i/><i/></div></div>
  if (options.isError) return <div className="alert alert-error">{jobError(options.error)}</div>
  const toggle = (id: string) => setValue(previous => ({ ...previous, services: previous.services.includes(id) ? previous.services.filter(item => item !== id) : [...previous.services, id] }))
  return <form className="panel form-stack provider-job-settings" onSubmit={event => { event.preventDefault(); onSave({ ...value, cities: value.cities.map(city => ({ city_id: city.city_id, areas: (areas[city.city_id] || '').split(',').map(area => area.trim()).filter(Boolean) })) }) }}>
    <fieldset><legend>Services you offer</legend><div className="chip-grid">{options.data?.services.map(service => <label key={service.id} className={value.services.includes(service.id) ? 'chip on' : 'chip'}><input type="checkbox" checked={value.services.includes(service.id)} onChange={() => toggle(service.id)}/>{service.name}</label>)}</div></fieldset>
    <div className="form-grid"><label>Country<select value={country} onChange={event => setCountry(event.target.value as CountryCode)}>{Object.entries(countries).map(([code, item]) => <option key={code} value={code}>{item.name}</option>)}</select></label><label>Add a city<select value="" onChange={event => { const id = event.target.value; if (id) setValue(previous => ({ ...previous, cities: [...previous.cities, { city_id: id, areas: [] }] })) }}><option value="">Select a city</option>{options.data?.cities.filter(city => city.country_code === country && !value.cities.some(item => item.city_id === city.id)).map(city => <option key={city.id} value={city.id}>{city.name}, {city.state}</option>)}</select></label></div>
    {value.cities.map(item => { const city = options.data?.cities.find(option => option.id === item.city_id); return city && <div className="covered-city" key={item.city_id}><b>{city.name}, {city.state}</b><input aria-label={`Areas you cover in ${city.name}`} value={areas[item.city_id] || ''} onChange={event => setAreas({ ...areas, [item.city_id]: event.target.value })} placeholder="Areas you cover, separated by commas (optional)"/><button type="button" className="icon-button" aria-label={`Remove ${city.name}`} onClick={() => setValue({ ...value, cities: value.cities.filter(other => other.city_id !== item.city_id) })}><X size={15}/></button></div> })}
    <small className="field-hint">You get alerts for the whole city. Areas are a note about where you prefer to work.</small>
    <label className="availability-check"><input type="checkbox" checked={value.is_available} onChange={event => setValue({ ...value, is_available: event.target.checked })}/> I am available for new jobs</label>
    <div className="job-row-actions"><button className="button button-primary button-small" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="button button-outline button-small" onClick={onClose}>Close</button></div>
  </form>
}

function NearbyCard({ job, business, open, onChanged }: { job: NearbyJob; business: Business; open: boolean; onChanged: () => void }) {
  const timezone = timezoneFor(job.country_code); const offer = job.my_offer; const live = offer && offer.status !== 'withdrawn' ? offer : null
  const [writing, setWriting] = useState(open)
  const [form, setForm] = useState({ price: offer ? String(offer.price_minor / 100) : '', message: offer?.message || '', time: getLocalDateTime(offer && new Date(offer.earliest_at) > new Date() ? new Date(offer.earliest_at) : job.preferred_at ? new Date(job.preferred_at) : new Date(Date.now() + 7_200_000), timezone) })
  const send = useMutation({ mutationFn: () => jobRpc('save_job_offer', { p_job: job.id, p_business: business.id, p_price: toMinor(form.price), p_message: form.message, p_earliest: form.time ? localDateTimeToUtc(form.time, timezone) : null }), onSuccess: () => { setWriting(false); onChanged() } })
  const withdraw = useMutation({ mutationFn: () => jobRpc('withdraw_job_offer', { p_job: job.id, p_business: business.id }), onSuccess: onChanged })
  const contact = useQuery({ queryKey: ['job-contact', job.id], enabled: offer?.status === 'accepted', queryFn: () => jobRpc<{ name: string; email: string; phone: string; address: string } | null>('get_job_contact', { p_job: job.id }) })
  return <article className="panel job-detail"><div className="job-title-row"><h2>{job.service} in {job.city} {job.unread && <span className="nav-count">New</span>}</h2><span className={`status-pill job-status-${job.status}`}>{job.status}</span></div>
    <div className="job-facts"><span><MapPin size={14}/>{job.area}, {job.city}</span><span><CalendarDays size={14}/>{job.preferred_at ? jobTime(job.preferred_at, job.country_code) : 'As soon as possible'}</span><span><b>{job.budget_minor ? `Budget ${jobMoney(job.budget_minor, job.currency)}` : 'Open to offers'}</b></span><span>{timeAgo(job.published_at)}</span></div>
    <p className="job-description">{job.description}</p>{job.photos.length > 0 && <div className="job-photos">{job.photos.map((path, index) => <a key={path} href={photoUrl(path)} target="_blank" rel="noreferrer"><img loading="lazy" src={photoUrl(path)} alt={`Job photo ${index + 1}`}/></a>)}</div>}
    {live && <div className="alert alert-info">Your offer: {jobMoney(live.price_minor, job.currency)}, from {jobTime(live.earliest_at, job.country_code)} ({live.status === 'declined' ? 'not chosen' : live.status})</div>}
    {contact.data && <div className="alert alert-success"><span><b>{contact.data.name}</b><br/><a href={`tel:${contact.data.phone}`}>{contact.data.phone}</a> · <a href={`mailto:${contact.data.email}`}>{contact.data.email}</a><br/>{contact.data.address}</span></div>}
    {(send.error || withdraw.error) && <div className="alert alert-error" role="alert">{jobError(send.error || withdraw.error)}</div>}
    {job.status === 'open' && (!live || live.status === 'pending') && (writing ? <form className="form-stack" onSubmit={event => { event.preventDefault(); send.mutate() }}><div className="form-grid"><label>Your price ({countries[job.country_code].symbol})<input inputMode="decimal" value={form.price} onChange={event => setForm({ ...form, price: event.target.value })} required/></label><label>Earliest time<input type="datetime-local" value={form.time} onChange={event => setForm({ ...form, time: event.target.value })} required/></label><label className="full-field">Message<textarea rows={3} maxLength={1000} value={form.message} onChange={event => setForm({ ...form, message: event.target.value })} placeholder="Say what is included" required/><small className="field-hint">Leave out phone numbers. Contact details are shared if the customer accepts.</small></label></div><div className="job-row-actions"><button className="button button-primary button-small" disabled={send.isPending}>{send.isPending ? 'Sending…' : live ? 'Save offer' : 'Send offer'}</button><button type="button" className="button button-outline button-small" onClick={() => setWriting(false)}>Close</button></div></form>
      : <div className="job-row-actions"><button className="button button-primary button-small" onClick={() => setWriting(true)}>{live ? 'Edit offer' : 'Send an offer'}</button>{live && <button className="button button-outline button-small" disabled={withdraw.isPending} onClick={() => { if (window.confirm('Withdraw your offer?')) withdraw.mutate() }}>Withdraw</button>}</div>)}
  </article>
}

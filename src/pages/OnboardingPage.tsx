import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, CirclePlus, Clock3, Globe2, MapPin, BriefcaseBusiness } from 'lucide-react'
import { useAuth } from '../App'
import { Brand } from '../components/Brand'
import { countries, nigeriaStates, usStates, type CountryCode } from '../lib/countries'
import { isSupabaseConfigured, messageForError, requireSupabase, siteUrl } from '../lib/supabase'
import { validateAndNormalizePhone, validPostal } from '../lib/validation'

type ServiceDraft = { name: string; description: string; price_type: 'fixed'|'from'|'quote'; price: string; duration: string }
type Draft = {
  country: CountryCode; name: string; category: string; categoryOther: string; description: string; email: string; phone: string; serviceModel: string;
  address1: string; address2: string; city: string; region: string; postal: string; lga: string; serviceAreas: string;
  currency: string; timezone: string; dateFormat: string; services: ServiceDraft[];
  days: string[]; open: string; close: string; breakStart: string; breakEnd: string; buffer: string; publish: boolean;
}
const newService = (): ServiceDraft => ({ name: '', description: '', price_type: 'fixed', price: '', duration: '60' })
const blankDraft = (country: CountryCode = 'GB'): Draft => ({ country, name: '', category: '', categoryOther: '', description: '', email: '', phone: '', serviceModel: 'both', address1: '', address2: '', city: '', region: '', postal: '', lga: '', serviceAreas: '', currency: countries[country].currency, timezone: countries[country].timezone, dateFormat: countries[country].dateFormat, services: [newService()], days: ['Monday','Tuesday','Wednesday','Thursday','Friday'], open: '09:00', close: '17:00', breakStart: '', breakEnd: '', buffer: '15', publish: false })
const categories = ['Electrician','Plumber','Cleaner','Painter','Tailor','Barber','Mechanic','Handyman','Carpenter','Gardener','Beauty and personal care','Pest control','Moving services','Appliance repair','Other']
const days = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday']
const titles = ['Business details','Set your location','Regional preferences','Add your services','Set working hours','Your booking page']
const stepIcons = [BriefcaseBusiness, MapPin, Globe2, CirclePlus, Clock3, Check]

export function OnboardingPage() {
  const { session } = useAuth(); const navigate = useNavigate()
  const meta = session?.user.user_metadata ?? {}
  const initialCountry = (['GB','US','NG'].includes(meta.country_code) ? meta.country_code : 'GB') as CountryCode
  const [draft,setDraft] = useState<Draft>(()=>blankDraft(initialCountry)); const [step,setStep] = useState(0)
  const [loading,setLoading] = useState(true); const [saving,setSaving] = useState(false); const [error,setError] = useState(''); const [slug,setSlug] = useState('')
  const [autosave,setAutosave]=useState<'saved'|'saving'|'error'>('saved')
  const country = countries[draft.country]
  const patch = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current=>({...current,[key]:value}))
  const normalizedPhone = useMemo(()=>validateAndNormalizePhone(draft.phone,draft.country),[draft.phone,draft.country])

  useEffect(()=>{
    if (!isSupabaseConfigured) { setLoading(false); return }
    let active=true
    requireSupabase().from('profiles').select('onboarding_draft').eq('id',session!.user.id).maybeSingle().then(({data})=>{
      if(active&&data?.onboarding_draft) { const saved=data.onboarding_draft as Partial<Draft>; setDraft({...blankDraft((saved.country||initialCountry) as CountryCode),...saved,services:saved.services?.length?saved.services:[newService()]}) }
      if(active) setLoading(false)
    })
    return ()=>{active=false}
  },[session,initialCountry])

  async function saveDraft() {
    if (!isSupabaseConfigured) throw new Error('Supabase is not configured yet.')
    const {error:saveError}=await requireSupabase().from('profiles').update({onboarding_draft:draft}).eq('id',session!.user.id)
    if(saveError) throw saveError
  }
  useEffect(()=>{
    if(loading||!session||!isSupabaseConfigured)return
    setAutosave('saving')
    const timer=window.setTimeout(async()=>{try{await saveDraft();setAutosave('saved')}catch{setAutosave('error')}},650)
    return()=>window.clearTimeout(timer)
  },[draft,loading,session])
  async function exitSetup(){setError('');setSaving(true);try{await saveDraft();navigate('/app')}catch(e){setError(messageForError(e))}finally{setSaving(false)}}
  function validateCurrent() {
    if(step===0) {
      if(!draft.name.trim()) return 'Add your business name.'
      if(!draft.category) return 'Choose a business type.'
      if(draft.category==='Other'&&!draft.categoryOther.trim()) return 'Enter your business type.'
      if(draft.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) return 'Enter a valid business email address.'
      if(draft.phone&&!normalizedPhone) return 'Enter a valid phone number for the selected country.'
    }
    if(step===1) {
      if(!draft.address1.trim()||!draft.city.trim()||!draft.region.trim()) return 'Complete your street, city and region details.'
      if(draft.country!=='NG'&&!validPostal(draft.country,draft.postal)) return `Enter a valid ${country.postalLabel.toLowerCase()}.`
      if(draft.country==='NG'&&!draft.postal.trim()) return 'Add the area where your business is located.'
    }
    if(step===2&&(!draft.currency||!draft.timezone||!draft.dateFormat)) return 'Confirm currency, time zone and date format.'
    if(step===3) {
      if(!draft.services.length||draft.services.some(service=>!service.name.trim())) return 'Give every service a name.'
      if(draft.services.some(service=>service.price_type!=='quote'&&(!service.price||Number(service.price)<0))) return 'Enter a valid price or choose quote required.'
      if(draft.services.some(service=>!Number(service.duration)||Number(service.duration)<5)) return 'Service durations must be at least 5 minutes.'
    }
    if(step===4) {
      if(!draft.days.length) return 'Select at least one working day.'
      if(draft.open>=draft.close) return 'Closing time must be later than opening time.'
      if((draft.breakStart&&!draft.breakEnd)||(!draft.breakStart&&draft.breakEnd)) return 'Set both break times, or leave both empty.'
    }
    return ''
  }
  async function next() {
    setError(''); const problem=validateCurrent(); if(problem) {setError(problem);return}
    setSaving(true); try { await saveDraft(); setStep(value=>Math.min(value+1,titles.length-1)) } catch(e) {setError(messageForError(e))} finally {setSaving(false)}
  }
  async function finish() {
    setError(''); setSaving(true)
    try {
      await saveDraft()
      const payload={
        business:{name:draft.name.trim(),category:draft.category==='Other'?draft.categoryOther.trim():draft.category,description:draft.description.trim(),email:draft.email.trim()||null,phone:normalizedPhone, country_code:draft.country,service_model:draft.serviceModel},
        settings:{currency:draft.currency,timezone:draft.timezone,date_format:draft.dateFormat},
        address:{line1:draft.address1.trim(),line2:draft.address2.trim()||null,area:draft.country==='NG'?draft.postal.trim():null,city:draft.city.trim(),region:draft.region.trim(),postal_code:draft.country==='NG'?null:draft.postal.trim()||null,lga:draft.lga.trim()||null,service_areas:draft.serviceAreas.split(',').map(value=>value.trim()).filter(Boolean)},
        services:draft.services.map(service=>({name:service.name.trim(),description:service.description.trim()||null,price_type:service.price_type,price_minor:service.price_type==='quote'?null:Math.round(Number(service.price)*100),duration_minutes:Number(service.duration)})),
        hours:days.map(day=>({day_of_week:days.indexOf(day),is_open:draft.days.includes(day),open_time:draft.open,close_time:draft.close,break_start:draft.breakStart||null,break_end:draft.breakEnd||null,buffer_minutes:Number(draft.buffer)||0})),
        publish:draft.publish,
      }
      const {data,error:invokeError}=await requireSupabase().functions.invoke('finalize-onboarding',{body:{payload}})
      if(invokeError){let detail=invokeError.message;try{const response=(invokeError as any).context;if(response instanceof Response){const result=await response.json();detail=result.error||detail}}catch{}throw new Error(detail)}
      const result=data as {slug:string}; setSlug(result.slug)
      navigate('/app',{state:{welcome:true,slug:result.slug,businessName:draft.name}})
    } catch(e) {setError(messageForError(e))} finally {setSaving(false)}
  }

  if(loading) return <div className="auth-loading"><span className="spinner"/> Loading your setup</div>
  return <div className="onboarding"><header className="onboarding-header"><Brand/><div className="setup-save"><span className={`save-pulse ${autosave==='error'?'save-error':''}`}/> {autosave==='saving'?'Saving progress…':autosave==='error'?'Progress not saved':'Progress saved'}</div><button className="quiet-button" onClick={()=>void exitSetup()} disabled={saving}>Save and exit</button></header><main className="onboarding-main"><div className="onboarding-intro"><span className="eyebrow">LET’S SET UP YOUR WORKSPACE</span><h1>A few details, then you’re ready.</h1><p>Set up the essentials now. You can update everything later in settings.</p></div><div className="onboarding-progress"><div className="progress-track"><div style={{width:`${(step/(titles.length-1))*100}%`}}/></div><div className="progress-labels">{titles.map((title,index)=>{const Icon=stepIcons[index];return <button key={title} className={`${index===step?'current ':''}${index<step?'done':''}`} onClick={()=>index<step&&setStep(index)} disabled={index>step}><span><Icon size={14}/></span><small>{title}</small></button>})}</div></div><section className="onboarding-card"><div className="step-heading"><span className="step-number">0{step+1}</span><div><h2>{titles[step]}</h2><p>{step===0?'Tell us the basics about your business.':step===1?'Where do you work, and how do customers reach you?':step===2?'Confirm the regional settings customers will see.':step===3?'Add the services customers can request.':'Choose when customers can book you.'}</p></div></div>
    {step===0&&<div className="form-grid"><label className="full-field">Business name<input value={draft.name} onChange={e=>patch('name',e.target.value)} placeholder="e.g. Brightline Electrics"/></label><label>Business country<select value={draft.country} onChange={e=>{const value=e.target.value as CountryCode;setDraft(current=>({...current,country:value,currency:countries[value].currency,timezone:countries[value].timezone,dateFormat:countries[value].dateFormat,region:'',postal:''}))}}>{Object.entries(countries).map(([code,value])=><option value={code} key={code}>{value.name}</option>)}</select></label><label>Business type<select value={draft.category} onChange={e=>patch('category',e.target.value)}><option value="">Select a category</option>{categories.map(category=><option key={category}>{category}</option>)}</select></label>{draft.category==='Other'&&<label>Describe your business type<input value={draft.categoryOther} onChange={e=>patch('categoryOther',e.target.value)} placeholder="Your category"/></label>}<label>Business phone <span className="optional-label">Optional</span><div className="phone-input"><span>{country.phone}</span><input value={draft.phone} onChange={e=>patch('phone',e.target.value)} placeholder={draft.country==='NG'?'08031234567':draft.country==='US'?'(555) 555-0123':'07123 456789'}/></div>{draft.phone&&<small className={normalizedPhone?'field-success':'field-error'}>{normalizedPhone?`Saved as ${normalizedPhone}`:'Check the number format'}</small>}</label><label>Business email <span className="optional-label">Optional</span><input type="email" value={draft.email} onChange={e=>patch('email',e.target.value)} placeholder="hello@yourbusiness.com"/></label><label className="full-field">Short description <span className="optional-label">Optional</span><textarea rows={3} value={draft.description} onChange={e=>patch('description',e.target.value)} placeholder="What do you help customers with?"/></label><label className="full-field">How do you serve customers?<select value={draft.serviceModel} onChange={e=>patch('serviceModel',e.target.value)}><option value="travel">I travel to customers</option><option value="visit">Customers visit my business</option><option value="both">Both</option></select></label></div>}
    {step===1&&<div className="form-grid"><label className="full-field">{draft.country==='US'?'Street address': 'Address line 1'}<input value={draft.address1} onChange={e=>patch('address1',e.target.value)} placeholder="Street and building"/></label><label className="full-field">{draft.country==='US'?'Apartment / suite':'Address line 2'} <span className="optional-label">Optional</span><input value={draft.address2} onChange={e=>patch('address2',e.target.value)} placeholder="Apartment, suite or floor"/></label>{draft.country==='NG'&&<label>Area<input value={draft.postal} onChange={e=>patch('postal',e.target.value)} placeholder="Area"/></label>}<label>City / Town<input value={draft.city} onChange={e=>patch('city',e.target.value)} placeholder="City"/></label><label>{draft.country==='GB'?'County': 'State'}{draft.country==='GB'?<input value={draft.region} onChange={e=>patch('region',e.target.value)} placeholder="County"/>:<select value={draft.region} onChange={e=>patch('region',e.target.value)}><option value="">Select state</option>{(draft.country==='NG'?nigeriaStates:usStates).map(region=><option key={region}>{region}</option>)}</select>}</label>{draft.country==='NG'&&<label>LGA <span className="optional-label">Optional</span><input value={draft.lga} onChange={e=>patch('lga',e.target.value)} placeholder="Local government area"/></label>}{draft.country!=='NG'&&<label>{country.postalLabel}<input value={draft.postal} onChange={e=>patch('postal',e.target.value)} placeholder={draft.country==='GB'?'SW1A 1AA':'10001'}/></label>}<label className="full-field">Service areas <span className="optional-label">Optional for mobile services</span><input value={draft.serviceAreas} onChange={e=>patch('serviceAreas',e.target.value)} disabled={draft.serviceModel==='visit'} placeholder="e.g. South London, Croydon"/><small className="field-hint">Separate locations with commas. You can change these later.</small></label></div>}
    {step===2&&<div className="form-grid preferences-grid"><label>Business country<input value={country.name} disabled/></label><label>Currency<select value={draft.currency} onChange={e=>patch('currency',e.target.value)}>{Object.entries(countries).map(([code,value])=><option key={code} value={value.currency}>{value.symbol} {value.currency}</option>)}</select></label><label>Business time zone<input value={draft.timezone} onChange={e=>patch('timezone',e.target.value)} placeholder="e.g. America/New_York"/></label><label>Date format<select value={draft.dateFormat} onChange={e=>patch('dateFormat',e.target.value)}><option>DD/MM/YYYY</option><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option></select></label><div className="info-callout full-field"><Globe2 size={18}/><span>We suggested {country.currency}, {country.timezone||'a time zone you select'}, and {country.dateFormat} for {country.name}. You can edit each setting.</span></div></div>}
    {step===3&&<div className="service-editor">{draft.services.map((service,index)=><div className="service-draft" key={index}><div className="service-draft-head"><b>Service {index+1}</b>{draft.services.length>1&&<button className="remove-service" onClick={()=>patch('services',draft.services.filter((_,i)=>i!==index))}>Remove</button>}</div><div className="form-grid"><label>Service name<input value={service.name} onChange={e=>patch('services',draft.services.map((item,i)=>i===index?{...item,name:e.target.value}:item))} placeholder="e.g. Electrical repair"/></label><label>Price type<select value={service.price_type} onChange={e=>patch('services',draft.services.map((item,i)=>i===index?{...item,price_type:e.target.value as ServiceDraft['price_type']}:item))}><option value="fixed">Fixed price</option><option value="from">Starting from</option><option value="quote">Quote required</option></select></label>{service.price_type!=='quote'&&<label>{service.price_type==='from'?'Starting price':'Price'} ({country.currency})<input inputMode="decimal" value={service.price} onChange={e=>patch('services',draft.services.map((item,i)=>i===index?{...item,price:e.target.value}:item))} placeholder="0.00"/></label>}<label>Estimated duration (minutes)<input type="number" min="5" step="5" value={service.duration} onChange={e=>patch('services',draft.services.map((item,i)=>i===index?{...item,duration:e.target.value}:item))}/></label><label className="full-field">Description <span className="optional-label">Optional</span><textarea rows={2} value={service.description} onChange={e=>patch('services',draft.services.map((item,i)=>i===index?{...item,description:e.target.value}:item))} placeholder="What’s included?"/></label></div></div>)}<button className="button button-outline add-service" onClick={()=>patch('services',[...draft.services,newService()])}><CirclePlus size={16}/> Add another service</button></div>}
    {step===4&&<div className="hours-editor"><div className="weekday-select">{days.map(day=><button type="button" key={day} className={draft.days.includes(day)?'selected':''} onClick={()=>patch('days',draft.days.includes(day)?draft.days.filter(value=>value!==day):[...draft.days,day])}>{draft.days.includes(day)&&<Check size={13}/>} {day.slice(0,3)}</button>)}</div><div className="form-grid"><label>Opening time<input type="time" value={draft.open} onChange={e=>patch('open',e.target.value)}/></label><label>Closing time<input type="time" value={draft.close} onChange={e=>patch('close',e.target.value)}/></label><label>Break starts <span className="optional-label">Optional</span><input type="time" value={draft.breakStart} onChange={e=>patch('breakStart',e.target.value)}/></label><label>Break ends <span className="optional-label">Optional</span><input type="time" value={draft.breakEnd} onChange={e=>patch('breakEnd',e.target.value)}/></label><label>Buffer between jobs (minutes)<input type="number" min="0" step="5" value={draft.buffer} onChange={e=>patch('buffer',e.target.value)}/></label></div><div className="hours-note"><Clock3 size={17}/> Customers can request a preferred time. You’ll confirm each booking request.</div></div>}
    {step===5&&<div className="publish-step"><div className="booking-preview-card"><span className="preview-spark">✦</span><span className="eyebrow">YOUR PUBLIC BOOKING PAGE</span><h3>{draft.name||'Your business name'}</h3><p>{draft.description||'Customers can learn about your services and request a booking.'}</p><div className="preview-service-row">{draft.services.slice(0,2).map((item,index)=><span key={index}>{item.name||`Service ${index+1}`} <b>{item.price_type==='quote'?'Quote required':`${country.symbol}${item.price||'—'}`}</b></span>)}</div><div className="booking-url-preview">{siteUrl}/b/{slug||draft.name.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'')||'your-business'}</div></div><label className="publish-toggle"><input type="checkbox" checked={draft.publish} onChange={e=>patch('publish',e.target.checked)}/><span className="toggle-track"/><span><b>Publish my booking page</b><small>Customers can find your business and submit booking requests.</small></span></label><div className="info-callout"><Globe2 size={18}/><span>You can publish or unpublish this page later from your business settings.</span></div></div>}
    {error&&<div className="alert alert-error" role="alert">{error}</div>}{autosave==='error'&&<div className="alert alert-error">Couldn’t save your latest changes. Check your connection and try again.</div>}<div className="onboarding-actions">{step>0?<button className="button button-outline" onClick={()=>setStep(value=>value-1)}><ArrowLeft size={16}/> Back</button>:<button className="button button-outline" onClick={()=>void exitSetup()} disabled={saving}>Do this later</button>}{step<5?<button className="button button-primary" onClick={next} disabled={saving}>{saving?'Saving…':'Continue'} <ArrowRight size={16}/></button>:<button className="button button-primary" onClick={finish} disabled={saving}>{saving?'Finishing setup…':'Finish setup'} <Check size={16}/></button>}</div>
    </section><p className="onboarding-footnote">Step {step+1} of {titles.length} · Your setup details are private to your business.</p></main></div>
}

import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { isValidPhoneNumber, parsePhoneNumber } from 'npm:libphonenumber-js@1.11.20/max'
import { z } from 'npm:zod@3.24.1'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const schema = z.object({
  business_id: z.string().uuid(), service_id: z.string().uuid(), idempotency_key: z.string().uuid(),
  customer_name: z.string().trim().min(2).max(120), customer_email: z.string().trim().email().max(254),
  customer_phone: z.string().min(7).max(20), customer_country: z.enum(['GB','US','NG']),
  preferred_at: z.string().datetime(), service_address: z.string().max(500).optional().default(''), notes: z.string().max(3000).optional().default(''),
})
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
const sha256 = async (value: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(byte=>byte.toString(16).padStart(2,'0')).join('')
const clean = (value: string) => value.replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]||character))

Deno.serve(async (request) => {
  if(request.method==='OPTIONS') return new Response('ok',{headers:corsHeaders})
  if(request.method!=='POST') return json(405,{error:'Method not allowed.'})
  const supabaseUrl=Deno.env.get('SUPABASE_URL')
  const serviceRoleKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if(!supabaseUrl||!serviceRoleKey) return json(500,{error:'Booking service is not configured.'})
  const client=createClient(supabaseUrl,serviceRoleKey,{auth:{persistSession:false,autoRefreshToken:false}})
  let uploadedPaths:string[]=[]
  let createdBookingId:string|undefined
  try{
    const form=await request.formData()
    const parsed=schema.safeParse(Object.fromEntries(['business_id','service_id','idempotency_key','customer_name','customer_email','customer_phone','customer_country','preferred_at','service_address','notes'].map(key=>[key,form.get(key)||''])))
    if(!parsed.success) return json(400,{error:parsed.error.issues[0]?.message||'Check the booking details and try again.'})
    const data=parsed.data
    let phone
    try{if(!isValidPhoneNumber(data.customer_phone)) return json(400,{error:'Enter a valid international phone number.'});phone=parsePhoneNumber(data.customer_phone).number}catch{return json(400,{error:'Enter a valid international phone number.'})}
    const preferred=new Date(data.preferred_at)
    if(Number.isNaN(preferred.getTime())||preferred.getTime()<Date.now()+60*60*1000||preferred.getTime()>Date.now()+366*24*60*60*1000) return json(400,{error:'Choose a date at least one hour from now and within the next year.'})
    const {data:business,error:businessError}=await client.from('businesses').select('id,name,slug,owner_id,country_code,service_model,email,is_published,is_suspended').eq('id',data.business_id).maybeSingle()
    if(businessError||!business||!business.is_published||business.is_suspended) return json(404,{error:'This business is not accepting online booking requests.'})
    const {data:service,error:serviceError}=await client.from('services').select('id,name,duration_minutes,is_active').eq('id',data.service_id).eq('business_id',business.id).maybeSingle()
    if(serviceError||!service?.is_active) return json(400,{error:'Choose an available service.'})
    if(business.service_model!=='visit'&&!data.service_address.trim()) return json(400,{error:'Add the address where service is needed.'})
    const {data:settings,error:settingsError}=await client.from('business_settings').select('timezone,booking_notice_hours,booking_horizon_days').eq('business_id',business.id).single()
    if(settingsError||!settings) throw settingsError||new Error('Business settings are missing.')
    const now=Date.now()
    if(preferred.getTime()<now+(settings.booking_notice_hours||0)*60*60*1000||preferred.getTime()>now+(settings.booking_horizon_days||90)*24*60*60*1000) return json(400,{error:'Choose a date within this business’s booking window.'})
    const localParts=new Intl.DateTimeFormat('en-US',{timeZone:settings.timezone,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(preferred)
    const part=(key:string)=>localParts.find(item=>item.type===key)?.value||''
    const weekdays:Record<string,number>={Mon:0,Tue:1,Wed:2,Thu:3,Fri:4,Sat:5,Sun:6}
    const requestedDay=weekdays[part('weekday')]
    const requestedMinute=Number(part('hour'))*60+Number(part('minute'))
    const {data:hours}=await client.from('business_hours').select('is_open,open_time,close_time,break_start,break_end').eq('business_id',business.id).eq('day_of_week',requestedDay).maybeSingle()
    const minuteOf=(value:string|null)=>value?Number(value.slice(0,2))*60+Number(value.slice(3,5)):null
    if(!hours?.is_open||requestedMinute<minuteOf(hours.open_time)!||requestedMinute+service.duration_minutes>minuteOf(hours.close_time)!) return json(400,{error:'Choose a preferred time within the business’s working hours.'})
    const breakStart=minuteOf(hours.break_start),breakEnd=minuteOf(hours.break_end)
    if(breakStart!==null&&breakEnd!==null&&requestedMinute<breakEnd&&requestedMinute+service.duration_minutes>breakStart) return json(400,{error:'That preferred time overlaps the business’s break. Please choose another time.'})
    const {data:blocked}=await client.from('blocked_dates').select('id').eq('business_id',business.id).lt('starts_at',new Date(preferred.getTime()+service.duration_minutes*60000).toISOString()).gt('ends_at',preferred.toISOString()).limit(1)
    if(blocked?.length) return json(400,{error:'The business is unavailable at that time. Please choose another date.'})
    const photos=[...form.entries()].filter(([key,value])=>key.startsWith('photo_')&&value instanceof File).map(([,value])=>value as File)
    if(photos.length>5) return json(400,{error:'Choose up to 5 photos.'})
    if(photos.some(file=>file.size>5*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))) return json(400,{error:'Photos must be JPG, PNG or WebP images under 5 MB.'})
    const existing=await client.from('bookings').select('id,reference,acknowledgement_sent').eq('business_id',business.id).eq('idempotency_key',data.idempotency_key).maybeSingle()
    const statusToken=await sha256(`${data.idempotency_key}:${serviceRoleKey}:workpilot-status`)
    if(existing.data){
      let emailSent=existing.data.acknowledgement_sent
      if(!emailSent) emailSent=await sendAcknowledgement(client,business,service,existing.data.reference,data.customer_name,data.customer_email,statusToken)
      if(emailSent&&!existing.data.acknowledgement_sent) await client.from('bookings').update({acknowledgement_sent:true}).eq('id',existing.data.id)
      return json(200,{reference:existing.data.reference,status_token:statusToken,email_sent:emailSent})
    }
    const forwarded=request.headers.get('cf-connecting-ip')||request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||'unknown'
    const rateKey=await sha256(`${business.id}:${forwarded}`)
    const {data:allowed,error:rateError}=await client.rpc('check_booking_rate_limit',{p_key:rateKey})
    if(rateError) throw rateError
    if(!allowed) return json(429,{error:'Too many booking attempts. Please try again in about 15 minutes.'})

    const {data:customer,error:customerError}=await client.from('customers').upsert({business_id:business.id,name:data.customer_name.trim(),email:data.customer_email.trim().toLowerCase(),phone,country_code:data.customer_country},{onConflict:'business_id,email'}).select('id').single()
    if(customerError) throw customerError
    const bookingId=crypto.randomUUID()
    for(let index=0;index<photos.length;index++){
      const file=photos[index];const safeName=file.name.replace(/[^A-Za-z0-9._-]/g,'_').slice(-90)||`photo-${index}`
      const path=`${business.id}/${bookingId}/${crypto.randomUUID()}-${safeName}`
      const {error:uploadError}=await client.storage.from('booking-photos').upload(path,file,{contentType:file.type,upsert:false})
      if(uploadError) throw uploadError
      uploadedPaths.push(path)
    }
    const reference=`WP-${crypto.randomUUID().replaceAll('-','').slice(0,8).toUpperCase()}`
    const {error:insertError}=await client.from('bookings').insert({id:bookingId,business_id:business.id,customer_id:customer.id,service_id:service.id,reference,idempotency_key:data.idempotency_key,status_token_hash:await sha256(statusToken),customer_name:data.customer_name.trim(),customer_email:data.customer_email.trim().toLowerCase(),customer_phone:phone,customer_country:data.customer_country,service_name:service.name,service_address:data.service_address.trim()||null,notes:data.notes.trim()||null,preferred_at:preferred.toISOString()})
    if(insertError) throw insertError
    createdBookingId=bookingId
    if(uploadedPaths.length){const {error:photoError}=await client.from('booking_photos').insert(uploadedPaths.map((path,index)=>({business_id:business.id,booking_id:bookingId,storage_path:path,mime_type:photos[index].type,file_size:photos[index].size})));if(photoError)throw photoError}
    const emailSent=await sendAcknowledgement(client,business,service,reference,data.customer_name,data.customer_email,statusToken)
    if(emailSent) await client.from('bookings').update({acknowledgement_sent:true}).eq('id',bookingId)
    try{await sendProviderEmail(client,business,service,reference,data.customer_name,data.customer_email,preferred,settings.timezone)}catch(error){console.error('Provider email failed',error)}
    try{await sendProviderPush(client,business.id,bookingId,reference,data.customer_name,service.name,preferred)}catch(error){console.error('Provider push failed',error)}
    return json(201,{reference,status_token:statusToken,email_sent:emailSent})
  }catch(error){
    if(createdBookingId){await client.from('notifications').delete().eq('entity_id',createdBookingId);await client.from('audit_logs').delete().eq('entity_id',createdBookingId);await client.from('bookings').delete().eq('id',createdBookingId)}
    if(uploadedPaths.length){await client.storage.from('booking-photos').remove(uploadedPaths)}
    console.error('submit-booking failed',error)
    return json(500,{error:'We could not send your booking request. Please try again.'})
  }
})

async function sendAcknowledgement(client:any,business:any,service:any,reference:string,customerName:string,customerEmail:string,statusToken:string){
  const apiKey=Deno.env.get('RESEND_API_KEY');const from=Deno.env.get('EMAIL_FROM');const appUrl=Deno.env.get('PUBLIC_APP_URL')||'https://workpilot.app'
  if(!apiKey||!from)return false
  const safeName=clean(customerName);const statusUrl=`${appUrl.replace(/\/$/,'')}/booking/${statusToken}`
  try{const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({from,to:[customerEmail],subject:`Booking request received · ${business.name}`,html:`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17213a"><h1 style="font-size:22px">Your request is with ${clean(business.name)}</h1><p>Hi ${safeName}, we received your request for <b>${clean(service.name)}</b>.</p><p>Reference: <b>${reference}</b></p><p>The business will confirm the appointment with you. You can check the request status using the secure link below.</p><p><a href="${statusUrl}" style="display:inline-block;background:#3867f4;color:#fff;padding:12px 16px;border-radius:7px;text-decoration:none">View booking status</a></p></div>`})});if(!response.ok){console.error('Customer acknowledgement email failed',await response.text());return false}return true}catch(error){console.error('Customer acknowledgement email failed',error);return false}
}
async function sendProviderEmail(client:any,business:any,service:any,reference:string,customerName:string,customerEmail:string,preferred:Date,timezone:string){
  const apiKey=Deno.env.get('RESEND_API_KEY');const from=Deno.env.get('EMAIL_FROM');if(!apiKey||!from)return
  let recipient=business.email as string|null
  if(!recipient){const {data}=await client.auth.admin.getUserById(business.owner_id);recipient=data.user?.email||null}
  if(!recipient)return
  const appUrl=Deno.env.get('PUBLIC_APP_URL')||'https://workpilot.app'
  const preferredLocal=new Intl.DateTimeFormat(undefined,{dateStyle:'full',timeStyle:'short',timeZone:timezone}).format(preferred)
  try{const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({from,to:[recipient],subject:`New booking request · ${business.name}`,html:`<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17213a"><h1 style="font-size:22px">New booking request</h1><p>${clean(business.name)} received a new booking request.</p><p><b>Customer:</b> ${clean(customerName)}<br><b>Service:</b> ${clean(service.name)}<br><b>Preferred date:</b> ${clean(preferredLocal)}<br><b>Email:</b> ${clean(customerEmail)}<br><b>Reference:</b> ${reference}</p><p><a href="${appUrl.replace(/\/$/,'')}/app/bookings">Open WorkPilot bookings</a></p></div>`})});if(!response.ok)console.error('Provider notification email failed',await response.text())}catch(error){console.error('Provider notification email failed',error)}
}
async function sendProviderPush(client:any,businessId:string,bookingId:string,reference:string,customerName:string,serviceName:string,preferred:Date){
  const {data:members}=await client.from('business_members').select('user_id').eq('business_id',businessId).eq('invite_status','active').in('role',['owner','manager'])
  const userIds=(members||[]).map((row:any)=>row.user_id);if(!userIds.length)return
  const {data:tokens}=await client.from('device_tokens').select('expo_push_token,user_id').in('user_id',userIds).eq('notifications_enabled',true).or(`business_id.eq.${businessId},business_id.is.null`)
  const {data:prefs}=await client.from('notification_preferences').select('user_id,push_enabled,booking_updates').in('user_id',userIds).eq('business_id',businessId)
  const preferenceMap=new Map((prefs||[]).map((row:any)=>[row.user_id,row]))
  const messages=(tokens||[]).filter((row:any)=>{const preference=preferenceMap.get(row.user_id) as any;return !preference||(preference.push_enabled&&preference.booking_updates)}).map((row:any)=>({to:row.expo_push_token,sound:'default',title:'New booking request',body:`${customerName} · ${serviceName} · ${new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(preferred)}`,data:{type:'booking.created',bookingId,reference,url:`workpilot://booking/${bookingId}`}}))
  if(!messages.length)return
  try{const response=await fetch('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(messages)});if(!response.ok)console.error('Expo push delivery failed',await response.text())}catch(error){console.error('Expo push delivery failed',error)}
}

import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import { isValidPhoneNumber, parsePhoneNumber } from 'npm:libphonenumber-js@1.11.20/max'
import { z } from 'npm:zod@4.6.7'
import { preflight, readBoundedJson, respond } from '../_shared/http.ts'

const countries=['GB','US','NG'] as const
const statesNG=['Abia','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno','Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','FCT','Gombe','Imo','Jigawa','Kaduna','Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun','Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara']
const statesUS=['Alabama','Alaska','Arizona','Arkansas','California','Colorado','Connecticut','Delaware','Florida','Georgia','Hawaii','Idaho','Illinois','Indiana','Iowa','Kansas','Kentucky','Louisiana','Maine','Maryland','Massachusetts','Michigan','Minnesota','Mississippi','Missouri','Montana','Nebraska','Nevada','New Hampshire','New Jersey','New Mexico','New York','North Carolina','North Dakota','Ohio','Oklahoma','Oregon','Pennsylvania','Rhode Island','South Carolina','South Dakota','Tennessee','Texas','Utah','Vermont','Virginia','Washington','West Virginia','Wisconsin','Wyoming','District of Columbia']
const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/
const serviceSchema=z.object({name:z.string().trim().min(2).max(120),description:z.string().nullable(),price_type:z.enum(['fixed','from','quote']),price_minor:z.number().int().nonnegative().max(9_000_000_000_000).nullable(),duration_minutes:z.number().int().min(5).max(1440)}).superRefine((service,ctx)=>{if(service.price_type==='quote'&&service.price_minor!==null)ctx.addIssue({code:'custom',message:'Quote services should not have a fixed price.',path:['price_minor']});if(service.price_type!=='quote'&&service.price_minor===null)ctx.addIssue({code:'custom',message:'Enter a price for this service.',path:['price_minor']})})
const hourSchema=z.object({day_of_week:z.number().int().min(0).max(6),is_open:z.boolean(),open_time:z.string().regex(time),close_time:z.string().regex(time),break_start:z.string().nullable(),break_end:z.string().nullable(),buffer_minutes:z.number().int().min(0).max(240)}).superRefine((day,ctx)=>{if(day.is_open&&day.open_time>=day.close_time)ctx.addIssue({code:'custom',message:'Closing time must be later than opening time.',path:['close_time']});if(Boolean(day.break_start)!==Boolean(day.break_end))ctx.addIssue({code:'custom',message:'Set both break times.',path:['break_start']});if(day.break_start&&day.break_end&&(day.break_start>=day.break_end||day.break_start<day.open_time||day.break_end>day.close_time))ctx.addIssue({code:'custom',message:'The break must fall within working hours.',path:['break_start']})})
const payloadSchema=z.object({
  business:z.object({name:z.string().trim().min(2).max(120),category:z.string().trim().min(2).max(100),description:z.string().max(2000),email:z.string().email().nullable(),phone:z.string().nullable(),country_code:z.enum(countries),service_model:z.enum(['travel','visit','both'])}),
  settings:z.object({currency:z.enum(['GBP','USD','NGN']),timezone:z.string().min(3).max(80),date_format:z.enum(['DD/MM/YYYY','MM/DD/YYYY','YYYY-MM-DD'])}),
  address:z.object({line1:z.string().trim().min(2).max(160),line2:z.string().nullable(),area:z.string().nullable(),city:z.string().trim().min(2).max(100),region:z.string().trim().min(2).max(100),postal_code:z.string().nullable(),lga:z.string().nullable(),service_areas:z.array(z.string().trim().min(1).max(100)).max(50)}),
  services:z.array(serviceSchema).min(1).max(30),hours:z.array(hourSchema).length(7),publish:z.boolean(),
}).superRefine((payload,ctx)=>{
  const days=new Set(payload.hours.map(day=>day.day_of_week));if(days.size!==7)ctx.addIssue({code:'custom',message:'Working hours must include every day of the week.',path:['hours']})
  const {country_code}=payload.business;const {region,postal_code,area}=payload.address
  if(country_code==='GB'&&(!postal_code||!/^([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})$/i.test(postal_code.trim())))ctx.addIssue({code:'custom',message:'Enter a valid UK postcode.',path:['address','postal_code']})
  if(country_code==='US'&&(!postal_code||!/^\d{5}(-\d{4})?$/.test(postal_code.trim())))ctx.addIssue({code:'custom',message:'Enter a valid US ZIP code.',path:['address','postal_code']})
  if(country_code==='US'&&!statesUS.includes(region))ctx.addIssue({code:'custom',message:'Choose a valid US state.',path:['address','region']})
  if(country_code==='NG'&&!statesNG.includes(region))ctx.addIssue({code:'custom',message:'Choose a Nigerian state or the FCT.',path:['address','region']})
  if(country_code==='NG'&&!area?.trim())ctx.addIssue({code:'custom',message:'Enter the business area.',path:['address','area']})
})

Deno.serve(async request=>{
  if(request.method==='OPTIONS')return preflight(request)
  if(request.method!=='POST')return respond(request,405,{error:'Method not allowed.'})
  const url=Deno.env.get('SUPABASE_URL');const anonKey=Deno.env.get('SUPABASE_ANON_KEY');const authorization=request.headers.get('authorization')
  if(!url||!anonKey||!authorization?.startsWith('Bearer '))return respond(request,401,{error:'Sign in to finish business setup.'})
  const accessToken=authorization.slice('Bearer '.length)
  const userClient=createClient(url,anonKey,{global:{headers:{Authorization:authorization}},auth:{persistSession:false,autoRefreshToken:false}})
  try{
    const {data:userData,error:userError}=await userClient.auth.getUser(accessToken)
    if(userError||!userData.user)return respond(request,401,{error:'Your session has expired. Log in and try again.'})
    let body: unknown
    try { body=await readBoundedJson(request,128*1024) } catch(error) {
      return respond(request,error instanceof RangeError?413:400,{error:error instanceof RangeError?'The business setup request is too large.':'Send valid business setup details.'})
    }
    const payloadValue=typeof body==='object'&&body!==null&&'payload' in body?body.payload:undefined
    const parsed=payloadSchema.safeParse(payloadValue)
    if(!parsed.success)return respond(request,400,{error:parsed.error.issues[0]?.message||'Check the business setup details.'})
    const payload=parsed.data
    try{new Intl.DateTimeFormat('en-US',{timeZone:payload.settings.timezone})}catch{return respond(request,400,{error:'Enter a valid IANA time zone, such as America/New_York.'})}
    if(payload.business.phone){if(!isValidPhoneNumber(payload.business.phone))return respond(request,400,{error:'Enter a valid business phone number.'});const parsedPhone=parsePhoneNumber(payload.business.phone);if(parsedPhone.country!==payload.business.country_code)return respond(request,400,{error:'The business phone number should match the selected country.'});payload.business.phone=parsedPhone.number}
    const {data,error}=await userClient.rpc('finalize_onboarding',{payload})
    if(error){
      const status=error.code==='42501'?403:error.code==='23505'?409:error.code==='23514'||error.code==='22P02'||error.code==='23503'?400:500
      const message=error.code==='42501'?'Your account cannot finish business setup right now.':error.code==='23505'?'That booking address is already in use. Choose a different business name.':error.code==='23514'||error.code==='22P02'||error.code==='23503'?'Some setup details could not be accepted. Review the form and try again.':'Business setup could not be saved. Please try again.'
      return respond(request,status,{error:message})
    }
    return respond(request,200,data)
  }catch(error){console.error('finalize-onboarding failed',error instanceof Error?error.name:'unknown error');return respond(request,500,{error:'Business setup could not be saved. Please try again.'})}
})

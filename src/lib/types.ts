import type { CountryCode } from './countries'

export type BookingStatus = 'pending' | 'accepted' | 'declined' | 'completed' | 'cancelled'
export type Business = { id: string; name: string; slug: string; country_code: CountryCode; category: string; description: string | null; phone: string | null; email: string | null; service_model?: 'travel'|'visit'|'both'; address_line1?: string; address_line2?: string | null; area?: string | null; city?: string; region?: string; postal_code?: string | null; lga?: string | null; service_areas?: string[]; currency?: string; timezone?: string; date_format?: string; status?: string }
export type Service = { id: string; business_id?: string; name: string; description: string | null; price_type: 'fixed' | 'from' | 'quote'; price_minor: number | null; duration_minutes: number; is_active?: boolean }
export type Booking = { id: string; reference: string; business_id: string; customer_name: string; customer_email: string; customer_phone: string; customer_country: CountryCode; service_name: string; preferred_at: string; status: BookingStatus; notes: string | null; created_at: string }

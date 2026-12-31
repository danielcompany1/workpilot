export const countries = {
  GB: { name: 'United Kingdom', currency: 'GBP', symbol: '£', phone: '+44', timezone: 'Europe/London', dateFormat: 'DD/MM/YYYY', regionLabel: 'County', postalLabel: 'Postcode' },
  US: { name: 'United States', currency: 'USD', symbol: '$', phone: '+1', timezone: '', dateFormat: 'MM/DD/YYYY', regionLabel: 'State', postalLabel: 'ZIP code' },
  NG: { name: 'Nigeria', currency: 'NGN', symbol: '₦', phone: '+234', timezone: 'Africa/Lagos', dateFormat: 'DD/MM/YYYY', regionLabel: 'State', postalLabel: 'Area' },
} as const

export type CountryCode = keyof typeof countries

/** A sensible first choice from the device's time zone. People can change it. */
export function guessCountry(): CountryCode {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  return zone === 'Europe/London' || zone === 'Europe/Belfast' ? 'GB' : zone.startsWith('America/') || zone === 'Pacific/Honolulu' ? 'US' : 'NG'
}

export const nigeriaStates = [
  'Abia','Adamawa','Akwa Ibom','Anambra','Bauchi','Bayelsa','Benue','Borno','Cross River','Delta','Ebonyi','Edo','Ekiti','Enugu','FCT','Gombe','Imo','Jigawa','Kaduna','Kano','Katsina','Kebbi','Kogi','Kwara','Lagos','Nasarawa','Niger','Ogun','Ondo','Osun','Oyo','Plateau','Rivers','Sokoto','Taraba','Yobe','Zamfara',
]
export const usStates = ['Alabama','Alaska','Arizona','Arkansas','California','Colorado','Connecticut','Delaware','Florida','Georgia','Hawaii','Idaho','Illinois','Indiana','Iowa','Kansas','Kentucky','Louisiana','Maine','Maryland','Massachusetts','Michigan','Minnesota','Mississippi','Missouri','Montana','Nebraska','Nevada','New Hampshire','New Jersey','New Mexico','New York','North Carolina','North Dakota','Ohio','Oklahoma','Oregon','Pennsylvania','Rhode Island','South Carolina','South Dakota','Tennessee','Texas','Utah','Vermont','Virginia','Washington','West Virginia','Wisconsin','Wyoming','District of Columbia']

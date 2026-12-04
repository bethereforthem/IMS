// ---------------------------------------------------------------------------
// ISO 3166-1 countries, for the INTERPOL intake form.
//
// `suspects.nationality` is CHAR(3), so the alpha-3 code is the stored value and
// the name is only ever a label. Passports carry the alpha-3 in the MRZ, which is
// what makes this the right key: an officer transcribing from the document reads
// "UGA" off the page and does not have to decide between "Uganda" and
// "Republic of Uganda".
//
// A few MRZ-only codes that are not countries appear at the end, because they DO
// turn up in the nationality field of a real travel document and a form that
// cannot accept them forces the officer to enter something false.
// ---------------------------------------------------------------------------

export interface Country {
  /** ISO 3166-1 alpha-3 — the value stored, and what the passport MRZ carries. */
  code: string
  name: string
}

export const COUNTRIES: readonly Country[] = [
  { code: 'AFG', name: 'Afghanistan' }, { code: 'ALB', name: 'Albania' },
  { code: 'DZA', name: 'Algeria' }, { code: 'AND', name: 'Andorra' },
  { code: 'AGO', name: 'Angola' }, { code: 'ATG', name: 'Antigua and Barbuda' },
  { code: 'ARG', name: 'Argentina' }, { code: 'ARM', name: 'Armenia' },
  { code: 'AUS', name: 'Australia' }, { code: 'AUT', name: 'Austria' },
  { code: 'AZE', name: 'Azerbaijan' }, { code: 'BHS', name: 'Bahamas' },
  { code: 'BHR', name: 'Bahrain' }, { code: 'BGD', name: 'Bangladesh' },
  { code: 'BRB', name: 'Barbados' }, { code: 'BLR', name: 'Belarus' },
  { code: 'BEL', name: 'Belgium' }, { code: 'BLZ', name: 'Belize' },
  { code: 'BEN', name: 'Benin' }, { code: 'BTN', name: 'Bhutan' },
  { code: 'BOL', name: 'Bolivia' }, { code: 'BIH', name: 'Bosnia and Herzegovina' },
  { code: 'BWA', name: 'Botswana' }, { code: 'BRA', name: 'Brazil' },
  { code: 'BRN', name: 'Brunei' }, { code: 'BGR', name: 'Bulgaria' },
  { code: 'BFA', name: 'Burkina Faso' }, { code: 'BDI', name: 'Burundi' },
  { code: 'CPV', name: 'Cabo Verde' }, { code: 'KHM', name: 'Cambodia' },
  { code: 'CMR', name: 'Cameroon' }, { code: 'CAN', name: 'Canada' },
  { code: 'CAF', name: 'Central African Republic' }, { code: 'TCD', name: 'Chad' },
  { code: 'CHL', name: 'Chile' }, { code: 'CHN', name: 'China' },
  { code: 'COL', name: 'Colombia' }, { code: 'COM', name: 'Comoros' },
  { code: 'COG', name: 'Congo (Republic)' },
  { code: 'COD', name: 'Congo (Democratic Republic)' },
  { code: 'CRI', name: 'Costa Rica' }, { code: 'CIV', name: "Côte d'Ivoire" },
  { code: 'HRV', name: 'Croatia' }, { code: 'CUB', name: 'Cuba' },
  { code: 'CYP', name: 'Cyprus' }, { code: 'CZE', name: 'Czechia' },
  { code: 'DNK', name: 'Denmark' }, { code: 'DJI', name: 'Djibouti' },
  { code: 'DMA', name: 'Dominica' }, { code: 'DOM', name: 'Dominican Republic' },
  { code: 'ECU', name: 'Ecuador' }, { code: 'EGY', name: 'Egypt' },
  { code: 'SLV', name: 'El Salvador' }, { code: 'GNQ', name: 'Equatorial Guinea' },
  { code: 'ERI', name: 'Eritrea' }, { code: 'EST', name: 'Estonia' },
  { code: 'SWZ', name: 'Eswatini' }, { code: 'ETH', name: 'Ethiopia' },
  { code: 'FJI', name: 'Fiji' }, { code: 'FIN', name: 'Finland' },
  { code: 'FRA', name: 'France' }, { code: 'GAB', name: 'Gabon' },
  { code: 'GMB', name: 'Gambia' }, { code: 'GEO', name: 'Georgia' },
  { code: 'DEU', name: 'Germany' }, { code: 'GHA', name: 'Ghana' },
  { code: 'GRC', name: 'Greece' }, { code: 'GRD', name: 'Grenada' },
  { code: 'GTM', name: 'Guatemala' }, { code: 'GIN', name: 'Guinea' },
  { code: 'GNB', name: 'Guinea-Bissau' }, { code: 'GUY', name: 'Guyana' },
  { code: 'HTI', name: 'Haiti' }, { code: 'HND', name: 'Honduras' },
  { code: 'HUN', name: 'Hungary' }, { code: 'ISL', name: 'Iceland' },
  { code: 'IND', name: 'India' }, { code: 'IDN', name: 'Indonesia' },
  { code: 'IRN', name: 'Iran' }, { code: 'IRQ', name: 'Iraq' },
  { code: 'IRL', name: 'Ireland' }, { code: 'ISR', name: 'Israel' },
  { code: 'ITA', name: 'Italy' }, { code: 'JAM', name: 'Jamaica' },
  { code: 'JPN', name: 'Japan' }, { code: 'JOR', name: 'Jordan' },
  { code: 'KAZ', name: 'Kazakhstan' }, { code: 'KEN', name: 'Kenya' },
  { code: 'KIR', name: 'Kiribati' }, { code: 'KWT', name: 'Kuwait' },
  { code: 'KGZ', name: 'Kyrgyzstan' }, { code: 'LAO', name: 'Laos' },
  { code: 'LVA', name: 'Latvia' }, { code: 'LBN', name: 'Lebanon' },
  { code: 'LSO', name: 'Lesotho' }, { code: 'LBR', name: 'Liberia' },
  { code: 'LBY', name: 'Libya' }, { code: 'LIE', name: 'Liechtenstein' },
  { code: 'LTU', name: 'Lithuania' }, { code: 'LUX', name: 'Luxembourg' },
  { code: 'MDG', name: 'Madagascar' }, { code: 'MWI', name: 'Malawi' },
  { code: 'MYS', name: 'Malaysia' }, { code: 'MDV', name: 'Maldives' },
  { code: 'MLI', name: 'Mali' }, { code: 'MLT', name: 'Malta' },
  { code: 'MHL', name: 'Marshall Islands' }, { code: 'MRT', name: 'Mauritania' },
  { code: 'MUS', name: 'Mauritius' }, { code: 'MEX', name: 'Mexico' },
  { code: 'FSM', name: 'Micronesia' }, { code: 'MDA', name: 'Moldova' },
  { code: 'MCO', name: 'Monaco' }, { code: 'MNG', name: 'Mongolia' },
  { code: 'MNE', name: 'Montenegro' }, { code: 'MAR', name: 'Morocco' },
  { code: 'MOZ', name: 'Mozambique' }, { code: 'MMR', name: 'Myanmar' },
  { code: 'NAM', name: 'Namibia' }, { code: 'NRU', name: 'Nauru' },
  { code: 'NPL', name: 'Nepal' }, { code: 'NLD', name: 'Netherlands' },
  { code: 'NZL', name: 'New Zealand' }, { code: 'NIC', name: 'Nicaragua' },
  { code: 'NER', name: 'Niger' }, { code: 'NGA', name: 'Nigeria' },
  { code: 'PRK', name: 'North Korea' }, { code: 'MKD', name: 'North Macedonia' },
  { code: 'NOR', name: 'Norway' }, { code: 'OMN', name: 'Oman' },
  { code: 'PAK', name: 'Pakistan' }, { code: 'PLW', name: 'Palau' },
  { code: 'PSE', name: 'Palestine' }, { code: 'PAN', name: 'Panama' },
  { code: 'PNG', name: 'Papua New Guinea' }, { code: 'PRY', name: 'Paraguay' },
  { code: 'PER', name: 'Peru' }, { code: 'PHL', name: 'Philippines' },
  { code: 'POL', name: 'Poland' }, { code: 'PRT', name: 'Portugal' },
  { code: 'QAT', name: 'Qatar' }, { code: 'ROU', name: 'Romania' },
  { code: 'RUS', name: 'Russia' }, { code: 'RWA', name: 'Rwanda' },
  { code: 'KNA', name: 'Saint Kitts and Nevis' }, { code: 'LCA', name: 'Saint Lucia' },
  { code: 'VCT', name: 'Saint Vincent and the Grenadines' },
  { code: 'WSM', name: 'Samoa' }, { code: 'SMR', name: 'San Marino' },
  { code: 'STP', name: 'São Tomé and Príncipe' }, { code: 'SAU', name: 'Saudi Arabia' },
  { code: 'SEN', name: 'Senegal' }, { code: 'SRB', name: 'Serbia' },
  { code: 'SYC', name: 'Seychelles' }, { code: 'SLE', name: 'Sierra Leone' },
  { code: 'SGP', name: 'Singapore' }, { code: 'SVK', name: 'Slovakia' },
  { code: 'SVN', name: 'Slovenia' }, { code: 'SLB', name: 'Solomon Islands' },
  { code: 'SOM', name: 'Somalia' }, { code: 'ZAF', name: 'South Africa' },
  { code: 'KOR', name: 'South Korea' }, { code: 'SSD', name: 'South Sudan' },
  { code: 'ESP', name: 'Spain' }, { code: 'LKA', name: 'Sri Lanka' },
  { code: 'SDN', name: 'Sudan' }, { code: 'SUR', name: 'Suriname' },
  { code: 'SWE', name: 'Sweden' }, { code: 'CHE', name: 'Switzerland' },
  { code: 'SYR', name: 'Syria' }, { code: 'TWN', name: 'Taiwan' },
  { code: 'TJK', name: 'Tajikistan' }, { code: 'TZA', name: 'Tanzania' },
  { code: 'THA', name: 'Thailand' }, { code: 'TLS', name: 'Timor-Leste' },
  { code: 'TGO', name: 'Togo' }, { code: 'TON', name: 'Tonga' },
  { code: 'TTO', name: 'Trinidad and Tobago' }, { code: 'TUN', name: 'Tunisia' },
  { code: 'TUR', name: 'Türkiye' }, { code: 'TKM', name: 'Turkmenistan' },
  { code: 'TUV', name: 'Tuvalu' }, { code: 'UGA', name: 'Uganda' },
  { code: 'UKR', name: 'Ukraine' }, { code: 'ARE', name: 'United Arab Emirates' },
  { code: 'GBR', name: 'United Kingdom' }, { code: 'USA', name: 'United States' },
  { code: 'URY', name: 'Uruguay' }, { code: 'UZB', name: 'Uzbekistan' },
  { code: 'VUT', name: 'Vanuatu' }, { code: 'VAT', name: 'Vatican City' },
  { code: 'VEN', name: 'Venezuela' }, { code: 'VNM', name: 'Vietnam' },
  { code: 'YEM', name: 'Yemen' }, { code: 'ZMB', name: 'Zambia' },
  { code: 'ZWE', name: 'Zimbabwe' },

  // MRZ nationality codes that are not states. A stateless person's passport
  // really does read XXA, and refusing it would make the officer type a lie.
  { code: 'XXA', name: 'Stateless (MRZ XXA)' },
  { code: 'XXB', name: 'Refugee — 1951 Convention (MRZ XXB)' },
  { code: 'XXC', name: 'Refugee — other (MRZ XXC)' },
  { code: 'XXX', name: 'Unspecified nationality (MRZ XXX)' },
] as const

/** Options for a `<select>`, labelled "Name (CODE)" and sorted by name. */
export const COUNTRY_OPTIONS: readonly string[] =
  COUNTRIES.map(c => `${c.name} (${c.code})`)

const BY_LABEL = new Map(COUNTRY_OPTIONS.map((label, i) => [label, COUNTRIES[i].code]))
const BY_CODE = new Map(COUNTRIES.map(c => [c.code, c]))

/** "Uganda (UGA)" → "UGA". Returns null for anything not on the list. */
export function codeForLabel(label: string | null | undefined): string | null {
  if (!label) return null
  const direct = BY_LABEL.get(label)
  if (direct) return direct
  // Tolerate a bare code, which is what a re-opened record carries.
  const upper = label.trim().toUpperCase()
  return BY_CODE.has(upper) ? upper : null
}

/** "UGA" → "Uganda (UGA)", for showing a stored record back in the form. */
export function labelForCode(code: string | null | undefined): string {
  if (!code) return ''
  const c = BY_CODE.get(code.trim().toUpperCase())
  return c ? `${c.name} (${c.code})` : code
}

export function countryName(code: string | null | undefined): string {
  if (!code) return '—'
  return BY_CODE.get(code.trim().toUpperCase())?.name ?? code
}

/** Travel documents this intake accepts. Drives which fields are shown. */
export const TRAVEL_DOCUMENTS = [
  'Passport',
  'Diplomatic passport',
  'Service passport',
  'Emergency travel document',
  'Refugee travel document (1951 Convention)',
  'Laissez-passer',
  'National identity card',
] as const

/**
 * INTERPOL notice colours, with what each one actually means.
 *
 * <p>Spelled out because they are not interchangeable severities: a Red notice is
 * a request to arrest pending extradition, a Yellow notice is a missing person,
 * and filing one as the other is a serious error.
 */
export const INTERPOL_NOTICES = [
  { value: 'RED', label: 'Red — wanted for prosecution or to serve a sentence' },
  { value: 'BLUE', label: 'Blue — locate, identify or obtain information' },
  { value: 'GREEN', label: 'Green — warning about likely repeat offending' },
  { value: 'YELLOW', label: 'Yellow — missing person' },
  { value: 'BLACK', label: 'Black — unidentified body' },
  { value: 'ORANGE', label: 'Orange — imminent threat to persons or property' },
  { value: 'PURPLE', label: 'Purple — modus operandi, devices or concealment methods' },
  { value: 'NONE', label: 'No notice — recorded for information only' },
] as const

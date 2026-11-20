/**
 * Lecture de `Connections.csv` (export LinkedIn « Relations »). Repris tel quel de la branche
 * `enhancement/linkedin_network` (commit da73bdb5) ; module neutre, utilisé côté client pour
 * lire l'archive et côté serveur pour renormaliser les URL de profil.
 */
export interface LinkedInConnectionRecord {
  firstName: string
  lastName: string
  profileUrl: string
  profileUrlNormalized: string
  emailAddress: string | null
  company: string | null
  position: string | null
  connectedOn: string | null
}

const HEADER_ALIASES = {
  firstName: ['firstname', 'first name', 'givenname', 'given name'],
  lastName: ['lastname', 'last name', 'surname', 'familyname', 'family name'],
  profileUrl: ['url', 'profileurl', 'profile url', 'linkedinurl', 'linkedin url'],
  emailAddress: ['emailaddress', 'email address', 'email'],
  company: ['company', 'currentcompany', 'current company'],
  position: ['position', 'title', 'jobtitle', 'job title', 'currentposition', 'current position'],
  connectedOn: ['connectedon', 'connected on', 'connectiondate', 'connection date', 'dateconnected', 'date connected'],
} as const

const FIRST_NAME_ALIASES: readonly string[] = HEADER_ALIASES.firstName
const LAST_NAME_ALIASES: readonly string[] = HEADER_ALIASES.lastName
const PROFILE_URL_ALIASES: readonly string[] = HEADER_ALIASES.profileUrl

function stripBom(value: string): string {
  return value.replace(/^\uFEFF/, '')
}

function normalizeHeaderValue(value: string): string {
  return stripBom(value)
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .replace(/[^a-z ]/g, '')
    .trim()
}

function sanitizeText(value: string | null | undefined): string | null {
  if (value == null) return null
  const trimmed = value.replace(/\u0000/g, '').trim()
  return trimmed.length > 0 ? trimmed : null
}

export function normalizeLinkedInProfileUrl(url: string): string {
  const trimmed = url.trim()
  let parsed: URL

  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid LinkedIn profile URL')
  }

  if (!/^www\.linkedin\.com$/i.test(parsed.hostname) && !/^linkedin\.com$/i.test(parsed.hostname)) {
    throw new Error('Invalid LinkedIn host')
  }

  const pathname = parsed.pathname.replace(/\/+$/, '')
  if (!pathname.toLowerCase().startsWith('/in/')) {
    throw new Error('LinkedIn URL must target a profile path starting with /in/')
  }

  const slug = pathname.slice(4).trim().replace(/^\/+|\/+$/g, '')
  if (!slug) {
    throw new Error('LinkedIn profile slug is missing')
  }

  return decodeURIComponent(slug).toLowerCase()
}

function parseLinkedInDate(value: string): string | null {
  const sanitized = value.replace(/%+$/, '').trim()
  if (!sanitized) return null

  const timestamp = Date.parse(sanitized)
  if (Number.isNaN(timestamp)) {
    return null
  }

  // « 10 Dec 2023 » est lu à minuit HEURE LOCALE : on relit la date en local. toISOString()
  // (UTC) la décalait d'un jour en arrière à l'est de Greenwich — en France, toutes les dates.
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function parseCsvLine(line: string): string[] {
  const values: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }

    if (char === ',' && !inQuotes) {
      values.push(current)
      current = ''
      continue
    }

    current += char
  }

  values.push(current)
  return values.map((value) => value.trim())
}

function resolveColumnIndexes(headers: string[]) {
  const normalizedHeaders = headers.map(normalizeHeaderValue)

  const findIndex = (aliases: readonly string[]) =>
    normalizedHeaders.findIndex((header) => aliases.includes(header))

  const indexes = {
    firstName: findIndex(HEADER_ALIASES.firstName),
    lastName: findIndex(HEADER_ALIASES.lastName),
    profileUrl: findIndex(HEADER_ALIASES.profileUrl),
    emailAddress: findIndex(HEADER_ALIASES.emailAddress),
    company: findIndex(HEADER_ALIASES.company),
    position: findIndex(HEADER_ALIASES.position),
    connectedOn: findIndex(HEADER_ALIASES.connectedOn),
  }

  const requiredColumns: Array<[string, number]> = [
    ['firstName', indexes.firstName],
    ['lastName', indexes.lastName],
    ['profileUrl', indexes.profileUrl],
  ]

  const missingRequired = requiredColumns.filter(([, index]) => index < 0)

  if (missingRequired.length > 0) {
    throw new Error(`Connections.csv is missing required columns: ${missingRequired.map(([name]) => name).join(', ')}`)
  }

  return indexes
}

function findHeaderLineIndex(lines: string[]): number {
  for (let index = 0; index < lines.length; index += 1) {
    const normalizedColumns = parseCsvLine(lines[index]).map(normalizeHeaderValue)
    const hasFirstName = normalizedColumns.some((column) => FIRST_NAME_ALIASES.includes(column))
    const hasLastName = normalizedColumns.some((column) => LAST_NAME_ALIASES.includes(column))
    const hasProfileUrl = normalizedColumns.some((column) => PROFILE_URL_ALIASES.includes(column))

    if (hasFirstName && hasLastName && hasProfileUrl) {
      return index
    }
  }

  throw new Error('Connections.csv header row could not be found')
}

export function parseLinkedInConnectionsCsv(csvContent: string): LinkedInConnectionRecord[] {
  const lines = stripBom(csvContent)
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)

  if (lines.length < 2) {
    throw new Error('Connections.csv is empty or missing data rows')
  }

  const firstLine = lines[0].trim().toLowerCase()
  const contentLines = firstLine.startsWith('sep=') ? lines.slice(1) : lines

  if (contentLines.length < 2) {
    throw new Error('Connections.csv is empty or missing data rows')
  }

  const headerLineIndex = findHeaderLineIndex(contentLines)

  if (contentLines.length <= headerLineIndex + 1) {
    throw new Error('Connections.csv is empty or missing data rows')
  }

  const headers = parseCsvLine(contentLines[headerLineIndex])
  const columnIndexes = resolveColumnIndexes(headers)

  const records: LinkedInConnectionRecord[] = []

  for (const line of contentLines.slice(headerLineIndex + 1)) {
    const row = parseCsvLine(line)
    const rawUrl = sanitizeText(row[columnIndexes.profileUrl])
    if (!rawUrl) {
      continue
    }

    const profileUrlNormalized = normalizeLinkedInProfileUrl(rawUrl)

    records.push({
      firstName: sanitizeText(row[columnIndexes.firstName]) ?? '',
      lastName: sanitizeText(row[columnIndexes.lastName]) ?? '',
      profileUrl: rawUrl,
      profileUrlNormalized,
      emailAddress: columnIndexes.emailAddress >= 0 ? sanitizeText(row[columnIndexes.emailAddress]) : null,
      company: columnIndexes.company >= 0 ? sanitizeText(row[columnIndexes.company]) : null,
      position: columnIndexes.position >= 0 ? sanitizeText(row[columnIndexes.position]) : null,
      connectedOn: columnIndexes.connectedOn >= 0 ? parseLinkedInDate(row[columnIndexes.connectedOn] ?? '') : null,
    })
  }

  if (records.length === 0) {
    throw new Error('No valid LinkedIn connections found in Connections.csv')
  }

  const deduped = new Map<string, LinkedInConnectionRecord>()
  for (const record of records) {
    deduped.set(record.profileUrlNormalized, record)
  }

  return Array.from(deduped.values())
}

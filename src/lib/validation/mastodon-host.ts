import { lookup } from 'dns/promises'

/**
 * SSRF protection for user-supplied Mastodon instance hostnames.
 *
 * Callers used to take `instance` and build `https://${instance}/...` directly,
 * with no validation. That lets an attacker target internal hosts / cloud
 * metadata endpoints (e.g. `169.254.169.254/latest/meta-data/#`). This module
 * (1) validates the value is a bare hostname and (2) resolves it and rejects
 * private / loopback / link-local / reserved IP ranges before any fetch.
 */

// Bare DNS hostname: labels of [a-z0-9-] separated by dots, no scheme/port/path/@/#.
// Each label starts and ends with an alphanumeric (no leading/trailing hyphen).
// Written without lookbehind to stay compatible with the ES2017 compile target.
const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const HOSTNAME_REGEX = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})+$`)

export class MastodonHostError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MastodonHostError'
  }
}

export function isValidMastodonHostname(host: string): boolean {
  if (!host || host.length > 253) return false
  // Reject anything that is clearly not a bare hostname.
  if (/[\s/@#?:\\]/.test(host)) return false
  if (host.includes('..')) return false
  // Reject raw IP literals (must be a DNS name).
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return false
  if (host.includes('[') || host.includes(']')) return false
  return HOSTNAME_REGEX.test(host)
}

function ipToParts(ip: string): number[] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums = parts.map((p) => Number(p))
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  return nums
}

/**
 * IPv6 → ses huit groupes de 16 bits, quelle que soit l'écriture (`::` compressé, IPv4 finale en
 * pointé, zone `%eth0`). null si l'adresse ne se lit pas.
 */
function ipv6ToGroups(address: string): number[] | null {
  let ip = address.split('%')[0]
  // IPv4 finale en notation pointée (`::ffff:127.0.0.1`) → deux groupes hexadécimaux.
  const dotted = ip.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/)
  if (dotted) {
    const v4 = ipToParts(dotted[2])
    if (!v4) return null
    ip = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`
  }
  const halves = ip.split('::')
  if (halves.length > 2) return null
  const parse = (part: string) => (part === '' ? [] : part.split(':'))
  const head = parse(halves[0])
  const tail = halves.length === 2 ? parse(halves[1]) : []
  const missing = 8 - head.length - tail.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail]
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null
  return groups.map((g) => parseInt(g, 16))
}

function isBlockedIpv6(address: string): boolean {
  const g = ipv6ToGroups(address)
  if (!g) return true // illisible → traité comme dangereux

  const embeddedV4 = () => `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`
  const zeroUpTo = (n: number) => g.slice(0, n).every((x) => x === 0)

  if (zeroUpTo(8)) return true // :: (non spécifiée)
  if (zeroUpTo(7) && g[7] === 1) return true // ::1 (boucle locale)
  if (zeroUpTo(5) && g[5] === 0xffff) return isBlockedIp(embeddedV4()) // ::ffff:0:0/96, IPv4 mappée
  if (zeroUpTo(6)) return isBlockedIp(embeddedV4()) // ::a.b.c.d, IPv4 compatible (obsolète)
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10, lien local
  if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7, adresses locales uniques
  if ((g[0] & 0xff00) === 0xff00) return true // ff00::/8, multicast
  if (g[0] === 0x64 && g[1] === 0xff9b) return true // 64:ff9b::/96 et 64:ff9b:1::/48, NAT64
  if (g[0] === 0x2002) return true // 2002::/16, 6to4 (une IPv4 quelconque dedans)
  if (g[0] === 0x2001 && g[1] === 0) return true // 2001::/32, Teredo (une IPv4 masquée dedans)
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true // 2001:db8::/32, documentation
  return false
}

/**
 * Returns true for IPv4/IPv6 addresses that must never be reachable from a
 * server-side fetch driven by user input.
 */
export function isBlockedIp(address: string): boolean {
  const ip = address.toLowerCase().trim()

  if (ip.includes(':')) return isBlockedIpv6(ip)

  const parts = ipToParts(ip)
  if (!parts) return true // unparseable → treat as unsafe
  const [a, b] = parts

  if (a === 0) return true // "this" network
  if (a === 10) return true // private
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local (incl. cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true // private
  if (a === 192 && b === 168) return true // private
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  if (a === 192 && b === 0) return true // 192.0.0.0/24 + 192.0.2.0/24 (test)
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 (benchmark)
  if (a >= 224) return true // multicast + reserved/broadcast
  return false
}

/**
 * Validate a user-supplied Mastodon instance and ensure it does not resolve to
 * an internal address. Throws MastodonHostError on any violation.
 * Returns the normalized (lowercased, trimmed) hostname.
 */
export async function assertSafeMastodonHost(instance: string): Promise<string> {
  const host = String(instance ?? '').toLowerCase().trim()

  if (!isValidMastodonHostname(host)) {
    throw new MastodonHostError('Invalid Mastodon instance hostname')
  }

  let addresses: { address: string }[]
  try {
    addresses = await lookup(host, { all: true })
  } catch {
    throw new MastodonHostError('Mastodon instance hostname could not be resolved')
  }

  if (!addresses.length) {
    throw new MastodonHostError('Mastodon instance hostname could not be resolved')
  }

  for (const { address } of addresses) {
    if (isBlockedIp(address)) {
      throw new MastodonHostError('Mastodon instance resolves to a disallowed address')
    }
  }

  return host
}

/**
 * Même garde pour une instance gardée en base, écrite `https://host` ou `host` (selon le chemin qui
 * l'a enregistrée). Rend l'hôte normalisé ; lève MastodonHostError comme assertSafeMastodonHost.
 */
export async function assertSafeInstanceUrl(instance: string): Promise<string> {
  const raw = String(instance ?? '').trim()
  let host: string
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`).hostname
  } catch {
    throw new MastodonHostError('Invalid Mastodon instance URL')
  }
  return assertSafeMastodonHost(host)
}

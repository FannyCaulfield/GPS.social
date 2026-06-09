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
 * Returns true for IPv4/IPv6 addresses that must never be reachable from a
 * server-side fetch driven by user input.
 */
export function isBlockedIp(address: string): boolean {
  const ip = address.toLowerCase()

  // IPv6 handling (including IPv4-mapped addresses).
  if (ip.includes(':')) {
    if (ip === '::1' || ip === '::') return true // loopback / unspecified
    if (ip.startsWith('fe80')) return true // link-local
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true // unique local
    const mapped = ip.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/)
    if (mapped) return isBlockedIp(mapped[1])
    return false
  }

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

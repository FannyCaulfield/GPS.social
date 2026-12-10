import { lookup as dnsLookup, type LookupAddress } from 'dns'
import https from 'https'
import type { LookupFunction } from 'net'
import { isBlockedIp } from '@/lib/validation/mastodon-host'

/**
 * Lire une image à une adresse venue de la base (la photo de l'identité d'un membre, pour l'image de
 * l'invitation, 10/12/2026) — jamais une adresse reçue du navigateur, et quand même gardée :
 * - https seulement, sans identifiants ni port autre que 443 ; une IP écrite en dur, refusée ;
 * - la résolution DNS passe par `safeLookup`, qui refuse toute adresse privée, locale, de lien local
 *   ou réservée (`isBlockedIp`) AU MOMENT DE LA CONNEXION (pas de vérification puis connexion à une
 *   autre adresse) ;
 * - aucune redirection suivie (une 3xx = échec) ;
 * - 2 Mo au plus (coupé dès qu'on dépasse), 3 s en tout ;
 * - le type lu dans les octets (JPEG, PNG, WebP, GIF), jamais dans l'en-tête.
 * Tout échec rend null : l'appelant dessine « Moi » à la place. Rien n'est écrit au journal avec l'adresse.
 */

export const SAFE_IMAGE_MAX_BYTES = 2 * 1024 * 1024
export const SAFE_IMAGE_TIMEOUT_MS = 3000

export type SafeImage = { bytes: Buffer; type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' }

/** L'adresse passe-t-elle la garde avant toute connexion ? (https, nom de domaine, port 443). */
export function isSafeImageUrl(raw: string | null | undefined): URL | null {
  if (!raw || raw.length > 2048) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (url.port && url.port !== '443') return null
  const host = url.hostname.toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return null
  // Une IP écrite en dur (v4, ou v6 entre crochets) : refusée, l'image doit venir d'un nom de domaine.
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith('[') || host.includes(':')) return null
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return null
  return url
}

/** Le type de l'image, lu dans ses premiers octets ; null si ce n'en est pas une qu'on dessine. */
export function sniffSafeImage(bytes: Uint8Array): SafeImage['type'] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  if (bytes.length >= 6 && String.fromCharCode(...bytes.slice(0, 3)) === 'GIF') return 'image/gif'
  return null
}

/** La résolution DNS de la connexion : toute adresse interdite fait échouer la connexion. */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0)
    const list = (Array.isArray(addresses) ? addresses : []) as LookupAddress[]
    if (list.length === 0 || list.some((entry) => isBlockedIp(entry.address))) {
      return callback(Object.assign(new Error('Blocked address'), { code: 'EBLOCKED' }), '', 0)
    }
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list)
    return callback(null, list[0].address, list[0].family)
  })
}

/** La photo, ou null (adresse refusée, réseau, 3xx, 4xx, 5xx, trop grosse, trop lente, pas une image). */
export function fetchSafeImage(raw: string | null | undefined, { maxBytes = SAFE_IMAGE_MAX_BYTES, timeoutMs = SAFE_IMAGE_TIMEOUT_MS } = {}): Promise<SafeImage | null> {
  const url = isSafeImageUrl(raw)
  if (!url) return Promise.resolve(null)
  return new Promise((resolve) => {
    let settled = false
    const done = (value: SafeImage | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const request = https.get(
      url,
      { lookup: safeLookup, headers: { accept: 'image/*', 'user-agent': 'gps.social image' }, timeout: timeoutMs },
      (response) => {
        if (response.statusCode !== 200) {
          response.resume()
          request.destroy()
          return done(null)
        }
        const declared = Number(response.headers['content-length'])
        if (Number.isFinite(declared) && declared > maxBytes) {
          request.destroy()
          return done(null)
        }
        const chunks: Buffer[] = []
        let total = 0
        response.on('data', (chunk: Buffer) => {
          total += chunk.length
          if (total > maxBytes) {
            request.destroy()
            return done(null)
          }
          chunks.push(chunk)
        })
        response.on('end', () => {
          const bytes = Buffer.concat(chunks)
          const type = sniffSafeImage(bytes)
          done(type ? { bytes, type } : null)
        })
        response.on('error', () => done(null))
      },
    )
    const timer = setTimeout(() => {
      request.destroy()
      done(null)
    }, timeoutMs)
    request.on('timeout', () => {
      request.destroy()
      done(null)
    })
    request.on('error', () => done(null))
  })
}

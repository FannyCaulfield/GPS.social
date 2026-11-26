import type { FeedPlatform } from '@/lib/types/feedActions'
import type { FeedBookmarksSendResponse } from '@/lib/types/feedBookmarks'

/**
 * Après « Reconnecter … » d'un signet resté chez gps.social (26/11/2026) : au retour dans l'app,
 * les signets qui attendent ce réseau partent tout seuls (POST /api/contents/bookmarks). Marqueur
 * en sessionStorage (il survit à l'aller-retour chez le réseau), 30 min, un réseau à la fois, lu
 * une fois. Rien d'envoyé si le réseau n'est pas lié au retour (connexion abandonnée).
 */
const KEY = 'op.v3.bookmarkResend'
const TTL_MS = 30 * 60 * 1000

export function markBookmarkResend(network: FeedPlatform, now = Date.now()): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ network, at: now }))
  } catch {
    // Stockage refusé (navigation privée) : la liste des Réglages propose toujours « Envoyer ».
  }
}

/** Le réseau dont les signets attendent, et le marqueur effacé ; null s'il n'y en a pas ou s'il a expiré. */
export function takeBookmarkResend(now = Date.now()): FeedPlatform | null {
  try {
    const raw = sessionStorage.getItem(KEY)
    if (!raw) return null
    sessionStorage.removeItem(KEY)
    const parsed = JSON.parse(raw) as { network?: unknown; at?: unknown }
    if (parsed.network !== 'bluesky' && parsed.network !== 'mastodon') return null
    if (typeof parsed.at !== 'number' || now - parsed.at > TTL_MS || parsed.at > now) return null
    return parsed.network
  } catch {
    return null
  }
}

/** Envoie au réseau les signets qui l'attendent ; silencieux (la liste dit ce qui reste). */
export async function sendPendingBookmarks(network: FeedPlatform): Promise<FeedBookmarksSendResponse | null> {
  try {
    const response = await fetch('/api/contents/bookmarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: network }),
    })
    if (!response.ok) return null
    return (await response.json()) as FeedBookmarksSendResponse
  } catch {
    return null
  }
}

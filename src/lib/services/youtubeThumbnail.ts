import { readResponseBytes } from '@/lib/security/boundedResponse'
import { sniffImageType, type FeedComposeImageType } from '@/lib/v3/feedCompose'
import { youtubeThumbnailUrl } from '@/lib/v3/feedVideoShare'

/**
 * La vignette d'une vidéo YouTube, pour la carte de lien d'un post Bluesky (partager une vidéo, 10/12).
 *
 * Téléchargée par le serveur (la CSP ne laisse pas le navigateur lire les octets d'i.ytimg.com), à une
 * adresse REFAITE à partir de l'id déjà validé (`hqdefault.jpg`, hôte fixe) — jamais une adresse reçue :
 * aucune redirection suivie, 4 s au plus, 1 000 000 octets au plus (le plafond d'un blob d'image Bluesky),
 * type lu dans les octets. Tout échec rend null : la carte part sans image, jamais bloquant.
 */
export const YOUTUBE_THUMBNAIL_TIMEOUT_MS = 4_000
export const YOUTUBE_THUMBNAIL_MAX_BYTES = 1_000_000

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

export type YoutubeThumbnail = { bytes: Uint8Array; type: FeedComposeImageType }

export async function fetchYoutubeThumbnail(videoId: string): Promise<YoutubeThumbnail | null> {
  if (!VIDEO_ID.test(videoId)) return null
  try {
    const response = await fetch(youtubeThumbnailUrl(videoId), {
      redirect: 'error',
      signal: AbortSignal.timeout(YOUTUBE_THUMBNAIL_TIMEOUT_MS),
      headers: { Accept: 'image/jpeg,image/webp,image/png' },
      cache: 'no-store',
    })
    if (!response.ok) return null
    const bytes = await readResponseBytes(response, YOUTUBE_THUMBNAIL_MAX_BYTES)
    const type = sniffImageType(bytes)
    return type ? { bytes, type } : null
  } catch {
    return null
  }
}

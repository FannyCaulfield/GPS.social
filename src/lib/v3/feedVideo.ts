/**
 * Lire une vidéo dans le feed (17/11) — règles pures, sans React.
 *
 * Décidé le 17/11 : la vidéo se lance AU TAP sur son image (jamais avant) ; un seul
 * lecteur à la fois, détruit quand il sort de l'écran, qu'une autre vidéo part ou que la pastille
 * change ; les commandes du navigateur, son allumé ; aucun avertissement sur les données ; le reste
 * de la carte ouvre toujours le post. Le lecteur n'existe que dans l'écran Feeds (`FeedScreen`) :
 * ni l'admin, ni la carte de profil, ni la vitrine sans le demander.
 *
 * Ce que chaque réseau donne : YouTube, le lecteur intégré (une `iframe` de youtube-nocookie.com,
 * créée au tap) ; Bluesky, un flux HLS (`play` du média, servi par le service) que Safari lit seul
 * et que Chrome et Firefox lisent avec `hls.js` (version légère, chargée au premier tap) ;
 * Mastodon, le fichier vidéo de l'instance (`play`).
 */
import type { FeedMedia } from '@/lib/types/feed'
import type { FeedPlatform } from '@/lib/types/feedActions'

/** Un réseau dont le feed peut lire une vidéo, et le nom Umami de son tap (`feed_video_play_<réseau>`). */
export type FeedVideoNetwork = FeedPlatform | 'youtube'

export const FEED_VIDEO_PLAY_EVENTS = {
  youtube: 'feed_video_play_youtube',
  bluesky: 'feed_video_play_bluesky',
  mastodon: 'feed_video_play_mastodon',
} as const satisfies Record<FeedVideoNetwork, string>

/**
 * Le tampon de `hls.js`, plafonné (la carte deck.gl est déjà en mémoire sur desktop) : 10 s
 * d'avance au plus (20 s si le débit le demande), rien de gardé derrière la lecture, la qualité
 * plafonnée à la taille du lecteur, pas de worker (un fil de plus et un `blob:` pour la CSP).
 */
export const HLS_LIGHT_CONFIG = {
  maxBufferLength: 10,
  maxMaxBufferLength: 20,
  backBufferLength: 0,
  capLevelToPlayerSize: true,
  enableWorker: false,
} as const

/** L'adresse à lire d'un média, en https seulement ; null pour une image ou une vidéo sans adresse. */
export function mediaPlayUrl(media: { type: FeedMedia['type']; play?: unknown }): string | null {
  if (!media.type?.toLowerCase().startsWith('video/')) return null
  return httpsUrl(media.play)
}

/** Un flux HLS (Bluesky) plutôt qu'un fichier (Mastodon) : le chemin finit en `.m3u8`. */
export function isHlsUrl(url: string): boolean {
  try {
    return new URL(url).pathname.toLowerCase().endsWith('.m3u8')
  } catch {
    return false
  }
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/

/**
 * L'identifiant d'une vidéo YouTube depuis son adresse (`watch?v=`, `youtu.be/`, `shorts/`,
 * `embed/`, `live/`) ; null sinon. Les adresses servies sont celles du service
 * (`https://www.youtube.com/watch?v=<id>`).
 */
export function youtubeVideoId(raw: string | null | undefined): string | null {
  const url = httpsUrl(raw)
  if (!url) return null
  const parsed = new URL(url)
  const host = parsed.hostname.toLowerCase().replace(/^(www\.|m\.)/, '')
  let id: string | null = null
  if (host === 'youtu.be') id = parsed.pathname.split('/')[1] ?? null
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const [first, second] = parsed.pathname.split('/').filter(Boolean)
    if (first === 'watch') id = parsed.searchParams.get('v')
    else if (first === 'shorts' || first === 'embed' || first === 'live') id = second ?? null
  }
  return id && YOUTUBE_ID.test(id) ? id : null
}

/**
 * Le lecteur intégré, sur youtube-nocookie.com (pas de cookie de YouTube avant la lecture),
 * lancé tout de suite (le tap vaut accord), dans la page sur iPhone, sans suggestions d'autres
 * chaînes à la fin.
 */
export function youtubeEmbedUrl(raw: string | null | undefined): string | null {
  const id = youtubeVideoId(raw)
  return id ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0` : null
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

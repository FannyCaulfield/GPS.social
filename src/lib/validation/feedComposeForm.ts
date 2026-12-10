import type { ComposeImage } from '@/lib/services/feedComposeService'
import {
  FEED_COMPOSE_ALT_MAX,
  FEED_COMPOSE_IMAGE_MAX_BYTES,
  FEED_COMPOSE_KEY_PATTERN,
  FEED_COMPOSE_MAX_IMAGES,
  FEED_COMPOSE_TEXT_HARD_MAX,
  sniffImageType,
} from '@/lib/v3/feedCompose'
import { youtubeVideoId } from '@/lib/v3/feedVideo'
import {
  VIDEO_SHARE_DESCRIPTION_MAX,
  VIDEO_SHARE_TITLE_MAX,
  VIDEO_SHARE_URL_MAX,
  shareLine,
  shareLineLength,
  youtubeWatchUrl,
  type VideoShareTarget,
} from '@/lib/v3/feedVideoShare'

/**
 * Le formulaire multipart de `POST /api/contents/post` (publier un post, 04/11/2026) : le
 * middleware ne lit pas un multipart, toute la validation est ici. Le type d'une image est lu
 * dans ses octets, jamais dans ce que le navigateur annonce.
 */
const optionalDimension = (value: FormDataEntryValue | undefined): number | null | 'invalid' => {
  if (value === undefined || value === '') return null
  if (typeof value !== 'string' || !/^\d{1,5}$/.test(value)) return 'invalid'
  const number = Number(value)
  return number > 0 && number <= 20_000 ? number : 'invalid'
}

export type ParsedPost = {
  network: 'bluesky' | 'mastodon'
  text: string
  key: string
  images: ComposeImage[]
  /** Partager une vidéo YouTube (10/12) : l'adresse relue et réécrite, le titre et la description de la carte. */
  link: VideoShareTarget | null
}

/**
 * Le lien joint (`link`, `linkTitle`, `linkDescription` ; partager une vidéo, 10/12) : seulement une
 * adresse YouTube, réécrite sous sa forme `watch?v=<id>` ; titre et description sans caractère de
 * contrôle, 300 caractères au plus. Aucun champ : pas de lien. Un titre sans adresse : refusé.
 */
function readLink(form: FormData): { ok: true; link: VideoShareTarget | null } | { ok: false; reason: string } {
  const raw = form.get('link')
  const title = form.get('linkTitle')
  const description = form.get('linkDescription')
  if (raw === null) return title === null && description === null ? { ok: true, link: null } : { ok: false, reason: 'link' }
  if (typeof raw !== 'string' || raw.length > VIDEO_SHARE_URL_MAX) return { ok: false, reason: 'link' }
  const videoId = youtubeVideoId(raw)
  if (!videoId) return { ok: false, reason: 'link' }
  const line = (value: FormDataEntryValue | null, max: number): string | null => {
    if (value === null) return ''
    if (typeof value !== 'string' || value.length > max * 8) return null
    const cleaned = shareLine(value, Number.MAX_SAFE_INTEGER)
    return shareLineLength(cleaned) > max ? null : cleaned
  }
  const cleanTitle = line(title, VIDEO_SHARE_TITLE_MAX)
  const cleanDescription = line(description, VIDEO_SHARE_DESCRIPTION_MAX)
  if (cleanTitle === null || cleanDescription === null) return { ok: false, reason: 'link text' }
  return { ok: true, link: { videoId, url: youtubeWatchUrl(videoId), title: cleanTitle, description: cleanDescription } }
}

/** Lit et valide le formulaire de `POST /api/contents/post` ; rend le post, ou ce qui est refusé. */
export async function readComposeForm(form: FormData): Promise<{ ok: true; post: ParsedPost } | { ok: false; reason: string }> {
  const network = form.get('network')
  if (network !== 'bluesky' && network !== 'mastodon') return { ok: false, reason: 'network' }

  const rawText = form.get('text')
  if (typeof rawText !== 'string' || rawText.length > FEED_COMPOSE_TEXT_HARD_MAX) return { ok: false, reason: 'text' }
  const text = rawText.trim()
  if (!text) return { ok: false, reason: 'text' }

  const key = form.get('key')
  if (typeof key !== 'string' || !FEED_COMPOSE_KEY_PATTERN.test(key)) return { ok: false, reason: 'key' }

  const linked = readLink(form)
  if (!linked.ok) return linked

  const files = form.getAll('image')
  const alts = form.getAll('alt')
  const widths = form.getAll('width')
  const heights = form.getAll('height')
  if (files.length > FEED_COMPOSE_MAX_IMAGES || alts.length !== files.length) return { ok: false, reason: 'images' }
  // Bluesky : un seul embed par post — une carte de lien OU des images.
  if (linked.link && files.length > 0) return { ok: false, reason: 'link with images' }
  if (widths.length > files.length || heights.length > files.length) return { ok: false, reason: 'images' }

  const images: ComposeImage[] = []
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]
    if (!(file instanceof Blob) || file.size === 0 || file.size > FEED_COMPOSE_IMAGE_MAX_BYTES) return { ok: false, reason: 'image' }
    const alt = alts[index]
    if (typeof alt !== 'string' || !alt.trim() || alt.length > FEED_COMPOSE_ALT_MAX) return { ok: false, reason: 'alt' }
    const width = optionalDimension(widths[index])
    const height = optionalDimension(heights[index])
    if (width === 'invalid' || height === 'invalid') return { ok: false, reason: 'dimensions' }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = sniffImageType(bytes)
    if (!type) return { ok: false, reason: 'image type' }
    images.push({ bytes, type, alt: alt.trim(), width, height })
  }

  return { ok: true, post: { network, text, key, images, link: linked.link } }
}


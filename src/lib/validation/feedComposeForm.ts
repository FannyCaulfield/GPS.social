import type { ComposeImage } from '@/lib/services/feedComposeService'
import {
  FEED_COMPOSE_ALT_MAX,
  FEED_COMPOSE_IMAGE_MAX_BYTES,
  FEED_COMPOSE_KEY_PATTERN,
  FEED_COMPOSE_MAX_IMAGES,
  FEED_COMPOSE_TEXT_HARD_MAX,
  sniffImageType,
} from '@/lib/v3/feedCompose'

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

export type ParsedPost = { network: 'bluesky' | 'mastodon'; text: string; key: string; images: ComposeImage[] }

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

  const files = form.getAll('image')
  const alts = form.getAll('alt')
  const widths = form.getAll('width')
  const heights = form.getAll('height')
  if (files.length > FEED_COMPOSE_MAX_IMAGES || alts.length !== files.length) return { ok: false, reason: 'images' }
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

  return { ok: true, post: { network, text, key, images } }
}


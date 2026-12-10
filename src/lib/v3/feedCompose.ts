import type { FeedPlatform } from '@/lib/types/feedActions'

/**
 * Publier un post depuis l'onglet Feeds (bouton +, 04/11/2026) — règles pures, lues par la route
 * `POST /api/contents/post` ET par la sheet de rédaction : le compteur de l'écran et le refus de
 * la route comptent de la même façon.
 *
 * Décidé le 04/11 : les deux réseaux liés cochés par défaut, décochables ; texte et
 * images (4 au plus, texte alternatif obligatoire) ; Mastodon en public seulement. Aucune trace
 * des posts publiés n'est gardée chez nous.
 */

/** Bluesky : 300 graphèmes par post (lexique `app.bsky.feed.post`). */
export const BLUESKY_MAX_GRAPHEMES = 300

/** Mastodon, quand l'instance ne dit rien (`/api/v2/instance` illisible) : les valeurs d'une instance par défaut. */
export const MASTODON_DEFAULT_MAX_CHARACTERS = 500
export const MASTODON_DEFAULT_URL_LENGTH = 23
export const MASTODON_DEFAULT_MAX_IMAGES = 4

/** Images : 4 par post sur les deux réseaux. */
export const FEED_COMPOSE_MAX_IMAGES = 4
/**
 * Poids d'une image envoyée : Bluesky refuse un blob d'image au-delà de 1 000 000 octets. Le
 * navigateur réduit chaque image sous ce plafond (`composeImage.ts`) ; la route refuse au-delà.
 */
export const FEED_COMPOSE_IMAGE_MAX_BYTES = 1_000_000
/** Texte alternatif d'une image : obligatoire (04/11), 1 000 caractères au plus (Mastodon en accepte 1 500). */
export const FEED_COMPOSE_ALT_MAX = 1000
/** Plafond brut du texte reçu, avant tout comptage (une instance peut accepter bien plus que 500). */
export const FEED_COMPOSE_TEXT_HARD_MAX = 20_000
/** Clé d'idempotence d'une rédaction (un UUID du navigateur) : rejouer la même ne republie pas. */
export const FEED_COMPOSE_KEY_PATTERN = /^[A-Za-z0-9-]{16,64}$/

export const FEED_COMPOSE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type FeedComposeImageType = (typeof FEED_COMPOSE_IMAGE_TYPES)[number]

/** Ce que `GET /api/contents/post` rend : les limites des réseaux liés (null = pas lié). */
export type FeedComposeLimits = {
  bluesky: { maxCharacters: number; maxImages: number } | null
  mastodon: { maxCharacters: number; urlLength: number; maxImages: number } | null
  /**
   * La personne partage-t-elle ses posts dans les feeds (consentement `feed` effectif) ? Le post
   * n'y apparaîtra que si oui ; null = lecture en échec, l'écran ne dit rien.
   */
  sharesPosts: boolean | null
}

/** Réponse de `POST /api/contents/post` : le post publié sur UN réseau. */
export type FeedPublishResponse = {
  network: FeedPlatform
  /** `at://…` pour Bluesky, l'URI ActivityPub du statut pour Mastodon. */
  uri: string
  /** L'adresse du post sur le web, null si le réseau ne l'a pas rendue. */
  url: string | null
}

const segmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

const positiveInt = (value: unknown, fallback: number, max: number): number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? Math.min(value, max) : fallback

/** `configuration` de `/api/v2/instance` → nos limites ; tout ce qui manque prend la valeur par défaut. */
export function readMastodonLimits(body: unknown): NonNullable<FeedComposeLimits['mastodon']> {
  const statuses = (body as { configuration?: { statuses?: Record<string, unknown> } } | null)?.configuration?.statuses ?? {}
  return {
    maxCharacters: positiveInt(statuses.max_characters, MASTODON_DEFAULT_MAX_CHARACTERS, 100_000),
    urlLength: positiveInt(statuses.characters_reserved_per_url, MASTODON_DEFAULT_URL_LENGTH, 1_000),
    maxImages: positiveInt(statuses.max_media_attachments, MASTODON_DEFAULT_MAX_IMAGES, FEED_COMPOSE_MAX_IMAGES),
  }
}

/** Nombre de graphèmes (un émoji composé = 1), comme Bluesky et Mastodon. */
export function graphemeCount(text: string): number {
  if (!segmenter) return [...text].length
  let count = 0
  for (const _segment of segmenter.segment(text)) count += 1
  return count
}

export function blueskyLength(text: string): number {
  return graphemeCount(text)
}

// Repris de la règle de Mastodon (StatusLengthValidator) : une adresse compte pour
// `characters_reserved_per_url` quelle que soit sa longueur, et une mention `@pseudo@instance`
// ne compte que pour `@pseudo`.
const URL_PATTERN = /https?:\/\/[^\s<>"]+/gi
const REMOTE_MENTION_PATTERN = /(^|[^\w@/])@([a-z0-9_]+(?:[a-z0-9_.-]+[a-z0-9_]+)?)@[a-z0-9.-]+\.[a-z0-9-]+/gi

export function mastodonLength(text: string, urlLength = MASTODON_DEFAULT_URL_LENGTH): number {
  const countable = text
    .replace(URL_PATTERN, 'x'.repeat(Math.max(0, urlLength)))
    .replace(REMOTE_MENTION_PATTERN, (_match, before: string, user: string) => `${before}@${user}`)
  return graphemeCount(countable)
}

/** Longueur du texte pour un réseau, comptée comme lui. */
export function composeLength(network: FeedPlatform, text: string, limits: FeedComposeLimits): number {
  return network === 'bluesky' ? blueskyLength(text) : mastodonLength(text, limits.mastodon?.urlLength ?? MASTODON_DEFAULT_URL_LENGTH)
}

export function composeMaxCharacters(network: FeedPlatform, limits: FeedComposeLimits): number {
  return network === 'bluesky'
    ? (limits.bluesky?.maxCharacters ?? BLUESKY_MAX_GRAPHEMES)
    : (limits.mastodon?.maxCharacters ?? MASTODON_DEFAULT_MAX_CHARACTERS)
}

export function composeMaxImages(network: FeedPlatform, limits: FeedComposeLimits): number {
  const max = network === 'bluesky' ? limits.bluesky?.maxImages : limits.mastodon?.maxImages
  return Math.min(FEED_COMPOSE_MAX_IMAGES, max ?? FEED_COMPOSE_MAX_IMAGES)
}

/** Caractères qui restent pour un réseau (négatif = trop long). */
export function composeRemaining(network: FeedPlatform, text: string, limits: FeedComposeLimits): number {
  return composeMaxCharacters(network, limits) - composeLength(network, text, limits)
}

/** Un réseau lié et coché au départ : les deux quand les deux sont liés (04/11). */
export function initialComposeNetworks(linked: Record<FeedPlatform, boolean>): FeedPlatform[] {
  return (['bluesky', 'mastodon'] as const).filter((network) => linked[network])
}

export type ComposeDraftImage = { alt: string }

/** Pourquoi « Publier » reste inactif : la première raison, pour le texte d'aide. Null = prêt. */
export type ComposeBlocker = 'noNetwork' | 'emptyText' | 'tooLong' | 'missingAlt' | 'tooManyImages' | 'imagePending'

/**
 * `texts` : le texte qui part sur chaque réseau quand il diffère de `text` (« Mentionner », 01/12 : la
 * mention remplacée par le pseudo du réseau) — la longueur se compte réseau par réseau, sur lui.
 */
export function composeBlocker(
  draft: {
    text: string
    networks: readonly FeedPlatform[]
    images: readonly ComposeDraftImage[]
    imagesPending?: boolean
    texts?: Partial<Record<FeedPlatform, string>>
  },
  limits: FeedComposeLimits,
): ComposeBlocker | null {
  if (draft.networks.length === 0) return 'noNetwork'
  if (draft.text.trim().length === 0) return 'emptyText'
  if (draft.networks.some((network) => composeRemaining(network, draft.texts?.[network] ?? draft.text, limits) < 0)) return 'tooLong'
  if (draft.imagesPending) return 'imagePending'
  if (draft.networks.some((network) => draft.images.length > composeMaxImages(network, limits))) return 'tooManyImages'
  if (draft.images.some((image) => image.alt.trim().length === 0)) return 'missingAlt'
  return null
}

/**
 * Le type d'une image d'après ses premiers octets, jamais d'après ce que le navigateur annonce.
 * Null : ni JPEG, ni PNG, ni WebP.
 */
export function sniffImageType(bytes: Uint8Array): FeedComposeImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png'
  if (
    bytes.length >= 12 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

/** `at://did:plc:…/app.bsky.feed.post/<rkey>` → l'adresse du post sur bsky.app. */
export function blueskyPostUrl(uri: string): string | null {
  const match = /^at:\/\/(did:[a-z0-9]+:[A-Za-z0-9._:%-]+)\/app\.bsky\.feed\.post\/([A-Za-z0-9._~:-]+)$/.exec(uri)
  return match ? `https://bsky.app/profile/${match[1]}/post/${match[2]}` : null
}

/** Une adresse de post rendue par un réseau, affichée en lien : `https` seulement. */
export function safePostUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    return new URL(url).protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

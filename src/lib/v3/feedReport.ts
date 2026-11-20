import { z } from 'zod'
import { FEED_READ_PLATFORMS, type FeedPost, type FeedReadPlatform } from '@/lib/types/feed'
import { isFeedPostUri } from './feedActions'

/**
 * Signaler un post d'un feed (F15 C2a, règle 11 du standard RGPD) — règles pures : motifs, corps
 * de la route, lien public et auteur tirés de l'`uri`, message Telegram, posts à cacher. Aucun
 * appel réseau ni base ici.
 */

/** Liste fermée (09/10) ; la même que la contrainte de network.feed_reports (061). */
export const FEED_REPORT_REASONS = ['illegal', 'harassment', 'spam', 'sensitive', 'other'] as const
export type FeedReportReason = (typeof FEED_REPORT_REASONS)[number]

export const FEED_REPORT_COMMENT_MAX = 500

/** Une vidéo telle que la sert GET /feed (service, `build_url`) : rien d'autre ne se signale sous YouTube. */
const YOUTUBE_VIDEO_URL = /^https:\/\/www\.youtube\.com\/watch\?v=[A-Za-z0-9_-]{11}$/

/**
 * L'`uri` d'un post ou d'une vidéo qu'on peut signaler : un post Bluesky ou Mastodon (le motif des
 * actions), ou une vidéo YouTube d'une personne morale (Y3, 27/10 : elle se signale comme
 * un post ; elle n'a toujours ni ♡ ni ↻).
 */
export function isFeedReportUri(platform: FeedReadPlatform, uri: string): boolean {
  return platform === 'youtube' ? YOUTUBE_VIDEO_URL.test(uri) : isFeedPostUri(platform, uri)
}

/**
 * « Autre » ne dit rien à l'équipe sans un mot d'explication : le commentaire, facultatif pour
 * les quatre autres motifs, est alors obligatoire (09/10). Même règle à l'écran et dans
 * la route.
 */
export function reportNeedsComment(reason: FeedReportReason | null): boolean {
  return reason === 'other'
}

/**
 * Corps de POST /api/contents/report. `uri` et `comment` sont exclus des filtres de sécurité du
 * middleware : `uri` est validé par son motif (un hôte en punycode contient `--`) ; `comment` est
 * du texte libre (une apostrophe droite suffirait à le faire refuser) qui n'est écrit que par
 * requête paramétrée et n'est jamais rendu en HTML.
 */
export const FeedReportBodySchema = z
  .object({
    platform: z.enum(FEED_READ_PLATFORMS),
    uri: z.string().min(1).max(600),
    reason: z.enum(FEED_REPORT_REASONS),
    comment: z.string().max(FEED_REPORT_COMMENT_MAX).optional(),
  })
  .strict()
  .refine((body) => isFeedReportUri(body.platform, body.uri), { message: 'Invalid post uri', path: ['uri'] })
  .refine((body) => !reportNeedsComment(body.reason) || cleanReportComment(body.comment) !== null, {
    message: 'A comment is required for this reason',
    path: ['comment'],
  })

export type FeedReportBody = z.infer<typeof FeedReportBodySchema>

/** Réponse de la route, identique pour un premier envoi et pour un post déjà signalé. */
export interface FeedReportResponse {
  platform: FeedReadPlatform
  uri: string
  reported: true
}

/** Caractères de contrôle retirés (les retours à la ligne restent) ; vide → null. */
export function cleanReportComment(comment: string | undefined | null): string | null {
  if (!comment) return null
  // eslint-disable-next-line no-control-regex
  const cleaned = comment.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').trim()
  return cleaned.length > 0 ? cleaned : null
}

/** L'auteur d'une vidéo signalée : l'adresse ne dit pas sa chaîne, le lien la montre à l'équipe. */
export const FEED_REPORT_VIDEO_AUTHOR = 'personne morale (chaîne YouTube : voir le lien)'

/**
 * Le lien public et l'auteur d'un post, tirés de son `uri` (déjà validé par `isFeedReportUri`) :
 * rien ne vient du navigateur. Bluesky : `at://<did>/app.bsky.feed.post/<rkey>` ; Mastodon :
 * l'`uri` est l'adresse du statut, l'auteur est `@nom@hôte` (`/@nom/…` ou `/users/nom/…`), à
 * défaut l'hôte seul ; YouTube : l'`uri` est l'adresse de la vidéo, l'auteur un libellé fixe.
 */
export function feedReportTarget(platform: FeedReadPlatform, uri: string): { postUrl: string; author: string } {
  if (platform === 'youtube') return { postUrl: uri, author: FEED_REPORT_VIDEO_AUTHOR }
  if (platform === 'bluesky') {
    const [did, , rkey] = uri.slice('at://'.length).split('/')
    return { postUrl: `https://bsky.app/profile/${did}/post/${rkey}`, author: did }
  }
  const url = new URL(uri)
  const segments = url.pathname.split('/').filter(Boolean)
  const name = segments[0]?.startsWith('@')
    ? segments[0].slice(1).split('@')[0]
    : segments[0] === 'users' && segments[1]
      ? segments[1]
      : null
  return { postUrl: uri, author: name ? `@${name}@${url.hostname}` : url.hostname }
}

/** Libellés du mail et du message Telegram : lus par l'équipe, pas par la personne (pas d'i18n). */
export const FEED_REPORT_REASON_LABELS: Record<FeedReportReason, string> = {
  illegal: 'contenu illégal ou haineux',
  harassment: 'harcèlement',
  spam: 'spam',
  sensitive: 'contenu sensible non marqué',
  other: 'autre',
}

const PLATFORM_LABELS: Record<FeedReadPlatform, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon', youtube: 'YouTube' }

export interface FeedReportNotice {
  id: number
  platform: FeedReadPlatform
  reason: FeedReportReason
  postUrl: string
}

/**
 * Le message Telegram : numéro, motif, réseau, lien public. **Ni l'identité de la personne qui
 * signale, ni le texte du post, ni le commentaire** (09/10) — le type ne les porte pas.
 * L'aperçu du lien est coupé à l'envoi : Telegram y afficherait le texte du post.
 */
export function feedReportTelegramText(notice: FeedReportNotice): string {
  return [
    `Signalement nº ${notice.id}`,
    `Motif : ${FEED_REPORT_REASON_LABELS[notice.reason]}`,
    `Réseau : ${PLATFORM_LABELS[notice.platform]}`,
    notice.postUrl,
  ].join('\n')
}

/** Le mail au support : le même contenu, plus l'`uri`, l'auteur du post et le commentaire. */
export function feedReportMail(
  notice: FeedReportNotice & { uri: string; author: string; comment: string | null },
): { subject: string; text: string } {
  return {
    subject: `Signalement nº ${notice.id} : ${FEED_REPORT_REASON_LABELS[notice.reason]}`,
    text: [
      `Signalement nº ${notice.id} d'un post des feeds`,
      '',
      `Motif : ${FEED_REPORT_REASON_LABELS[notice.reason]}`,
      `Réseau : ${PLATFORM_LABELS[notice.platform]}`,
      `Post : ${notice.postUrl}`,
      `Auteur : ${notice.author}`,
      `Identifiant du post : ${notice.uri}`,
      '',
      'Commentaire :',
      notice.comment ?? '(aucun)',
    ].join('\n'),
  }
}

/** Les `uri` à chercher parmi les signalements : ceux des posts ET de leurs jumeaux. */
export function feedReportUris(posts: readonly FeedPost[]): string[] {
  const uris = new Set<string>()
  for (const post of posts) {
    uris.add(post.uri)
    if (post.twin) uris.add(post.twin.uri)
  }
  return [...uris]
}

/**
 * Un post signalé est caché à la personne qui l'a signalé, son jumeau avec lui : un post sort si
 * son `uri` OU celui de son jumeau est signalé (le service peut servir l'un ou l'autre selon
 * l'engagement du moment).
 */
export function isReportedPost(post: Pick<FeedPost, 'uri' | 'twin'>, reported: ReadonlySet<string>): boolean {
  return reported.has(post.uri) || (post.twin !== null && reported.has(post.twin.uri))
}

export function withoutReportedPosts<T extends Pick<FeedPost, 'uri' | 'twin'>>(posts: readonly T[], reported: ReadonlySet<string>): T[] {
  return reported.size === 0 ? [...posts] : posts.filter((post) => !isReportedPost(post, reported))
}

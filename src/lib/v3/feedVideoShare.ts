/**
 * Partager une vidéo YouTube du feed sur Bluesky et / ou Mastodon (réunion du 08/12/2026 ;
 * état : `docs/etat/ETAT_feeds_actions.md`) — règles pures, communes à l'écran et à la route.
 *
 * Décidé le 10/12 : le champ est pré-rempli avec le titre de la vidéo, modifiable ; l'adresse
 * part HORS du champ — sur Bluesky dans la carte de lien seule (`app.bsky.embed.external`, elle ne
 * compte pas dans les 300 caractères), sur Mastodon en fin de texte (l'instance fabrique sa carte ;
 * comptée 23). Le compte de l'écran et celui du serveur (`checkLength`) se font sur ce même texte par
 * réseau (`videoShareText`). Seulement une adresse YouTube, relue par le serveur, qui la réécrit sous sa
 * forme `watch?v=` : jamais une adresse reçue du navigateur telle quelle.
 */
import type { FeedPlatform } from '@/lib/types/feedActions'
import { youtubeVideoId } from '@/lib/v3/feedVideo'

/** Le titre et la description de la carte de lien Bluesky, bornés (réglage de la session, 10/12). */
export const VIDEO_SHARE_TITLE_MAX = 300
export const VIDEO_SHARE_DESCRIPTION_MAX = 300
/** Une adresse reçue plus longue n'est pas une adresse YouTube. */
export const VIDEO_SHARE_URL_MAX = 2048

/** Ce que l'écran envoie avec le texte : l'adresse de la vidéo, et de quoi faire la carte de lien. */
export type VideoShareLink = { url: string; title: string; description: string }

/** Ce que la route garde, relu : l'id validé et l'adresse réécrite. */
export type VideoShareTarget = VideoShareLink & { videoId: string }

/** L'adresse canonique d'une vidéo YouTube (celle que le service sert). */
export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`
}

/** La vignette, reconstruite à partir de l'id (hôte fixe) : jamais une adresse reçue. */
export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
}

/** L'adresse à partager, réécrite ; null si ce n'est pas une vidéo YouTube. */
export function videoShareUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length > VIDEO_SHARE_URL_MAX) return null
  const id = youtubeVideoId(raw)
  return id ? youtubeWatchUrl(id) : null
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g

/** Une ligne de la carte : sans caractère de contrôle, les blancs réduits, coupée à `max` caractères. */
export function shareLine(value: string, max: number): string {
  const line = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
  const chars = Array.from(line)
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : line
}

/** La longueur d'une ligne, en caractères (pas en unités UTF-16). */
export function shareLineLength(value: string): number {
  return Array.from(value).length
}

/** Le texte qui part sur un réseau : Bluesky, le texte seul (l'adresse est dans la carte) ; Mastodon, l'adresse à la fin. */
export function videoShareText(network: FeedPlatform, text: string, url: string): string {
  const body = text.trim()
  if (network === 'bluesky') return body
  return body ? `${body}\n\n${url}` : url
}

/** Les textes des deux réseaux (le compteur de l'écran, « Partira comme »). */
export function videoShareTexts(text: string, url: string): Record<FeedPlatform, string> {
  return { bluesky: videoShareText('bluesky', text, url), mastodon: videoShareText('mastodon', text, url) }
}

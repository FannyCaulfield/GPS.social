import type { MyNetworkAccount } from '@/lib/types/myNetwork'

/**
 * La chaîne YouTube d'une personne morale dans sa carte de profil (27/10) : à côté de son
 * compte X, son compte YouTube (`network.public_account_youtube`, 094) — le titre de la chaîne, un
 * lien vers elle. Règles pures.
 */

/** Le motif de la contrainte de 094. */
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/
const TWITTER_ID = /^-?[0-9]{1,19}$/

/** L'adresse publique d'une chaîne ; null pour un identifiant qui n'en est pas un. */
export function youtubeChannelUrl(channelId: string | null | undefined): string | null {
  return channelId && CHANNEL_ID.test(channelId) ? `https://www.youtube.com/channel/${channelId}` : null
}

/**
 * Les id X d'une ligne : celui de sa clé `x:<id X>`, et ceux de ses comptes X (une personne à
 * identité a la clé `i:`). Seules les personnes morales ont une chaîne : une ligne de Relations,
 * qui n'a pas de niveau, se tranche par la lecture des chaînes elle-même.
 */
export function profileTwitterIds(profile: { id: string; accounts: readonly MyNetworkAccount[] }): string[] {
  const ids = new Set<string>()
  if (profile.id.startsWith('x:') && TWITTER_ID.test(profile.id.slice(2))) ids.add(profile.id.slice(2))
  for (const account of profile.accounts) {
    if (account.network === 'twitter' && account.accountId && TWITTER_ID.test(account.accountId)) ids.add(account.accountId)
  }
  return [...ids]
}

/** Les id X d'une carte de personne morale (niveau `legal`) ; rien pour une autre carte. */
export function legalProfileTwitterIds(profile: { id: string; level: string | null; accounts: readonly MyNetworkAccount[] }): string[] {
  return profile.level === 'legal' ? profileTwitterIds(profile) : []
}

/** YouTube limite la description d'une chaîne à 1 000 caractères ; 113 en accepte 2 000. */
const DESCRIPTION_MAX = 2000

/**
 * La description d'une chaîne telle que la carte l'affiche (113, 04/11) : texte brut, sauts de
 * ligne normalisés, caractères de contrôle retirés, pas plus de deux sauts de ligne de suite ;
 * undefined si rien ne reste. Jamais de HTML : le texte est rendu comme du texte.
 */
export function youtubeChannelDescription(raw: string | null | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined
  const text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, DESCRIPTION_MAX)
    .trimEnd()
  return text || undefined
}

/** Ce que la carte montre d'une description avant « Lire la suite ». */
const PREVIEW_MAX_CHARS = 200
const PREVIEW_MAX_LINES = 3

/**
 * L'aperçu d'une description (04/11) : ses trois premières lignes au plus, coupées à 200
 * caractères sur une fin de mot ; `truncated` dit s'il reste quelque chose (« Lire la suite »).
 * Une règle sur le texte, pas une mesure de l'écran (règle v3-responsive).
 */
export function descriptionPreview(text: string): { preview: string; truncated: boolean } {
  const lines = text.split('\n')
  let preview = lines.slice(0, PREVIEW_MAX_LINES).join('\n').trimEnd()
  if (preview.length > PREVIEW_MAX_CHARS) {
    const cut = preview.slice(0, PREVIEW_MAX_CHARS)
    const lastSpace = cut.search(/\s\S*$/)
    preview = (lastSpace > PREVIEW_MAX_CHARS / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()
  }
  return preview.length < text.length ? { preview: `${preview}…`, truncated: true } : { preview: text, truncated: false }
}

/** La description de la première chaîne qui en a une, parmi les comptes d'une carte. */
export function profileYoutubeDescription(accounts: readonly MyNetworkAccount[]): string | null {
  return accounts.find((account) => account.network === 'youtube' && account.description)?.description ?? null
}

/** Les chaînes ajoutées aux comptes de la carte, après les autres ; une chaîne déjà là n'est pas doublée. */
export function withYoutubeChannels<T extends { accounts: MyNetworkAccount[] }>(
  profile: T,
  channels: readonly { channel_id: string; title: string | null; description?: string | null }[],
): T {
  const known = new Set(profile.accounts.filter((account) => account.network === 'youtube').map((account) => account.accountId))
  const added: MyNetworkAccount[] = []
  for (const channel of channels) {
    if (!CHANNEL_ID.test(channel.channel_id) || known.has(channel.channel_id)) continue
    known.add(channel.channel_id)
    const account: MyNetworkAccount = { network: 'youtube', accountId: channel.channel_id, handle: channel.title?.trim() || null, instance: null, followedViaGps: false }
    const description = youtubeChannelDescription(channel.description)
    added.push(description ? { ...account, description } : account)
  }
  return added.length > 0 ? { ...profile, accounts: [...profile.accounts, ...added] } : profile
}

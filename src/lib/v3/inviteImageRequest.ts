import { communityLookup, type CommunityCatalog } from '@/lib/v3/communities'
import { inviteFoundShown, type InviteData, type InviteScope } from '@/lib/v3/invite'
import type { InviteLayoutInput } from '@/lib/v3/inviteImageLayout'

/**
 * Quelle image dessiner, avec quels textes (10/12/2026, la galaxie) — pur, partagé par `GET /api/invite/image`,
 * sa vitrine de dev et l'image d'aperçu : hors de la carte (ou sans nom de communauté) la galaxie autour du
 * logo, `sub` ma sous-communauté de près, sinon ma communauté ; null pour `sub` sans sous-communauté (ou
 * sans son disque : la route rend 400). Les textes viennent de `v3Invite.image.*` (`t`).
 */
export type InviteImageTexts = {
  /** « MA PLACE SUR LA CARTE », « SUR GPS.SOCIAL ». */
  kicker: string
  /** « dans « C » » (déjà mis en forme), ou null. */
  within: string | null
  /** Le chiffre mis en forme (« 312 »), ou null sous 10. */
  count: string | null
  /** « contacts retrouvés sur Bluesky et Mastodon » (accordé au chiffre). */
  countLabel: string
  /** Sans chiffre : ce que l'image dit à la place. */
  noCount: string | null
  /** « Retrouvez les vôtres sur gps.social ». */
  tagline: string
  /** « Moi ». */
  me: string
}

export type InviteImageRequest = {
  layout: InviteLayoutInput
  texts: InviteImageTexts
  /** La teinte de ma communauté (`graph.communities.hue`) ; null hors de la carte. */
  hue: number | null
  /** Les teintes des autres amas : les lueurs des coins (A1, A4), la couronne de A3 ; celles du catalogue, dans l'ordre. */
  groupHues: (number | null)[]
  /** L'adresse de la photo (lue en base), passée à la garde ; null : « Moi ». */
  photo: string | null
  /** Vitrine de dev et image d'aperçu seulement : une photo déjà prête (data URL), sans appel réseau. */
  photoData?: string | null
}

export type InviteImageTranslate = (key: 'kicker' | 'kickerOutside' | 'within' | 'countLabel' | 'noCount' | 'taglineOutside' | 'me', values?: Record<string, string | number>) => string

/** Les amas de communautés de A3. */
export const INVITE_RING_GROUPS = 10

type Place = { key: string; size: number; x: number; y: number; r: number }

export function inviteImageRequest(
  scope: InviteScope,
  source: Pick<InviteData, 'found' | 'community' | 'sub'> & { subs: Place[]; siblings: Place[]; photo: string | null; me: { x: number; y: number } | null },
  catalog: CommunityCatalog | null,
  lang: 'fr' | 'en',
  t: InviteImageTranslate,
): InviteImageRequest | null {
  if (scope === 'sub' && (source.community === null || !source.sub)) return null
  const communities = communityLookup(catalog, lang)
  const found = inviteFoundShown(source.found)
  const count = found === null ? null : new Intl.NumberFormat(lang).format(found)
  const countLabel = t('countLabel', { count: found ?? 0 })
  const communityName = source.community === null ? null : communities.name(source.community)
  const subName = source.sub ? communities.subName(source.sub) : null
  const named = (sub: Place) => ({ ...sub, name: communities.subName(sub.key) })
  const others = (catalog?.communities ?? []).filter((c) => c.id !== source.community && !(catalog?.hidden ?? []).includes(c.id)).map((c) => c.hue)
  const base = { count, countLabel, tagline: t('taglineOutside'), me: t('me') }

  if (source.community === null || communityName === null) {
    return {
      layout: { kind: 'outside', groups: INVITE_RING_GROUPS },
      texts: { ...base, kicker: t('kickerOutside'), within: null, noCount: t('noCount') },
      hue: null,
      groupHues: others.slice(0, INVITE_RING_GROUPS),
      photo: null,
    }
  }
  const corner = others.slice(0, 4)
  const mine = source.sub ? source.subs.find((sub) => sub.key === source.sub) ?? null : null
  if (scope === 'sub' && source.sub && mine) {
    return {
      layout: { kind: 'sub', community: communityName, mine: named(mine), siblings: source.siblings.map(named), me: source.me },
      texts: { ...base, kicker: t('kicker'), within: t('within', { name: communityName }), noCount: t('noCount') },
      hue: communities.hue(source.community),
      groupHues: corner,
      photo: source.photo,
    }
  }
  if (scope === 'sub') return null
  return {
    layout: { kind: 'community', community: communityName, mine: source.sub ? { key: source.sub, name: subName } : null, subs: source.subs.map(named), me: source.me },
    texts: { ...base, kicker: t('kicker'), within: null, noCount: t('noCount') },
    hue: communities.hue(source.community),
    groupHues: corner,
    photo: source.photo,
  }
}

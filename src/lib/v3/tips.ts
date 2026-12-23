import { V3_APP_COMMUNITY_PATH, V3_APP_FEED_PATH, V3_APP_NETWORK_PATH, V3_APP_PATH, V3_APP_SEARCH_PATH, V3_PUBLIC_MAP_PATH } from './routes'
import type { UmamiEvent } from './umami'

/**
 * Le tutoriel, les astuces au premier passage sur un écran (10/12/2026) : une
 * bulle posée à côté de l'élément qu'elle montre (`TipBubble`), une à la fois, pour tout le monde.
 *
 * Règle pure, sans React : la table des astuces, l'écran d'un chemin, la mémoire sur l'appareil
 * (`op.v3.tips`, rien en base) et ce qui reste à montrer.
 *
 * Une astuce = un identifiant, un groupe (son écran : deux astuces au plus, la seconde suit « Suivant »),
 * les écrans où elle peut paraître et l'élément qu'elle montre, marqué `data-v3-tip="<id>"` par l'écran
 * lui-même (jamais une mesure en dur). L'élément absent ou hors de l'écran (liste vide, pas de position) :
 * l'astuce attend une autre visite.
 */

export const TIP_IDS = ['map_you', 'map_lasso', 'map_list', 'relations_here', 'relations_to_follow', 'feed_here', 'feed_tabs', 'feed_actions', 'search_field', 'discover_map', 'discover_feed', 'discover_join'] as const
export type TipId = (typeof TIP_IDS)[number]

/** Les écrans qui ont des astuces : Communautés, Relations, Feeds, Recherche ; `/discover`, sans compte (22/12). */
export type TipScreen = 'map' | 'relations' | 'feed' | 'search' | 'discover'

export type Tip = {
  id: TipId
  /** Les astuces d'un même groupe se suivent (« 1 / 2 », « Suivant »). */
  group: TipScreen
  /**
   * Les écrans où elle peut paraître. Feeds compte aussi sur l'accueil (`map`) : sur desktop, le feed
   * est dans le panneau de l'accueil ; sur mobile, l'accueil n'a pas de pastilles, rien ne s'y montre.
   */
  screens: readonly TipScreen[]
  /** Le texte dit « Touchez » sur mobile, « Cliquez » sur desktop (une clé par cas : `textDesktop`). */
  pointer: boolean
  /** Sur mobile seulement (« Ici, vos feeds » montre l'onglet de la barre du bas ; sur desktop, le feed est sur l'accueil). */
  mobileOnly?: boolean
  /** Ne vient qu'une fois cette astuce vue (« La carte ou la liste », au retour sur la carte après Relations). */
  after?: TipId
  /** La carte passe en vue Liste quand elle paraît (« La carte ou la liste » montre la liste, 11/12). */
  opensList?: boolean
  /** `/discover` (22/12) : sous le texte, trois choses qu'un compte permet (`accountIntro`, `account1` à `account3`). */
  account?: boolean
}

/** Les lignes « avec un compte » d'une astuce de `/discover`, dans l'ordre. */
export const TIP_ACCOUNT_KEYS = ['account1', 'account2', 'account3'] as const

/** L'ordre de la table est celui de l'affichage. */
export const TIPS: readonly Tip[] = [
  { id: 'map_you', group: 'map', screens: ['map'], pointer: true },
  { id: 'map_lasso', group: 'map', screens: ['map'], pointer: true },
  { id: 'map_list', group: 'map', screens: ['map'], pointer: true, after: 'relations_here', opensList: true },
  { id: 'relations_here', group: 'relations', screens: ['relations'], pointer: true },
  { id: 'relations_to_follow', group: 'relations', screens: ['relations'], pointer: false },
  { id: 'feed_here', group: 'feed', screens: ['feed'], pointer: false, mobileOnly: true },
  { id: 'feed_tabs', group: 'feed', screens: ['feed', 'map'], pointer: false },
  { id: 'feed_actions', group: 'feed', screens: ['feed', 'map'], pointer: false },
  { id: 'search_field', group: 'search', screens: ['search'], pointer: false },
  // Le petit tuto de `/discover` (22/12) : une communauté de la carte, le feed, « Calculer ma position → ».
  { id: 'discover_map', group: 'discover', screens: ['discover'], pointer: true, account: true },
  { id: 'discover_feed', group: 'discover', screens: ['discover'], pointer: false, account: true },
  { id: 'discover_join', group: 'discover', screens: ['discover'], pointer: false, account: true },
]

/** Le repère posé sur l'élément montré. */
export const TIP_ATTRIBUTE = 'data-v3-tip'

export function tipSelector(id: TipId): string {
  return `[${TIP_ATTRIBUTE}="${id}"]`
}

/**
 * Une variante du texte, posée par l'écran sur l'élément montré (17/12 : `relations_to_follow` en
 * reconnexion automatique, `auto`) : la bulle dit `tips.<id>.text_<variante>` au lieu de `text`.
 */
export const TIP_VARIANT_ATTRIBUTE = 'data-v3-tip-variant'
export const TIP_VARIANTS = ['auto'] as const
export type TipVariant = (typeof TIP_VARIANTS)[number]

/** Les attributs à poser sur l'élément montré (`{...tipAnchor('feed_tabs')}`). */
export function tipAnchor(id: TipId | null | undefined, variant?: TipVariant): Record<string, string> {
  if (!id) return {}
  return variant ? { [TIP_ATTRIBUTE]: id, [TIP_VARIANT_ATTRIBUTE]: variant } : { [TIP_ATTRIBUTE]: id }
}

/** La variante d'une valeur d'attribut lue sur l'élément ; inconnue ou absente : null. */
export function tipVariantOf(value: string | null | undefined): TipVariant | null {
  return (TIP_VARIANTS as readonly string[]).includes(value ?? '') ? (value as TipVariant) : null
}

const LOCALE_PREFIX = /^\/[a-z]{2,3}(?=\/|$)/

/**
 * L'écran d'un chemin, avec ou sans préfixe de locale : la carte (`/app`, `/app/communaute` — l'accueil
 * desktop), Relations, Feeds, la Recherche. Leurs sous-pages et le reste de l'app (Réglages, don, fiche
 * d'un post…) : aucune astuce.
 */
export function tipScreenForPath(pathname: string | null | undefined): TipScreen | null {
  if (!pathname) return null
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  for (const path of [trimmed, trimmed.replace(LOCALE_PREFIX, '')]) {
    if (path === V3_APP_PATH || path === V3_APP_COMMUNITY_PATH) return 'map'
    if (path === V3_APP_NETWORK_PATH) return 'relations'
    if (path === V3_APP_FEED_PATH) return 'feed'
    if (path === V3_APP_SEARCH_PATH) return 'search'
    if (path === V3_PUBLIC_MAP_PATH) return 'discover'
  }
  return null
}

// ── La mémoire sur l'appareil ────────────────────────────────────────────────────────────────────

/**
 * `localStorage`, comme le thème : gardée à la déconnexion (jamais dans `clearUserCache`) ; sur un autre
 * appareil, les astuces reviennent. `off` : l'interrupteur « Tutoriel d'utilisation » éteint (ou « Passer
 * les astuces ») ; `seen` : les astuces vues (« Compris », « Suivant », ✕).
 */
export const TIPS_STORAGE_KEY = 'op.v3.tips'
/** Annoncé sur `window` à chaque écriture : la bulle et l'interrupteur des Réglages restent d'accord. */
export const TIPS_CHANGE_EVENT = 'op:v3-tips'
/** Annoncé sur `window` par la bulle d'une astuce `opensList` : la carte des communautés passe en vue Liste. */
export const TIP_LIST_VIEW_EVENT = 'op:v3-tip-list-view'

export type TipsState = { off: boolean; seen: TipId[] }

export const DEFAULT_TIPS_STATE: TipsState = { off: false, seen: [] }

function isTipId(value: unknown): value is TipId {
  return typeof value === 'string' && (TIP_IDS as readonly string[]).includes(value)
}

/** Lecture tolérante : une valeur abîmée ou d'une autre version = rien de vu, astuces allumées. */
export function parseTipsState(raw: string | null | undefined): TipsState {
  if (!raw) return DEFAULT_TIPS_STATE
  try {
    const value = JSON.parse(raw) as { off?: unknown; seen?: unknown }
    const seen = Array.isArray(value?.seen) ? [...new Set(value.seen.filter(isTipId))] : []
    return { off: value?.off === true, seen }
  } catch {
    return DEFAULT_TIPS_STATE
  }
}

export function withTipSeen(state: TipsState, id: TipId): TipsState {
  return state.seen.includes(id) ? state : { ...state, seen: [...state.seen, id] }
}

/** « Passer les astuces », ou l'interrupteur éteint : plus aucune astuce sur l'appareil. */
export function withTipsOff(state: TipsState): TipsState {
  return { ...state, off: true }
}

/**
 * « Passer les astuces » ou ✕ sur `/discover` : ses astuces seulement. Qui crée un compte ensuite sur le même appareil
 * garde le tutoriel de l'app.
 */
export function withDiscoverTipsSeen(state: TipsState): TipsState {
  return TIPS.filter((tip) => tip.group === 'discover').reduce((next, tip) => withTipSeen(next, tip.id), state)
}

/** L'interrupteur rallumé, ou « Revoir les astuces » : tout revient, écran par écran. */
export function withTipsOn(): TipsState {
  return { off: false, seen: [] }
}

export function readTipsState(): TipsState {
  try {
    return parseTipsState(window.localStorage.getItem(TIPS_STORAGE_KEY))
  } catch {
    return DEFAULT_TIPS_STATE
  }
}

export function writeTipsState(next: TipsState): TipsState {
  try {
    window.localStorage.setItem(TIPS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Stockage refusé : le choix vaut pour la page, pas au-delà.
  }
  try {
    window.dispatchEvent(new CustomEvent(TIPS_CHANGE_EVENT, { detail: next }))
  } catch {
    // Hors navigateur : rien à prévenir.
  }
  return next
}

// ── Ce qui reste à montrer ───────────────────────────────────────────────────────────────────────

/**
 * Les astuces de cet écran pas encore vues, dans l'ordre de la table ; aucune si le tutoriel est éteint. Sur
 * desktop, sans celles du mobile seulement.
 */
export function pendingTips(state: TipsState, screen: TipScreen | null, desktop = false): Tip[] {
  if (state.off || screen === null) return []
  return TIPS.filter((tip) => tip.screens.includes(screen) && !state.seen.includes(tip.id) && eligible(state, tip, desktop))
}

/** Une astuce possible ici : pas du mobile seul sur desktop, et celle qu'elle suit (`after`) déjà vue. */
function eligible(state: TipsState, tip: Tip, desktop: boolean): boolean {
  return !(desktop && tip.mobileOnly) && (!tip.after || state.seen.includes(tip.after))
}

/**
 * D'un écran à l'autre (11/12). La dernière astuce d'un écran dit « Suivant », qui ouvre l'écran suivant ; là, une
 * astuce montre où l'on est, puis viennent celles de l'écran. La carte mène au Feed (après « Vous » et le « @ » ;
 * mobile seulement : sur desktop, le feed est sur l'accueil), le Feed à Relations (après ses astuces ; sur desktop,
 * celles du feed de l'accueil), Relations de retour à la carte (« La carte ou la liste », sur le bouton qui passe de
 * l'une à l'autre), la carte à la Recherche (son champ), la Recherche de retour à la carte, en vue Liste, sans
 * astuce d'arrivée : le tutoriel finit là (`opensList`). Pas si l'astuce d'arrivée a déjà été vue, ni si elle
 * n'existe pas sur l'appareil (`mobileOnly`).
 */
const TIP_HANDOFFS = [
  { from: ['map_lasso'], after: 'map_you', to: 'feed_here', screen: 'feed', path: V3_APP_FEED_PATH },
  { from: ['feed_tabs', 'feed_actions'], after: 'feed_tabs', to: 'relations_here', screen: 'relations', path: V3_APP_NETWORK_PATH },
  { from: ['relations_here', 'relations_to_follow'], after: 'relations_here', to: 'map_list', screen: 'map', path: V3_APP_COMMUNITY_PATH },
  { from: ['map_list'], after: 'map_list', to: 'search_field', screen: 'search', path: V3_APP_SEARCH_PATH },
  { from: ['search_field'], after: 'map_list', to: null, screen: 'map', path: V3_APP_COMMUNITY_PATH, opensList: true },
] as const satisfies readonly { from: readonly TipId[]; after: TipId; to: TipId | null; screen: TipScreen; path: string; opensList?: boolean }[]

/** `tip_<astuce>_to_<écran>` : « Suivant » qui ouvre l'onglet suivant (en plus de `tip_<astuce>_done`). */
export const TIP_HANDOFF_EVENTS = TIP_HANDOFFS.flatMap((handoff) => handoff.from.map((from) => `tip_${from}_to_${handoff.screen}` as const))
export type TipHandoffEvent = (typeof TIP_HANDOFF_EVENTS)[number]

/** `opensList` : la carte d'arrivée s'ouvre en vue Liste. */
export type TipHandoff = { path: string; event: TipHandoffEvent; opensList: boolean }

/** Où mène « Suivant » de la dernière astuce de l'écran ; null : « Compris », on reste là. */
export function tipHandoff(state: TipsState, id: TipId, desktop: boolean): TipHandoff | null {
  if (state.off) return null
  for (const handoff of TIP_HANDOFFS) {
    if (!(handoff.from as readonly TipId[]).includes(id)) continue
    if (handoff.to !== null && desktop && tipById(handoff.to).mobileOnly) return null
    if (!state.seen.includes(handoff.after) || (handoff.to !== null && state.seen.includes(handoff.to))) return null
    return { path: handoff.path, event: `tip_${id}_to_${handoff.screen}` as TipHandoffEvent, opensList: 'opensList' in handoff && handoff.opensList === true }
  }
  return null
}

/**
 * La suite qui commence à `tip` : elle et les astuces suivantes de son groupe pas encore vues
 * (« 1 / 2 », « Suivant »). Une seule : ni compteur, ni « Suivant ».
 */
export function tipSeries(state: TipsState, tip: Tip, desktop = false): TipId[] {
  const group = TIPS.filter((candidate) => candidate.group === tip.group)
  const from = group.findIndex((candidate) => candidate.id === tip.id)
  return group
    .slice(from)
    .filter((candidate) => candidate.id === tip.id || (!state.seen.includes(candidate.id) && eligible(state, candidate, desktop)))
    .map((candidate) => candidate.id)
}

export function tipById(id: TipId): Tip {
  return TIPS.find((tip) => tip.id === id) as Tip
}

// ── Umami (la liste du cadrage §5, telle quelle) ───────────────────────────────────

/** `tip_<id>_shown` (la bulle affichée, une fois), `_done` (« Compris », « Suivant » ou ✕), `_skip` (« Passer les astuces »). */
export const TIP_EVENT_KINDS = ['shown', 'done', 'skip'] as const
export type TipEventKind = (typeof TIP_EVENT_KINDS)[number]

export function tipEvent(id: TipId, kind: TipEventKind): UmamiEvent {
  return `tip_${id}_${kind}` as UmamiEvent
}


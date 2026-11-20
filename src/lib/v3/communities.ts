/**
 * Communautés du graphe — lues en base, par version (C6, migration 076 : `graph.communities`).
 *
 * Aucun numéro de communauté n'est écrit dans le code : la liste, les noms (fr, en) et la teinte de
 * chaque communauté de la version en cours viennent de la base (`communityCatalogService`, Redis),
 * le layout de l'app les donne aux écrans (`CommunitiesProvider`, `useCommunities`). Un recalcul du
 * graphe peut en donner plus de dix et renuméroter : `graph.set_current_version` refuse une version
 * dont une communauté n'a pas de nom (16/10) — un numéro de la version a donc toujours un nom
 * et une teinte. Un numéro hors de la version (contact hors graphe, cache d'une ancienne version) :
 * rien (pas d'étiquette, anneau neutre).
 *
 * Couleurs : une PALETTE de `HUE_COUNT` teintes, tokens `--color-hue-N` / `--color-text-on-hue-N`
 * (src/app/tokens.css, visibles sur /dev/tokens) ; la base donne à chaque communauté un numéro de
 * teinte (076 : deux voisines diffèrent). Les classes sont écrites en toutes lettres : Tailwind ne
 * génère que ce qu'il lit dans les sources.
 *
 * Les pastilles de l'écran Feeds, les étiquettes de Relations, la recherche, la fiche et la carte
 * lisent toutes ce catalogue.
 */

/** Taille de la palette : tokens --color-hue-0..17, CHECK de graph.communities.hue (076, 079). */
export const HUE_COUNT = 18

export type CommunityNames = { fr: string; en: string }

/** Une communauté de la version en cours. */
export type CatalogCommunity = {
  /** `community` de la table de nœuds de la version. */
  id: number
  /**
   * Le nom affiché partout : le nom COURT de la base (083 : `short_fr`, `short_en`) s'il existe,
   * sinon le nom long (`name_fr`, `name_en`).
   */
  name: CommunityNames
  /**
   * Le nom long quand un nom court est affiché (19/10 : résumer sans perdre l'information) :
   * sous le titre de la fiche et des cartes de la vue Liste, et cherché par la recherche. Absent ou
   * null : pas de nom court, le nom affiché est déjà le long.
   */
  description?: CommunityNames | null
  /** Numéro de teinte de la palette (0..HUE_COUNT-1) ; null : pas encore attribuée (couleur neutre). */
  hue: number | null
}

/**
 * Une sous-communauté NOMMÉE de la version en cours (C5, 081 : `graph.sub_communities`). Une
 * sous-communauté sans ligne n'a pas de nom (19/10 : elle s'affiche quand même, sans nom).
 * Pas de nom court ni de teinte : elle prend la couleur de sa communauté.
 */
export type CatalogSubCommunity = {
  /** `sub_community` de la table de nœuds : `C.k`. */
  key: string
  community: number
  name: CommunityNames
}

export type CommunityCatalog = {
  /** `graph.versions.id` de la version en cours. */
  version: number
  /** Par numéro croissant. */
  communities: CatalogCommunity[]
  /** Les sous-communautés nommées (C5), par communauté puis par numéro. Absent : aucune. */
  subCommunities?: CatalogSubCommunity[]
  /**
   * Les numéros masqués de la version (159 : `graph.communities.hidden`, « Contenus adultes »), absents
   * de `communities` et de `subCommunities` : les routes qui lisent le graphe sans le catalogue
   * (bulles, disques, parts de Relations, ma communauté dans Feeds) les retirent. Absent : aucun.
   */
  hidden?: number[]
}

export type CommunityStyle = {
  /** Anneau de l'avatar. */
  ring: string
  /** Étiquette pleine : fond + texte lisible dessus. */
  tag: string
  /** Pastille de « Communautés de vos followers » : fond à 12 %. */
  chip: string
  /** Point de couleur. */
  dot: string
  /** Icône à la couleur de la communauté (carte de communauté de la recherche). */
  icon: string
}

/** Par numéro de teinte : la palette, pas les communautés. */
const HUE_STYLES: readonly CommunityStyle[] = [
  { ring: 'border-hue-0', tag: 'bg-hue-0 text-on-hue-0', chip: 'bg-hue-0/12', dot: 'bg-hue-0', icon: 'text-hue-0' },
  { ring: 'border-hue-1', tag: 'bg-hue-1 text-on-hue-1', chip: 'bg-hue-1/12', dot: 'bg-hue-1', icon: 'text-hue-1' },
  { ring: 'border-hue-2', tag: 'bg-hue-2 text-on-hue-2', chip: 'bg-hue-2/12', dot: 'bg-hue-2', icon: 'text-hue-2' },
  { ring: 'border-hue-3', tag: 'bg-hue-3 text-on-hue-3', chip: 'bg-hue-3/12', dot: 'bg-hue-3', icon: 'text-hue-3' },
  { ring: 'border-hue-4', tag: 'bg-hue-4 text-on-hue-4', chip: 'bg-hue-4/12', dot: 'bg-hue-4', icon: 'text-hue-4' },
  { ring: 'border-hue-5', tag: 'bg-hue-5 text-on-hue-5', chip: 'bg-hue-5/12', dot: 'bg-hue-5', icon: 'text-hue-5' },
  { ring: 'border-hue-6', tag: 'bg-hue-6 text-on-hue-6', chip: 'bg-hue-6/12', dot: 'bg-hue-6', icon: 'text-hue-6' },
  { ring: 'border-hue-7', tag: 'bg-hue-7 text-on-hue-7', chip: 'bg-hue-7/12', dot: 'bg-hue-7', icon: 'text-hue-7' },
  { ring: 'border-hue-8', tag: 'bg-hue-8 text-on-hue-8', chip: 'bg-hue-8/12', dot: 'bg-hue-8', icon: 'text-hue-8' },
  { ring: 'border-hue-9', tag: 'bg-hue-9 text-on-hue-9', chip: 'bg-hue-9/12', dot: 'bg-hue-9', icon: 'text-hue-9' },
  { ring: 'border-hue-10', tag: 'bg-hue-10 text-on-hue-10', chip: 'bg-hue-10/12', dot: 'bg-hue-10', icon: 'text-hue-10' },
  { ring: 'border-hue-11', tag: 'bg-hue-11 text-on-hue-11', chip: 'bg-hue-11/12', dot: 'bg-hue-11', icon: 'text-hue-11' },
  { ring: 'border-hue-12', tag: 'bg-hue-12 text-on-hue-12', chip: 'bg-hue-12/12', dot: 'bg-hue-12', icon: 'text-hue-12' },
  { ring: 'border-hue-13', tag: 'bg-hue-13 text-on-hue-13', chip: 'bg-hue-13/12', dot: 'bg-hue-13', icon: 'text-hue-13' },
  { ring: 'border-hue-14', tag: 'bg-hue-14 text-on-hue-14', chip: 'bg-hue-14/12', dot: 'bg-hue-14', icon: 'text-hue-14' },
  { ring: 'border-hue-15', tag: 'bg-hue-15 text-on-hue-15', chip: 'bg-hue-15/12', dot: 'bg-hue-15', icon: 'text-hue-15' },
  { ring: 'border-hue-16', tag: 'bg-hue-16 text-on-hue-16', chip: 'bg-hue-16/12', dot: 'bg-hue-16', icon: 'text-hue-16' },
  { ring: 'border-hue-17', tag: 'bg-hue-17 text-on-hue-17', chip: 'bg-hue-17/12', dot: 'bg-hue-17', icon: 'text-hue-17' },
]

/** Une communauté sans teinte attribuée : les classes neutres (comme un contact hors graphe). */
const NEUTRAL_STYLE: CommunityStyle = {
  ring: 'border-interactive/30',
  tag: 'bg-interactive-soft text-on-bg',
  chip: 'bg-interactive-soft',
  dot: 'bg-interactive/30',
  icon: 'text-interactive',
}

/** Contact hors graphe (community null) ou numéro hors de la version : anneau neutre, pas d'étiquette. */
export const NO_COMMUNITY_RING = NEUTRAL_STYLE.ring

export function isHue(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < HUE_COUNT
}

/** Les classes d'une teinte ; neutres hors palette. */
export function hueStyle(hue: number | null | undefined): CommunityStyle {
  return isHue(hue) ? HUE_STYLES[hue] : NEUTRAL_STYLE
}

/** Le nom dans la langue de l'écran : le français pour `fr…`, l'anglais sinon. */
export function communityName(names: CommunityNames, locale: string): string {
  return locale.toLowerCase().startsWith('fr') ? names.fr : names.en
}

/** Ce que lisent les écrans : un numéro de la version → son nom, sa teinte, ses classes. */
export type CommunityLookup = {
  /** `graph.versions.id` du catalogue ; null : catalogue illisible. */
  version: number | null
  /** Les numéros de la version, par ordre croissant. */
  ids: readonly number[]
  has: (community: number | null | undefined) => community is number
  /** Nom dans la langue de l'écran ; null hors de la version. */
  name: (community: number | null | undefined) => string | null
  /** Nom long dans la langue de l'écran, quand le nom affiché est le court ; null sinon. */
  description: (community: number | null | undefined) => string | null
  /** Numéro de teinte ; null hors de la version ou sans teinte (couleur neutre). */
  hue: (community: number | null | undefined) => number | null
  /** Classes ; null hors de la version. */
  style: (community: number | null | undefined) => CommunityStyle | null
  /** Nom d'une sous-communauté (`C.k`) dans la langue de l'écran ; null : sans nom ou inconnue. */
  subName: (key: string | null | undefined) => string | null
}

export function communityLookup(catalog: CommunityCatalog | null, locale: string): CommunityLookup {
  const byId = new Map((catalog?.communities ?? []).map((c) => [c.id, c]))
  const subs = new Map((catalog?.subCommunities ?? []).map((s) => [s.key, s]))
  const has = (community: number | null | undefined): community is number =>
    typeof community === 'number' && byId.has(community)
  return {
    version: catalog?.version ?? null,
    ids: [...byId.keys()].sort((a, b) => a - b),
    has,
    name: (community) => (has(community) ? communityName(byId.get(community)!.name, locale) : null),
    description: (community) => {
      const description = has(community) ? byId.get(community)!.description : null
      return description ? communityName(description, locale) : null
    },
    hue: (community) => {
      const hue = has(community) ? byId.get(community)!.hue : null
      return isHue(hue) ? hue : null
    },
    style: (community) => (has(community) ? hueStyle(byId.get(community)!.hue) : null),
    subName: (key) => {
      const sub = key ? subs.get(key) : undefined
      // Une sous-communauté d'une communauté hors catalogue (masquée, 159) n'a pas de nom.
      return sub && byId.has(sub.community) ? communityName(sub.name, locale) : null
    },
  }
}

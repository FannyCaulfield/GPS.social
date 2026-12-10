/**
 * Inviter son réseau (10/12/2026 ; état : `docs/etat/ETAT_invitation.md`) — ce qui ne touche ni au
 * navigateur ni à la base : le lien, le chiffre montré, le choix du texte et de la description de
 * l'image, les liens d'« Ailleurs », la règle du bandeau. Lu par le navigateur ET par les routes
 * (`/api/invite`, `/api/invite/image`).
 */

/** Ce que la personne partage : sa communauté (A1) ou sa sous-communauté (A4). */
export type InviteScope = 'community' | 'sub';
export const INVITE_SCOPES = ['community', 'sub'] as const satisfies readonly InviteScope[];

/** D'où la sheet est ouverte (Umami : un nom par entrée, posé par l'entrée elle-même). */
export type InviteFrom = 'banner' | 'settings' | 'rail' | 'mecard';

/**
 * Le lien du texte : la landing, sans identifiant (10/12). `https://gps.social/?via=invitation` ne garde
 * pas son paramètre (la home redirige vers `/landing` sans lui, vérifié dans le code le 10/12) : le
 * lien vise donc `/landing` directement (next-intl ajoute la langue en gardant le `?`).
 */
export const INVITE_LANDING_PARAM = 'via';
export const INVITE_LANDING_VALUE = 'invitation';
export const INVITE_LINK = `https://gps.social/landing?${INVITE_LANDING_PARAM}=${INVITE_LANDING_VALUE}`;
/** Ce que l'image écrit en bas, sans `https://`. */
export const INVITE_SITE = 'gps.social';

/** Pas de chiffre sous 10 contacts retrouvés (Fanny, 10/12). */
export const INVITE_FOUND_MIN = 10;

/** Le chiffre à montrer, ou null (moins de 10, ou illisible). */
export function inviteFoundShown(found: number | null | undefined): number | null {
  return typeof found === 'number' && Number.isFinite(found) && found >= INVITE_FOUND_MIN ? Math.floor(found) : null;
}

/** Une sous-communauté et sa taille (le rayon du calcul, 085, sinon l'estimation de la carte). */
export type InviteSub = { key: string; size: number };

/**
 * GET /api/invite — de quoi écrire le texte et choisir l'image. `community` null : hors de la carte.
 * `sub` : ma sous-communauté, seulement sur mon nœud X (`map/me`, `source: node`). `subs` : les 6 plus
 * grosses de ma communauté, plus la mienne ; `siblings` : les 5 plus grosses autres que la mienne (A4).
 * Noms et teintes : lus par le front dans `useCommunities()`.
 */
export type InviteData = {
  found: number | null;
  community: number | null;
  sub: string | null;
  subs: InviteSub[];
  siblings: InviteSub[];
  hasPhoto: boolean;
};

export const INVITE_SUBS_MAX = 6;
export const INVITE_SIBLINGS_MAX = 5;

/** Côté serveur seulement (l'image) : le disque d'une sous-communauté, coordonnées du graphe. */
export type InviteSubPlace = InviteSub & { x: number; y: number; r: number };

/** Les plus grosses d'abord (à taille égale, la clé), puis la mienne si elle n'y est pas. */
export function pickInviteSubs<T extends InviteSub>(all: readonly T[], mine: string | null): { subs: T[]; siblings: T[] } {
  const sorted = [...all].sort((a, b) => b.size - a.size || a.key.localeCompare(b.key));
  const subs = sorted.slice(0, INVITE_SUBS_MAX);
  const own = mine ? sorted.find((sub) => sub.key === mine) : undefined;
  if (own && !subs.some((sub) => sub.key === own.key)) subs.push(own);
  const siblings = sorted.filter((sub) => sub.key !== mine).slice(0, INVITE_SIBLINGS_MAX);
  return { subs, siblings };
}

/** Le partage voulu, ramené à ce qui est possible : sans sous-communauté, la communauté. */
export function inviteScopeFor(wanted: InviteScope, data: Pick<InviteData, 'community' | 'sub'> | null): InviteScope {
  return wanted === 'sub' && data?.community != null && data.sub ? 'sub' : 'community';
}

/** La clé du texte du post (`v3Invite.post.<clé>`) : communauté, sous-communauté, hors de la carte ; avec ou sans chiffre. */
export type InvitePostKey = 'community' | 'communityNoCount' | 'sub' | 'subNoCount' | 'outside' | 'outsideNoCount';

export function invitePostKey(scope: InviteScope, place: { community: string | null; sub: string | null }, found: number | null): InvitePostKey {
  const base = place.community === null ? 'outside' : scope === 'sub' && place.sub ? 'sub' : 'community';
  return found === null ? (`${base}NoCount` as InvitePostKey) : base;
}

/**
 * Un nom de communauté dans le texte du post : 40 caractères au plus (« … » au bout), pour que chaque
 * variante tienne dans les 300 caractères de Bluesky, lien compris, quels que soient les noms.
 */
export const INVITE_NAME_MAX = 40;

export function inviteShortName(name: string | null): string | null {
  if (name === null) return null;
  const chars = Array.from(name.trim());
  return chars.length <= INVITE_NAME_MAX ? chars.join('') : `${chars.slice(0, INVITE_NAME_MAX - 1).join('').trimEnd()}…`;
}

/** La description de l'image (`v3Invite.imageAlt.<clé>`), le chiffre ajouté à part (`imageAlt.count`). */
export type InviteAltKey = 'community' | 'communityWithSub' | 'sub' | 'outside';

export function inviteAltKey(scope: InviteScope, place: { community: string | null; sub: string | null }): InviteAltKey {
  if (place.community === null) return 'outside';
  if (scope === 'sub' && place.sub) return 'sub';
  return place.sub ? 'communityWithSub' : 'community';
}

/** LinkedIn ne prend qu'une adresse (le texte se colle à part). */
export function linkedInShareUrl(link: string = INVITE_LINK): string {
  return `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(link)}`;
}

/** X : le texte entier (lien compris), modifiable chez X. */
export function xShareUrl(text: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}

/** Le nom du fichier de l'image (téléchargée, partagée). */
export const INVITE_IMAGE_FILENAME = 'gps-social-invitation.png';

// ── Le bandeau « Vos contacts ne sont pas tous ici. Invitez-les » ───────────────────────────────

/** Les onglets qui comptent : Communauté, Feeds, Relations (sur desktop, l'accueil vaut les deux premiers). */
export const INVITE_TABS = ['community', 'feed', 'relations'] as const;
export type InviteTab = (typeof INVITE_TABS)[number];

/**
 * Retenu sur l'appareil (`localStorage`), jamais en base (choix de la session, 10/12) :
 * - `visits` : les onglets ouverts sur `/app` (une fois par `sessionStorage`) ;
 * - `seen` : les onglets vus ; `allSeenVisit` : la visite où le troisième l'a été ;
 * - `shownVisit` : la visite où le bandeau s'est montré (une seule) ; `done` : touché ou fermé.
 */
export type InviteDeviceState = {
  visits: number;
  seen: InviteTab[];
  allSeenVisit?: number;
  shownVisit?: number;
  done?: boolean;
};

export const EMPTY_INVITE_STATE: InviteDeviceState = { visits: 0, seen: [] };

/** L'état relu, nettoyé (toute valeur inattendue est ignorée). */
export function parseInviteState(raw: string | null): InviteDeviceState {
  try {
    const value = raw ? (JSON.parse(raw) as Partial<InviteDeviceState>) : {};
    const int = (n: unknown) => (typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined);
    return {
      visits: int(value.visits) ?? 0,
      seen: Array.isArray(value.seen) ? INVITE_TABS.filter((tab) => (value.seen as unknown[]).includes(tab)) : [],
      allSeenVisit: int(value.allSeenVisit),
      shownVisit: int(value.shownVisit),
      done: value.done === true ? true : undefined,
    };
  } catch {
    return { ...EMPTY_INVITE_STATE };
  }
}

/** Les onglets d'une page de l'app : Communauté, Feeds, Relations ; sur desktop, l'accueil (la carte et le feed). */
export function inviteTabsOf(tab: 'map' | 'network' | 'feed' | 'settings' | null, desktop: boolean): InviteTab[] {
  if (tab === 'map') return desktop ? ['community', 'feed'] : ['community'];
  if (tab === 'feed') return desktop ? ['community', 'feed'] : ['feed'];
  if (tab === 'network') return ['relations'];
  return [];
}

/** Des onglets vus de plus : retient la visite où le dernier des trois l'a été. */
export function withInviteTabsSeen(state: InviteDeviceState, tabs: readonly InviteTab[]): InviteDeviceState {
  const seen = INVITE_TABS.filter((tab) => state.seen.includes(tab) || tabs.includes(tab));
  if (seen.length === state.seen.length) return state;
  const allSeen = seen.length === INVITE_TABS.length;
  return { ...state, seen, allSeenVisit: allSeen && state.allSeenVisit === undefined ? state.visits : state.allSeenVisit };
}

/**
 * Le bandeau se montre-t-il à cette visite ? Une seule fois : à une visite qui suit celle où les trois
 * onglets ont été vus, jamais à une visite où le bandeau de l'avis beta est dû (il attend une autre
 * visite) ; montré, il reste le temps de sa visite, jusqu'au toucher ou à la croix.
 */
export function inviteBannerVisible(state: InviteDeviceState, { surveyDue }: { surveyDue: boolean }): boolean {
  if (state.done) return false;
  if (state.shownVisit !== undefined) return state.shownVisit === state.visits;
  if (state.allSeenVisit === undefined || state.visits <= state.allSeenVisit) return false;
  return !surveyDue;
}

// ── L'arrivée par le lien d'une invitation ───────────────────────────────────────────────────────

/** L'adresse porte-t-elle `?via=invitation` ? */
export function isInvitationArrival(search: string): boolean {
  try {
    return new URLSearchParams(search).get(INVITE_LANDING_PARAM) === INVITE_LANDING_VALUE;
  } catch {
    return false;
  }
}

/** La même adresse sans `via` (les autres paramètres et le `#` gardés), pour `history.replaceState`. */
export function withoutInvitationParam(href: string): string {
  const url = new URL(href);
  url.searchParams.delete(INVITE_LANDING_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

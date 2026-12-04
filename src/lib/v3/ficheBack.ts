import type { ProfileSource } from './umami';
import type { HomeSelection } from './desktop';

/**
 * Desktop — la flèche « ← » de la fiche d'une communauté ou d'une sous-communauté dans le panneau
 * (09/11 : revenir à la vue précédente ; le ✕ ferme tout). Ce module garde :
 *
 * - **d'où vient la fiche** (`FicheBack`) : la fiche de sa communauté (une pilule de sous-communauté),
 *   une carte de profil (son étiquette de communauté), ou une page (la Recherche, Relations) ;
 * - **le billet de retour d'une carte de profil** : la carte se ferme quand sa fiche s'ouvre ; la flèche
 *   arme le billet, et l'écran qui avait ouvert la carte (Recherche, Relations, feed, carte, fiche) la
 *   rouvre — même après un changement de page (il se remonte, d'où la mémoire du module).
 *
 * En mémoire du navigateur seulement ; rien n'est écrit dans un stockage.
 */

export type FicheBack =
  /** Une sous-communauté ouverte depuis la fiche de sa communauté (ou l'inverse) : « ← <nom> ». */
  | { kind: 'fiche'; selection: { community: number; sub: string | null } }
  /** Ouverte depuis l'étiquette d'une carte de profil : « ← <nom du compte> », la carte rouverte. */
  | {
      kind: 'profile';
      name: string;
      source: ProfileSource;
      key: string;
      path: string;
      selection: HomeSelection;
      /** La carte avait été ouverte depuis le feed de `selection` (04/12) : la flèche rouvre ce feed, pas sa fiche. */
      feed?: boolean;
    }
  /** Ouverte depuis une page du panneau (la carte d'une communauté de la recherche…) : « ← La recherche ». */
  | { kind: 'page'; page: 'search' | 'relations' };

/** Un élément de la piste : la fiche (sa clé) et d'où elle vient (null : nulle part, le ✕ seul). */
export type FicheTrailEntry = { key: string; back: FicheBack | null };

/** Ce qui est noté juste avant une navigation n'a de sens que pour la fiche qui s'ouvre aussitôt. */
export const FICHE_NOTE_FRESH_MS = 3000;
/** Le billet armé attend que l'écran se remonte et relise sa liste. */
export const PROFILE_RETURN_FRESH_MS = 10_000;

/* ── La carte de profil ouverte, par écran ──────────────────────────────── */

const lastOpened = new Map<ProfileSource, { owner: string; key: string; payload: unknown }>();

/**
 * Un écran qui ouvre une carte de profil dit laquelle, et de quoi la rouvrir. `owner` : ce qui l'a
 * ouverte, quand un écran en ouvre de deux sortes (le feed : l'auteur d'un post, une personne morale).
 */
export function rememberProfileOpen<T>(source: ProfileSource, owner: string, key: string, payload: T): void {
  lastOpened.set(source, { owner, key, payload });
}

/* ── La fiche ouverte depuis une carte de profil ────────────────────────── */

let profileNote: { back: Extract<FicheBack, { kind: 'profile' }>; at: number } | null = null;

/**
 * L'étiquette de communauté d'une carte de profil, sur desktop, juste avant d'ouvrir la fiche : la carte
 * qu'on quitte (celle que l'écran `source` a ouverte en dernier). Rien si l'écran ne l'a pas notée.
 */
export function noteProfileBeforeFiche(source: ProfileSource, name: string, path: string, selection: HomeSelection, feed = false): void {
  const back = profileFicheBack(source, name, path, selection, feed);
  profileNote = back ? { back, at: Date.now() } : null;
}

/**
 * Le retour vers la carte de profil quittée pour une fiche (son étiquette de communauté, ou une bulle de la
 * carte cliquée pendant qu'elle est ouverte dans le panneau, 04/12) ; null si son écran ne l'a pas notée.
 */
export function profileFicheBack(source: ProfileSource, name: string, path: string, selection: HomeSelection, feed = false): Extract<FicheBack, { kind: 'profile' }> | null {
  const opened = lastOpened.get(source);
  if (!opened) return null;
  const back: Extract<FicheBack, { kind: 'profile' }> = { kind: 'profile', name, source, key: opened.key, path, selection };
  if (feed && selection !== null) back.feed = true;
  return back;
}

/** La note de la carte de profil quittée, une fois, si elle est fraîche. */
export function takeProfileNote(now = Date.now()): Extract<FicheBack, { kind: 'profile' }> | null {
  const note = profileNote;
  profileNote = null;
  return note && now - note.at < FICHE_NOTE_FRESH_MS ? note.back : null;
}

/* ── Le billet de retour ────────────────────────────────────────────────── */

let ticket: { source: ProfileSource; key: string; path: string; at: number } | null = null;
const listeners = new Set<() => void>();

/** La flèche « ← <nom du compte> » : l'écran de la carte la rouvrira. */
export function armProfileReturn(back: Extract<FicheBack, { kind: 'profile' }>): void {
  ticket = { source: back.source, key: back.key, path: back.path, at: Date.now() };
  for (const listener of listeners) listener();
}

/** Pour les tests : le billet en cours. */
export function pendingProfileReturn(): { source: ProfileSource; key: string; path: string } | null {
  return ticket;
}

/** Pour `useProfileReturn` : être prévenu quand un billet est armé. */
export function subscribeProfileReturn(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Le billet est-il pour cet écran (`source`, `owner`, cette page) ? Si oui, il est pris et l'on rend de
 * quoi rouvrir la carte ; un billet trop vieux est jeté.
 */
export function takeProfileReturn(source: ProfileSource, owner: string, path: string, now = Date.now()): { payload: unknown } | null {
  if (!ticket || ticket.source !== source || ticket.path !== path) return null;
  if (now - ticket.at > PROFILE_RETURN_FRESH_MS) {
    ticket = null;
    return null;
  }
  const opened = lastOpened.get(source);
  if (!opened || opened.owner !== owner || opened.key !== ticket.key) return null;
  ticket = null;
  return { payload: opened.payload };
}

/* ── La piste des fiches (règles pures) ─────────────────────────────────── */

/**
 * La piste après qu'une fiche s'ouvre : `back` null et pas de retour — une fiche ouverte de la carte,
 * du feed, de la liste — la remet à zéro ; une fiche ouverte d'une autre (`fiche`) ou d'une carte de
 * profil de la même page (`profile`) s'empile ; d'une page (`page`) ou d'une carte de profil d'une
 * autre page, elle repart de zéro avec ce retour.
 */
export function pushFiche(trail: readonly FicheTrailEntry[], key: string, back: FicheBack | null, pathname: string | null): FicheTrailEntry[] {
  if (back === null) return [{ key, back: null }];
  const stacks = back.kind === 'fiche' || (back.kind === 'profile' && back.path === pathname);
  return stacks ? [...trail, { key, back }] : [{ key, back }];
}

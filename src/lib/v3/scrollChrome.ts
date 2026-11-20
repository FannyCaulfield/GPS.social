/**
 * Barre d'onglets (NavTab) et en-tête collé d'un écran qui partent au défilement vers le bas et
 * reviennent au défilement vers le haut — Feeds et Relations (08/10 et 20/10). Règle pure :
 * elle lit la position de la zone qui défile (le `<main>` du shell), elle ne place rien.
 *
 * - Un seuil (`SCROLL_CHROME_THRESHOLD_PX`) dans chaque sens, compté depuis le point où le sens a
 *   changé : un petit tremblement du doigt ne fait pas clignoter la barre.
 * - En haut de la liste (`SCROLL_CHROME_TOP_ZONE_PX`) : toujours visible. La zone couvre le logo,
 *   la bande « N nouveaux … » et le début de l'en-tête, jusqu'à ce qu'il soit collé ; une liste
 *   trop courte pour la dépasser ne cache donc jamais rien.
 * - En bas de la liste (`SCROLL_CHROME_BOTTOM_ZONE_PX`) : toujours visible (20/10, sur la
 *   beta : barre partie, le dernier élément s'arrêtait au-dessus d'un vide, « comme s'il y avait le
 *   footer »). La zone qui défile se termine par une réserve de la hauteur de la NavTab
 *   (AppScrollShell) : la barre revient l'occuper dès qu'elle entre à l'écran, comme la barre de
 *   Safari sur iPhone. La zone couvre la réserve, zone sûre comprise (85 + 34 px au plus).
 *   Seulement à la vraie fin (`revealAtEnd`) : une liste qui charge sa suite au défilement
 *   (Relations, Recherche) ne la fait pas revenir à chaque page (20/10).
 * - La position est bornée à [0, max] : le rebond de Safari iOS (au-dessus de 0, sous le bas)
 *   ne compte pas comme un défilement, la barre ne clignote pas en bout de liste.
 */
export const SCROLL_CHROME_THRESHOLD_PX = 8;
export const SCROLL_CHROME_TOP_ZONE_PX = 160;
export const SCROLL_CHROME_BOTTOM_ZONE_PX = 120;

/** `anchor` : la position où le sens courant a commencé (le point le plus haut, ou le plus bas). */
export type ScrollChromeState = { hidden: boolean; anchor: number };

/** `top` = scrollTop, `max` = scrollHeight − clientHeight. */
export type ScrollSample = { top: number; max: number };

export function scrollChromeShown(anchor = 0): ScrollChromeState {
  return { hidden: false, anchor };
}

export function nextScrollChrome(state: ScrollChromeState, { top, max }: ScrollSample, revealAtEnd = true): ScrollChromeState {
  const position = Math.min(Math.max(top, 0), Math.max(max, 0));
  if (position <= SCROLL_CHROME_TOP_ZONE_PX) return scrollChromeShown(position);
  if (revealAtEnd && position >= max - SCROLL_CHROME_BOTTOM_ZONE_PX) return scrollChromeShown(position);
  const delta = position - state.anchor;
  if (!state.hidden) {
    if (delta > SCROLL_CHROME_THRESHOLD_PX) return { hidden: true, anchor: position };
    // On remonte encore : le point de départ d'une descente suit.
    return delta < 0 ? scrollChromeShown(position) : state;
  }
  if (delta < -SCROLL_CHROME_THRESHOLD_PX) return scrollChromeShown(position);
  return delta > 0 ? { hidden: true, anchor: position } : state;
}

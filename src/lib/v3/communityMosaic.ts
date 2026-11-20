import { flushSync } from 'react-dom';

/**
 * La vue Liste desktop en mosaïque (DK10, esquisses L1 `157:8790`, L3 `159:8790`, l'animation T
 * `159:9174` ; 09/11, après une remarque du design).
 *
 * - **L1, la mosaïque** : une tuile par communauté, dans l'ordre de la liste (part de mon réseau puis
 *   taille, `GET /api/communities/cards`), avec l'aspect de la fiche du panneau (09/11 : les
 *   tuiles par rang de l'esquisse étaient trop longues et coupaient les sous-communautés) ; des
 *   colonnes CSS dont le nombre suit la largeur de la zone (requête de conteneur).
 * - **L3, une communauté** : la tuile choisie devient la fiche, au centre ; toutes les communautés en
 *   bande à gauche, la choisie cerclée ; son feed dans le panneau.
 * - **L'animation** : l'API View Transitions du navigateur (09/11, plutôt que
 *   `framer-motion`) — le navigateur fait le mouvement d'un état à l'autre, aucune mesure de notre
 *   côté. Coupée sous `prefers-reduced-motion` ; un navigateur sans l'API passe d'un état à l'autre.
 */

/**
 * Les noms de transition : la tuile de la communauté qu'on ouvre (ou qu'on vient de fermer) et la
 * fiche du centre partagent le même, le navigateur fait passer l'une à l'autre ; les autres tuiles
 * et les cartes de la bande partagent celui de leur communauté. Un nom n'existe qu'une fois par
 * état de la page (sinon le navigateur abandonne l'animation).
 */
export const MOSAIC_FICHE_TRANSITION = 'v3-mosaic-fiche';
export function mosaicTransitionName(community: number): string {
  return `v3-mosaic-${community}`;
}

/** La durée du mouvement (esquisse T : environ 400 ms, accéléré puis freiné). Écrite aussi dans globals.css. */
export const MOSAIC_TRANSITION_MS = 400;

type ViewTransitionDocument = {
  startViewTransition?: (update: () => void) => unknown;
};

/**
 * Passe d'un état à l'autre avec le mouvement du navigateur, quand il sait le faire et que la
 * personne n'a pas demandé moins d'animations ; sinon, tout de suite. `update` est rendu d'un coup
 * (`flushSync`) pour que le navigateur prenne la photo du nouvel état.
 */
export function runMosaicTransition(
  update: () => void,
  env: { doc?: ViewTransitionDocument; reducedMotion?: boolean } = {},
): 'animated' | 'instant' {
  const doc = env.doc ?? (typeof document === 'undefined' ? undefined : (document as unknown as ViewTransitionDocument));
  const reduced =
    env.reducedMotion ?? (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (!doc || typeof doc.startViewTransition !== 'function' || reduced) {
    update();
    return 'instant';
  }
  doc.startViewTransition.call(doc, () => flushSync(update));
  return 'animated';
}

/**
 * La mosaïque sans blancs entre les lignes (16/11) : chaque tuile se pose sous la
 * précédente de sa colonne. En CSS, sans mesure (règle `v3-responsive`) : `grid-template-rows: masonry`
 * n'est pas dans Chrome, et de simples `columns` CSS rangeraient les communautés de haut en bas (les
 * plus grosses empilées dans la première colonne). Les tuiles sont donc réparties **à tour de rôle**
 * (la tuile i dans la colonne i mod N) : les rangs se lisent de gauche à droite, ligne après ligne.
 *
 * Une répartition par nombre de colonnes ; celle qui s'affiche est choisie par la largeur de la zone
 * (requêtes de conteneur, les mêmes seuils que la grille d'avant : 736, 1200, 1664 px), les autres
 * sont en `display: none` — ni vues, ni lues, ni photographiées par les View Transitions (un nom de
 * transition reste unique à l'écran).
 */
export const MOSAIC_LAYOUTS = [
  { columns: 1, className: 'flex @min-[46rem]:hidden' },
  { columns: 2, className: 'hidden @min-[46rem]:flex @min-[75rem]:hidden' },
  { columns: 3, className: 'hidden @min-[75rem]:flex @min-[104rem]:hidden' },
  { columns: 4, className: 'hidden @min-[104rem]:flex' },
] as const;

/** Les tuiles réparties à tour de rôle en `columns` colonnes, chacune gardant l'ordre des rangs. */
export function mosaicColumns<T>(items: readonly T[], columns: number): T[][] {
  const count = Math.max(1, Math.floor(columns));
  const result: T[][] = Array.from({ length: count }, () => []);
  items.forEach((item, index) => result[index % count]!.push(item));
  return result;
}

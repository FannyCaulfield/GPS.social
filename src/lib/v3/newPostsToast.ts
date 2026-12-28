/**
 * Le bandeau « N nouveaux posts » de Feeds part au bout de 5 s (Fanny, 28/12 : il gêne la lecture).
 * Règles pures ; le minuteur et les écouteurs : `useNewPostsToast`.
 *
 * - Il part sans rien jeter : les posts attendent toujours (`pending` de `useFeed`), la liste ne bouge pas.
 * - Il revient, pour 5 s, quand on remonte en haut de la liste, ou quand une relecture trouve PLUS de
 *   posts qu'à son dernier affichage.
 */
export const NEW_POSTS_TOAST_MS = 5_000;
/** « En haut » de la liste : la position où le défilement arrive, à quelques pixels près. */
export const NEW_POSTS_TOAST_TOP_PX = 24;

/** `count` posts en attente ; `lastShown` : combien le bandeau en disait la dernière fois (0 : jamais montré). */
export function newPostsToastOpens(count: number, lastShown: number): boolean {
  return count > lastShown;
}

/** Le défilement vient d'arriver en haut (positions de la zone qui défile ; négatives au rebond de Safari iOS). */
export function reachedListTop(previousTop: number, top: number): boolean {
  return previousTop > NEW_POSTS_TOAST_TOP_PX && top <= NEW_POSTS_TOAST_TOP_PX;
}

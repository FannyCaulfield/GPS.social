/**
 * Le bandeau « migration » de la landing (20/11, retours du designer ; la proposition C : une petite carte
 * dont « En savoir plus » ouvre la sheet) : OpenPortability devient gps.social, pour celles et ceux qui arrivent
 * des anciens noms. En haut de `/landing`, **toujours** (Fanny, 20/11 : sans croix), jusqu'à ce qu'on le retire.
 *
 * **Pour le retirer : passer `MIGRATION_BANNER_ENABLED` à `false`** (un seul endroit ; le composant, la sheet
 * et leurs textes `landing.migration.*` peuvent rester, ou partir ensuite avec ce fichier).
 */
export const MIGRATION_BANNER_ENABLED = true

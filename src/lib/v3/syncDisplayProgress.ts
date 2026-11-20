import type { NetworkSyncProgress } from '@/hooks/useNetworkSyncProgress';

/**
 * Barre de récupération d'un réseau (SyncWaitingScreen, via useSyncBar). Elle met au moins 30 s à se
 * remplir (une minute le 21/09/2026, ramenée à 30 s le 22/09 : trop long) et suit
 * l'avancement réel du worker quand il le publie. Module pur, testé seul.
 */

/** Durée minimale de remplissage de la barre. */
export const MIN_SYNC_DISPLAY_MS = 30_000;
const RUNNING_AT_MIN = 90;
const RUNNING_CEILING = 99;
/** Au-delà de MIN_SYNC_DISPLAY_MS, vitesse d'approche du plafond (constante de temps, en ms). */
const CREEP_MS = 120_000;

/**
 * Pourcentage affiché, d'après le temps écoulé depuis l'arrivée sur l'écran et, s'il est connu,
 * l'avancement réel publié par le worker (`realPercent`, 0–99).
 * - avec l'avancement réel : le plus petit des deux entre lui et le temps (100 % à MIN_SYNC_DISPLAY_MS).
 *   Petit compte, fini en quelques secondes : c'est le temps qui mène, la barre met ses 30 s.
 *   Gros compte : c'est l'avancement réel qui mène ;
 * - sans : le temps seul, 90 % à 30 s puis vers 99 %.
 * Fini : pleine à 30 s, pas avant. Exporté pour les tests.
 */
export function displayedPercent(
  state: NetworkSyncProgress['state'],
  elapsedMs: number,
  realPercent: number | null = null,
): number {
  const ratio = Math.min(1, elapsedMs / MIN_SYNC_DISPLAY_MS);
  if (state === 'done') return Math.round(ratio * 100);
  if (realPercent !== null) return Math.min(RUNNING_CEILING, Math.round(realPercent), Math.round(ratio * 100));
  if (ratio < 1) return Math.round(ratio * RUNNING_AT_MIN);
  const beyond = elapsedMs - MIN_SYNC_DISPLAY_MS;
  return Math.round(RUNNING_AT_MIN + (RUNNING_CEILING - RUNNING_AT_MIN) * (1 - Math.exp(-beyond / CREEP_MS)));
}

/**
 * Dénominateur du compteur. En cours : `expected` (ce que le sync lira vraiment), si connu. Fini :
 * ce qui a réellement été importé — la barre finit pleine, le compteur aussi (« 3180/3180 »).
 * null : pas de total (worker sans avancement), le compteur n'affiche pas de nombre.
 */
export function counterTotal(progress: { state: 'running' | 'done'; fetched: number | null; expected: number | null }): number | null {
  if (progress.state === 'done') return progress.fetched ?? progress.expected;
  return progress.expected;
}

/**
 * Numérateur, calé sur la barre : le compteur ne dit jamais « fini » quand la barre ne l'est pas.
 * Petit compte, importé en 10 s : les deux avancent ensemble pendant les 30 s. Gros compte : la
 * barre suit l'avancement réel, le compteur aussi. Jamais au-delà de ce qui a vraiment été lu.
 */
export function counterFetched(fetched: number | null, total: number, percent: number, filled: boolean): number {
  if (filled) return total;
  const alongBar = Math.floor((total * percent) / 100);
  return fetched === null ? alongBar : Math.min(fetched, alongBar, total);
}

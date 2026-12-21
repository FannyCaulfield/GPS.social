/**
 * Le mode expert de la carte (réunion du 17/12 ; Fanny, 18/12 : gardé sur l'appareil, comme le tutoriel
 * et le thème) : la carte sans bulles — ni communautés ni sous-communautés —, les comptes en points
 * colorés par communauté à tous les zooms, les noms des communautés gardés au milieu de leurs points.
 * L'interrupteur : Réglages › Mes données, sous « Tutoriel d'utilisation » (`MapExpertSettingsRow`).
 * `/discover` ne l'a pas (pas de Réglages sans compte).
 *
 * `localStorage` (`op.v3.mapExpert`), gardé à la déconnexion (jamais dans `clearUserCache`), rien en base,
 * aucune route ; éteint par défaut.
 */
export const MAP_EXPERT_STORAGE_KEY = 'op.v3.mapExpert'
/** Annoncé sur `window` à chaque écriture : la carte (desktop : dans le layout) suit sans rechargement. */
export const MAP_EXPERT_CHANGE_EVENT = 'op:v3-map-expert'

export function parseMapExpert(raw: string | null | undefined): boolean {
  return raw === '1'
}

export function readMapExpert(): boolean {
  try {
    return parseMapExpert(window.localStorage.getItem(MAP_EXPERT_STORAGE_KEY))
  } catch {
    return false
  }
}

export function writeMapExpert(on: boolean): boolean {
  try {
    if (on) window.localStorage.setItem(MAP_EXPERT_STORAGE_KEY, '1')
    else window.localStorage.removeItem(MAP_EXPERT_STORAGE_KEY)
  } catch {
    // Stockage refusé : le choix vaut pour la page, pas au-delà.
  }
  try {
    window.dispatchEvent(new CustomEvent(MAP_EXPERT_CHANGE_EVENT, { detail: on }))
  } catch {
    // Hors navigateur : rien à prévenir.
  }
  return on
}

/**
 * Thème du front v3 : le choix manuel de la personne (toggle des Réglages), gardé sur l'appareil ;
 * sans choix, le thème du système (prefers-color-scheme), comme avant le 22/09.
 *
 * localStorage et non la base : le thème est une préférence d'appareil (un téléphone en dark, un
 * ordinateur en light), et il doit être lu AVANT la première peinture, par le script inline de
 * ThemeRoot — une route API arriverait trop tard (flash). Pas de cookie : le serveur n'en a pas
 * besoin. Stockage bloqué → le système décide, rien ne casse.
 */
export type V3Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'op.v3.theme';

export function isV3Theme(value: unknown): value is V3Theme {
  return value === 'light' || value === 'dark';
}

export function readStoredTheme(): V3Theme | null {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isV3Theme(value) ? value : null;
  } catch {
    return null;
  }
}

export function storeTheme(theme: V3Theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Stockage bloqué : le choix vaut pour la page, pas au-delà.
  }
}

/** Le thème à appliquer : le choix gardé s'il existe, sinon celui du système. */
export function resolveTheme(stored: V3Theme | null, systemDark: boolean): V3Theme {
  return stored ?? (systemDark ? 'dark' : 'light');
}

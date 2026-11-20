/**
 * Couleurs de la carte v3 : deck.gl dessine en RGB, les couleurs vivent dans les tokens CSS.
 *
 * Couleur d'une communauté = sa TEINTE, `--color-hue-<teinte>` (src/app/tokens.css), lue sur
 * l'élément de la carte (le thème est l'attribut `data-theme` de l'ancêtre le plus proche). La
 * teinte d'une communauté vient de la base (076, `useCommunities().hue`), jamais de son numéro.
 * Sans teinte (numéro hors de la version, teinte pas encore attribuée) : la couleur neutre
 * `--color-text-on-bg-muted`.
 */

export type RGB = [number, number, number]

export const NEUTRAL_COLOR_VAR = '--color-text-on-bg-muted'
/** Gris de secours si même le token neutre manque (rendu hors de l'app). */
export const FALLBACK_RGB: RGB = [120, 120, 120]

export function hueColorVar(hue: number): string {
  return `--color-hue-${hue}`
}

/** `var(--color-hue-N, var(--color-text-on-bg-muted))` : pour le CSS des pilules ; neutre sans teinte. */
export function hueColorCss(hue: number | null): string {
  return hue === null ? `var(${NEUTRAL_COLOR_VAR})` : `var(${hueColorVar(hue)}, var(${NEUTRAL_COLOR_VAR}))`
}

/** `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(…)`, `rgba(…)` → RGB ; null sinon (alpha ignoré). */
export function parseCssColor(value: string | null | undefined): RGB | null {
  const text = (value ?? '').trim().toLowerCase()
  if (!text) return null
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join('') : hex[1].slice(0, 6)
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as RGB
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(text)
  if (rgb) {
    const channels = rgb.slice(1, 4).map((n) => Math.round(Math.min(255, Math.max(0, Number(n)))))
    return channels.every(Number.isFinite) ? (channels as RGB) : null
  }
  return null
}

/**
 * Couleur RGB d'une teinte, lue par `read(nomDuToken)` (en pratique
 * `getComputedStyle(element).getPropertyValue`). Repli (pas de teinte, token absent) : le token
 * neutre, puis un gris.
 */
export function hueRgb(hue: number | null, read: (cssVar: string) => string): RGB {
  const color = hue === null ? null : parseCssColor(read(hueColorVar(hue)))
  return color ?? parseCssColor(read(NEUTRAL_COLOR_VAR)) ?? FALLBACK_RGB
}

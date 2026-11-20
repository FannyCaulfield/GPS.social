import { projectToScreen } from './view'

/**
 * Desktop DK4 — le dessin du lien feed → carte (esquisse D3 v2 `134:9213`, mesures relevées par
 * l'API le 06/11). Règles pures : la carte les lit, aucun HTML n'est posé sur elle.
 *
 * - **L'auteur du post lu** : un halo rose (r 34, 10 % — flou dans l'esquisse), un anneau rose
 *   (r 20, trait 1,2 à 45 %), le point à la couleur de sa communauté (r 8, cerclé de blanc 2,5),
 *   l'étiquette @pseudo dessous (Fragment Mono 13, fond sombre à 85 %, bord rose à 70 %, coins
 *   ronds, marges 12 × 6) ;
 * - la courbe de l'esquisse, du bord du panneau au point : codée puis retirée (06/11, peu
 *   lisible) — la carte suit la lecture à la place (`FEED_FOLLOW_*`) ;
 * - les auteurs des autres posts à l'écran (petits points de l'esquisse) : codés puis retirés
 *   (06/11 : sans leur pseudo, ils ne disaient rien).
 */
export const FEED_READING_STYLE = {
  haloPx: 34,
  haloAlpha: 0.12,
  ringPx: 20,
  ringStrokePx: 1.2,
  ringAlpha: 0.45,
  /** Rayon du disque, sans le cerclage (8 px tout compris dans l'esquisse). */
  pointPx: 6.75,
  pointOutlinePx: 2.5,
  labelPx: 13,
  /** Du centre du point au haut de l'étiquette. */
  labelOffsetPx: 26,
  labelPadding: [12, 6] as const,
  labelRadius: 15,
  labelBackgroundAlpha: 0.85,
  labelBorderAlpha: 0.7,
  labelBorderPx: 1,
} as const

type Camera = { target: readonly [number, number] | readonly [number, number, number]; zoom: number }

/**
 * « Suivre la lecture » (06/11 : la courbe retirée, « + clair » de centrer la carte sur
 * l'auteur) : la carte glisse vers l'auteur du post lu quand il reste lu ce temps (défiler vite ne la
 * fait pas courir d'un auteur à l'autre).
 */
export const FEED_FOLLOW_DWELL_MS = 500

/** Juste après un geste sur la carte, elle ne suit pas : on ne la reprend pas des mains. */
export const FEED_FOLLOW_GESTURE_PAUSE_MS = 1500

/**
 * La zone centrale de la partie visible (06/11 : la carte bougeait à chaque post, même pour un
 * auteur déjà à l'écran) : un auteur dedans s'allume sans que la carte bouge ; dehors (près d'un bord,
 * sous le panneau, hors de l'écran), elle glisse et le recentre. En part de la largeur et de la
 * hauteur de la partie visible, autour de son centre.
 */
export const FEED_FOLLOW_ZONE_SHARE = 0.6

/** Le point est-il dans la zone centrale de la partie visible (à gauche du panneau) ? */
export function isInFollowZone(
  point: readonly [number, number],
  camera: Camera,
  size: { width: number; height: number },
  rightInset: number,
  share = FEED_FOLLOW_ZONE_SHARE,
): boolean {
  const [sx, sy] = projectToScreen(point, camera, size)
  const visibleWidth = Math.max(size.width - rightInset, 1)
  const halfW = (visibleWidth * share) / 2
  const halfH = (size.height * share) / 2
  return Math.abs(sx - visibleWidth / 2) <= halfW && Math.abs(sy - size.height / 2) <= halfH
}

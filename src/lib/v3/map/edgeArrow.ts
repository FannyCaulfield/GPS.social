import { projectToScreen } from './view'

/**
 * La flèche au bord de la carte (desktop, DK3 ; 05/11) : l'auteur d'un post hors de l'écran a une
 * flèche au bord, dans sa direction ; un clic fait glisser la carte vers lui ; la carte ne bouge
 * jamais toute seule. Sert à la balise de la carte de profil ouverte dans le panneau (DK3), puis
 * aux auteurs des posts (DK4).
 *
 * Règle pure, sans React : la carte la recalcule d'après sa caméra (`viewRef`), trois fois par
 * seconde au plus, et la dessine en couches deck.gl (aucun HTML posé sur la carte pendant un geste).
 */

/** La flèche se pose à cette distance du bord de la partie visible (pixels). */
export const EDGE_ARROW_MARGIN_PX = 40

/**
 * Un point est « à l'écran » tant qu'il est dans la partie visible, à cette distance du bord au
 * moins : une balise collée au bord (à moitié coupée) a déjà sa flèche.
 */
export const EDGE_ARROW_INSIDE_PX = 12

export type EdgeArrow = {
  /** Où poser la flèche, en coordonnées de la carte (le monde de deck.gl). */
  position: [number, number]
  /** Sa direction, en degrés, sens inverse des aiguilles d'une montre (celui de deck.gl) ; 0 : vers la droite. */
  angle: number
}

/**
 * La flèche vers `point` (coordonnées de la carte), ou null quand il est dans la partie visible —
 * à gauche du panneau sur desktop (`rightInset`). Elle est posée sur le bord d'un rectangle rentré
 * de `margin`, sur la droite qui va du centre de la partie visible au point.
 */
export function edgeArrow(
  point: readonly [number, number],
  camera: { target: readonly [number, number] | readonly [number, number, number]; zoom: number },
  size: { width: number; height: number },
  rightInset = 0,
  margin = EDGE_ARROW_MARGIN_PX,
): EdgeArrow | null {
  const visibleWidth = Math.max(size.width - rightInset, 1)
  const [sx, sy] = projectToScreen(point, camera, size)
  const inside = EDGE_ARROW_INSIDE_PX
  if (sx >= inside && sx <= visibleWidth - inside && sy >= inside && sy <= size.height - inside) return null
  const cx = visibleWidth / 2
  const cy = size.height / 2
  const dx = sx - cx
  const dy = sy - cy
  const hx = Math.max(cx - margin, 0)
  const hy = Math.max(cy - margin, 0)
  // Le premier bord touché par la droite (centre → point).
  const t = Math.min(dx === 0 ? Infinity : hx / Math.abs(dx), dy === 0 ? Infinity : hy / Math.abs(dy))
  const ex = cx + dx * t
  const ey = cy + dy * t
  const scale = 2 ** camera.zoom
  const position: [number, number] = [
    (ex - size.width / 2) / scale + camera.target[0],
    (ey - size.height / 2) / scale + camera.target[1],
  ]
  // L'écran a y vers le bas : l'angle à l'écran est horaire, deck.gl le veut anti-horaire.
  const angle = -(Math.atan2(dy, dx) * 180) / Math.PI
  return { position, angle }
}

/** Deux flèches égales à l'œil (demi-pixel, demi-degré) : la carte ne redessine rien. */
export function sameEdgeArrow(a: EdgeArrow | null, b: EdgeArrow | null, scale: number): boolean {
  if (a === null || b === null) return a === b
  return (
    Math.abs(a.position[0] - b.position[0]) * scale < 0.5 &&
    Math.abs(a.position[1] - b.position[1]) * scale < 0.5 &&
    Math.abs(a.angle - b.angle) < 0.5
  )
}

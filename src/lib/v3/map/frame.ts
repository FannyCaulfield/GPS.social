/**
 * Le passage du graphe à la carte : la rotation d'un quart de tour et l'étirement (view.ts).
 *
 * Un facteur seul (`number`) = la carte tournée, étirée de ce facteur en largeur (12/11 : desktop étiré,
 * mobile 1). Un cadre (`MapFrame`) dit aussi si la carte est tournée : la disposition réglée dans `/admin`
 * › Réglages › La carte (réunion du 17/12, Fanny 21/12 : « tester en vrai ») peut la laisser droite sur un
 * des deux écrans (`mapSettings.ts`, `mapFrameOf`). L'étirement porte toujours sur le y du graphe — celui
 * qu'on écrirait en base : la largeur de la carte tournée, sa hauteur quand elle est droite.
 */
export type MapFrame = { stretch: number; turned: boolean }
export type MapStretch = number | MapFrame

export function mapFrame(s: MapStretch = 1): MapFrame {
  return typeof s === 'number' ? { stretch: s, turned: true } : s
}

/**
 * Une position du graphe sur la carte. Tournée (choix de la session, 14/10 : le graphe est en paysage, la
 * colonne de l'app en portrait) : [−y × étirement, x] — une rotation, pas un miroir, la disposition garde
 * son sens. Droite : [x, y × étirement]. Toute position du graphe affichée passe par ici.
 */
export function toMapSpace(x: number, y: number, s: MapStretch = 1): [number, number] {
  if (typeof s === 'number') return [-y * s, x]
  return s.turned ? [-y * s.stretch, x] : [x, y * s.stretch]
}


/**
 * Une fenêtre du graphe (bornes en x et y du graphe) vue sur la carte : son centre et sa taille dans l'espace de
 * la carte. L'inverse de `graphWindow` (network.ts) ; pour cadrer la carte sur une zone (`?zone=`, branche
 * `semantics`).
 */
export function graphWindowToMap(
  window: { minX: number; maxX: number; minY: number; maxY: number },
  s: MapStretch = 1,
): { focus: [number, number]; width: number; height: number } {
  const { stretch: k, turned } = mapFrame(s)
  const { minX, maxX, minY, maxY } = window
  if (!turned) {
    return { focus: [(minX + maxX) / 2, ((minY + maxY) / 2) * k], width: Math.max(maxX - minX, 1e-9), height: Math.max((maxY - minY) * k, 1e-9) }
  }
  return { focus: [(-(minY + maxY) / 2) * k, (minX + maxX) / 2], width: Math.max((maxY - minY) * k, 1e-9), height: Math.max(maxX - minX, 1e-9) }
}

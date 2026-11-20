/**
 * Fond galaxie du front v3 — d'après Galaxy_Background de la maquette (1:3401 dark / 1:6912 light),
 * dessiné en dégradés CSS (`.v3-galaxy`, globals.css ; couleurs `--color-galaxy-*`, tokens.css) depuis
 * le 13/11 : l'export de 412 × 917 s'étirait et se pixelisait sur un grand écran. Net à toutes
 * les tailles, sans image à charger ; le [data-theme] ancêtre choisit les couleurs.
 * À poser dans un parent `relative isolate` (ou `fixed`) : le fond le remplit, derrière le contenu.
 */
export function GalaxyBackground() {
  return <div aria-hidden="true" className="v3-galaxy pointer-events-none absolute inset-0 -z-10" />;
}

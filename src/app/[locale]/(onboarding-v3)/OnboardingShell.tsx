import type { ReactNode } from 'react';
import { BottomSheetPanel } from '@/components/v3/BottomSheet';

/**
 * Structure commune des écrans du parcours v3 : un décor en haut, un bloc optionnel, la sheet en
 * bas — le tout DANS LE FLUX, en CSS seul. Règle du chantier (CLAUDE.md, « Front v3 — responsive ») :
 * on ne règle pas un écran appareil par appareil ; pas de mesure en JavaScript, pas de palier.
 *
 * - Colonne de 100svh : la sheet prend la hauteur de son contenu, le décor prend le reste (flex-1).
 *   100svh, et non dvh ni innerHeight : sur mobile ces deux-là changent quand la barre d'adresse se
 *   replie au scroll, et l'écran se redimensionnait sous le doigt.
 * - Une scène dessinée aux coordonnées de la maquette (<Stage>, un SVG à viewBox) se met seule
 *   à l'échelle du décor.
 * - Petits écrans : le décor a une hauteur plancher. Quand tout ne tient plus dans 100svh, la page
 *   défile — et seulement dans ce cas.
 * - Sous la colonne, une bande de la couleur de la sheet va jusqu'à 100lvh : quand la barre
 *   d'adresse se replie, c'est la sheet qui se prolonge, pas le fond qui réapparaît dessous.
 */
export type OnboardingShellProps = {
  /** Haut de l'écran : une <Stage> (voir `decorKind`), ou du texte (header, compteurs). */
  decor: ReactNode;
  /**
   * Ce que porte le décor — décide s'il peut rétrécir.
   * - `scene` (défaut) : une <Stage>, image qui se met à l'échelle. Le décor a une hauteur plancher
   *   (DECOR_MIN_HEIGHT) et se réduit jusqu'à elle ; en dessous, la page défile. (Landing)
   * - `text` : du texte dans le flux (header, lignes d'import). Le texte ne se réduit pas : le décor
   *   ne descend JAMAIS sous la hauteur de son contenu (min-height automatique d'un élément flex),
   *   sinon il déborderait sous la sheet — constaté le 21/09 sur /onboarding/upload avec 4 barres sur
   *   iPhone SE / Galaxy A55. Quand tout ne tient plus dans 100svh, la page défile.
   *   Même règle que `aside`, mais en haut de l'écran : la place libre reste entre lui et la sheet.
   */
  decorKind?: 'scene' | 'text';
  /**
   * Bandeau posé PAR-DESSUS le haut du décor (pas dans le flux : il n'ajoute aucune hauteur, la page ne
   * défile pas pour lui sur un petit écran — iPhone SE, 20/11). Le décor étant calé en bas, il couvre le ciel.
   */
  banner?: ReactNode;
  /** Bloc posé entre le décor et la sheet, à sa taille naturelle (texte lisible, jamais réduit). */
  aside?: ReactNode;
  /** Nom accessible de la sheet. */
  sheetLabel: string;
  /** Contenu de la sheet. */
  children: ReactNode;
};

/**
 * Valeur fluide selon la hauteur d'écran : `min` à 640px de haut et moins, `max` à 900px et plus,
 * linéaire entre les deux. 900 ≈ la maquette (917), 640 ≈ un petit téléphone barres affichées.
 * Les bornes peuvent être des tokens (`var(--text-display)`) : on passe alors leur valeur en px
 * pour la pente, le clamp() reste borné par les tokens eux-mêmes.
 */
const FLUID_FROM = 640;
const FLUID_TO = 900;

export function fluid(minPx: number, maxPx: number, bounds?: { min: string; max: string }) {
  const slope = (maxPx - minPx) / (FLUID_TO - FLUID_FROM);
  const base = minPx - slope * FLUID_FROM;
  const sign = base < 0 ? '-' : '+';
  return `clamp(${bounds?.min ?? `${minPx}px`}, calc(${(slope * 100).toFixed(3)}svh ${sign} ${Math.abs(base).toFixed(2)}px), ${bounds?.max ?? `${maxPx}px`})`;
}

// Marge intérieure de la sheet : 32px sur la maquette, 20px sur un petit écran.
const SHEET_PADDING = fluid(20, 32);
// Hauteur plancher du décor. En dessous, une scène devient illisible : la page défile.
const DECOR_MIN_HEIGHT = 160;

export function OnboardingShell({ decor, decorKind = 'scene', banner, aside, sheetLabel, children }: OnboardingShellProps) {
  return (
    <div className="flex min-h-lvh flex-col">
      <div className="flex min-h-svh flex-col">
        {/* Un min-height explicite remplace le min-height automatique d'un élément flex : c'est ce
            qui permet à une scène de rétrécir, et ce qu'il ne faut SURTOUT PAS pour du texte. */}
        <div className="relative flex-1" style={decorKind === 'scene' ? { minHeight: DECOR_MIN_HEIGHT } : undefined}>
          {decor}
          {banner ? <div className="absolute inset-x-0 top-0 z-10">{banner}</div> : null}
        </div>
        {aside}
        <BottomSheetPanel
          label={sheetLabel}
          style={{ padding: SHEET_PADDING, paddingBottom: `max(${SHEET_PADDING}, env(safe-area-inset-bottom))` }}
        >
          {children}
        </BottomSheetPanel>
      </div>
      <div aria-hidden="true" className="flex-1 bg-surface" />
    </div>
  );
}

/**
 * Scène aux coordonnées de la maquette, à placer dans `decor` : un <svg> dont le viewBox EST le
 * cadre de la maquette. « Tenir dans la largeur ET la hauteur du décor, sans déformer, calé en
 * bas » est alors le comportement natif du SVG (preserveAspectRatio meet + YMax), identique dans
 * tous les navigateurs — une première version en unités de conteneur (cqw/cqh dans un calc()) ne
 * se résolvait pas dans Chrome. max-width / max-height plafonnent à la taille de la maquette.
 * Les enfants sont des éléments SVG (<image x y width height>), en pixels de maquette. Images
 * seulement : du texte ne se réduit pas, il va dans `aside`. Ce qui dépasse du cadre reste
 * visible (overflow), comme les icônes qui passent sous le verre des Stats.
 */
export function Stage({ width, height, children }: { width: number; height: number; children: ReactNode }) {
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMax meet"
      aria-hidden="true"
      focusable="false"
      className="absolute bottom-0 left-1/2 block size-full -translate-x-1/2 overflow-visible"
      style={{ maxWidth: width, maxHeight: height }}
    >
      {children}
    </svg>
  );
}

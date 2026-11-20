import Image from 'next/image';
import clsx from 'clsx';
// Importés et non désignés par URL : voir la note sur les logos dans BottomCard.
import logoDark from '@/../public/v3/logo/gps-social-dark.svg';
import logoLight from '@/../public/v3/logo/gps-social-light.svg';

/**
 * Logo GPS.social — Figma nodes 1:3545 (dark) et 1:7078 (light), fichier
 * kJkLML7HU3it5iJ2aT2yQP. Exports Figma tels quels (textes vectorisés, halo
 * compris), débarrassés du seul fond de canvas que l'export ajoute autour.
 *
 * Les deux fichiers font 290×146 et placent le dessin au même endroit ; seules
 * les couleurs changent (boussole et « social » blancs en dark, violets en
 * light). Les deux sont rendus, le [data-theme] ancêtre choisit lequel
 * s'affiche : pas d'état, pas de flash, utilisable dans un Server Component.
 * Le dessin n'est pas centré dans sa boîte (marge du halo) : l'appelant place
 * la boîte d'après la maquette.
 * loading="eager" : le logo est l'élément principal au-dessus de la ligne de
 * flottaison. En lazy, le navigateur décide seul du moment du chargement d'après
 * la géométrie de l'image, et Chrome et Safari ne tranchent pas pareil pour une
 * image dimensionnée en unités de conteneur. Les deux variantes pèsent ~17 Ko.
 */
export type LogoProps = {
  /** Nom accessible. Chaîne vide si un titre voisin nomme déjà la marque. */
  label: string;
  className?: string;
};

export function Logo({ label, className }: LogoProps) {
  return (
    <span role="img" aria-label={label || undefined} aria-hidden={label ? undefined : true} className={clsx('inline-block', className)}>
      <Image
        src={logoLight.src}
        alt=""
        width={logoLight.width}
        height={logoLight.height}
        loading="eager"
        className="block [[data-theme=dark]_&]:hidden"
      />
      <Image
        src={logoDark.src}
        alt=""
        width={logoDark.width}
        height={logoDark.height}
        loading="eager"
        className="hidden [[data-theme=dark]_&]:block"
      />
    </span>
  );
}

/**
 * Le même logo, pour une scène SVG (<Stage>) : deux <image> en pixels de maquette, le
 * [data-theme] ancêtre choisit. `x` / `y` placent la boîte de l'export (290×146, halo compris) ;
 * la maquette ne la pose pas à la même hauteur dans les deux thèmes, d'où `yDark`.
 * Purement graphique : le nom accessible est porté par un titre voisin.
 */
export function LogoSvgImage({ x, y, yDark = y }: { x: number; y: number; yDark?: number }) {
  return (
    <>
      <image
        href={logoLight.src}
        x={x}
        y={y}
        width={logoLight.width}
        height={logoLight.height}
        className="[[data-theme=dark]_&]:hidden"
      />
      <image
        href={logoDark.src}
        x={x}
        y={yDark}
        width={logoDark.width}
        height={logoDark.height}
        className="hidden [[data-theme=dark]_&]:inline"
      />
    </>
  );
}

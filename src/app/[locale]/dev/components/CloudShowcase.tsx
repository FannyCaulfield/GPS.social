'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppHeaderOverMap, MapBetaTag, MapUpdatedAt } from '@/components/v3/AppHeader';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { ActionDegreeSelector } from '@/components/v3/map/MapControls';
import type { GraphMapCommunity } from '@/lib/types/graphMap';
import { BUBBLE_FILL_ALPHA, BUBBLE_STROKE_ALPHA, BUBBLE_STROKE_PX, layoutBubbles } from '@/lib/v3/map/bubbles';
import { clustersInMapSpace } from '@/lib/v3/map/clusters';
import { hueColorCss, hueRgb } from '@/lib/v3/map/colors';
import { boundsCenter, communitiesInMapSpace, fitZoom, mapBounds } from '@/lib/v3/map/view';
import { DEV_CLUSTERS } from '../devClusters';

/**
 * Vitrine « le nuage des comptes en fond » (12/11, retour du design : remplir l'écran pour
 * montrer l'étendue, sans rien faire bouger) : à l'échelle Carte, les vrais comptes en poussière très
 * pâle derrière les bulles, à leur vraie place — l'écran se remplit avec l'étendue réelle du réseau.
 * Ici, sans base : un nuage SIMULÉ, 7 000 points tirés autour des disques des 129 sous-communautés
 * du 22/07 (écart ≈ 1,2 rayon : les comptes sont en médiane à 1,5 rayon de leur disque,
 * `ETAT_carte.md` §4) ; sur la carte, ce serait le fond déjà chargé pour l'échelle Réseau
 * (`baseNodes`, 8 000 comptes). Les bulles sont celles de la carte (`layoutBubbles`), au zoom
 * d'ensemble. Trois intensités à comparer.
 */

const CLUSTERS = clustersInMapSpace(DEV_CLUSTERS);

const COMMUNITIES: GraphMapCommunity[] = (() => {
  const byCommunity = new Map<number, typeof DEV_CLUSTERS>();
  for (const c of DEV_CLUSTERS) byCommunity.set(c.community, [...(byCommunity.get(c.community) ?? []), c]);
  return [...byCommunity].map(([id, list]) => {
    const size = list.reduce((sum, c) => sum + c.size, 0);
    return {
      id,
      size,
      cx: list.reduce((sum, c) => sum + c.cx * c.size, 0) / size,
      cy: list.reduce((sum, c) => sum + c.cy * c.size, 0) / size,
      spread: 0.05,
    };
  });
})();

/** Le nuage simulé, déterministe : [x, y, communauté] dans l'espace de la carte. */
const CLOUD: [number, number, number][] = (() => {
  let seed = 12345;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());
  const total = CLUSTERS.reduce((sum, c) => sum + Math.max(c.size, 0), 0);
  const points: [number, number, number][] = [];
  for (const c of CLUSTERS) {
    const count = Math.max(1, Math.round((Math.max(c.size, 0) / total) * 7000));
    for (let k = 0; k < count; k++) points.push([c.x + gauss() * c.r * 1.2, c.y + gauss() * c.r * 1.2, c.community]);
  }
  return points;
})();

type Screen = { label: string; width: number; height: number; desktop: boolean };

const SCREENS: Screen[] = [
  { label: 'ordinateur 1440 × 900, panneau ouvert', width: 1440 - 88 - 456, height: 900, desktop: true },
  { label: 'ordinateur 1440 × 900, panneau replié', width: 1440 - 88, height: 900, desktop: true },
  { label: 'téléphone 412 × 780', width: 412, height: 780 - 85, desktop: false },
];

/** Les intensités comparées : l'opacité des points du nuage. */
const LEVELS = [
  { label: 'sans', alpha: 0 },
  { label: '8 %', alpha: 0.08 },
  { label: '15 %', alpha: 0.15 },
  { label: '25 %', alpha: 0.25 },
] as const;

/** Rayon d'un point du nuage, en pixels (la poussière de l'échelle Réseau : 0,8 à 1,7). */
const CLOUD_DOT_PX = 1;

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function CloudScene({ screen, alpha }: { screen: Screen; alpha: number }) {
  const lookup = useCommunities();
  const { width, height } = screen;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scene = useMemo(() => {
    const bubbles = layoutBubbles(communitiesInMapSpace(COMMUNITIES));
    const bounds = mapBounds(bubbles)!;
    return { bubbles, scale: 2 ** fitZoom(bounds, width, height), centre: boundsCenter(bounds) };
  }, [width, height]);
  const px = (x: number, y: number): [number, number] => [
    (x - scene.centre[0]) * scene.scale + width / 2,
    (y - scene.centre[1]) * scene.scale + height / 2,
  ];

  // Le nuage dans un canevas (7 000 points), aux couleurs des teintes lues sur l'élément (thème compris).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (alpha <= 0) return;
    const style = getComputedStyle(canvas);
    const colors = new Map<number, string>();
    const colorOf = (community: number) => {
      let color = colors.get(community);
      if (!color) {
        const [r, g, b] = hueRgb(lookup.hue(community), (name) => style.getPropertyValue(name));
        color = `rgba(${r}, ${g}, ${b}, ${alpha})`;
        colors.set(community, color);
      }
      return color;
    };
    for (const [x, y, community] of CLOUD) {
      const [sx, sy] = [(x - scene.centre[0]) * scene.scale + width / 2, (y - scene.centre[1]) * scene.scale + height / 2];
      if (sx < -2 || sy < -2 || sx > width + 2 || sy > height + 2) continue;
      context.fillStyle = colorOf(community);
      context.beginPath();
      context.arc(sx, sy, CLOUD_DOT_PX, 0, Math.PI * 2);
      context.fill();
    }
  }, [alpha, width, height, scene, lookup]);

  return (
    <div className="max-w-full overflow-x-auto">
      <div style={{ width, height }} className="relative overflow-hidden rounded-card border border-dashed border-strong bg-page">
        <canvas ref={canvasRef} aria-hidden="true" style={{ width, height }} className="absolute inset-0" />
        <svg aria-hidden="true" width={width} height={height} className="absolute inset-0">
          {scene.bubbles.map((b) => {
            const [x, y] = px(b.x, b.y);
            const color = hueColorCss(lookup.hue(b.id));
            return (
              <g key={b.id}>
                <circle
                  cx={x}
                  cy={y}
                  r={Math.max(b.r * scene.scale - BUBBLE_STROKE_PX / 2, 1)}
                  style={{ fill: color, stroke: color }}
                  fillOpacity={BUBBLE_FILL_ALPHA}
                  strokeOpacity={BUBBLE_STROKE_ALPHA}
                  strokeWidth={BUBBLE_STROKE_PX}
                />
                <text x={x} y={y} textAnchor="middle" dominantBaseline="central" className="font-display text-caption" style={{ fill: color }}>
                  {lookup.name(b.id) ?? ''}
                </text>
              </g>
            );
          })}
        </svg>
        {screen.desktop ? (
          <div className="pointer-events-none absolute top-4 left-5 flex items-center gap-2">
            <MapBetaTag />
            <MapUpdatedAt updatedAt="2025-11-02T23:00:00.000Z" />
          </div>
        ) : (
          // Caché à partir de 1024px de fenêtre, comme dans l'app : regarder le cadre mobile en dessous.
          <AppHeaderOverMap updatedAt="2025-11-02T23:00:00.000Z" />
        )}
        <ActionDegreeSelector value="map" onChange={() => undefined} className="absolute right-3 bottom-3" />
      </div>
    </div>
  );
}

export function CloudParts() {
  const [level, setLevel] = useState<number>(2);
  // La vitrine est rendue deux fois (clair, sombre) : un groupe de boutons par rendu.
  const group = useId();
  return (
    <div className="flex flex-col gap-8">
      <fieldset className="flex flex-wrap items-center gap-4 font-body text-caption">
        <legend className="mb-2">Intensité du nuage des comptes (l’opacité des points) :</legend>
        {LEVELS.map((option, index) => (
          <label key={option.label} className="flex items-center gap-2">
            <input type="radio" name={group} checked={level === index} onChange={() => setLevel(index)} />
            <span>{option.label}</span>
          </label>
        ))}
      </fieldset>
      {SCREENS.map((screen) => (
        <Demo
          key={screen.label}
          label={`Échelle Carte, le nuage des comptes en fond (12/11) — ${screen.label}`}
          note="Nuage simulé (7 000 points autour des disques des sous-communautés du 22/07) ; sur la carte : le fond de l’échelle Réseau, 8 000 vrais comptes à leur vraie place. Rien ne bouge en zoomant. Les bulles : celles de la carte, au zoom d’ensemble."
        >
          <CloudScene screen={screen} alpha={LEVELS[level].alpha} />
        </Demo>
      ))}
    </div>
  );
}

'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { ActionDegreeSelector, CommunityPill } from '@/components/v3/map/MapControls';
import {
  burstRadius,
  CLUSTER_MIN_SHARE,
  CLUSTER_STYLE,
  clusterGroups,
  clustersInMapSpace,
  groupAt,
} from '@/lib/v3/map/clusters';
import { hueColorCss } from '@/lib/v3/map/colors';
import { placeLabels } from '@/lib/v3/map/network';
import { DEV_CLUSTERS } from '../devClusters';

/**
 * Vitrine de l'échelle Clusters (C5) : le dessin retenu le 19/10 parmi trois (la pilule
 * de la maquette 93:9902 : « ● NOM » de la communauté du centre de l'écran), allégé le même jour
 * (pas de points ni d'anneaux), en SVG aux mesures de la carte (clusters.ts), sur les vraies
 * sous-communautés du 22/07 (devClusters.ts : disques du calcul, noms de 081). Le
 * curseur rejoue la sortie des sous-communautés hors de la bulle de leur communauté (le zoom, sur
 * la carte).
 */

const WIDTH = 412;
const MAX_HEIGHT = 560;
function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

/** Une scène : les sous-communautés de quelques communautés, cadrées, dans un dessin et à une sortie donnés. */
function ClusterScene({ burst, minor, communities: shown }: { burst: number; minor: number; communities: readonly number[] }) {
  const lookup = useCommunities();
  const color = (community: number) => hueColorCss(lookup.hue(community));
  const all = useMemo(() => clustersInMapSpace(DEV_CLUSTERS), []);
  const groups = useMemo(() => clusterGroups(all, new Map()), [all]);

  // Le cadre : les cercles des communautés montrées, une marge autour.
  const frame = useMemo(() => {
    const picked = groups.filter((g) => shown.includes(g.community));
    const minX = Math.min(...picked.map((g) => g.x - g.r));
    const maxX = Math.max(...picked.map((g) => g.x + g.r));
    const minY = Math.min(...picked.map((g) => g.y - g.r));
    const maxY = Math.max(...picked.map((g) => g.y + g.r));
    const scale = Math.min(WIDTH / (maxX - minX), MAX_HEIGHT / (maxY - minY)) * 0.95;
    const height = Math.min(MAX_HEIGHT, (maxY - minY) * scale / 0.95);
    return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, scale, height };
  }, [groups, shown]);
  const px = (point: readonly [number, number]): [number, number] => [
    (point[0] - frame.cx) * frame.scale + WIDTH / 2,
    (point[1] - frame.cy) * frame.scale + frame.height / 2,
  ];

  // À leur place : la bulle de leur communauté s'est effacée avant (19/10).
  const drawn = all.map((c) => ({ ...c, r: burstRadius(c.r, burst) }));
  // Les noms suivent leur bulle pendant la sortie (19/10 : toujours des noms).
  const labels = useMemo(() => {
    const candidates = drawn
      .filter((c) => !c.minor || minor >= 0.5)
      .sort((a, b) => b.size - a.size)
      .flatMap((c) => {
        const text = lookup.subName(c.key);
        return text ? [{ key: c.key, community: c.community, x: c.x, y: c.y, text }] : [];
      });
    const kept = placeLabels(
      candidates,
      { target: [frame.cx, frame.cy], zoom: Math.log2(frame.scale), width: WIDTH, height: frame.height },
      { fontPx: CLUSTER_STYLE.labelPx, offsetPx: 0, max: CLUSTER_STYLE.maxLabels, anchor: 'middle' },
    );
    return kept.map((i) => candidates[i]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `drawn` ne change qu'avec `burst`.
  }, [all, lookup, frame, burst, minor]);
  const centre = burst > 0.5 ? groupAt([frame.cx, frame.cy], groups) : null;

  return (
    <div className="relative w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page" style={{ height: frame.height }}>
      <svg aria-hidden="true" width={WIDTH} height={frame.height} viewBox={`0 0 ${WIDTH} ${frame.height}`} className="absolute inset-0 font-display">
        {drawn.map((c) => {
          const [x, y] = px([c.x, c.y]);
          const r = c.r * frame.scale;
          return (
            <g key={c.key} opacity={(c.minor ? minor : 1) * burst}>
              <circle
                cx={x}
                cy={y}
                r={Math.max(r - CLUSTER_STYLE.strokePx / 2, 0.5)}
                style={{ fill: color(c.community), stroke: color(c.community) }}
                fillOpacity={CLUSTER_STYLE.fillAlpha}
                strokeOpacity={CLUSTER_STYLE.strokeAlpha}
                strokeWidth={CLUSTER_STYLE.strokePx}
              />
            </g>
          );
        })}
        {burst > 0
          ? labels.map((l) => {
              const [x, y] = px([l.x, l.y]);
              return (
                <text
                  key={l.key}
                  x={x}
                  y={y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={CLUSTER_STYLE.labelPx}
                  paintOrder="stroke"
                  strokeWidth={3}
                  style={{ fill: color(l.community), stroke: 'var(--color-bg)' }}
                >
                  {l.text}
                </text>
              );
            })
          : null}
      </svg>
      <div className="pointer-events-none absolute top-3 left-3 flex flex-col items-start gap-2">
        {centre !== null ? <CommunityPill hue={lookup.hue(centre)} name={lookup.name(centre) ?? ''} /> : null}
      </div>
      <ActionDegreeSelector value={burst > 0.5 ? 'cluster' : 'map'} onChange={() => undefined} className="absolute right-3 bottom-3" />
    </div>
  );
}

/** Deux cadrages : deux communautés bien séparées, et le centre serré de la carte. */
const FRAMES: { label: string; communities: number[] }[] = [
  { label: 'Recherche et Écologie', communities: [1, 3] },
  { label: 'le centre serré (Culture, Culture web, Jeux vidéo, LGBTQI+ et pop, Vie locale, Santé)', communities: [5, 9, 10, 11, 12, 15] },
];

export function ClusterParts() {
  const [burst, setBurst] = useState(1);
  const [minor, setMinor] = useState(0);
  return (
    <div className="flex flex-col gap-8">
      <label className="flex max-w-[412px] flex-col gap-2 font-body text-caption">
        <span>
          Arrivée des sous-communautés (le zoom, sur la carte, une fois les bulles des communautés effacées) : {Math.round(burst * 100)} %.
        </span>
        <input type="range" min={0} max={100} value={Math.round(burst * 100)} onChange={(event) => setBurst(Number(event.target.value) / 100)} />
      </label>
      <label className="flex max-w-[412px] flex-col gap-2 font-body text-caption">
        <span>
          Les petites sous-communautés (sous {Math.round(CLUSTER_MIN_SHARE * 100)} % de leur communauté : 52 sur 129 au 22/07), qui apparaissent en
          zoomant (19/10) : {Math.round(minor * 100)} % — à 0, l’entrée de l’échelle Clusters ; noms à partir de 50 %.
        </span>
        <input type="range" min={0} max={100} value={Math.round(minor * 100)} onChange={(event) => setMinor(Number(event.target.value) / 100)} />
      </label>
      {FRAMES.map((frame) => (
        <Demo
          key={frame.label}
          label={`Échelle Clusters (C5) — la pilule de la maquette (93:9902, 19/10) : « ● NOM » en haut de l’écran pour la communauté du centre — ${frame.label}`}
          note="Les sous-communautés à la couleur de leur communauté, allégées (14 %, trait de 1,2 px à 45 %, sans points ni anneaux : 19/10) ; le bruit ne se dessine pas (19/10) ; les petites sous-communautés en zoomant (second curseur) ; une sous-communauté sans nom : sa bulle seule. Disques du calcul (sub_layout.csv, 085), noms de 081."
        >
          <ClusterScene burst={burst} minor={minor} communities={frame.communities} />
        </Demo>
      ))}
    </div>
  );
}

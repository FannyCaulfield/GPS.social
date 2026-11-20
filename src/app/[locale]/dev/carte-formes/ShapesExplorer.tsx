'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { apiRequest } from '@/lib/v3/apiRequest';
import { CLUSTER_MIN_SHARE } from '@/lib/v3/map/clusters';
import {
  ellipseContains,
  ellipses,
  ellipseVertices,
  envelopes,
  galets,
  flaques,
  hexagonVertices,
  hexagons,
  labelPoints,
  makeGrid,
  mosaic,
  polygonsContain,
  recentredDiscs,
  shapePoints,
  shareInOthers,
  shareInside,
  type ShapeSample,
} from '@/lib/v3/map/shapes';
import { toMapSpace, type MapBounds } from '@/lib/v3/map/view';
import { MAP_CLUSTERS_REVISION, type GraphMapClustersResponse } from '@/lib/types/graphMap';
import type { Drawing, DrawingStyle } from './ShapesCanvas';

const ShapesCanvas = dynamic(() => import('./ShapesCanvas').then((module) => module.ShapesCanvas), { ssr: false });

/**
 * Page de travail `/dev/carte-formes` (21/10) : les sous-communautés de la version en cours,
 * dessinées de neuf façons (les bulles d'aujourd'hui pour comparer ; trois entre la bulle et le
 * territoire : bulles recentrées, ellipses, galets), sur tous les comptes classés
 * (`GET /api/communities/shapes`), en light et en dark. Les calculs : `src/lib/v3/map/shapes.ts`.
 * « Dans leur forme » = la part des comptes qui tombent dans une forme de leur sous-communauté : la
 * mesure du prompt des flaques (les bulles de LC2 : 70 %). Pour les disques et les ellipses, aussi
 * la part qui tombe dans la forme d'une AUTRE sous-communauté (le chevauchement).
 */

type Form = 'bulles' | 'recentrees' | 'ellipses' | 'galets' | 'flaques' | 'enveloppes' | 'mosaique' | 'hexagones' | 'poussiere';

const FORMS: Array<{ id: Form; label: string; note: string }> = [
  { id: 'bulles', label: 'Bulles (aujourd’hui)', note: 'Les disques du calcul (085), comme l’échelle Clusters de l’app.' },
  { id: 'recentrees', label: 'Bulles recentrées', note: 'Toujours un disque, posé là où ses comptes sont les plus serrés, de rayon couvrant la part choisie d’entre eux.' },
  { id: 'ellipses', label: 'Ellipses', note: 'Un ovale ajusté sur ses comptes : il s’allonge et s’oriente comme le groupe. Sa taille couvre la part choisie des comptes.' },
  { id: 'galets', label: 'Galets', note: 'Une flaque très lissée, réduite à son morceau principal, sans trous : un seul contour rond par sous-communauté.' },
  { id: 'flaques', label: 'Flaques', note: 'La densité des comptes de chaque sous-communauté, lissée, coupée à une part de son pic. Les voisines peuvent se chevaucher.' },
  { id: 'enveloppes', label: 'Enveloppes', note: 'Le contour qui épouse les comptes au plus près (triangles aux côtés courts) ; les comptes isolés restent dehors. Au-delà de 2 000 comptes, un sur k.' },
  { id: 'mosaique', label: 'Mosaïque', note: 'Chaque endroit revient à la sous-communauté la plus dense ; aucun recouvrement, des frontières nettes.' },
  { id: 'hexagones', label: 'Hexagones', note: 'Un pavage : chaque case à la sous-communauté qui y domine ; plus pâle quand elle est mélangée.' },
  { id: 'poussiere', label: 'Poussière', note: 'Les comptes eux-mêmes, sans forme.' },
];

type Params = {
  sigma: number;
  level: number;
  floor: number;
  factor: number;
  hexCells: number;
  hexMin: number;
  discCoverage: number;
  ellipseCoverage: number;
  galetSigma: number;
  galetLevel: number;
};

/** Comptes triangulés au plus par sous-communauté (enveloppes) : des millions de triangles ne se dessinent pas. */
const ENVELOPE_MAX_POINTS = 2000;

const DEFAULT_PARAMS: Params = {
  sigma: 3, level: 0.2, floor: 0.4, factor: 2.5, hexCells: 3, hexMin: 2,
  discCoverage: 0.5, ellipseCoverage: 0.6, galetSigma: 6, galetLevel: 0.25,
};

export function Slider({ label, value, min, max, step, onChange, format }: {
  label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="w-28 shrink-0">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-32" />
      <span className="w-12 tabular-nums">{format ? format(value) : value}</span>
    </label>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{children}</div>;
}

export default function ShapesExplorer({ version }: { version: number | null }) {
  const lookup = useCommunities();
  const [sample, setSample] = useState<ShapeSample | null>(null);
  const [clusters, setClusters] = useState<GraphMapClustersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>('flaques');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [onlyMajor, setOnlyMajor] = useState(false);
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [fillAlpha, setFillAlpha] = useState(0.2);
  const [stroke, setStroke] = useState(true);
  const [dotPx, setDotPx] = useState(1.2);
  const set = (key: keyof Params) => (value: number) => setParams((p) => ({ ...p, [key]: value }));

  useEffect(() => {
    if (version === null) {
      setError('Catalogue des communautés illisible (aucune version en cours ?)');
      return;
    }
    let cancelled = false;
    void (async () => {
      const [s, c] = await Promise.all([
        apiRequest<ShapeSample>(`/api/communities/shapes?v=${version}`),
        apiRequest<GraphMapClustersResponse>(`/api/graph/v3/map/clusters?v=${version}&r=${MAP_CLUSTERS_REVISION}`),
      ]);
      if (cancelled) return;
      if (!s.ok) setError(`Échantillon : ${s.code}${s.code === 'ERR_AUTH_REQUIRED' ? ' (se connecter à l’app d’abord)' : ''}`);
      else setSample(s.data);
      if (c.ok) setClusters(c.data);
    })();
    return () => {
      cancelled = true;
    };
  }, [version]);

  const points = useMemo(() => (sample ? shapePoints(sample) : null), [sample]);
  const grid = useMemo(() => (points ? makeGrid(points) : null), [points]);
  const bounds = useMemo<MapBounds | null>(
    () => (grid ? { minX: grid.minX, minY: grid.minY, maxX: grid.minX + grid.width * grid.cell, maxY: grid.minY + grid.height * grid.cell } : null),
    [grid],
  );
  const subCommunity = useMemo(() => sample?.subs.map((s) => s.community) ?? [], [sample]);

  // Les sous-communautés montrées : toutes, ou celles qui ont leur bulle à l'entrée de l'échelle
  // Clusters (au moins CLUSTER_MIN_SHARE de leur communauté, comme clusters.ts).
  const shown = useMemo(() => {
    if (!sample) return new Set<number>();
    const totals = new Map<number, number>();
    for (const s of sample.subs) totals.set(s.community, (totals.get(s.community) ?? 0) + s.size);
    return new Set(
      sample.subs.flatMap((s, i) => (!onlyMajor || s.size >= CLUSTER_MIN_SHARE * (totals.get(s.community) ?? 0) ? [i] : [])),
    );
  }, [sample, onlyMajor]);

  const labels = useMemo(() => {
    if (!sample || !points || !grid) return [];
    const at = labelPoints(points, grid);
    return sample.subs
      .map((s, sub) => ({ sub, size: s.size, at: at[sub], text: lookup.subName(s.key) ?? s.key }))
      .filter((l) => l.at !== null && shown.has(l.sub))
      .sort((a, b) => b.size - a.size)
      .map((l) => ({ sub: l.sub, x: l.at![0], y: l.at![1], text: l.text }));
  }, [sample, points, grid, lookup, shown]);

  // La forme choisie, calculée (et mesurée) seulement quand elle ou ses réglages changent.
  const computed = useMemo<{ drawing: Drawing; inside: number | null; others: number | null; ms: number } | null>(() => {
    if (!sample || !points || !grid) return null;
    const started = performance.now();
    const empty: Drawing = { polygons: [], edges: [], dots: [], circles: [], labels };
    let drawing = empty;
    let inside: number | null = null;
    let others: number | null = null;
    // Disques (bulles d'aujourd'hui, recentrées) : dedans, et chevauchement avec les autres.
    const discs = (circles: Drawing['circles']) => {
      const bySub = new Map(circles.map((c) => [c.sub, c]));
      inside = shareInside(points, (sub, x, y) => {
        const c = bySub.get(sub);
        return c !== undefined && Math.hypot(x - c.x, y - c.y) <= c.r;
      });
      others = shareInOthers(points, circles.map((c) => ({
        sub: c.sub,
        box: [c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r] as [number, number, number, number],
        contains: (x: number, y: number) => Math.hypot(x - c.x, y - c.y) <= c.r,
      })));
      drawing = { ...empty, circles };
    };
    if (form === 'recentrees') {
      discs(recentredDiscs(points, grid, { coverage: params.discCoverage }));
    } else if (form === 'ellipses') {
      const list = ellipses(points, { coverage: params.ellipseCoverage });
      const bySub = new Map(list.map((e) => [e.sub, e]));
      inside = shareInside(points, (sub, x, y) => {
        const e = bySub.get(sub);
        return e !== undefined && ellipseContains(e, x, y);
      });
      others = shareInOthers(points, list.map((e) => ({
        sub: e.sub,
        box: [e.x - e.a, e.y - e.a, e.x + e.a, e.y + e.a] as [number, number, number, number],
        contains: (x: number, y: number) => ellipseContains(e, x, y),
      })));
      drawing = { ...empty, polygons: list.map((e) => ({ sub: e.sub, polygon: [ellipseVertices(e)] })) };
    } else if (form === 'flaques' || form === 'mosaique' || form === 'galets') {
      const shapes = form === 'flaques'
        ? flaques(points, grid, { sigma: params.sigma, level: params.level })
        : form === 'galets'
          ? galets(points, grid, { sigma: params.galetSigma, level: params.galetLevel })
          : mosaic(points, grid, { sigma: params.sigma, floor: params.floor });
      inside = shareInside(points, polygonsContain(shapes));
      drawing = { ...empty, polygons: shapes.flatMap((s) => s.polygons.map((polygon) => ({ sub: s.sub, polygon }))) };
    } else if (form === 'enveloppes') {
      const list = envelopes(points, { factor: params.factor, maxPoints: ENVELOPE_MAX_POINTS });
      // Mesurée sur les points triangulés (un sur k dans les grosses sous-communautés).
      const used = list.reduce((sum, e) => sum + e.used, 0);
      inside = used > 0 ? list.reduce((sum, e) => sum + e.members.length, 0) / used : null;
      drawing = {
        ...empty,
        polygons: list.flatMap((e) => e.triangles.map((t) => ({ sub: e.sub, polygon: [t] }))),
        edges: list.flatMap((e) => e.edges.map(([from, to]) => ({ sub: e.sub, from, to }))),
      };
    } else if (form === 'hexagones') {
      const size = params.hexCells * grid.cell;
      const list = hexagons(points, { size, minPoints: params.hexMin });
      inside = points.xs.length > 0 ? list.reduce((sum, h) => sum + h.total * h.purity, 0) / points.xs.length : null;
      drawing = { ...empty, polygons: list.map((h) => ({ sub: h.sub, polygon: [hexagonVertices(h.x, h.y, size)], alpha: 0.4 + 0.6 * h.purity })) };
    } else if (form === 'poussiere') {
      drawing = { ...empty, dots: Array.from(points.xs, (x, i) => ({ sub: points.sub[i], x, y: points.ys[i] })) };
    } else if (clusters) {
      const index = new Map(sample.subs.map((s, i) => [s.key, i]));
      const circles = clusters.clusters.flatMap((c) => {
        const sub = index.get(c.key);
        if (sub === undefined) return [];
        const [x, y] = toMapSpace(c.cx, c.cy);
        return [{ sub, x, y, r: c.r }];
      });
      discs(circles);
    }
    // Seules les sous-communautés montrées (la mesure porte sur toutes).
    drawing = {
      ...drawing,
      polygons: drawing.polygons.filter((d) => shown.has(d.sub)),
      edges: drawing.edges.filter((d) => shown.has(d.sub)),
      dots: drawing.dots.filter((d) => shown.has(d.sub)),
      circles: drawing.circles.filter((d) => shown.has(d.sub)),
    };
    return { drawing, inside, others, ms: Math.round(performance.now() - started) };
  }, [sample, points, grid, form, params, clusters, labels, shown]);

  const style: DrawingStyle = {
    fillAlpha,
    stroke,
    strokeBackground: form === 'mosaique' || form === 'hexagones',
    // Les enveloppes sont faites de triangles : leur contour est tracé à part (`edges`).
    strokePolygons: form !== 'enveloppes',
    dotPx,
  };
  const note = FORMS.find((f) => f.id === form)?.note;

  return (
    <div data-theme={theme} className="flex h-svh flex-col bg-page font-body text-on-bg">
      <div className="flex flex-col gap-2 border-b border-current/10 p-3 text-sm">
        <Row>
          <strong className="font-display">Formes des sous-communautés</strong>
          <span className="opacity-70">
            {sample ? `version ${sample.version} · ${sample.subs.length} sous-communautés · ${sample.count.toLocaleString('fr-FR')} comptes classés` : error ?? 'Chargement…'}
          </span>
        </Row>
        <Row>
          {FORMS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setForm(f.id)}
              aria-pressed={form === f.id}
              className={`rounded-full border px-3 py-1 ${form === f.id ? 'border-current font-semibold' : 'border-current/30 opacity-80'}`}
            >
              {f.label}
            </button>
          ))}
          <button type="button" onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))} className="rounded-full border border-current/30 px-3 py-1">
            {theme === 'dark' ? 'Passer en light' : 'Passer en dark'}
          </button>
        </Row>
        <Row>
          <span className="opacity-80">{note}</span>
        </Row>
        <Row>
          {(form === 'flaques' || form === 'mosaique') && (
            <Slider label="Lissage" value={params.sigma} min={1} max={8} step={0.5} onChange={set('sigma')} />
          )}
          {form === 'flaques' && <Slider label="Seuil (du pic)" value={params.level} min={0.03} max={0.6} step={0.01} onChange={set('level')} />}
          {form === 'mosaique' && <Slider label="Densité min." value={params.floor} min={0.02} max={3} step={0.02} onChange={set('floor')} />}
          {form === 'recentrees' && <Slider label="Couverture" value={params.discCoverage} min={0.2} max={0.95} step={0.05} onChange={set('discCoverage')} format={(v) => `${Math.round(v * 100)} %`} />}
          {form === 'ellipses' && <Slider label="Couverture" value={params.ellipseCoverage} min={0.2} max={0.95} step={0.05} onChange={set('ellipseCoverage')} format={(v) => `${Math.round(v * 100)} %`} />}
          {form === 'galets' && (
            <>
              <Slider label="Lissage" value={params.galetSigma} min={2} max={14} step={0.5} onChange={set('galetSigma')} />
              <Slider label="Seuil (du pic)" value={params.galetLevel} min={0.05} max={0.6} step={0.01} onChange={set('galetLevel')} />
            </>
          )}
          {form === 'enveloppes' && <Slider label="Côté max." value={params.factor} min={1} max={6} step={0.1} onChange={set('factor')} />}
          {form === 'hexagones' && (
            <>
              <Slider label="Taille" value={params.hexCells} min={1} max={10} step={0.5} onChange={set('hexCells')} />
              <Slider label="Comptes min." value={params.hexMin} min={1} max={10} step={1} onChange={set('hexMin')} />
            </>
          )}
          {form === 'poussiere'
            ? <Slider label="Taille du point" value={dotPx} min={0.5} max={3} step={0.1} onChange={setDotPx} />
            : <Slider label="Remplissage" value={fillAlpha} min={0.04} max={0.7} step={0.02} onChange={setFillAlpha} format={(v) => `${Math.round(v * 100)} %`} />}
          {form !== 'poussiere' && (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={stroke} onChange={(e) => setStroke(e.target.checked)} /> Trait
            </label>
          )}
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={onlyMajor} onChange={(e) => setOnlyMajor(e.target.checked)} />
            Seulement ≥ {Math.round(CLUSTER_MIN_SHARE * 100)} % de leur communauté
          </label>
          {computed && (
            <span className="opacity-70">
              {computed.inside !== null ? `Dans leur forme : ${Math.round(computed.inside * 100)} % des comptes · ` : ''}
              {computed.others !== null ? `dans celle d’une autre aussi : ${Math.round(computed.others * 100)} % · ` : ''}
              calcul {computed.ms} ms
            </span>
          )}
        </Row>
      </div>
      <div className="relative flex-1">
        {computed && bounds && (
          <ShapesCanvas drawing={computed.drawing} subCommunity={subCommunity} bounds={bounds} style={style} theme={theme} />
        )}
      </div>
    </div>
  );
}

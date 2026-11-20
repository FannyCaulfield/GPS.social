'use client';

import dynamic from 'next/dynamic';
import { useEffect, useMemo, useState } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { apiRequest } from '@/lib/v3/apiRequest';
import { CLUSTER_MIN_SHARE } from '@/lib/v3/map/clusters';
import {
  flaques,
  labelPoints,
  makeGrid,
  mosaic,
  polygonsContain,
  shapePoints,
  shareInOthers,
  shareInside,
  type ShapeSample,
} from '@/lib/v3/map/shapes';
import { blendedPaint, clusterBlobs, spines, subShades } from '@/lib/v3/map/umapShapes';
import { toMapSpace, type MapBounds } from '@/lib/v3/map/view';
import { MAP_CLUSTERS_REVISION, type GraphMapClustersResponse } from '@/lib/types/graphMap';
import { Row, Slider } from '../carte-formes/ShapesExplorer';
import type { Drawing, DrawingStyle } from '../carte-formes/ShapesCanvas';

const ShapesCanvas = dynamic(() => import('../carte-formes/ShapesCanvas').then((module) => module.ShapesCanvas), { ssr: false });

/**
 * Page de travail `/dev/umap` (26/10) : sur la carte UMAP en service, cinq dessins des
 * sous-communautés pensés pour des groupes qui se mêlent et s'étirent (`src/lib/v3/map/umapShapes.ts`),
 * à côté des bulles d'aujourd'hui, sur tous les comptes classés (`GET /api/communities/shapes`), en
 * light et en dark, avec ou sans nuances (une teinte par sous-communauté dans sa communauté).
 * « Dans leur forme » = la part des comptes dans une forme de leur sous-communauté ; « dans celle
 * d'une autre » = le chevauchement (disques seulement).
 */

type Form = 'bulles' | 'grappes' | 'contours' | 'coeurs' | 'peinture' | 'epines';

const FORMS: Array<{ id: Form; label: string; note: string }> = [
  { id: 'bulles', label: 'Bulles (aujourd’hui)', note: 'Les disques de l’échelle Clusters de l’app, là où chaque sous-communauté est la plus dense ; ils se chevauchent.' },
  { id: 'grappes', label: 'Grappes de bulles', note: 'Quelques petites bulles par sous-communauté, sur ses zones les plus denses : le langage des bulles, la forme réelle.' },
  { id: 'contours', label: 'Contours seuls', note: 'Les lignes de niveau de chaque sous-communauté, sans remplissage : quand deux se mêlent, leurs contours se croisent.' },
  { id: 'coeurs', label: 'Cœurs purs', note: 'Seulement là où une sous-communauté domine nettement ; les zones mêlées restent vides.' },
  { id: 'peinture', label: 'Peinture mêlée', note: 'Chaque endroit prend le mélange des couleurs des sous-communautés présentes, selon leur densité.' },
  { id: 'epines', label: 'Épines', note: 'Un trait qui relie les zones denses d’une sous-communauté, là où elle reste dense entre deux.' },
];

type Params = {
  sigma: number;
  blobMax: number;
  blobCoverage: number;
  contourBase: number;
  contourLines: number;
  purity: number;
  floor: number;
  saturate: number;
  spineMax: number;
  ridge: number;
  pathPx: number;
};

const DEFAULT_PARAMS: Params = {
  sigma: 3, blobMax: 6, blobCoverage: 0.5, contourBase: 0.15, contourLines: 2, purity: 0.6, floor: 0.4,
  saturate: 3, spineMax: 10, ridge: 0.15, pathPx: 10,
};

/** Les seuils des contours : `n` lignes de `base` vers 0,85 du pic. */
function contourLevels(base: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => base + ((0.85 - base) * i) / n);
}

export default function UmapExplorer({ version }: { version: number | null }) {
  const lookup = useCommunities();
  const [sample, setSample] = useState<ShapeSample | null>(null);
  const [clusters, setClusters] = useState<GraphMapClustersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<Form>('grappes');
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [onlyMajor, setOnlyMajor] = useState(false);
  const [nuances, setNuances] = useState(true);
  const [params, setParams] = useState<Params>(DEFAULT_PARAMS);
  const [fillAlpha, setFillAlpha] = useState(0.3);
  const [stroke, setStroke] = useState(true);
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
      if (!s.ok) setError(`Comptes : ${s.code}${s.code === 'ERR_AUTH_REQUIRED' ? ' (se connecter à l’app d’abord)' : ''}`);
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
  const shades = useMemo(() => (sample ? subShades(sample.subs) : []), [sample]);

  // Toutes, ou celles qui ont leur bulle à l'entrée de l'échelle Clusters (CLUSTER_MIN_SHARE).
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

  const computed = useMemo<{ drawing: Drawing; inside: number | null; others: number | null; ms: number } | null>(() => {
    if (!sample || !points || !grid) return null;
    const started = performance.now();
    const empty: Drawing = { polygons: [], edges: [], dots: [], circles: [], labels };
    let drawing = empty;
    let inside: number | null = null;
    let others: number | null = null;
    // Disques (bulles, grappes) : dedans, et chevauchement avec les autres sous-communautés.
    const discs = (circles: Drawing['circles']) => {
      const bySub = new Map<number, Drawing['circles']>();
      for (const c of circles) bySub.set(c.sub, [...(bySub.get(c.sub) ?? []), c]);
      inside = shareInside(points, (sub, x, y) => (bySub.get(sub) ?? []).some((c) => Math.hypot(x - c.x, y - c.y) <= c.r));
      others = shareInOthers(points, circles.map((c) => ({
        sub: c.sub,
        box: [c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r] as [number, number, number, number],
        contains: (x: number, y: number) => Math.hypot(x - c.x, y - c.y) <= c.r,
      })));
      drawing = { ...empty, circles };
    };
    if (form === 'grappes') {
      discs(clusterBlobs(points, grid, { sigma: params.sigma, max: params.blobMax, coverage: params.blobCoverage, minShare: 0.05 }));
    } else if (form === 'contours') {
      const levels = contourLevels(params.contourBase, params.contourLines);
      const outer = flaques(points, grid, { sigma: params.sigma, level: levels[0] });
      inside = shareInside(points, polygonsContain(outer));
      const all = [outer, ...levels.slice(1).map((level) => flaques(points, grid, { sigma: params.sigma, level }))];
      drawing = { ...empty, polygons: all.flatMap((shapes) => shapes.flatMap((s) => s.polygons.map((polygon) => ({ sub: s.sub, polygon, alpha: 0 })))) };
    } else if (form === 'coeurs') {
      const shapes = mosaic(points, grid, { sigma: params.sigma, floor: params.floor, purity: params.purity });
      inside = shareInside(points, polygonsContain(shapes));
      drawing = { ...empty, polygons: shapes.flatMap((s) => s.polygons.map((polygon) => ({ sub: s.sub, polygon }))) };
    } else if (form === 'peinture') {
      // Les sous-communautés cachées (filtre ≥ 5 %) ne peignent pas.
      const visible = { ...points, sub: Int32Array.from(points.sub, (s) => (shown.has(s) ? s : -1)) };
      const sigma = params.sigma;
      const saturate = params.saturate;
      drawing = {
        ...empty,
        bitmap: {
          // Ligne 0 de l'image = grid.minY, en haut de l'écran.
          bounds: [grid.minX, grid.minY + grid.height * grid.cell, grid.minX + grid.width * grid.cell, grid.minY],
          width: grid.width,
          height: grid.height,
          paint: (colorOf) => blendedPaint(visible, grid, colorOf, { sigma, alpha: Math.min(1, fillAlpha * 2), saturate }),
        },
      };
    } else if (form === 'epines') {
      const list = spines(points, grid, { sigma: params.sigma, max: params.spineMax, ridge: params.ridge });
      drawing = {
        ...empty,
        paths: list.flatMap((s) => s.segments.map((segment) => ({ sub: s.sub, path: [...segment] }))),
        dots: list.flatMap((s) => s.peaks.map(([x, y]) => ({ sub: s.sub, x, y }))),
      };
    } else if (clusters) {
      const index = new Map(sample.subs.map((s, i) => [s.key, i]));
      discs(clusters.clusters.flatMap((c) => {
        const sub = index.get(c.key);
        if (sub === undefined) return [];
        const [x, y] = toMapSpace(c.cx, c.cy);
        return [{ sub, x, y, r: c.r }];
      }));
    }
    drawing = {
      ...drawing,
      polygons: drawing.polygons.filter((d) => shown.has(d.sub)),
      dots: drawing.dots.filter((d) => shown.has(d.sub)),
      circles: drawing.circles.filter((d) => shown.has(d.sub)),
      paths: drawing.paths?.filter((d) => shown.has(d.sub)),
    };
    return { drawing, inside, others, ms: Math.round(performance.now() - started) };
  }, [sample, points, grid, form, params, clusters, labels, shown, fillAlpha]);

  const style: DrawingStyle = {
    fillAlpha,
    stroke: form === 'contours' ? true : stroke,
    strokeBackground: form === 'coeurs',
    strokePolygons: true,
    dotPx: form === 'epines' ? 3 : 1.2,
    strokePx: form === 'contours' ? 1.6 : undefined,
    strokeAlpha: form === 'contours' ? 0.85 : undefined,
    pathPx: params.pathPx,
  };
  const note = FORMS.find((f) => f.id === form)?.note;

  return (
    <div data-theme={theme} className="flex h-svh flex-col bg-page font-body text-on-bg">
      <div className="flex flex-col gap-2 border-b border-current/10 p-3 text-sm">
        <Row>
          <strong className="font-display">Sous-communautés sur la carte UMAP</strong>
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
          {form !== 'bulles' && <Slider label="Lissage" value={params.sigma} min={1} max={10} step={0.5} onChange={set('sigma')} />}
          {form === 'grappes' && (
            <>
              <Slider label="Bulles max." value={params.blobMax} min={1} max={12} step={1} onChange={set('blobMax')} />
              <Slider label="Couverture" value={params.blobCoverage} min={0.2} max={0.95} step={0.05} onChange={set('blobCoverage')} format={(v) => `${Math.round(v * 100)} %`} />
            </>
          )}
          {form === 'contours' && (
            <>
              <Slider label="Seuil bas" value={params.contourBase} min={0.03} max={0.6} step={0.01} onChange={set('contourBase')} />
              <Slider label="Lignes" value={params.contourLines} min={1} max={4} step={1} onChange={set('contourLines')} />
            </>
          )}
          {form === 'coeurs' && (
            <>
              <Slider label="Pureté" value={params.purity} min={0.35} max={0.95} step={0.05} onChange={set('purity')} format={(v) => `${Math.round(v * 100)} %`} />
              <Slider label="Densité min." value={params.floor} min={0.02} max={3} step={0.02} onChange={set('floor')} />
            </>
          )}
          {form === 'peinture' && <Slider label="Saturation" value={params.saturate} min={0.5} max={10} step={0.5} onChange={set('saturate')} />}
          {form === 'epines' && (
            <>
              <Slider label="Pics max." value={params.spineMax} min={2} max={20} step={1} onChange={set('spineMax')} />
              <Slider label="Crête min." value={params.ridge} min={0.02} max={0.6} step={0.01} onChange={set('ridge')} />
              <Slider label="Épaisseur" value={params.pathPx} min={2} max={24} step={1} onChange={set('pathPx')} />
            </>
          )}
          {form !== 'contours' && (
            <Slider label={form === 'peinture' ? 'Opacité' : 'Remplissage'} value={fillAlpha} min={0.04} max={0.7} step={0.02} onChange={setFillAlpha} format={(v) => `${Math.round(v * 100)} %`} />
          )}
          {(form === 'bulles' || form === 'grappes' || form === 'coeurs') && (
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={stroke} onChange={(e) => setStroke(e.target.checked)} /> Trait
            </label>
          )}
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={nuances} onChange={(e) => setNuances(e.target.checked)} /> Nuances
          </label>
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
          <ShapesCanvas
            drawing={computed.drawing}
            subCommunity={subCommunity}
            bounds={bounds}
            style={style}
            theme={theme}
            subShade={nuances ? shades : undefined}
          />
        )}
      </div>
    </div>
  );
}

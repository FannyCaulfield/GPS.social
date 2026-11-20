'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DeckGL from '@deck.gl/react';
import { OrthographicView, type Layer } from '@deck.gl/core';
import { BitmapLayer, LineLayer, PathLayer, PolygonLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { MapController } from '@/components/v3/map/MapController';
import { FALLBACK_RGB, hueRgb, parseCssColor, type RGB } from '@/lib/v3/map/colors';
import { placeLabels } from '@/lib/v3/map/network';
import type { Point, Polygon } from '@/lib/v3/map/shapes';
import { shadeRgb } from '@/lib/v3/map/umapShapes';
import { fitZoom, type MapBounds } from '@/lib/v3/map/view';

/** Ce que la page demande de dessiner, toutes formes confondues (couleur = la communauté de `sub`). */
export type Drawing = {
  polygons: Array<{ sub: number; polygon: Polygon; alpha?: number }>;
  edges: Array<{ sub: number; from: Point; to: Point }>;
  dots: Array<{ sub: number; x: number; y: number }>;
  circles: Array<{ sub: number; x: number; y: number; r: number }>;
  /** Par ordre de priorité (les plus grosses d'abord). */
  labels: Array<{ sub: number; x: number; y: number; text: string }>;
  /** Traits épais (les épines de `/dev/umap`). */
  paths?: Array<{ sub: number; path: Point[] }>;
  /**
   * Une image posée sur la carte (la peinture de `/dev/umap`) : `paint` la calcule avec les couleurs
   * du canevas (thème, nuances) ; ligne 0 = `bounds[3]` (le haut de l'écran).
   */
  bitmap?: { bounds: [number, number, number, number]; width: number; height: number; paint: (colorOf: (sub: number) => RGB) => Uint8ClampedArray };
};

export type DrawingStyle = {
  fillAlpha: number;
  stroke: boolean;
  /** Trait couleur du fond (sépare les cases de la mosaïque et des hexagones) plutôt que de la teinte. */
  strokeBackground: boolean;
  /** Trait autour de chaque polygone (non pour les triangles des enveloppes). */
  strokePolygons: boolean;
  dotPx: number;
  /** Épaisseur et opacité du trait (défaut 1,2 px, 55 %) ; épaisseur des `paths` (défaut 10 px). */
  strokePx?: number;
  strokeAlpha?: number;
  pathPx?: number;
};

const LABEL_PX = 13;
const LABEL_FONT = { sdf: true, fontSize: 32, buffer: 6 };
const STROKE_ALPHA = 0.55;
const VIEW_ID = 'shapes';

type View = { target: [number, number]; zoom: number };

export function ShapesCanvas({
  drawing,
  subCommunity,
  bounds,
  style,
  theme,
  subShade,
}: {
  drawing: Drawing;
  /** La communauté de chaque sous-communauté (indice de l'échantillon). */
  subCommunity: readonly number[];
  bounds: MapBounds;
  style: DrawingStyle;
  theme: 'light' | 'dark';
  /** Les nuances (`/dev/umap`) : un décalage de teinte par sous-communauté (umapShapes.subShades). */
  subShade?: readonly number[];
}) {
  const lookup = useCommunities();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [colors, setColors] = useState<{ byCommunity: Map<number, RGB>; background: RGB; version: number }>({
    byCommunity: new Map(),
    background: FALLBACK_RGB,
    version: 0,
  });
  const [fontFamily, setFontFamily] = useState<string | null>(null);

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const css = getComputedStyle(element);
    const read = (name: string) => css.getPropertyValue(name);
    const byCommunity = new Map([...new Set(subCommunity)].map((c) => [c, hueRgb(lookup.hue(c), read)]));
    setColors((previous) => ({ byCommunity, background: parseCssColor(read('--color-bg')) ?? FALLBACK_RGB, version: previous.version + 1 }));
  }, [lookup, subCommunity, theme]);
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    let cancelled = false;
    const family = getComputedStyle(element).getPropertyValue('--font-display').trim() || 'monospace';
    void document.fonts.ready.then(() => {
      if (!cancelled) setFontFamily(family);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Vue d'ensemble, une fois la taille du canevas connue.
  const initialView = useMemo(() => {
    if (!size) return null;
    return {
      target: [(bounds.minX + bounds.maxX) / 2, (bounds.minY + bounds.maxY) / 2, 0] as [number, number, number],
      zoom: fitZoom(bounds, size.width, size.height),
      minZoom: fitZoom(bounds, size.width, size.height) - 1,
      maxZoom: fitZoom(bounds, size.width, size.height) + 7,
    };
  }, [bounds, size]);
  useEffect(() => {
    if (initialView && !view) setView({ target: [initialView.target[0], initialView.target[1]], zoom: initialView.zoom });
  }, [initialView, view]);

  const rgb = (sub: number): RGB => {
    const base = colors.byCommunity.get(subCommunity[sub]) ?? FALLBACK_RGB;
    return subShade ? shadeRgb(base, subShade[sub] ?? 0) : base;
  };
  const strokeAlpha = style.strokeAlpha ?? STROKE_ALPHA;
  const strokePx = style.strokePx ?? 1.2;

  // L'image (peinture), recalculée avec les couleurs.
  const bitmapImage = useMemo(() => {
    const bitmap = drawing.bitmap;
    if (!bitmap || typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.putImageData(new ImageData(new Uint8ClampedArray(bitmap.paint(rgb)), bitmap.width, bitmap.height), 0, 0);
    return canvas;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rgb` ne change qu'avec les couleurs et les nuances.
  }, [drawing.bitmap, colors.version, subShade]);

  // Noms placés sans chevauchement, relus quand la vue bouge (page de travail : à chaque geste).
  const placed = useMemo(() => {
    if (!view || !size) return [];
    const kept = placeLabels(drawing.labels, { ...view, width: size.width, height: size.height }, { fontPx: LABEL_PX, offsetPx: 0, max: 200, anchor: 'middle' });
    return kept.map((i) => drawing.labels[i]);
  }, [drawing.labels, view, size]);
  const characterSet = useMemo(() => [...new Set(drawing.labels.flatMap((l) => [...l.text]))].join(''), [drawing.labels]);

  const triggers = [colors.version, style.fillAlpha, style.stroke, style.strokeBackground, style.strokePolygons, style.dotPx, strokeAlpha, strokePx, subShade];
  const layers: Layer[] = [];
  if (drawing.bitmap && bitmapImage) {
    layers.push(new BitmapLayer({ id: 'shapes-bitmap', image: bitmapImage, bounds: drawing.bitmap.bounds }));
  }
  layers.push(
    new PolygonLayer<Drawing['polygons'][number]>({
      id: 'shapes-polygons',
      data: drawing.polygons,
      getPolygon: (d) => d.polygon,
      filled: true,
      stroked: style.stroke && style.strokePolygons,
      getFillColor: (d) => [...rgb(d.sub), Math.round(255 * Math.min(1, style.fillAlpha * (d.alpha ?? 1)))],
      getLineColor: (d) => (style.strokeBackground ? [...colors.background, 255] : [...rgb(d.sub), Math.round(255 * strokeAlpha)]),
      getLineWidth: strokePx,
      lineWidthUnits: 'pixels',
      updateTriggers: { getFillColor: triggers, getLineColor: triggers },
    }),
    new LineLayer<Drawing['edges'][number]>({
      id: 'shapes-edges',
      data: drawing.edges,
      visible: style.stroke,
      getSourcePosition: (d) => d.from,
      getTargetPosition: (d) => d.to,
      getColor: (d) => [...rgb(d.sub), Math.round(255 * strokeAlpha)],
      getWidth: strokePx,
      widthUnits: 'pixels',
      updateTriggers: { getColor: triggers },
    }),
    new ScatterplotLayer<Drawing['circles'][number]>({
      id: 'shapes-circles',
      data: drawing.circles,
      getPosition: (d) => [d.x, d.y],
      getRadius: (d) => d.r,
      radiusUnits: 'common',
      filled: true,
      stroked: style.stroke,
      getFillColor: (d) => [...rgb(d.sub), Math.round(255 * style.fillAlpha)],
      getLineColor: (d) => [...rgb(d.sub), Math.round(255 * strokeAlpha)],
      getLineWidth: strokePx,
      lineWidthUnits: 'pixels',
      updateTriggers: { getFillColor: triggers, getLineColor: triggers },
    }),
    new PathLayer<NonNullable<Drawing['paths']>[number]>({
      id: 'shapes-paths',
      data: drawing.paths ?? [],
      getPath: (d) => d.path,
      getColor: (d) => [...rgb(d.sub), Math.round(255 * Math.min(1, style.fillAlpha * 2))],
      getWidth: style.pathPx ?? 10,
      widthUnits: 'pixels',
      capRounded: true,
      jointRounded: true,
      updateTriggers: { getColor: triggers, getWidth: [style.pathPx] },
    }),
    new ScatterplotLayer<Drawing['dots'][number]>({
      id: 'shapes-dots',
      data: drawing.dots,
      getPosition: (d) => [d.x, d.y],
      getRadius: style.dotPx,
      radiusUnits: 'pixels',
      getFillColor: (d) => [...rgb(d.sub), Math.round(255 * Math.min(1, style.fillAlpha * 3))],
      updateTriggers: { getFillColor: triggers, getRadius: triggers },
    }),
  );
  if (fontFamily) {
    layers.push(
      new TextLayer<Drawing['labels'][number]>({
        id: 'shapes-labels',
        data: placed,
        getPosition: (d) => [d.x, d.y],
        getText: (d) => d.text,
        getColor: (d) => [...rgb(d.sub), 255],
        outlineWidth: 3,
        outlineColor: [...colors.background, 255],
        getSize: LABEL_PX,
        sizeUnits: 'pixels',
        fontFamily,
        fontWeight: 400,
        characterSet,
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'center',
        fontSettings: LABEL_FONT,
        updateTriggers: { getColor: triggers, outlineColor: triggers },
      }),
    );
  }

  const views = useMemo(() => [new OrthographicView({ id: VIEW_ID })], []);
  const deckInitialView = useMemo(() => ({ [VIEW_ID]: initialView ?? { target: [0, 0, 0] as [number, number, number], zoom: 0 } }), [initialView]);

  return (
    <div ref={containerRef} className="absolute inset-0 overflow-hidden">
      <DeckGL
        views={views}
        initialViewState={deckInitialView}
        controller={{ type: MapController, dragRotate: false, touchRotate: false, keyboard: true, trackpadGesture: true, multiTouchDrag: 'pan' }}
        layers={layers}
        style={{ position: 'absolute', inset: '0', background: 'transparent' }}
        onResize={({ width, height }) => setSize((previous) => (previous?.width === width && previous?.height === height ? previous : { width, height }))}
        onViewStateChange={({ viewState }) => {
          const state = viewState as { target?: number[]; zoom?: number | number[] };
          const zoom = Array.isArray(state.zoom) ? state.zoom[0] : state.zoom ?? 0;
          const [x = 0, y = 0] = state.target ?? [];
          setView({ target: [x, y], zoom });
        }}
      />
    </div>
  );
}

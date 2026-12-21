'use client';

import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { MAP_NODES_REVISION, type GraphMapTileResponse } from '@/lib/types/graphMap';
import { apiRequest } from '@/lib/v3/apiRequest';
import {
  graphWindow,
  positionKey,
  preloadTiles,
  tileKey,
  tilesToKeep,
  tilesToKeepWithPreload,
  wantedTiles,
  type TileId,
} from '@/lib/v3/map/network';
import { toMapSpace, type MapStretch } from '@/lib/v3/map/frame';

/** Un compte de l'échelle Réseau : position sur la carte (tournée), communauté, degré. */
export type NodeDatum = { p: [number, number]; c: number; d: number };

export type TileEntry = { key: string; tile: TileId; nodes: NodeDatum[]; count: number };

/** Lecture de la caméra : quatre fois par seconde au plus, hors de React. */
const POLL_MS = 300;
/** Tuiles lues en même temps. */
const MAX_IN_FLIGHT = 4;
/** Le mode expert : les 16 tuiles préchargées arrivent plus vite (servies par le cache de nginx). */
const MAX_IN_FLIGHT_PRELOAD = 8;
/** Une tuile en échec (503, réseau coupé) est relue au plus tôt 30 s après. */
const RETRY_AFTER_MS = 30_000;
/** Tout le carré du graphe : la fenêtre des préchargées tant que la caméra n'est pas connue. */
const WHOLE_GRAPH = { minX: 0, maxX: 1, minY: 0, maxY: 1 };

/** Les nœuds à plat de la route (x, y, community, degree), tournés, sans ceux déjà dans `skip`. */
export function nodesFromFlat(flat: readonly number[], skip?: ReadonlySet<string>, stretch: MapStretch = 1): NodeDatum[] {
  const nodes: NodeDatum[] = [];
  for (let i = 0; i + 3 < flat.length; i += 4) {
    if (skip?.has(positionKey(flat[i], flat[i + 1]))) continue;
    nodes.push({ p: toMapSpace(flat[i], flat[i + 1], stretch), c: flat[i + 2], d: flat[i + 3] });
  }
  return nodes;
}

/**
 * Les tuiles de l'échelle Réseau (C2) — port corrigé de `useDemoTiles` (branche
 * `enhancement/linkedin_network`) :
 * - la caméra est lue dans `viewRef` (aucun état React par image) ; la liste affichée ne change
 *   que quand une tuile arrive ou part ;
 * - au plus 6 tuiles pour la vue (wantedTiles), les plus proches du centre d'abord, 4 lectures en
 *   même temps ; plafond de nœuds en mémoire (tilesToKeep), les tuiles hors de la vue sont oubliées ;
 *   une tuile en échec est relue 30 s plus tard ;
 * - pendant un changement de niveau, les tuiles déjà là restent jusqu'à l'arrivée des nouvelles ;
 * - onglet caché : plus aucune lecture ; échelle Carte : rien n'est lu, ce qui est là reste (bug du
 *   prototype : au retour au niveau 2, plus rien ne s'affichait — ici la liste se republie) ;
 * - un nœud déjà dans le fond (`baseKeys`) n'est pas dessiné deux fois.
 * - `preload` (le mode expert) : les 16 tuiles du niveau 2 lues dès l'ouverture et gardées (`preloadTiles`) ;
 *   `ready` reste faux tant qu'une d'elles n'a ni répondu ni échoué — la carte attend pour dessiner les comptes
 *   d'un coup, au lieu de les voir arriver morceau par morceau.
 */
export function useNetworkTiles({
  versionId,
  active,
  viewRef,
  size,
  baseKeys,
  stretch = 1,
  degreeQuery = '',
  minZ,
  preload = false,
}: {
  versionId: number;
  active: boolean;
  viewRef: MutableRefObject<{ target: [number, number, number]; zoom: number } | null>;
  size: { width: number; height: number } | null;
  baseKeys: ReadonlySet<string>;
  /** L'étirement et la rotation de la carte (frame.ts) : un facteur seul = tournée, étirée en largeur. */
  stretch?: MapStretch;
  /** `&deg=bm` (17/12, `/admin`) : le degré Bluesky + Mastodon ; vide : le degré Twitter. */
  degreeQuery?: string;
  /** Le plus petit niveau de tuiles (2 : les comptes vus de loin, network.ts `TILE_FAR_MIN_Z`). */
  minZ?: number;
  /** Le mode expert : toute la vue d'ensemble préchargée (Fanny, 18/12). */
  preload?: boolean;
}): { tiles: TileEntry[]; ready: boolean } {
  const loaded = useRef(new Map<string, TileEntry>());
  const inFlight = useRef(new Set<string>());
  const failed = useRef(new Map<string, number>());
  const [shown, setShown] = useState<TileEntry[]>([]);
  const shownKey = useRef('');
  const [ready, setReady] = useState(!preload);
  const baseKeysRef = useRef(baseKeys);
  baseKeysRef.current = baseKeys;

  // Une autre version (ou un autre degré) : tout ce qui est en mémoire est d'une autre carte.
  useEffect(() => {
    loaded.current.clear();
    failed.current.clear();
    shownKey.current = '';
    setShown([]);
    setReady(false);
  }, [versionId, degreeQuery]);

  useEffect(() => {
    // Le préchargement n'a besoin ni de la caméra ni de la taille de l'écran.
    if (!active || (!size && !preload)) return;
    const controller = new AbortController();
    const preloaded = preload ? preloadTiles() : [];
    const maxInFlight = preload ? MAX_IN_FLIGHT_PRELOAD : MAX_IN_FLIGHT;
    const settled = () => preloaded.every((tile) => loaded.current.has(tileKey(tile)) || failed.current.has(tileKey(tile)));
    // Sans préchargement, rien à attendre ; mode expert allumé carte ouverte (desktop) : on attend de nouveau.
    setReady(!preload || settled());

    const publish = (keep: Set<string>) => {
      const next = [...keep].sort().join('|');
      if (next === shownKey.current) return;
      shownKey.current = next;
      setShown([...keep].map((key) => loaded.current.get(key)).filter((entry): entry is TileEntry => Boolean(entry)));
    };

    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const view = viewRef.current;
      // Au premier cadrage, la carte ne pose pas `viewRef` (deck.gl ne rapporte rien avant le premier geste) :
      // sans caméra, les préchargées seules (18/12, Fanny : « au rechargement les nodes n'apparaissent pas »).
      if ((!view || !size) && !preload) return;
      const frame = view && size ? graphWindow([view.target[0], view.target[1]], view.zoom, size.width, size.height, stretch) : WHOLE_GRAPH;
      const wanted = view && size ? wantedTiles(frame, minZ) : [];
      // Les préchargées d'abord, puis celles de la vue (déjà là au niveau 2 : sautées plus bas).
      const toRead = preload ? [...preloaded, ...wanted] : wanted;
      const now = Date.now();

      for (const tile of toRead) {
        const key = tileKey(tile);
        if (loaded.current.has(key) || inFlight.current.has(key)) continue;
        if (now - (failed.current.get(key) ?? -Infinity) < RETRY_AFTER_MS) continue;
        if (inFlight.current.size >= maxInFlight) break;
        inFlight.current.add(key);
        void apiRequest<GraphMapTileResponse>(
          `/api/graph/v3/map/tiles?v=${versionId}&z=${tile.z}&tx=${tile.tx}&ty=${tile.ty}&r=${MAP_NODES_REVISION}${degreeQuery}`,
          { signal: controller.signal },
        ).then((result) => {
          inFlight.current.delete(key);
          if (controller.signal.aborted) return;
          // Une tuile d'une autre version (changement pendant la visite) n'est pas mêlée à la carte.
          if (!result.ok || result.data.version.id !== versionId) {
            failed.current.set(key, Date.now());
            return;
          }
          failed.current.delete(key);
          const nodes = nodesFromFlat(result.data.nodes ?? [], baseKeysRef.current, stretch);
          loaded.current.set(key, { key, tile, nodes, count: nodes.length });
          tick();
        });
      }

      const keep = preload
        ? tilesToKeepWithPreload(preloaded, wanted, loaded.current, frame)
        : tilesToKeep(wanted, loaded.current, frame);
      for (const key of [...loaded.current.keys()]) if (!keep.has(key)) loaded.current.delete(key);
      publish(keep);
      // Préchargement fini : chaque tuile a répondu ou échoué (une tuile en échec arrivera à sa relecture).
      if (preload && settled()) setReady(true);
    };

    tick();
    const interval = window.setInterval(tick, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
      controller.abort();
      inFlight.current.clear();
    };
  }, [active, size, versionId, viewRef, stretch, degreeQuery, minZ, preload]);

  return { tiles: shown, ready };
}

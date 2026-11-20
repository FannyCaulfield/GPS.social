'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '@/lib/v3/apiRequest';
import { clusterShapes, parseShapeTrial, type ClusterShapes, type ShapeSample, type ShapeTrial } from '@/lib/v3/map/shapes';

/**
 * Essai des flaques sur la carte (`?forme=flaques`, 21/10) : lit tous les comptes classés de
 * la version (`GET /api/communities/shapes`, la route de la page de travail `/dev/carte-formes`) une fois
 * la carte prête, et calcule les flaques des sous-communautés. Sans le paramètre : rien n'est lu,
 * null. En échec (503, 429…) : null, la carte garde ses disques.
 */
export function useClusterShapes(versionId: number | null, ready: boolean): ClusterShapes | null {
  // Lu une fois, au montage (comme `?perf=1`) : une adresse réécrite par un tap ne coupe pas l'essai.
  const [trial] = useState<ShapeTrial | null>(() => (typeof window === 'undefined' ? null : parseShapeTrial(window.location.search)));
  const [shapes, setShapes] = useState<ClusterShapes | null>(null);
  useEffect(() => {
    if (!trial || !ready || versionId === null) return;
    let cancelled = false;
    void apiRequest<ShapeSample>(`/api/communities/shapes?v=${versionId}`).then((result) => {
      if (cancelled || !result.ok) return;
      setShapes(clusterShapes(result.data, trial));
    });
    return () => {
      cancelled = true;
    };
  }, [trial, ready, versionId]);
  return shapes;
}

'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  NETWORKS_CHANGE_EVENT,
  normalizeNetworks,
  writeStoredNetworks,
  type NetworkSelection,
} from '@/lib/v3/networkFilter';

/**
 * Les plateformes cochées d'un écran (feed, Relations ; Fanny, 18/12 : retenues sur l'appareil). Lues dans
 * `localStorage` (rien côté serveur : toutes), suivies entre l'écran et le panneau desktop par
 * `NETWORKS_CHANGE_EVENT`, et entre onglets par l'événement `storage`.
 */
export function useNetworkSelection<N extends string>(key: string, all: readonly N[]) {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const onCustom = (event: Event) => {
        if ((event as CustomEvent<{ key?: string }>).detail?.key === key) onChange();
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key === key) onChange();
      };
      window.addEventListener(NETWORKS_CHANGE_EVENT, onCustom);
      window.addEventListener('storage', onStorage);
      return () => {
        window.removeEventListener(NETWORKS_CHANGE_EVENT, onCustom);
        window.removeEventListener('storage', onStorage);
      };
    },
    [key],
  );
  // L'instantané est la chaîne gardée (stable d'un rendu à l'autre) ; la sélection en est tirée ensuite.
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => null);
  const selection = parseRaw(raw, all);
  const setSelection = useCallback((next: NetworkSelection<N>) => writeStoredNetworks(key, next), [key]);
  return [selection, setSelection] as const;
}

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

const parsed = new Map<string, NetworkSelection<string>>();

function parseRaw<N extends string>(raw: string | null, all: readonly N[]): NetworkSelection<N> {
  if (!raw) return null;
  const cacheKey = `${all.join(',')}|${raw}`;
  if (parsed.has(cacheKey)) return parsed.get(cacheKey) as NetworkSelection<N>;
  let selection: NetworkSelection<N> = null;
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value) && value.every((item) => typeof item === 'string')) selection = normalizeNetworks(value as string[], all);
  } catch {
    selection = null;
  }
  parsed.set(cacheKey, selection);
  return selection;
}

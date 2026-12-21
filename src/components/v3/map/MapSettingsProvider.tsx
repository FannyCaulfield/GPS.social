'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { DEFAULT_MAP_SETTINGS, type MapDisplaySettings } from '@/lib/v3/map/mapSettings';

/**
 * Les réglages de la carte posés dans `/admin` (`src/lib/v3/map/mapSettings.ts`), lus côté serveur par le
 * layout de `/app` et la page `/discover` (`mapSettingsService`) et donnés à la carte par ce contexte :
 * aucun appel du navigateur. Sans fournisseur (cartes de `/admin`, vitrines) : la carte d'avant.
 */
const MapSettingsContext = createContext<MapDisplaySettings>(DEFAULT_MAP_SETTINGS);

export function MapSettingsProvider({ settings, children }: { settings: MapDisplaySettings; children: ReactNode }) {
  return <MapSettingsContext.Provider value={settings}>{children}</MapSettingsContext.Provider>;
}

export function useMapSettings(): MapDisplaySettings {
  return useContext(MapSettingsContext);
}

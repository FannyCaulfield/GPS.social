/**
 * Les réglages de la carte de `/admin` › Réglages › La carte (`src/lib/v3/map/mapSettings.ts`), gardés
 * dans Redis sans expiration (choix de la session, 18/12 : un essai sur la beta, pas de migration ni de
 * journal en base). Lus côté serveur par le layout de `/app` et la page `/discover`, avec ce qu'ils
 * lisent déjà : aucun appel de plus du navigateur ; un changement se voit au rechargement suivant.
 * Redis en panne ou clé absente : la carte d'avant.
 */
import { redis } from '@/lib/redis'
import { DEFAULT_MAP_SETTINGS, parseMapSettings, type MapDisplaySettings } from '@/lib/v3/map/mapSettings'

export const MAP_SETTINGS_KEY = 'admin:map_settings'

export const mapSettingsService = {
  async read(): Promise<MapDisplaySettings> {
    try {
      const raw = await redis.get(MAP_SETTINGS_KEY)
      return raw ? parseMapSettings(JSON.parse(raw)) : DEFAULT_MAP_SETTINGS
    } catch {
      return DEFAULT_MAP_SETTINGS
    }
  },

  /** Enregistre (sans expiration). false : Redis n'a pas répondu. */
  async save(settings: MapDisplaySettings): Promise<boolean> {
    return redis.set(MAP_SETTINGS_KEY, JSON.stringify(parseMapSettings(settings)))
  },
}

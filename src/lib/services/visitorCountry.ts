/**
 * Le pays d'un visiteur d'après son adresse IP, pour la mesure d'audience (`visit_country`, Umami) :
 * une base hors ligne (`geoip-country`, données GeoLite2 de MaxMind : « This product includes
 * GeoLite2 data created by MaxMind, available from https://www.maxmind.com »), IPv4 et IPv6, sans
 * aucun appel extérieur. Seul le code du pays sort d'ici ; l'adresse n'est ni gardée ni journalisée.
 * `XX` : inconnu (adresse privée, absente de la base, illisible).
 * La base vit dans le paquet : la mettre à jour = monter la version de `geoip-country`.
 *
 * Chargée à la première demande, et jamais bloquante : si le paquet ou ses fichiers manquent (sortie
 * `standalone` mal tracée), le pays vaut `XX` et le relais continue d'envoyer les événements.
 */
type GeoipCountry = typeof import('geoip-country');

let geoip: Promise<GeoipCountry | null> | null = null;

function loadGeoip(): Promise<GeoipCountry | null> {
  geoip ??= import('geoip-country').catch(() => null);
  return geoip;
}

export async function visitorCountry(ip: string | null): Promise<string> {
  if (!ip) return 'XX';
  const geo = await loadGeoip();
  if (!geo) return 'XX';
  try {
    const country = geo.lookup(ip)?.country;
    return country && /^[A-Z]{2}$/.test(country) ? country : 'XX';
  } catch {
    return 'XX';
  }
}

// Types de `geoip-country` (le paquet n'en fournit pas) : la seule fonction utilisée par l'app.
declare module 'geoip-country' {
  /** Le pays d'une adresse IPv4 ou IPv6 (code ISO à deux lettres), null si inconnue ou privée. */
  export function lookup(ip: string): { country: string } | null;
}

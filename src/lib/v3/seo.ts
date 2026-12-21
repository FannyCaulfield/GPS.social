/**
 * Ce que lisent les moteurs de recherche (10/12/2026) : `robots.txt`
 * (`src/app/robots.ts`), `sitemap.xml` (`src/app/sitemap.ts`), l'adresse canonique et les langues d'une
 * page publique, le nom du site. Avant : un `robots.txt` posé par nginx qui fermait `/fr/` et `/en/`,
 * c'est-à-dire tout le site — Google montrait « OpenPortability » et « No information is available ».
 *
 * Seule la prod (`NEXTAUTH_URL` = `https://gps.social`, `isIndexedSite`) s'ouvre aux robots ; la beta
 * leur ferme tout. Pur, sauf la lecture de `NEXTAUTH_URL`.
 */

import {
  PRIVACY_POLICY_PATH,
  PUBLIC_DONATE_PATH,
  PUBLIC_LEGAL_PATH,
  V3_LANDING_PATH,
  V3_PUBLIC_MAP_PATH,
} from '@/lib/v3/routes';

/** Le nom du site, tel que Google l'écrit au-dessus du lien (données `WebSite`, `og:site_name`). */
export const SITE_NAME = 'GPS.social';

/**
 * Les langues montrées aux moteurs : les seules dont les pages publiques ont leurs textes. Les autres
 * (es, it, de, sv, pt) reprennent l'anglais : elles ne s'indexent pas (contenu en double).
 */
export const INDEXED_LOCALES = ['fr', 'en'] as const;
export type IndexedLocale = (typeof INDEXED_LOCALES)[number];

/**
 * Les pages sans compte, ouvertes aux moteurs (la Landing d'abord : c'est l'accueil). « Comment ça marche »
 * (`PUBLIC_HOWTO_PATH`) s'y ajoutera avec le tutoriel, sur sa branche `feature/tutoriel` depuis le 10/12.
 */
export const INDEXED_PATHS = [
  V3_LANDING_PATH,
  V3_PUBLIC_MAP_PATH,
  PUBLIC_DONATE_PATH,
  PUBLIC_LEGAL_PATH,
  PRIVACY_POLICY_PATH,
] as const;

/** L'adresse publique du site (`NEXTAUTH_URL` : la beta ou gps.social), pour les adresses absolues. */
export function siteUrl(): URL {
  try {
    return new URL(process.env.NEXTAUTH_URL || 'https://gps.social');
  } catch {
    return new URL('https://gps.social');
  }
}

/**
 * Vrai en prod seulement : la beta ne s'indexe pas. Même règle que `adminEnvironmentOf`, recopiée
 * ici : le code d'administration n'est pas dans le dépôt public, un fichier public ne l'importe jamais.
 */
export function isIndexedSite(): boolean {
  return (process.env.NEXTAUTH_URL ?? '').trim().replace(/\/+$/, '') === 'https://gps.social';
}

/** La langue indexée d'une langue de l'interface : `fr`, sinon `en` (les autres reprennent l'anglais). */
export function indexedLocale(locale: string): IndexedLocale {
  return locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/**
 * L'adresse canonique et ses versions par langue d'une page publique (`alternates` de Next : `<link
 * rel="canonical">` et `hreflang`). `x-default` = la racine, qui envoie chacun vers sa langue. Une page
 * en es, it… a pour canonique sa version anglaise, dont elle reprend les textes. Adresses relatives :
 * Next les rend absolues par `metadataBase`.
 */
export function publicAlternates(path: string, locale: string) {
  return {
    canonical: `/${indexedLocale(locale)}${path}`,
    languages: {
      fr: `/fr${path}`,
      en: `/en${path}`,
      'x-default': '/',
    },
  };
}

/**
 * Les routes de lecture qu'une page ouverte appelle pour se dessiner : la carte de `/discover` (communautés, tuiles,
 * noms) et ses fiches. Sans elles, Google voyait la page avec le message d'erreur de la carte à la place de la carte
 * et la classait en « soft 404 » (Search Console, 21/12/2026). Déjà publiques et sans compte ; celles de
 * `/api/discover/` répondent `X-Robots-Tag: noindex`. Le reste de `/api/` reste fermé.
 */
export const RENDER_API_PATHS = ['/api/graph/v3/', '/api/discover/'] as const;

/** Les règles de `robots.txt`, sans l'adresse du sitemap (`src/app/robots.ts`). */
export function robotsRules(indexed: boolean): { allow?: string[]; disallow: string[] } {
  if (!indexed) return { disallow: ['/'] };
  return {
    allow: [...INDEXED_LOCALES.flatMap((locale) => INDEXED_PATHS.map((path) => `/${locale}${path}`)), ...RENDER_API_PATHS],
    // Le reste de chaque langue : l'app, l'onboarding, l'admin, les pages d'essai. Google suit la règle la plus
    // longue : `/fr/landing` l'emporte sur `/fr/`, `/api/discover/` sur `/api/`. `/_next/` reste ouvert : Google en a
    // besoin pour dessiner.
    disallow: ['/fr/', '/en/', '/es/', '/it/', '/de/', '/sv/', '/pt/', '/api/', '/umami'],
  };
}

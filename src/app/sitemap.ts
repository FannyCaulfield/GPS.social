import type { MetadataRoute } from 'next';
import { INDEXED_LOCALES, INDEXED_PATHS, isIndexedSite, siteUrl } from '@/lib/v3/seo';

/**
 * `/sitemap.xml` (10/12/2026, `src/lib/v3/seo.ts`) : les pages sans compte, une entrée par langue, chacune
 * avec ses versions fr et en (`hreflang`). Vide sur la beta. Exempté du middleware des langues.
 */
export const dynamic = 'force-dynamic';

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isIndexedSite()) return [];
  const base = siteUrl();
  const at = (path: string) => new URL(path, base).toString();
  return INDEXED_PATHS.flatMap((path, rank) =>
    INDEXED_LOCALES.map((locale) => ({
      url: at(`/${locale}${path}`),
      changeFrequency: 'weekly' as const,
      priority: rank === 0 ? 1 : 0.5,
      alternates: { languages: Object.fromEntries(INDEXED_LOCALES.map((l) => [l, at(`/${l}${path}`)])) },
    })),
  );
}

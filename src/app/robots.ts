import type { MetadataRoute } from 'next';
import { isIndexedSite, robotsRules, siteUrl } from '@/lib/v3/seo';

/**
 * `/robots.txt` (10/12/2026, `src/lib/v3/seo.ts`) : en prod, les pages sans compte en fr et en sont ouvertes
 * aux moteurs, le reste fermé ; sur la beta, tout est fermé. Lu à chaque requête (`NEXTAUTH_URL`), pas au build.
 * Exempté du middleware des langues (`src/middleware.ts`).
 */
export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  const indexed = isIndexedSite();
  return {
    rules: { userAgent: '*', ...robotsRules(indexed) },
    ...(indexed ? { sitemap: new URL('/sitemap.xml', siteUrl()).toString() } : {}),
  };
}

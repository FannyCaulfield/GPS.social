import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { NONCE_HEADER } from '@/lib/security/csp';
import { V3_LANDING_PATH } from '@/lib/v3/routes';
import { SITE_NAME, publicAlternates, siteUrl } from '@/lib/v3/seo';
import { LandingScreen } from './LandingScreen';

/**
 * Le titre, et l'aperçu d'un lien vers la landing (10/12/2026, `docs/etat/ETAT_invitation.md`) : ce que X,
 * LinkedIn, Mastodon, Bluesky montrent sous un lien vers gps.social — le lien d'une invitation compris
 * (LinkedIn ne prend que l'adresse : la carte du lien est tout ce qu'il montre). Une image fixe par langue
 * (`public/v3/og/landing-<langue>.png`, 1200 × 630, `src/scripts/og-landing-image.tsx`), jamais celle de la personne.
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landing');
  const locale = await getLocale();
  const lang = locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
  const image = { url: `/v3/og/landing-${lang}.png`, width: 1200, height: 630, alt: t('ogImageAlt'), type: 'image/png' };
  return {
    title: t('metaTitle'),
    description: t('ogDescription'),
    metadataBase: siteUrl(),
    // L'adresse canonique et ses versions fr / en (10/12, `src/lib/v3/seo.ts`) : Google montre à chacun sa langue.
    alternates: publicAlternates(V3_LANDING_PATH, locale),
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: t('ogTitle'),
      description: t('ogDescription'),
      url: `/${locale}${V3_LANDING_PATH}`,
      locale: lang === 'fr' ? 'fr_FR' : 'en_US',
      images: [image],
    },
    twitter: {
      card: 'summary_large_image',
      title: t('ogTitle'),
      description: t('ogDescription'),
      images: [image],
    },
  };
}

// Écran 1 — Landing. Figma kJkLML7HU3it5iJ2aT2yQP : 1:3400 (dark), 1:6911 (light).
// Le nom du site pour Google (10/12, données `WebSite` : la ligne au-dessus du lien, qui disait « OpenPortability »).
// Lu par les moteurs seulement ; la landing est l'accueil, où `/` envoie. Le nonce : la CSP (src/lib/security/csp.ts).
export default async function LandingPage() {
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const website = { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, alternateName: 'GPS social', url: siteUrl().origin + '/' };
  return (
    <>
      <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: JSON.stringify(website) }} />
      <LandingScreen />
    </>
  );
}

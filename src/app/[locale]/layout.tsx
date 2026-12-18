import type { Metadata } from "next";
import localFont from "next/font/local";
import { Inter, Space_Grotesk } from 'next/font/google'
import Script from "next/script";
import { umamiWebsiteId } from "@/lib/v3/umamiSite";
import "../globals.css";
import { Providers } from "../providers";
import { getSession } from "@/lib/auth/session";
import { MotionWrapper } from "../_components/layouts/MotionWrapper";
import { getTranslations } from 'next-intl/server';
import { ZoneIntl } from '@/i18n/ZoneIntl';
import { SITE_NAME, isIndexedSite, siteUrl } from '@/lib/v3/seo';
import { Toaster } from 'sonner';
import { fragmentMono, generalSans } from '../fonts/tokens';
import { VisitCountryPing } from '@/components/v3/VisitCountryPing';
import { TimeZoneCookie } from '@/components/v3/TimeZoneCookie';
import { CspNonceProvider } from '@/components/v3/CspNonce';
import { NONCE_HEADER } from '@/lib/security/csp';
import { headers } from 'next/headers';

const geistSans = localFont({
  src: "../fonts/GeistVF.woff",
  variable: "--font-geist-sans",
  weight: "100 900",
});

const geistMono = localFont({
  src: "../fonts/GeistMonoVF.woff",
  variable: "--font-geist-mono",
  weight: "100 900",
});

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-space-grotesk'
})

/**
 * Le titre et la description par défaut, pour toute page qui n'a pas les siens (10/12/2026 : avant,
 * « OpenPortability » et « Libérez vos espaces numériques », repris par Google). Le nom du site et
 * l'adresse de base des moteurs : `src/lib/v3/seo.ts` ; la beta se ferme aux moteurs (`noindex`).
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landing');
  return {
    title: SITE_NAME,
    description: t('ogDescription'),
    applicationName: SITE_NAME,
    metadataBase: siteUrl(),
    openGraph: { siteName: SITE_NAME },
    ...(isIndexedSite() ? {} : { robots: { index: false, follow: false } }),
    icons: {
      // La boussole de gps.social (20/11), tirée du logo de la maquette (groupe `loader-compas`) :
      // le SVG (anneau blanc quand le navigateur est en sombre), l'ICO pour les autres, un PNG opaque pour iOS.
      icon: [
        { url: '/favicon.svg', type: 'image/svg+xml' },
        { url: '/favicon.ico', sizes: '16x16 32x32 48x48 256x256' },
      ],
      shortcut: '/favicon.ico',
      apple: '/apple-touch-icon.png',
    },
  };
}

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

export default async function RootLayout({ children, params }: Props) {
  const session = await getSession();
  const { locale } = await params;
  // Le nonce de la CSP, tiré par le middleware (src/lib/security/csp.ts).
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;

  return (
    <html lang={locale} className={`${inter.variable} ${spaceGrotesk.variable} ${fragmentMono.variable} ${generalSans.variable}`}>
      <head>
        {/* Lien de retour vers l'acteur ActivityPub du service feed : son profil pointe vers
            https://gps.social, Mastodon vient lire cette page et marque le lien comme vérifié. */}
        <link rel="me" href="https://feed.openportability.org/ap/actor" />
        {/* Umami par le relais de l'app (`/api/op`, next.analytics-proxy.js) : moins arrêté par les bloqueurs.
            `UMAMI_WEBSITE_ID` : le site de l'Umami installé à côté de l'app (avec `UMAMI_HOST`) ; sinon celui d'Umami Cloud.
            `data-exclude-search` : l'adresse part sans ce qui suit le `?` (le compte regardé sur la carte, une recherche…).
            `data-performance` (02/12) : les temps du navigateur (TTFB, FCP, LCP, INP, CLS), un envoi par page vue,
            lus dans l'onglet Performance d'Umami ; le relais les laisse passer, bornés. */}
        <Script
          src="/api/op/o.js"
          data-host-url="/api/op"
          data-website-id={umamiWebsiteId()}
          data-exclude-search="true"
          data-performance="true"
          strategy="afterInteractive"
          nonce={nonce}
        />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} ${inter.className} antialiased bg-gray-800`}>
          {/* Le dictionnaire des composants client de ce layout seul (charge, piste 12) : chaque zone
              (app, onboarding, Landing, /discover…) pose le sien dans son layout. */}
          <ZoneIntl zone="root">
            <CspNonceProvider nonce={nonce}>
            <Providers session={session}>
              <main className="min-h-screen">
              <MotionWrapper>
              {children}
              </MotionWrapper>
              </main>
              <Toaster position="top-right" />
              <TimeZoneCookie />
            </Providers>
            </CspNonceProvider>
          </ZoneIntl>
          <VisitCountryPing />
      </body>
    </html>
  );
}
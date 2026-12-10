import createMiddleware from 'next-intl/middleware';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { CSP_HEADER, NONCE_HEADER, buildContentSecurityPolicy, generateNonce } from '@/lib/security/csp';
import { legacyFrontPath, V3_APP_PATH } from '@/lib/v3/routes';

const locales = ['fr', 'en', 'es', 'it', 'de', 'sv', 'pt'];
const defaultLocale = 'en';

// Create the i18n middleware
const intlMiddleware = createMiddleware({
  locales,
  defaultLocale,
  localePrefix: 'always'
});

// List of deprecated cookies to delete (added 2026-01-14)
// These cookies were migrated to sessionStorage or are no longer needed
const DEPRECATED_COOKIES = [
  'hqx_lasso_selection',  // Migrated to sessionStorage for GDPR compliance
];

// Middleware handler
export default function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Bypass i18n middleware for public OAuth discovery endpoints
  // e.g. /jwks.json, /client-metadata.json and locale-prefixed variants like /en/jwks.json
  const localePrefixPattern = `/(?:${locales.join('|')})`;
  const jwksOrMetadataPattern = /\/(jwks\.json|client-metadata\.json)$/;

  // Direct root paths
  if (jwksOrMetadataPattern.test(pathname)) {
    return NextResponse.next();
  }

  // Locale-prefixed paths
  const localePrefixed = new RegExp(`^${localePrefixPattern}${jwksOrMetadataPattern.source}`);
  if (localePrefixed.test(pathname)) {
    return NextResponse.next();
  }

  // Anciennes adresses de l'ancien front (retiré) : renvoi sur l'app, dont la garde aiguille.
  if (legacyFrontPath(pathname, locales)) {
    const first = pathname.split('/').filter(Boolean)[0];
    const locale = first && locales.includes(first) ? first : defaultLocale;
    const url = request.nextUrl.clone();
    url.pathname = `/${locale}${V3_APP_PATH}`;
    return NextResponse.redirect(url);
  }

  // CSP en observation (src/lib/security/csp.ts) : un nonce par requête. Posé aussi sur la requête,
  // que next-intl recopie dans celle qu'il transmet : Next y lit le nonce de ses scripts, le layout
  // le lit dans `x-nonce`.
  const nonce = generateNonce();
  const csp = buildContentSecurityPolicy(nonce, { dev: process.env.NODE_ENV === 'development' });
  // Next lit d'abord `content-security-policy` : celui qu'enverrait le navigateur est retiré.
  request.headers.delete('content-security-policy');
  request.headers.set(NONCE_HEADER, nonce);
  request.headers.set(CSP_HEADER, csp);

  // Get response from intl middleware
  const response = intlMiddleware(request);
  response.headers.set(CSP_HEADER, csp);

  // Delete deprecated cookies by setting them with expired date
  for (const cookieName of DEPRECATED_COOKIES) {
    if (request.cookies.has(cookieName)) {
      response.cookies.set(cookieName, '', {
        expires: new Date(0),
        path: '/',
      });
    }
  }

  return response;
}

// Add matcher configuration to limit middleware execution
export const config = {
  matcher: [
    // Skip all internal paths (_next), API routes, and static files
    // Keep the matcher broad; we bypass specific endpoints in the handler above
    // v3/emoji/ : les données du sélecteur d'emojis (public/v3/emoji, 27/11), lues par le navigateur
    // à leur adresse — sans cette exception, la langue les redirigerait vers /<langue>/… (404).
    // v3/og/ : l'image d'aperçu de la landing (10/12), lue par les robots de X, LinkedIn, Mastodon.
    // robots.txt, sitemap.xml : servis par l'app à la racine (10/12, src/lib/v3/seo.ts), jamais sous une langue.
    '/((?!api|_next/static|_next/image|favicon.ico|v3/emoji/|v3/og/|robots.txt|sitemap.xml).*)',
  ],
};
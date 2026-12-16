const withNextIntl = require('next-intl/plugin')('./src/i18n/request.ts');
const analyticsProxy = require('./next.analytics-proxy.js');
const buildVersionEnv = require('./next.build-version.js');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // La version de l'app (commit court du build), pour l'avis des beta testeurs : next.build-version.js.
  env: buildVersionEnv,

  // ✅ PRODUCTION: Vérification TypeScript activée
  typescript: {
    ignoreBuildErrors: false,
    // Sans les tests : voir tsconfig.build.json.
    tsconfigPath: 'tsconfig.build.json',
  },

  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'pbs.twimg.com' },
      { protocol: 'https', hostname: 'abs.twimg.com' },
      { protocol: 'https', hostname: 'cdn.bsky.app' },
    ],
  },

  // Désactive le header X-Powered-By pour la sécurité
  poweredByHeader: false,

  // Pas de compression dans Node (charge, lot 3, piste 10, 16/12/2026) : nginx compresse (gzip, réglé dans
  // openportability-ops/MCO.md, « Compression et connexions gardées vers l'app »), hors des processus de
  // l'app qui faisaient ≈ 80 % du processeur du parcours. À déployer APRÈS nginx : sinon les pages
  // partent sans compression (plus lourdes, rien ne casse). nginx ne recompresse pas une réponse déjà
  // compressée : l'ordre inverse est sans risque, seulement sans gain.
  compress: false,

  // Le pays des visiteurs pour la mesure d'audience (next.analytics-proxy.js).
  serverExternalPackages: analyticsProxy.serverExternalPackages,
  outputFileTracingIncludes: { ...analyticsProxy.outputFileTracingIncludes, ...require('./next.invite-image.js').outputFileTracingIncludes },

  experimental: {
    staleTimes: {
      dynamic: 30,  // 30 secondes pour les pages dynamiques
      static: 300,  // 5 minutes pour les pages statiques
    },
    optimizePackageImports: ['lucide-react'],
  },

  turbopack: {
    resolveAlias: {
      worker_threads: './src/shims/worker_threads-browser.js',
    },
  },

  // Webpack (build avec --webpack seulement ; le build par défaut passe par Turbopack)
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve = config.resolve || {};
      config.resolve.fallback = {
        ...(config.resolve.fallback || {}),
        worker_threads: false,
      };
    }

    // Ignore les warnings de duckdb-wasm
    config.ignoreWarnings = [
      { module: /@duckdb\/duckdb-wasm/ },
    ];

    // Ne pas bundler ces packages côté serveur
    if (isServer) {
      config.externals = [
        ...(config.externals || []),
        '@duckdb/duckdb-wasm',
      ];
    }

    return config;
  },

  // Headers de sécurité : l'app en est la seule source (V3-13 ; nginx ne doit pas les poser en plus, voir
  // docs/etat/ETAT_mise_en_prod.md § 4). La CSP, elle, est posée par src/middleware.ts (nonce par
  // requête, src/lib/security/csp.ts), pas ici.
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
        { key: 'X-DNS-Prefetch-Control', value: 'on' },
        { key: 'X-XSS-Protection', value: '1; mode=block' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    },
  ],

  // Rewrites pour les favicons avec préfixe locale (évite 404 sur /fr/favicon.svg), et le relais
  // de la mesure d'audience (next.analytics-proxy.js).
  rewrites: async () => [
    { source: '/:locale/favicon.svg', destination: '/favicon.svg' },
    { source: '/:locale/favicon.ico', destination: '/favicon.ico' },
    { source: '/:locale/apple-touch-icon.png', destination: '/apple-touch-icon.png' },
    ...analyticsProxy,
  ],

  output: 'standalone',
};

module.exports = withNextIntl(nextConfig);

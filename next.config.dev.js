const withNextIntl = require('next-intl/plugin')('./src/i18n/request.ts');
const buildVersionEnv = require('./next.build-version.js');

/** @type {import('next').NextConfig} */
const nextConfig = {
  // La version de l'app (commit court du build), pour l'avis des beta testeurs : next.build-version.js.
  env: buildVersionEnv,

  // ⚠️ DÉVELOPPEMENT: Ignore les erreurs TypeScript pour itérer plus vite
  typescript: {
    ignoreBuildErrors: true,
  },

  images: {
    domains: ['pbs.twimg.com', 'abs.twimg.com', 'cdn.bsky.app'],
  },

  // 🚀 OPTIMISATIONS DE CACHE ET PERFORMANCES POUR LE DÉVELOPPEMENT
  experimental: {
    // Enable instrumentation hook for pg-notify listener startup
    instrumentationHook: true,
    
    // Cache les réponses fetch dans les Server Components pendant le HMR
    serverComponentsHmrCache: true,

    // Configuration des temps de cache pour le router
    staleTimes: {
      dynamic: 30,  // 30 secondes pour les pages dynamiques
      static: 300,  // 5 minutes pour les pages statiques
    },

    // Optimise les imports de packages pour de meilleures performances
    optimizePackageImports: ['lucide-react'],
  },

  // Configuration Turbopack pour le développement
  turbopack: {
    resolveAlias: {
      // Évite les résolutions multiples
      'react': 'react',
      'react-dom': 'react-dom',
    },
  },

  // Active les logs pour diagnostiquer les lenteurs
  logging: {
    fetches: {
      fullUrl: true,
    },
  },

  // Optimise la gestion mémoire en développement
  onDemandEntries: {
    // Réduit le temps de garde des pages en mémoire
    maxInactiveAge: 25 * 1000, // 25 secondes au lieu de 60
    // Réduit le nombre de pages gardées en mémoire
    pagesBufferLength: 2, // 2 pages au lieu de 5
  },

  // Webpack optimisé pour Docker + développement
  webpack: (config, { dev, isServer }) => {
    // Optimisations Docker pour le client en développement
    if (dev && !isServer) {
      config.watchOptions = {
        poll: 1000,
        aggregateTimeout: 300,
        ignored: ['**/node_modules/**', '**/.git/**', '**/.next/**'],
      };

      config.resolve.symlinks = false;
      config.resolve.cacheWithContext = false;
    }

    // Ignore les warnings de duckdb-wasm
    config.ignoreWarnings = [
      { module: /@duckdb\/duckdb-wasm/ },
    ];

    // Ne pas bundler ces packages côté serveur
    if (isServer) {
      config.externals = [...(config.externals || []), '@duckdb/duckdb-wasm'];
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

  // Le relais de la mesure d'audience, comme en production (next.analytics-proxy.js).
  rewrites: async () => [...require('./next.analytics-proxy.js')],
  serverExternalPackages: require('./next.analytics-proxy.js').serverExternalPackages,
  outputFileTracingIncludes: { ...require('./next.analytics-proxy.js').outputFileTracingIncludes, ...require('./next.invite-image.js').outputFileTracingIncludes },

  output: 'standalone',
};

module.exports = withNextIntl(nextConfig);

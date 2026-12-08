import NextAuth from "next-auth"
import type { NextAuthConfig, Profile } from "next-auth"
import { headers } from "next/headers"
import { authConfig } from "./auth.config"
import type { TwitterData, MastodonProfile, BlueskyProfile, YouTubeProfile, LinkedInProfile } from "@/lib/pg-adapter"
import logger from '@/lib/log_utils'
import { createMastodonApp, MastodonAppError, type MastodonAppCreds } from '@/lib/services/mastodonAppService'
import { pgMastodonInstanceRepository } from '@/lib/repositories/auth/pg-mastodon-instance-repository'
import { MASTODON_LEGACY_SCOPES } from '@/lib/v3/mastodonScopes'
import { MASTODON_INSTANCE_COOKIE, readMastodonInstance } from '@/lib/auth/mastodon-instance-cookie'
import { recordSignIn } from '@/lib/services/memberHistoryService'
import { authRequestContext, createAuthLogger, mastodonInstanceFromUrl } from '@/lib/auth/authjs-logger'

export type { TwitterData as TwitterProfile } from "@/lib/pg-adapter"
export type { MastodonProfile }
export type { BlueskyProfile }

export { MastodonAppError } from '@/lib/services/mastodonAppService'
export type { MastodonErrorCode } from '@/lib/services/mastodonAppService'

/**
 * Le provider Mastodon de CETTE requête : l'instance, son application et ses droits. Une copie,
 * jamais l'objet partagé d'`authConfig` (réécrit à chaque départ, il servait au retour de la
 * connexion suivante, quelle que soit son instance).
 */
function withMastodonInstance(creds: MastodonAppCreds): typeof authConfig {
  const issuer = `https://${creds.instance}`;
  // Les droits demandés sont ceux de l'application enregistrée sur CETTE instance : en demander
  // un qu'elle n'a pas fait refuser l'autorisation (invalid_scope).
  const authParams = new URLSearchParams({ scope: creds.scopes, force_login: "true" });
  const providers = authConfig.providers.map((prov) => {
    if ((prov as { id?: string }).id !== "mastodon") return prov;
    const base = prov as unknown as { client?: Record<string, unknown> };
    return {
      ...(prov as object),
      issuer,
      clientId: creds.client_id,
      clientSecret: creds.client_secret,
      client: { ...(base.client ?? {}), token_endpoint_auth_method: 'client_secret_post' },
      authorization: `${issuer}/oauth/authorize?${authParams.toString()}`,
      token: `${issuer}/oauth/token`,
      userinfo: `${issuer}/api/v1/accounts/verify_credentials`,
    } as unknown as typeof prov;
  });
  return { ...authConfig, providers } as typeof authConfig;
}

/** Départ : l'instance de l'URL, son application (enregistrée au besoin). */
async function mastodonCredsForSignIn(url: string): Promise<MastodonAppCreds | null> {
  const instance = new URL(url).searchParams.get('instance') || "mastodon.social";
  logger.logInfo('Auth', 'mastodonSignIn', `Demande de connexion à Mastodon (instance: ${instance})`, undefined, { instance });
  try {
    return await createMastodonApp(instance);
  } catch (error) {
    // L'écran a normalement déjà vérifié l'instance (/api/auth/mastodon/verify) : le départ
    // échoue alors de lui-même, provider non configuré.
    logger.logError('Auth', 'mastodonSignIn',
      error instanceof MastodonAppError ? `Erreur Mastodon: ${error.code}` : `Erreur inattendue lors de la création de l'app Mastodon`,
      undefined,
      { instance, errorCode: error instanceof MastodonAppError ? error.code : undefined, error: error instanceof Error ? error.message : 'Unknown' }
    );
    return null;
  }
}

/** Retour : l'instance du cookie signé posé au départ, l'application gardée en base. */
async function mastodonCredsForCallback(cookieValue: string | undefined): Promise<MastodonAppCreds | null> {
  const instance = readMastodonInstance(cookieValue);
  if (!instance) {
    logger.logWarning('Auth', 'mastodonCallback', 'Instance cookie missing, expired or invalid');
    return null;
  }
  const row = await pgMastodonInstanceRepository.getInstance(instance);
  if (!row) {
    logger.logWarning('Auth', 'mastodonCallback', 'Instance not registered', undefined, { instance });
    return null;
  }
  return {
    instance: row.instance,
    client_id: row.client_id,
    client_secret: row.client_secret,
    scopes: row.scopes ?? MASTODON_LEGACY_SCOPES,
  };
}

/**
 * « Votre historique » (139 ; 13/11/2026) : chaque connexion à GPS.social entre au journal,
 * gardée un an — le réseau, le navigateur et l'appareil, jamais l'IP. `events.signIn` passe par
 * toutes les connexions (X, Mastodon, YouTube, LinkedIn par NextAuth ; Bluesky et Fediverse par leur
 * fournisseur `credentials`). Une session déjà ouverte (lier un compte, se reconnecter à un réseau)
 * n'est pas une connexion : rien n'est écrit. Jamais bloquant : la connexion ne dépend pas du journal.
 * Posé ici et pas dans auth.config.ts, qui ne change pas.
 */
async function journalSignIn(message: { user?: { id?: string | null } | null; account?: { provider?: string | null } | null }) {
  try {
    let hadSession = false
    try {
      hadSession = Boolean((await auth())?.user?.id)
    } catch {
      hadSession = false
    }
    let userAgent: string | null = null
    try {
      userAgent = (await headers()).get('user-agent')
    } catch {
      userAgent = null
    }
    await recordSignIn({ userId: message.user?.id, provider: message.account?.provider, userAgent, hadSession })
  } catch (error) {
    logger.logWarning('Auth', 'journalSignIn', 'Sign-in not kept in the history', message.user?.id ?? undefined, {
      reason: error instanceof Error ? error.message : String(error),
    })
  }
}

function withSignInJournal(config: NextAuthConfig): NextAuthConfig {
  const previous = config.events?.signIn
  return {
    ...config,
    events: {
      ...config.events,
      signIn: async (message) => {
        await previous?.(message)
        await journalSignIn(message)
      },
    },
  }
}

/**
 * Le journal de NextAuth de CETTE requête (08/12/2026) : ses erreurs vont dans app_error /
 * app_warning avec le réseau, l'étape et la raison (src/lib/auth/authjs-logger.ts), au lieu de la
 * seule console.
 */
function withAuthLogger(config: NextAuthConfig, url: string, mastodonCookie: string | undefined): NextAuthConfig {
  let instance: string | null = null;
  if (url.includes("api/auth/signin/mastodon")) instance = mastodonInstanceFromUrl(url);
  else if (url.includes("api/auth/callback/mastodon")) instance = readMastodonInstance(mastodonCookie);
  return { ...config, logger: createAuthLogger(authRequestContext(url, instance)) };
}

// https://authjs.dev/reference/nextjs#lazy-initialization
export const { auth, signIn, signOut, handlers } = NextAuth(async req => {
  const url = req?.url ?? '';
  const mastodonCookie = req?.cookies.get(MASTODON_INSTANCE_COOKIE)?.value;
  let creds: MastodonAppCreds | null = null;
  if (url.includes("api/auth/signin/mastodon")) {
    creds = await mastodonCredsForSignIn(url);
  } else if (url.includes("api/auth/callback/mastodon")) {
    creds = await mastodonCredsForCallback(mastodonCookie);
  }
  return withAuthLogger(withSignInJournal(creds ? withMastodonInstance(creds) : authConfig), url, mastodonCookie);
});

// Type guards
export function isTwitterProfile(profile: any): profile is TwitterData {
    return profile && 'data' in profile;
}

export function isMastodonProfile(profile: Profile): profile is MastodonProfile {
    return profile && 'url' in profile;
}

export function isBlueskyProfile(profile: Profile): profile is BlueskyProfile {
    return profile && 'handle' in profile;
}

// YouTube et LinkedIn sont OIDC : leurs profils ne se distinguent pas par la forme, seulement par
// `account.provider`. Ces gardes ne valent qu'accompagnées de ce test.
export function isYouTubeProfile(profile: Profile): profile is YouTubeProfile {
    return profile && 'sub' in profile;
}

export function isLinkedInProfile(profile: Profile): profile is LinkedInProfile {
    return profile && 'sub' in profile;
}

// export function isFacebookProfile(profile: Profile): profile is FacebookProfile {
//   return profile && 'id' in profile && 'name' in profile;
// }
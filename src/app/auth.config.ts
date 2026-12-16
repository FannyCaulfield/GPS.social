import { NextAuthConfig } from "next-auth"
import TwitterProvider from "next-auth/providers/twitter"
import MastodonProvider from "next-auth/providers/mastodon"
import LinkedInProvider from "next-auth/providers/linkedin"
import { pgAdapter } from "@/lib/pg-adapter"
import type { MastodonProfile, YouTubeProfile, LinkedInProfile } from "@/lib/pg-adapter"
import type { User, Account, Profile } from "next-auth"
import type { AdapterUser } from "next-auth/adapters"
import { isTwitterProfile, isMastodonProfile, isBlueskyProfile, isYouTubeProfile, isLinkedInProfile } from "./auth"
import type { AdapterAccountType } from "next-auth/adapters"
import type { CustomAdapterUser } from '@/lib/pg-adapter'
import logger from '@/lib/log_utils'
import type { Session } from "next-auth"
import type { JWT } from "next-auth/jwt"
import { queryJobs } from '@/lib/database'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import { pgUserRepository } from '@/lib/repositories/auth/pg-user-repository'
import { hydrateLegacyUserFromSocialAccounts, mapDbSocialAccount, mapSocialAccountToSessionSocialAccount } from '@/lib/types/social-account'
import { verifyCredentialsSignature } from '@/lib/auth/credentials-signature'
import { verifyMastodonIdentity } from '@/lib/auth/mastodon-identity'
import { sameOriginRedirect } from '@/lib/auth/same-origin-redirect'
import { connectionErrorPath } from '@/lib/auth/onboarding-error-redirect'
import { offerTransferFromSignIn } from '@/lib/auth/accountTransferOffer'
import type { TransferDisplay, TransferProvider, TransferTokens } from '@/lib/auth/accountTransferProof'

import { auth } from "./auth"

/** Le cookie où NextAuth garde la `callbackUrl` d'une connexion (nommé ci-dessous, `cookies.callbackUrl`). */
const CALLBACK_URL_COOKIE = 'next-auth.callback-url'

/**
 * L'adresse d'un refus du callback `signIn` (compte déjà lié, YouTube ou LinkedIn sans session) : la page
 * de retour de la connexion, lue dans le cookie de NextAuth, avec `&error=ERR_…` ; sans elle, l'aiguillage
 * `/auth/error` (connectionErrorPath).
 */
async function signInErrorPath(authError: string): Promise<string> {
  let callbackUrl: string | undefined
  try {
    const { cookies } = await import('next/headers')
    callbackUrl = (await cookies()).get(CALLBACK_URL_COOKIE)?.value
  } catch {
    // Hors d'une requête (tests) : l'aiguillage.
  }
  return connectionErrorPath(authError, callbackUrl)
}

/**
 * Au refus « déjà lié à un autre profil » : la preuve du rattachement, côté serveur, et son cookie
 * (docs/etat/ETAT_transfert_compte.md). Les jetons neufs de l'échange OAuth y sont gardés chiffrés.
 */
async function offerTransfer(
  provider: string,
  account: Account,
  keptUserId: string,
  otherUserId: string,
  details: { providerAccountId: string; instance: string; display: TransferDisplay }
): Promise<void> {
  const tokens: TransferTokens = {
    access_token: account.access_token ?? null,
    refresh_token: account.refresh_token ?? null,
    expires_at: account.expires_at ?? null,
    token_type: account.token_type ?? null,
    scope: account.scope ?? null,
    id_token: account.id_token ?? null,
    session_state: typeof account.session_state === 'string' ? account.session_state : null,
  }
  await offerTransferFromSignIn({
    provider: provider as TransferProvider,
    keptUserId,
    otherUserId,
    tokens: tokens.access_token ? tokens : null,
    ...details,
  })
}

type NetworkProvider = 'bluesky' | 'mastodon' | 'youtube'

async function enqueueNetworkSyncJobBestEffort(userId: string, provider: NetworkProvider): Promise<void> {
  const dedupeKey = `auth_signin:${userId}:${provider}:full_sync`

  try {
    const result = await queryJobs<{ id: string }>(
      // Guard against orphan jobs: only enqueue when a provider account actually
      // exists for this user_id (checked across both accounts and social_accounts,
      // mirroring the worker's getProviderAccount lookup). Without this, canonical
      // user remapping / unpersisted links produce jobs that fail instantly with
      // ACCOUNT_NOT_FOUND and linger after the user is deleted.
      `INSERT INTO jobs.network_sync_jobs (user_id, provider, scope, dedupe_key, status, triggered_by)
       SELECT $1::uuid, $2::text, 'full_sync', $3::text, 'pending', 'auth_signin'
       WHERE EXISTS (
         SELECT 1 FROM "next-auth".accounts a
         WHERE a.user_id = $1::uuid AND a.provider = $2::text
         UNION ALL
         SELECT 1 FROM "next-auth".social_accounts s
         WHERE s.user_id = $1::uuid AND s.provider = $2::text
       )
       ON CONFLICT (dedupe_key)
       WHERE status IN ('pending', 'running', 'retrying')
       DO NOTHING
       RETURNING id`,
      [userId, provider, dedupeKey]
    )
    const rowCount = result.rowCount ?? 0

    logger.logInfo('Auth', 'signIn.enqueueNetworkSyncJob', rowCount > 0 ? 'Job enqueued' : 'Job not enqueued (deduped or no provider account)', userId, {
      provider,
      scope: 'full_sync',
      dedupeKey,
      insertedJobId: result.rows[0]?.id ?? null,
      rowCount,
    })
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error)
    logger.logError('Auth', 'signIn.enqueueNetworkSyncJob', err, userId, {
      provider,
      scope: 'full_sync',
      dedupeKey,
    })
  }
}

function getEnqueuedNetworkProvider(provider: string): NetworkProvider | null {
  if (provider === 'fediverse') {
    return 'mastodon'
  }

  if (provider === 'bluesky' || provider === 'mastodon') {
    return provider
  }

  return null
}

export const authConfig = {
  adapter: pgAdapter,
  secret: process.env.NEXTAUTH_SECRET,
  trustHost: true,
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60, // 30 days
  },
  cookies: {
    sessionToken: {
      name: `next-auth.session-token`,
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production'
      }
    },
    state: {
      name: 'next-auth.state',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production'
      }
    },
    csrfToken: {
      name: 'next-auth.csrf-token',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production'
      }
    },
    callbackUrl: {
      name: CALLBACK_URL_COOKIE,
      options: {
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production'
      }
    },
    pkceCodeVerifier: {
      name: 'next-auth.pkce.code_verifier',
      options: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 900
      }
    }
  },
  callbacks: {
    async signIn({ user, account, profile }: { user: User | AdapterUser; account?: Account | null; profile?: Profile }){
    if (!account) {
        logger.logError('Auth', 'signIn', 'No account provided during sign in', user?.id);
        return false;
      }

      // Mastodon : l'instance du compte est tirée de `profile.url`, renvoyé par le serveur de
      // connexion lui-même. Avant de s'y fier (recherche du membre, création, liaison), on la fait
      // confirmer par l'instance annoncée ; sinon un faux serveur ouvrirait la session d'un autre.
      if (account.provider === 'mastodon') {
        const mastodonProfile = profile as MastodonProfile | undefined;
        const confirmedInstance = await verifyMastodonIdentity(mastodonProfile, account.access_token);
        if (!confirmedInstance) {
          logger.logError('Auth', 'signIn', 'Mastodon identity not confirmed by the claimed instance', user?.id, {
            claimedUrl: typeof mastodonProfile?.url === 'string' ? mastodonProfile.url : null,
          });
          return false;
        }
      }

      try {
        // Vérifier si un utilisateur est déjà connecté
        const session = await auth();

        if (session?.user?.id && account.provider === 'mastodon') {
          const mastodonProfile = profile as MastodonProfile;
          const instance = new URL(mastodonProfile.url).origin;

          // Vérifier si un autre utilisateur a déjà ce compte Mastodon
          const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository');
          const existingUser = await pgUserRepository.getUserByProviderId('mastodon', mastodonProfile.id, instance);

          if (existingUser && existingUser.id !== session.user.id) {
            logger.logError('Auth', 'signIn', 'This Mastodon account is already linked to another user', session.user.id, {
              existingUserId: existingUser.id,
              mastodonId: mastodonProfile.id,
              instance
            });
            await offerTransfer('mastodon', account, session.user.id, existingUser.id, {
              providerAccountId: mastodonProfile.id,
              instance,
              display: { name: mastodonProfile.display_name || null, handle: mastodonProfile.username || null, avatar: mastodonProfile.avatar || null },
            });
            return signInErrorPath('MastodonAccountAlreadyLinked');
          }

          // Reconnexion d'un compte déjà lié à cette session : NextAuth ne rappelle pas linkAccount,
          // le jeton resterait celui de la première liaison, sans les droits demandés depuis
          // (`write:favourites`, F10). Jamais bloquant : la connexion aboutit même si l'écriture échoue.
          if (existingUser && account.access_token) {
            try {
              const { pgAccountRepository } = await import('@/lib/repositories/auth/pg-account-repository');
              await pgAccountRepository.replaceAccessToken('mastodon', session.user.id, mastodonProfile.id, {
                access_token: account.access_token,
                scope: account.scope ?? null,
                token_type: account.token_type ?? null,
              });
            } catch (error) {
              logger.logError('Auth', 'signIn', 'Failed to refresh Mastodon token on reconnection', session.user.id, {
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
        }
        
        // Si on essaie de lier un compte Bluesky
        if (session?.user?.id && account.provider === 'bluesky') {
          // With our setup, Bluesky uses a credentials provider to finalize sign-in.
          // The actual account linking is already handled in our API route/callbacks.
          // To avoid creating a wrong "credentials" account entry with providerAccountId = userId,
          // we only link when it's a real OAuth account AND the providerAccountId looks like a DID.
          const isDid = typeof account.providerAccountId === 'string' && account.providerAccountId.startsWith('did:')

          if (isDid) {
            // Vérifier si un autre utilisateur a déjà ce compte Bluesky
            const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository');
            const existingUser = await pgUserRepository.getUserByProviderId('bluesky', account.providerAccountId);

            if (existingUser && existingUser.id !== session.user.id) {
              logger.logError('Auth', 'signIn', 'This Bluesky account is already linked to another user', session.user.id, {
                existingUserId: existingUser.id,
                blueskyId: account.providerAccountId
              });
              const blueskyProfile = profile && isBlueskyProfile(profile) ? profile : undefined;
              await offerTransfer('bluesky', account, session.user.id, existingUser.id, {
                providerAccountId: account.providerAccountId,
                instance: '',
                display: {
                  name: blueskyProfile?.displayName ?? blueskyProfile?.name ?? null,
                  handle: blueskyProfile?.handle ?? null,
                  avatar: null,
                },
              });
              return signInErrorPath('BlueskyAccountAlreadyLinked');
            }

            await pgAdapter.linkAccount({
              userId: session.user.id,
              type: account.type as AdapterAccountType,
              provider: account.provider,
              providerAccountId: account.providerAccountId,
              refresh_token: account.refresh_token,
              access_token: account.access_token,
              expires_at: account.expires_at,
              token_type: account.token_type,
              scope: account.scope,
              id_token: account.id_token,
              session_state: account.session_state
            });
            logger.logInfo('Auth', 'signIn', 'Successfully linked Bluesky account', session.user.id);
          } else if (account.type === 'credentials') {
            logger.logDebug('Auth', 'signIn', 'Skip Bluesky adapter link during credentials finalization; callback route already persisted account state', session.user.id, {
              providerAccountId: account.providerAccountId,
              accountType: account.type
            });
          } else {
            logger.logError('Auth', 'signIn', 'Skip linking Bluesky account (invalid providerAccountId for oauth flow)', session.user.id, {
              providerAccountId: account.providerAccountId,
              accountType: account.type
            });
          }
        }

        // Si on essaie de lier un compte Twitter
        if (session?.user?.id && account.provider === 'twitter') {
          const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository');
          const existingUser = await pgUserRepository.getUserByProviderId('twitter', account.providerAccountId);

          if (existingUser && existingUser.id !== session.user.id) {
            logger.logError('Auth', 'signIn', 'This Twitter account is already linked to another user', session.user.id, {
              existingUserId: existingUser.id,
              twitterId: account.providerAccountId
            });
            const twitterProfile = profile && isTwitterProfile(profile) ? profile : undefined;
            await offerTransfer('twitter', account, session.user.id, existingUser.id, {
              providerAccountId: account.providerAccountId,
              instance: '',
              display: {
                name: twitterProfile?.data.name ?? null,
                handle: twitterProfile?.data.username ?? null,
                avatar: twitterProfile?.data.profile_image_url ?? null,
              },
            });
            return signInErrorPath('TwitterAccountAlreadyLinked');
          }
        }

        // YouTube et LinkedIn : liaison à un compte existant SEULEMENT (décidé le 21/09/2026).
        // Ni inscription ni connexion par ces réseaux : sans session ouverte, on refuse ici, avant
        // que NextAuth ne crée un utilisateur.
        if (account.provider === 'youtube' || account.provider === 'linkedin') {
          const label = account.provider === 'youtube' ? 'YouTube' : 'LinkedIn';

          if (!session?.user?.id) {
            logger.logWarning('Auth', 'signIn', `${label} sign-in refused: link-only provider without an open session`, undefined, {
              provider: account.provider,
            });
            return signInErrorPath('LinkRequiresAccount');
          }

          const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository');
          const existingUser = await pgUserRepository.getUserByProviderId(account.provider, account.providerAccountId);

          if (existingUser && existingUser.id !== session.user.id) {
            logger.logError('Auth', 'signIn', `This ${label} account is already linked to another user`, session.user.id, {
              existingUserId: existingUser.id,
              provider: account.provider,
              providerAccountId: account.providerAccountId,
            });
            const linkProfile = profile as (YouTubeProfile | LinkedInProfile | undefined);
            await offerTransfer(account.provider, account, session.user.id, existingUser.id, {
              providerAccountId: account.providerAccountId,
              instance: '',
              display: { name: linkProfile?.name ?? null, handle: null, avatar: linkProfile?.picture ?? null },
            });
            return signInErrorPath(`${label}AccountAlreadyLinked`);
          }

          // Écrit ici plutôt que laissé à NextAuth : quand le compte est déjà lié à cette session,
          // NextAuth ne rappelle pas linkAccount et les jetons resteraient ceux de la première liaison
          // (le worker lit l'access token YouTube dans "next-auth".accounts).
          await pgAdapter.linkAccount({
            userId: session.user.id,
            type: account.type as AdapterAccountType,
            provider: account.provider,
            providerAccountId: account.providerAccountId,
            refresh_token: account.refresh_token,
            access_token: account.access_token,
            expires_at: account.expires_at,
            token_type: account.token_type,
            scope: account.scope,
            id_token: account.id_token,
            session_state: account.session_state
          });

          logger.logInfo('Auth', 'signIn', `Linked or refreshed ${label} account tokens`, session.user.id, {
            providerAccountId: account.providerAccountId,
            hasAccessToken: Boolean(account.access_token),
            hasRefreshToken: Boolean(account.refresh_token),
            scope: account.scope ?? null,
          });
        }

        let targetUserId = typeof user?.id === 'string' ? user.id : session?.user?.id

        if (account.provider === 'bluesky' && typeof account.providerAccountId === 'string' && account.providerAccountId.startsWith('did:')) {
          try {
            const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository');
            const canonicalUser = await pgUserRepository.getUserByProviderId('bluesky', account.providerAccountId);
            if (canonicalUser?.id) {
              targetUserId = canonicalUser.id;
            }
          } catch (error) {
            logger.logError('Auth', 'signIn.enqueueNetworkSyncJob', 'Failed to resolve canonical Bluesky user before enqueue', targetUserId, {
              provider: account.provider,
              providerAccountId: account.providerAccountId,
              error,
            });
          }
        }

        const enqueuedNetworkProvider = getEnqueuedNetworkProvider(account.provider)

        if (targetUserId && enqueuedNetworkProvider === 'bluesky') {
          logger.logInfo('Auth', 'signIn.enqueueNetworkSyncJob', 'Preparing network sync job enqueue', targetUserId, {
            provider: enqueuedNetworkProvider,
            sessionUserId: session?.user?.id ?? null,
            callbackUserId: typeof user?.id === 'string' ? user.id : null,
            chosenTargetUserId: targetUserId,
            sourceProvider: account.provider,
          })

          // Best-effort enqueue: never block sign-in on job queueing failure.
          void enqueueNetworkSyncJobBestEffort(targetUserId, enqueuedNetworkProvider)
        }

        if (targetUserId && enqueuedNetworkProvider === 'mastodon') {
          logger.logInfo('Auth', 'signIn.enqueueNetworkSyncJob', 'Preparing network sync job enqueue', targetUserId, {
            provider: enqueuedNetworkProvider,
            sessionUserId: session?.user?.id ?? null,
            callbackUserId: typeof user?.id === 'string' ? user.id : null,
            chosenTargetUserId: targetUserId,
            sourceProvider: account.provider,
          })

          void enqueueNetworkSyncJobBestEffort(targetUserId, enqueuedNetworkProvider)
        }

        // « Ma communauté » (185) : un compte lié ou relié change ma place (un X lié = son nœud) ;
        // la carte et les pastilles du feed la relisent. Jamais bloquant.
        const placeUserIds = new Set([session?.user?.id, targetUserId].filter((id): id is string => typeof id === 'string' && id !== ''))
        if (placeUserIds.size > 0) {
          const { clearMemberPlaceCaches } = await import('@/lib/services/memberPlaceCache')
          await Promise.all([...placeUserIds].map((id) => clearMemberPlaceCaches(id, `signIn:${account.provider}`)))
        }
        return true;
      } catch (error) {
        const err = error instanceof Error ? error.message : String(error);
        logger.logError('Auth', 'signIn', err, user?.id, { provider: account?.provider });
        return false;
      }
    },
    async jwt({ token, user, account, profile }: { token: JWT; user?: User | AdapterUser; account?: Account | null; profile?: Profile }) {

      // Helper pour convertir proprement des valeurs potentiellement en string
      // provenant du provider Credentials (e.g. "true"/"false")
      const coerceBoolean = (v: unknown): boolean => {
        return v === true || v === 'true' || v === 1 || v === '1'
      }
      // S'assurer que token.id existe et que user.id est une string
      if (!token.id && user?.id && typeof user.id === 'string') {
        token.id = user.id
        // Coercition stricte des booléens pour éviter !!"false" => true
        token.has_onboarded = coerceBoolean((user as any).has_onboarded)
        token.hqx_newsletter = coerceBoolean((user as any).hqx_newsletter)
        token.oep_accepted = coerceBoolean((user as any).oep_accepted)
        token.research_accepted = coerceBoolean((user as any).research_accepted)
        token.have_seen_newsletter = coerceBoolean((user as any).have_seen_newsletter)
        token.automatic_reconnect = coerceBoolean((user as any).automatic_reconnect)
      }

      if (account && profile) {
        try {
          if (account?.provider === 'bluesky') {
            // The user object should already be properly formatted from the credentials provider
            return token;
          }
          if (account.provider === 'twitter' && profile && isTwitterProfile(profile)) {
            await pgAdapter.updateUser(token.id || '', {
              provider: 'twitter',
              profile: profile
            })
            token.twitter_id = profile.data.id
            token.twitter_username = profile.data.username
            token.twitter_image = profile.data.profile_image_url
            token.name = profile.data.name
          }
          else if ((account.provider === 'mastodon') && profile && isMastodonProfile(profile)) {
            const instance = profile.url ? new URL(profile.url).origin : undefined;
            
            await pgAdapter.updateUser(token.id || '', {
              provider: 'mastodon',
              profile: profile
            })

            try {
              const { pgUserRepository } = await import('@/lib/repositories/auth/pg-user-repository');
              const canonicalUser = await pgUserRepository.getUserByProviderId('mastodon', profile.id, instance);
              const targetUserId = canonicalUser?.id || token.id || (typeof user?.id === 'string' ? user.id : '');

              if (canonicalUser?.id && token.id !== canonicalUser.id) {
                token.id = canonicalUser.id
              }

              if (targetUserId) {
                logger.logInfo('Auth', 'jwt.enqueueNetworkSyncJob', 'Preparing Mastodon network sync job enqueue after profile persistence', targetUserId, {
                  provider: account.provider,
                  tokenUserId: token.id || null,
                  callbackUserId: typeof user?.id === 'string' ? user.id : null,
                  canonicalUserId: canonicalUser?.id ?? null,
                  providerAccountId: profile.id,
                  instance: instance ?? null,
                })
                await enqueueNetworkSyncJobBestEffort(targetUserId, 'mastodon')
              }
            } catch (error) {
              logger.logError('Auth', 'jwt.enqueueNetworkSyncJob', 'Failed to enqueue Mastodon network sync job after profile persistence', token.id || '', {
                provider: account.provider,
                providerAccountId: profile.id,
                instance: instance ?? null,
                error,
              })
            }
            
            token.mastodon_id = profile.id
            token.mastodon_username = profile.username
            token.mastodon_image = profile.avatar
            token.mastodon_instance = profile.url ? new URL(profile.url).origin : undefined
            // L'heure de ce passage par l'OAuth de Mastodon : l'accès à /admin exige qu'elle soit
            // récente (adminAccess.ts) — un cookie volé ne donne plus l'admin longtemps.
            token.mastodon_auth_at = Math.floor(Date.now() / 1000)
            token.name = profile.display_name
          }
          else if (account.provider === 'youtube' || account.provider === 'linkedin') {
            // Liaison seulement : signIn a refusé toute connexion sans session, `user` est donc
            // l'utilisateur de la session et token.id son identifiant. Ni le nom ni l'e-mail du compte
            // ne changent ; seul le compte social est écrit (username, e-mail du fournisseur).
            const targetUserId = token.id
            if (targetUserId && account.provider === 'youtube' && isYouTubeProfile(profile)) {
              await pgAdapter.updateUser(targetUserId, { provider: 'youtube', profile })
              // Après la persistance : la garde WHERE EXISTS de l'enqueue trouve le compte.
              await enqueueNetworkSyncJobBestEffort(targetUserId, 'youtube')
            }
            else if (targetUserId && account.provider === 'linkedin' && isLinkedInProfile(profile)) {
              // LinkedIn : pas de synchro par API, le réseau viendra de l'archive.
              await pgAdapter.updateUser(targetUserId, { provider: 'linkedin', profile })
            }
          }

        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          logger.logError('Auth', 'jwt', err, token.id || '', { provider: account.provider });
        }
      }

      return token
    },
    async session({ session, token }: { session: Session, token: any }) {
      if (session.user && token.id) {
        try {
          // Charge (15/12/2026) : l'utilisateur et ses comptes liés, une lecture chacun, en parallèle. Avant,
          // `pgAdapter.getUser` relisait déjà les comptes (dbUserToAdapterUser) et le rappel les relisait
          // ensuite : trois requêtes à la suite par `auth()`. La session rendue est la même.
          const [user, dbSocialAccounts] = await Promise.all([
            pgUserRepository.getSessionUser(token.id),
            pgSocialAccountRepository.getSocialAccountsByUserId(token.id),
          ])

          if (user) {
            const socialAccounts = dbSocialAccounts.map(mapDbSocialAccount)
            const sessionSocialAccounts = socialAccounts.map(mapSocialAccountToSessionSocialAccount)
            const hydratedUser = hydrateLegacyUserFromSocialAccounts(user, socialAccounts)

            session.user = {
              ...session.user,
              id: token.id,
              has_onboarded: !!user.has_onboarded,
              hqx_newsletter: !!user.hqx_newsletter,
              oep_accepted: !!user.oep_accepted,
              research_accepted: !!user.research_accepted,
              have_seen_newsletter: !!user.have_seen_newsletter,
              automatic_reconnect: !!user.automatic_reconnect,
              name: token.name || hydratedUser.name,
              
              // For Twitter and Bluesky, use token values first
              // twitter_id : toujours la valeur de la base (plus fiable que le jeton)
              twitter_id: hydratedUser.twitter_id || undefined,
              twitter_username: token.twitter_username || hydratedUser.twitter_username || undefined,
              twitter_image: token.twitter_image || hydratedUser.twitter_image || undefined,
              
              // For Mastodon/Piaille, ALWAYS use database values
              mastodon_id: hydratedUser.mastodon_id || undefined,
              mastodon_username: hydratedUser.mastodon_username || undefined,
              mastodon_image: hydratedUser.mastodon_image || undefined,
              mastodon_instance: hydratedUser.mastodon_instance || undefined,
              mastodon_auth_at: typeof token.mastodon_auth_at === 'number' ? token.mastodon_auth_at : undefined,
              
              bluesky_id: token.bluesky_id || hydratedUser.bluesky_id || undefined,
              bluesky_username: token.bluesky_username || hydratedUser.bluesky_username || undefined,
              bluesky_image: token.bluesky_image || hydratedUser.bluesky_image || undefined,

              // YouTube, LinkedIn : valeurs de la base, comme Mastodon
              youtube_id: hydratedUser.youtube_id || undefined,
              youtube_username: hydratedUser.youtube_username || undefined,
              linkedin_id: hydratedUser.linkedin_id || undefined,
              linkedin_username: hydratedUser.linkedin_username || undefined,
              social_accounts: sessionSocialAccounts,
            }
          }
        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          logger.logError('Auth', 'session', err, token.id);
        }
      }
      return session
    },
    async redirect({ url, baseUrl }: { url: string, baseUrl: string }) {
      
      logger.logDebug('Auth', 'redirect', 'Handling redirect after sign in', undefined, { url, baseUrl });
      
      return sameOriginRedirect(url, baseUrl)
    }
  },
  providers: [
    {
      id: "bluesky",
      name: "Bluesky",
      type: "credentials",
      credentials: {},
      async authorize(credentials: any): Promise<CustomAdapterUser | null> {
        if (!credentials) {
          logger.logError('Auth', 'bluesky.authorize', 'Missing credentials');
          return null;
        }

        // Never trust raw client input: require a valid, unexpired server-issued
        // HMAC signature produced by the Bluesky OAuth callback route. This closes
        // the account-takeover hole where the credentials endpoint is reachable
        // directly over HTTP (see SECURITY_ASSESSMENT.md H1).
        if (!verifyCredentialsSignature({
          provider: 'bluesky',
          userId: credentials.id,
          auth_exp: credentials.auth_exp,
          auth_signature: credentials.auth_signature,
        })) {
          logger.logError('Auth', 'bluesky.authorize', 'Invalid or missing credentials signature');
          return null;
        }

        try {
          // Strip the transport-only signature fields before returning the user so
          // they never leak into the JWT/session.
          const { auth_exp, auth_signature, ...user } = credentials;
          return user as unknown as CustomAdapterUser;
        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          logger.logError('Auth', 'bluesky.authorize', err);
          return null;
        }
      }
    },

    {
      id: "fediverse",
      name: "Fediverse",
      type: "credentials",
      credentials: {},
      async authorize(credentials: any): Promise<CustomAdapterUser | null> {
        if (!credentials) {
          logger.logError('Auth', 'fediverse.authorize', 'Missing credentials');
          return null;
        }

        // Require a valid, unexpired server-issued HMAC signature (see H1).
        if (!verifyCredentialsSignature({
          provider: 'fediverse',
          userId: credentials.id,
          auth_exp: credentials.auth_exp,
          auth_signature: credentials.auth_signature,
        })) {
          logger.logError('Auth', 'fediverse.authorize', 'Invalid or missing credentials signature');
          return null;
        }

        try {
          const { auth_exp, auth_signature, ...user } = credentials;
          return user as unknown as CustomAdapterUser;
        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          logger.logError('Auth', 'fediverse.authorize', err);
          return null;
        }
      }
    },

    TwitterProvider({
      clientId: process.env.TWITTER_CLIENT_ID!,
      clientSecret: process.env.TWITTER_CLIENT_SECRET!,
      // version: "2.0",
      // checks: ["none"], // Désactiver la vérification du state pour Twitter
      async profile(profile: any, tokens: any) {

        if (profile.status === 429 || profile.detail =="Too Many Requests") {
          logger.logError("Auth", "twitter.profile", "Twitter rate limit detected in profile");
          throw new Error("RATE_LIMIT");
        }

        // Si le profil est invalide
        if (!profile || !profile.data) {
          logger.logError("Auth", "twitter.profile", "Invalid Twitter profile:", profile);
          throw new Error("INVALID_PROFILE");
        }
        return {
          id: profile.data.id,
          name: profile.data.name,
          email:null,
          provider: 'twitter',
          profile: profile,
          has_onboarded: false,
          hqx_newsletter: false,
          oep_accepted: false,
          have_seen_newsletter: false,
          research_accepted: false,
          automatic_reconnect: false
        }
      },
    }),
    MastodonProvider({
      id: "mastodon",
      // This will be rewrited on the fly later on
      issuer: "https://mastodon.space",
      profile(profile: MastodonProfile) {
        try {
          // Check for rate limit error from Mastodon API (429)
          // When rate limited, profile contains { error: "Trop de requêtes..." } or similar
          if ((profile as any)?.error) {
            const errorMsg = (profile as any).error;
            const isRateLimit = errorMsg.includes('requêtes') || errorMsg.includes('Too Many') || errorMsg.includes('rate');
            logger.logError("Auth", "mastodon.profile", isRateLimit ? "Mastodon rate limit" : "Mastodon API error", undefined, { profile });
            throw new Error(isRateLimit ? "MASTODON_RATE_LIMIT" : "INVALID_MASTODON_PROFILE");
          }
          
          // Si le profil est invalide
          if (!profile || !profile.id) {
            logger.logError("Auth", "mastodon.profile", "Invalid Mastodon profile", undefined, { profile });
            throw new Error("INVALID_MASTODON_PROFILE");
          }

          return {
            id: profile.id,
            name: profile.display_name,
            provider: 'mastodon',
            profile: profile,
            has_onboarded: false,
            hqx_newsletter: false,
            oep_accepted: false,
            have_seen_newsletter: false,
            research_accepted: false,
            automatic_reconnect: false
          }
        } catch (error) {
          const err = error instanceof Error ? error.message : String(error);
          logger.logError("Auth", "mastodon.profile", err, undefined, { profileId: profile?.id });
          throw error;
        }
    }}),
    // YouTube : OAuth Google avec le scope YouTube en lecture. Liaison seulement (voir signIn).
    // access_type=offline + prompt=consent : sans eux, Google ne renvoie pas de refresh token
    // (ou seulement au premier consentement), et le worker ne peut plus rafraîchir l'accès.
    {
      id: 'youtube',
      name: 'YouTube',
      type: 'oauth',
      issuer: 'https://accounts.google.com',
      clientId: process.env.YOUTUBE_CLIENT_ID,
      clientSecret: process.env.YOUTUBE_CLIENT_SECRET,
      authorization: {
        url: 'https://accounts.google.com/o/oauth2/v2/auth',
        params: {
          scope: 'openid email profile https://www.googleapis.com/auth/youtube.readonly',
          access_type: 'offline',
          prompt: 'consent'
        }
      },
      token: 'https://oauth2.googleapis.com/token',
      userinfo: 'https://openidconnect.googleapis.com/v1/userinfo',
      checks: ['pkce', 'state'],
      profile(profile: YouTubeProfile) {
        return {
          id: profile.sub,
          name: profile.name,
          email: profile.email ?? null,
          image: profile.picture ?? null,
          provider: 'youtube',
          profile,
          has_onboarded: false,
          hqx_newsletter: false,
          oep_accepted: false,
          have_seen_newsletter: false,
          research_accepted: false,
          automatic_reconnect: false
        }
      }
    },
    // LinkedIn : « Sign In with LinkedIn using OpenID Connect ». Liaison seulement (voir signIn) ;
    // le réseau LinkedIn vient de l'archive, pas d'une synchro par API.
    LinkedInProvider({
      clientId: process.env.LINKEDIN_CLIENT_ID ?? '',
      clientSecret: process.env.LINKEDIN_CLIENT_SECRET ?? '',
      authorization: {
        params: {
          scope: 'openid profile email'
        }
      },
      profile(profile: LinkedInProfile) {
        return {
          id: profile.sub,
          name: profile.name,
          email: profile.email ?? null,
          image: profile.picture ?? null,
          provider: 'linkedin',
          profile,
          has_onboarded: false,
          hqx_newsletter: false,
          oep_accepted: false,
          have_seen_newsletter: false,
          research_accepted: false,
          automatic_reconnect: false
        }
      }
    })
  ],
  pages: {
    signIn: '/auth/signin',
    error: '/auth/error'
  }
} satisfies NextAuthConfig;

import { NextRequest, NextResponse } from "next/server"
import { auth, signIn } from "@/app/auth"
import { createBlueskyOAuthClient } from "@/lib/services/blueskyOAuthClient"
import { pgBlueskyRepository } from "@/lib/repositories/auth/pg-bluesky-repository"
import { pgUserRepository } from "@/lib/repositories/auth/pg-user-repository"
import { pgAccountRepository } from "@/lib/repositories/auth/pg-account-repository"
import { pgSocialAccountRepository } from "@/lib/repositories/auth/pg-social-account-repository"
import { BlueskyService } from "@/lib/services/blueskyServices"
import { withPublicValidation } from "@/lib/validation/middleware"
import { signCredentialsPayload } from "@/lib/auth/credentials-signature"
import { z } from "zod"
import { OAuthCallbackError } from "@atproto/oauth-client-node"
import { apiError } from '@/lib/api-errors';
import { classifyBlueskyCallbackError, redirectPathFromState } from '@/lib/auth/bluesky-oauth-errors';
import { connectionErrorPath, onboardingErrorResponse } from '@/lib/auth/onboarding-error-redirect';
import { isOnboardingCallbackPath } from '@/lib/onboarding/callback';
import { seedFeedConsentForNewMember } from '@/lib/consent/seedFeedConsent';
import { recordAccountProfile } from '@/lib/services/memberIdentityService';
import { withTransferOffer } from '@/lib/auth/accountTransferOffer';

export const runtime = 'nodejs'

const blueskyService = new BlueskyService(pgBlueskyRepository)

// Conservative schema for known OAuth callback params (all optional, length-limited)
const CallbackQuerySchema = z.object({
  code: z.string().max(2048).optional(),
  state: z.string().max(512).optional(),
  iss: z.string().max(256).optional(),
  client_id: z.string().max(512).optional(),
  request_uri: z.string().max(512).optional(),
}).passthrough();

// Local helper to detect Next.js redirect errors (NEXT_REDIRECT)
function isNextRedirect(err: unknown): boolean {
  try {
    const digest = (err as any)?.digest;
    return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
  } catch {
    return false;
  }
}

async function callbackHandler(request: NextRequest) {
  // Make userPayload available outside the try/catch for the final signIn call
  let userPayload: any | undefined;
  // Page de retour lue dans le state, utilisée par le signIn final (hors du try).
  let redirectPath: string | undefined;
  try {
    const client = await createBlueskyOAuthClient();
    const searchParams = request.nextUrl.searchParams;
    
    // Log callback parameters for debugging
    console.log('[Bluesky OAuth Callback] Received parameters:', {
      hasCode: searchParams.get('code') !== null,
      hasState: searchParams.get('state') !== null,
      iss: searchParams.get('iss'),
      timestamp: new Date().toISOString()
    });

    // Complete OAuth flow and get session
    const { session, state } = await client.callback(searchParams);
    
    // Le state ne sert QU'À la page de retour. Il vient du navigateur : un `userId` qu'il
    // contiendrait (le vieux front en envoie un) est ignoré, voir la liaison plus bas.
    if (state) {
      try {
        const stateData = JSON.parse(atob(state));
        redirectPath = stateData.redirect;
        console.log('[Bluesky OAuth Callback] Parsed state:', { redirectPath });
      } catch (e) {
        // Legacy state format (just the path)
        redirectPath = state;
        console.log('[Bluesky OAuth Callback] Legacy state format:', { redirectPath });
      }
    }
    
    const did = (session as any)?.sub;
    if (!did) {
      console.error('[Bluesky OAuth Callback] Missing DID in session');
      return apiError(400, 'ERR_BSKY_CALLBACK_INVALID', 'Invalid Bluesky session from callback');
    }
    // Extract tokens from Postgres directly (single source of truth)
    let accessToken: string | undefined;
    let refreshToken: string | undefined;
    let tokenType: string | undefined;
    let scope: string | undefined;
    let handle: string | undefined;

    try {
      const { getStoredBlueskySession } = await import('@/lib/services/blueskyOAuthClient');
      const sessionData = await getStoredBlueskySession(did);
      if (sessionData) {
        const tokenSet = sessionData.tokenSet;
        if (tokenSet) {
          accessToken = tokenSet.access_token;
          refreshToken = tokenSet.refresh_token;
          tokenType = tokenSet.token_type;
          scope = tokenSet.scope;
        }
      } else {
        console.warn('[Token Extraction] No session data in Postgres');
      }
    } catch (pgError: any) {
      console.error('[Token Extraction] Postgres read failed:', pgError.message);
    }

    // Now fetch profile using dpopFetch (which handles DPoP automatically)
    let profile: any = {
      did,
      handle: did, // fallback to DID
      displayName: undefined,
      avatar: undefined,
    };

    const dpopFetch = (session as any)?.dpopFetch;
    let profileFetched = false;

    if (typeof dpopFetch === 'function') {
      // Retry logic for DPoP nonce issues (server may return 401 on first request)
      const maxRetries = 3;
      for (let attempt = 0; attempt < maxRetries && !profileFetched; attempt++) {
        try {
          const origin = 'https://bsky.social';
          const url = new URL('/xrpc/app.bsky.actor.getProfile', origin);
          url.searchParams.set('actor', did);
          const resp = await dpopFetch(url.toString());
                  
          if (resp.ok) {
            const profileData = await resp.json();          
            profile = {
              did: profileData.did || did,
              handle: profileData.handle,
              displayName: profileData.displayName,
              avatar: profileData.avatar,
              // Badge (07/12) : null = profil lu, aucune certification.
              verification: profileData.verification ?? null,
            };
            profileFetched = true;
            handle = profileData.handle; // Update handle for token storage
            console.log('[dpopFetch] Success on attempt', attempt + 1);
          } else {
            const errorText = await resp.text();
            console.warn(`[dpopFetch] Attempt ${attempt + 1}/${maxRetries} failed:`, {
              status: resp.status,
              statusText: resp.statusText,
              body: errorText.substring(0, 200)
            });
            // Wait before retry (exponential backoff)
            if (attempt < maxRetries - 1) {
              await new Promise(resolve => setTimeout(resolve, 500 * Math.pow(2, attempt)));
            }
          }
        } catch (error: any) {
          console.warn(`[dpopFetch] Attempt ${attempt + 1}/${maxRetries} error:`, error.message);
          if (attempt < maxRetries - 1) {
            await new Promise(resolve => setTimeout(resolve, 500 * Math.pow(2, attempt)));
          }
        }
      }
    }

    // Fallback to public profile fetch if dpopFetch failed
    if (!profileFetched) {
      try {
        const publicResponse = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${did}`);
        
        if (publicResponse.ok) {
          const profileData = await publicResponse.json();
          profile = {
            did: profileData.did || did,
            handle: profileData.handle,
            displayName: profileData.displayName,
            avatar: profileData.avatar,
            verification: profileData.verification ?? null,
          };
          handle = profileData.handle;
        }
      } catch (fallbackError: any) {
        console.warn('[Profile Fallback] Failed:', fallbackError.message);
      }
    }
    // Compte à lier : celui de la session ouverte, et lui seul. Jamais un identifiant lu dans le
    // state : il est fourni par le client, et le prendre permettait de rattacher son propre compte
    // Bluesky à l'utilisateur de son choix, puis d'être connecté comme lui.
    const currentSession = await auth()
    let userId = currentSession?.user?.id || undefined

    // Le propriétaire du DID se lit d'abord là où le reste de l'app le lit (social_accounts), puis
    // dans les jetons (accounts). Lu dans `accounts` seulement, une ligne de jetons absente faisait
    // créer un nouvel utilisateur, et upsertSocialAccount y déplaçait le DID : le membre arrivait
    // dans un compte vide. getUserByProviderId lève sur une erreur de base (pas de « personne »).
    const existingUser =
      (await pgUserRepository.getUserByProviderId('bluesky', did)) ??
      (await pgBlueskyRepository.getUserByBlueskyId(did))

    // Check if this Bluesky account is already linked to ANOTHER user
    if (existingUser && userId && existingUser.id !== userId) {
      console.error('[Bluesky OAuth Callback] Account already linked to another user');
      // Droit sur la page de retour de la connexion (réseau du state : Bluesky ou Eurosky), sinon
      // l'aiguillage /auth/error. NEXTAUTH_URL : derrière le proxy, l'origine peut être l'hôte interne.
      const baseUrl = process.env.NEXTAUTH_URL || request.nextUrl.origin;
      // Rattacher ici (ETAT_transfert_compte.md) : la preuve côté serveur, son cookie sur la redirection.
      return withTransferOffer(
        NextResponse.redirect(new URL(connectionErrorPath('BlueskyAccountAlreadyLinked', redirectPath), baseUrl)),
        {
          provider: 'bluesky',
          providerAccountId: did,
          instance: '',
          keptUserId: userId,
          otherUserId: existingUser.id,
          tokens: accessToken ? { access_token: accessToken, refresh_token: refreshToken ?? null, token_type: tokenType ?? null, scope: scope ?? null } : null,
          display: { name: profile.displayName ?? null, handle: profile.handle && profile.handle !== did ? profile.handle : null, avatar: profile.avatar ?? null },
        }
      );
    }

    if (existingUser) {
      userId = existingUser.id
      await pgBlueskyRepository.updateBlueskyProfile(userId, profile)
      await pgSocialAccountRepository.upsertSocialAccount({
        user_id: userId,
        provider: 'bluesky',
        provider_account_id: did,
        username: profile.handle ?? did,
        instance: '',
        email: null,
        is_primary: true,
        last_seen_at: new Date(),
      })

      if (accessToken && refreshToken) {
        await pgAccountRepository.upsertAccount({
          user_id: userId,
          type: 'oauth',
          provider: 'bluesky',
          provider_account_id: did,
          access_token: accessToken,
          refresh_token: refreshToken,
          scope,
          token_type: tokenType,
        })
      } else {
        console.warn('[Account Link] No tokens available for existing user')
      }
    } else if (userId) {
      await pgBlueskyRepository.updateBlueskyProfile(userId, profile)
      await pgSocialAccountRepository.upsertSocialAccount({
        user_id: userId,
        provider: 'bluesky',
        provider_account_id: did,
        username: profile.handle ?? did,
        instance: '',
        email: null,
        is_primary: true,
        last_seen_at: new Date(),
      })

      if (accessToken && refreshToken) {
        await pgAccountRepository.upsertAccount({
          user_id: userId,
          type: 'oauth',
          provider: 'bluesky',
          provider_account_id: did,
          access_token: accessToken,
          refresh_token: refreshToken,
          scope,
          token_type: tokenType,
        })
      } else {
        console.warn('[Account Link] No tokens available for current user')
      }
    } else {
      const newUser = await pgUserRepository.createUser({
        name: profile.displayName || profile.handle,
        email: null,
      })
      userId = newUser.id
      // F13 : ligne `feed` par défaut d'un nouveau membre (ce chemin ne passe pas par l'adapter
      // NextAuth, donc pas par son createUser). Jamais bloquant.
      await seedFeedConsentForNewMember(newUser)
      await pgSocialAccountRepository.upsertSocialAccount({
        user_id: userId,
        provider: 'bluesky',
        provider_account_id: did,
        username: profile.handle ?? did,
        instance: '',
        email: null,
        is_primary: true,
        last_seen_at: new Date(),
      })

      if (accessToken && refreshToken) {
        await pgAccountRepository.upsertAccount({
          user_id: userId,
          type: 'oauth',
          provider: 'bluesky',
          provider_account_id: did,
          access_token: accessToken,
          refresh_token: refreshToken,
          scope,
          token_type: tokenType,
        })
      } else {
        console.warn('[Account Link] No tokens available for new user')
      }
    }

    // Le nom et la photo du compte, pour l'identité de la personne (102). Jamais bloquant ; rien
    // d'écrit si le profil n'a pas pu être lu (handle = DID, pas de nom).
    await recordAccountProfile(userId!, 'bluesky', { id: did },
      { displayName: profile.displayName, avatar: profile.avatar, username: profile.handle, verification: profile.verification })

    // Prepare user payload
    userPayload = {
      id: userId!,
      provider: 'bluesky',
      profile: {
        did: profile.did,
        handle: profile.handle,
        displayName: profile.displayName,
        avatar: profile.avatar,
      },
      has_onboarded: false,
      hqx_newsletter: false,
      oep_accepted: false,
      research_accepted: false,
      have_seen_newsletter: false,
      automatic_reconnect: false,
      name: profile.displayName || profile.handle,
      email: null,
      emailVerified: null,
    };

  } catch (err: any) {
    // Let framework-level redirects (e.g., NextAuth signIn) bubble up
    if (isNextRedirect(err)) {
      throw err;
    }
    // Pre-signIn error handling only. Let framework redirects bubble up elsewhere.
    console.error('[Bluesky OAuth] Error:', err.message);
    // Navigation, pas un fetch : depuis l'onboarding v3, l'échec revient sur l'écran d'erreur de
    // la page de retour. Quand `client.callback()` échoue, la page de retour n'a pas encore été
    // lue : la bibliothèque la rend dans `err.state`. Le message reste dans les journaux.
    const returnPath = redirectPath ?? (err instanceof OAuthCallbackError ? redirectPathFromState(err.state) : undefined);
    return onboardingErrorResponse(classifyBlueskyCallbackError(err), returnPath, request.nextUrl.origin);
  }

  // Perform NextAuth sign-in outside the try/catch so NEXT_REDIRECT can bubble to the framework
  if (!userPayload) {
    return apiError(500, 'ERR_SRV_INTERNAL', 'Missing user payload after OAuth callback');
  }
  // Sign the payload server-side so the `bluesky` credentials provider's authorize()
  // can prove this sign-in originated from the verified OAuth callback (H1).
  const credentialsSignature = signCredentialsPayload('bluesky', userPayload.id);
  return await signIn("bluesky", {
    ...userPayload,
    ...credentialsSignature,
    // Seule la cible de l'onboarding v3 est honorée ; tout autre chemin (vieux front) garde
    // le retour à la racine d'avant.
    // Chemin RELATIF : le callback `redirect` d'auth.config.ts le préfixe de la base que NextAuth
    // déduit des en-têtes du proxy. Une URL absolue bâtie sur `request.nextUrl.origin` pouvait
    // différer de cette base derrière le proxy (http/https, hôte interne) : elle était alors
    // refusée, et le retour tombait sur la racine, qui renvoie une session ouverte vers /reconnect.
    redirectTo: isOnboardingCallbackPath(redirectPath) ? redirectPath : '/',
  });
}

// Wrap the handler with validation middleware with minimal impact
export const GET = withPublicValidation(
  z.object({}).passthrough(),
  async (request: NextRequest) => callbackHandler(request),
  {
    validateQueryParams: true,
    queryParamsSchema: CallbackQuerySchema,
    applySecurityChecks: true,
    excludeQueryParamsFromSecurity: ['state'],
    customRateLimit: { identifier: 'ip', windowMs: 60_000, maxRequests: 120 },
  }
);
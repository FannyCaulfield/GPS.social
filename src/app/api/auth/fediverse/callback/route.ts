import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { pgFediverseInstanceRepository } from '@/lib/repositories/auth/pg-fediverse-instance-repository'
import { pgUserRepository } from '@/lib/repositories/auth/pg-user-repository'
import { pgAccountRepository, AccountLinkedToAnotherUserError } from '@/lib/repositories/auth/pg-account-repository'
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository'
import { auth, signIn } from '@/app/auth'
import { signCredentialsPayload } from '@/lib/auth/credentials-signature'
import { isOnboardingCallbackPath } from '@/lib/onboarding/callback'
import { seedFeedConsentForNewMember } from '@/lib/consent/seedFeedConsent'
import { recordAccountProfile } from '@/lib/services/memberIdentityService'
import { ApiError, type ApiErrorCode } from '@/lib/api-errors'
import { connectionErrorPath, onboardingErrorResponse, unexpectedApiError } from '@/lib/auth/onboarding-error-redirect'
import { withTransferOffer } from '@/lib/auth/accountTransferOffer'
import { assertSafeMastodonHost } from '@/lib/validation/mastodon-host'
import { readResponseJson, readResponseTextPrefix } from '@/lib/security/boundedResponse'

export const runtime = 'nodejs'

/**
 * L'instance a répondu, mais pas ce qu'on attendait (jeton, profil) — ou n'a pas répondu
 * du tout à l'échange. C'est elle qui est en cause : 502, pas 500.
 */
class FediverseExchangeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FediverseExchangeError'
  }
}

// Points d'accès lus en base pour l'instance du cookie : l'hôte passe la garde d'adresses avant
// chaque appel, et une redirection n'est jamais suivie (elle échoue comme une instance muette).
async function fetchFromInstance(input: string, init: RequestInit): Promise<Response> {
  let url: URL
  try {
    url = new URL(input)
    if (url.protocol !== 'https:' || url.port !== '') throw new Error('Instance endpoint must be https on the default port')
    await assertSafeMastodonHost(url.hostname)
  } catch (refused) {
    const cause = refused instanceof Error ? refused.message : String(refused)
    throw new FediverseExchangeError(`Instance endpoint refused: ${cause}`)
  }
  try {
    return await fetch(url.toString(), { ...init, redirect: 'error' })
  } catch (networkError) {
    const cause = networkError instanceof Error ? networkError.message : String(networkError)
    throw new FediverseExchangeError(`Instance did not respond: ${cause}`)
  }
}

const CallbackQuerySchema = z.object({
  code: z.string().max(2048).optional(),
  state: z.string().max(512).optional(),
  error: z.string().max(256).optional(),
}).passthrough()

interface FediverseCookiePayload {
  host: string
  state: string
  codeVerifier: string
  redirectTo: string | null
  scopes: string[]
}

function parseCookiePayload(request: NextRequest): FediverseCookiePayload | null {
  const cookie = request.cookies.get('fediverse_oauth')?.value
  if (!cookie) return null

  try {
    return JSON.parse(cookie) as FediverseCookiePayload
  } catch {
    return null
  }
}

function resolveRedirect(baseUrl: string, redirectTo?: string | null): string {
  if (!redirectTo) return baseUrl
  if (redirectTo.startsWith('http')) return redirectTo
  return redirectTo.startsWith('/') ? `${baseUrl}${redirectTo}` : baseUrl
}

async function exchangeToken(options: {
  tokenEndpoint: string
  code: string
  clientId: string
  clientSecret?: string | null
  redirectUri: string
  codeVerifier: string
  isMisskey: boolean
}) {
  const payload = {
    grant_type: 'authorization_code',
    code: options.code,
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    code_verifier: options.codeVerifier,
    ...(options.clientSecret ? { client_secret: options.clientSecret } : {}),
  }

  const response = await fetchFromInstance(options.tokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': options.isMisskey ? 'application/json' : 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: options.isMisskey ? JSON.stringify(payload) : new URLSearchParams(payload).toString(),
    signal: AbortSignal.timeout(10000),
  })

  if (!response.ok) {
    const text = await readResponseTextPrefix(response).catch(() => 'Unknown error')
    throw new FediverseExchangeError(`Token exchange failed (${response.status}): ${text}`)
  }

  return readResponseJson<{
    access_token?: string
    refresh_token?: string
    token_type?: string
    scope?: string
    expires_in?: number
    token?: string
  }>(response)
}

async function fetchProfile(options: {
  instanceType: string
  userinfoEndpoint: string
  accessToken: string
  host: string
}) {
  if (options.instanceType === 'misskey') {
    const response = await fetchFromInstance(options.userinfoEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ i: options.accessToken }),
      signal: AbortSignal.timeout(10000),
    })

    if (!response.ok) {
      const text = await readResponseTextPrefix(response).catch(() => 'Unknown error')
      throw new FediverseExchangeError(`Misskey userinfo failed (${response.status}): ${text}`)
    }

    const data = await readResponseJson<any>(response)
    return {
      id: String(data.id),
      username: data.username ? String(data.username) : String(data.id),
      displayName: data.name ? String(data.name) : (data.username ? String(data.username) : String(data.id)),
      avatar: data.avatarUrl ? String(data.avatarUrl) : null,
      url: `https://${options.host}/@${data.username}`,
    }
  }

  const response = await fetchFromInstance(options.userinfoEndpoint, {
    headers: { Authorization: `Bearer ${options.accessToken}` },
    signal: AbortSignal.timeout(10000),
  })

  if (!response.ok) {
    const text = await readResponseTextPrefix(response).catch(() => 'Unknown error')
    throw new FediverseExchangeError(`Fediverse userinfo failed (${response.status}): ${text}`)
  }

  const data = await readResponseJson<any>(response)
  return {
    id: String(data.id),
    username: data.username ? String(data.username) : String(data.id),
    displayName: data.display_name ? String(data.display_name) : (data.username ? String(data.username) : String(data.id)),
    avatar: data.avatar ? String(data.avatar) : null,
    url: data.url ? String(data.url) : `https://${options.host}/@${data.username}`,
    // Les liens du profil, dont ceux que l'instance a vérifiés (badge, 07/12) ; [] : aucun.
    fields: Array.isArray(data.fields) ? data.fields : [],
  }
}

async function callbackHandler(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code')
  const state = request.nextUrl.searchParams.get('state')
  const error = request.nextUrl.searchParams.get('error')

  // Lu d'abord : il porte la page de retour. Atteinte par navigation, la route renvoie un échec
  // parti de l'onboarding v3 sur l'écran d'erreur de cette page, plutôt qu'en JSON à la place de
  // l'écran ; tout autre appelant garde le JSON (onboarding-error-redirect.ts).
  const cookiePayload = parseCookiePayload(request)
  const fail = (status: number, code: ApiErrorCode, message: string, contexte: Record<string, unknown> = {}) =>
    onboardingErrorResponse(new ApiError(status, code, message, contexte), cookiePayload?.redirectTo, request.nextUrl.origin)

  if (error) {
    // `error` vient de l'instance (access_denied…) : on le garde tel quel, c'est un code OAuth.
    return fail(400, 'ERR_FEDI_DENIED', error)
  }

  if (!code || !state) {
    return fail(400, 'ERR_FEDI_CALLBACK_INVALID', 'Missing OAuth callback parameters')
  }

  if (!cookiePayload || cookiePayload.state !== state) {
    return fail(400, 'ERR_FEDI_CALLBACK_INVALID', 'Invalid OAuth state')
  }

  const baseUrl = process.env.NEXTAUTH_URL || request.nextUrl.origin
  const redirectUri = `${baseUrl}/api/auth/fediverse/callback`

  // La course (une autre liaison du même compte entre la vérification et l'écriture) : la même
  // proposition, avec le profil qui a le compte, relu après coup.
  let offerOnRace: (() => Promise<NextResponse>) | undefined

  try {
    const instance = await pgFediverseInstanceRepository.getInstance(cookiePayload.host)
    if (!instance) {
      return fail(400, 'ERR_FEDI_INSTANCE_UNKNOWN', 'Unknown Fediverse instance', { host: cookiePayload.host })
    }

    if (!instance.token_endpoint) {
      return fail(400, 'ERR_FEDI_INSTANCE_UNKNOWN', 'Missing token endpoint', { host: cookiePayload.host })
    }

    const tokenResponse = await exchangeToken({
      tokenEndpoint: instance.token_endpoint,
      code,
      clientId: instance.client_id,
      clientSecret: instance.client_secret,
      redirectUri,
      codeVerifier: cookiePayload.codeVerifier,
      isMisskey: instance.instance_type === 'misskey',
    })

    const accessToken = tokenResponse.access_token ?? tokenResponse.token
    if (!accessToken) {
      return fail(400, 'ERR_FEDI_TOKEN_EXCHANGE_FAILED', 'Missing access token', { host: cookiePayload.host })
    }

    const userinfoEndpoint = instance.userinfo_endpoint || `https://${cookiePayload.host}/api/v1/accounts/verify_credentials`
    const profile = await fetchProfile({
      instanceType: instance.instance_type,
      userinfoEndpoint,
      accessToken,
      host: cookiePayload.host,
    })

    const currentSession = await auth()
    // L'instance du compte est l'hôte avec qui l'échange vient d'avoir lieu (jeton et profil pris
    // sur ses points d'accès), jamais `profile.url` : l'instance le renvoie elle-même, un faux
    // serveur y mettrait `https://mastodon.social/@x` et serait rattaché au membre de cet id-là.
    const socialInstance = `https://${cookiePayload.host}`
    // La session ouverte, et elle seule : un identifiant venu du client (cookie, state) ne décide
    // jamais du compte auquel on lie. Ancien cookie avec `userId` : ignoré.
    let userId: string | undefined = currentSession?.user?.id || undefined

    const existingUser = await pgUserRepository.getUserByProviderId('mastodon', profile.id, socialInstance)

    // Droit sur la page de retour de la connexion, sinon l'aiguillage /auth/error. Avec une session
    // ouverte et le profil qui a le compte : la proposition de le rattacher ici (ETAT_transfert_compte.md).
    const alreadyLinked = (otherUserId?: string) => {
      const response = NextResponse.redirect(new URL(connectionErrorPath('FediverseAccountAlreadyLinked', cookiePayload.redirectTo), baseUrl))
      if (!userId || !otherUserId || otherUserId === userId) return response
      return withTransferOffer(response, {
        provider: 'mastodon',
        providerAccountId: profile.id,
        instance: socialInstance,
        keptUserId: userId,
        otherUserId,
        tokens: {
          access_token: accessToken,
          refresh_token: tokenResponse.refresh_token ?? null,
          scope: tokenResponse.scope ?? cookiePayload.scopes.join(' '),
          token_type: tokenResponse.token_type ?? null,
        },
        display: { name: profile.displayName || null, handle: profile.username || null, avatar: profile.avatar || null },
      })
    }

    offerOnRace = async () => {
      const owner =
        (await pgUserRepository.getUserByProviderId('mastodon', profile.id, socialInstance))?.id ??
        (await pgAccountRepository.getAccount('mastodon', profile.id, socialInstance))?.user_id
      return alreadyLinked(owner)
    }

    if (existingUser && userId && existingUser.id !== userId) {
      return alreadyLinked(existingUser.id)
    }

    // La ligne de jetons de CE compte : même id, même instance (160, 161). Le même id sur une autre
    // instance est un autre compte et ne bloque plus. Refus avant toute écriture.
    const tokenRow = await pgAccountRepository.getAccount('mastodon', profile.id, socialInstance)
    if (tokenRow && tokenRow.user_id !== (existingUser?.id ?? userId)) {
      return alreadyLinked(tokenRow.user_id)
    }

    if (existingUser) {
      userId = existingUser.id
      await pgUserRepository.updateUser(userId, {
        name: profile.displayName,
        image: profile.avatar,
      })
    } else if (userId) {
      await pgUserRepository.updateUser(userId, {
        name: profile.displayName,
        image: profile.avatar,
      })
    } else {
      const newUser = await pgUserRepository.createUser({
        name: profile.displayName,
        email: null,
        image: profile.avatar,
        has_onboarded: false,
        hqx_newsletter: false,
        oep_accepted: false,
        have_seen_newsletter: false,
        research_accepted: false,
        automatic_reconnect: false,
      })
      userId = newUser.id
      // F13 : ligne `feed` par défaut d'un nouveau membre (chemin hors adapter NextAuth). Jamais bloquant.
      await seedFeedConsentForNewMember(newUser)
    }

    await pgSocialAccountRepository.upsertSocialAccount({
      user_id: userId!,
      provider: 'mastodon',
      provider_account_id: profile.id,
      username: profile.username,
      instance: socialInstance,
      email: null,
      is_primary: true,
      last_seen_at: new Date(),
    })
    // Le nom et la photo du compte, pour l'identité de la personne (102). Jamais bloquant.
    await recordAccountProfile(userId!, 'mastodon', { id: profile.id, instance: socialInstance },
      { displayName: profile.displayName, avatar: profile.avatar, username: profile.username, fields: 'fields' in profile ? profile.fields : undefined })

    await pgAccountRepository.upsertAccount({
      user_id: userId!,
      type: 'oauth',
      provider: 'mastodon',
      provider_account_id: profile.id,
      instance: socialInstance,
      access_token: accessToken,
      refresh_token: tokenResponse.refresh_token ?? null,
      scope: tokenResponse.scope ?? cookiePayload.scopes.join(' '),
      token_type: tokenResponse.token_type ?? null,
    })

    // Parcours v3 : chemin RELATIF, préfixé par NextAuth de sa propre base (même correctif que le
    // callback Bluesky, 1bf4a5df : une URL absolue pouvait être refusée derrière le proxy et
    // renvoyer sur /reconnect). N'importe quel autre chemin garde le comportement d'avant.
    const redirectTo = isOnboardingCallbackPath(cookiePayload.redirectTo)
      ? cookiePayload.redirectTo
      : resolveRedirect(baseUrl, cookiePayload.redirectTo)

    // Signature serveur exigée par le provider `fediverse` d'auth.config.ts (correctif H1,
    // 702c5dd9) : elle prouve que ce signIn vient de ce callback, après un vrai échange OAuth.
    // Absente jusqu'ici (les routes Fediverse datent d'avant H1) : toute connexion échouait là.
    const credentialsSignature = signCredentialsPayload('fediverse', userId!)

    return await signIn('fediverse', {
      ...credentialsSignature,
      id: userId!,
      provider: 'fediverse',
      mastodon_id: profile.id,
      mastodon_username: profile.username,
      mastodon_image: profile.avatar,
      mastodon_instance: socialInstance,
      has_onboarded: false,
      hqx_newsletter: false,
      oep_accepted: false,
      research_accepted: false,
      have_seen_newsletter: false,
      automatic_reconnect: false,
      name: profile.displayName,
      email: null,
      redirectTo,
    })
  } catch (error) {
    const err = error instanceof Error ? error.message : String(error)
    const isNextRedirect = typeof error === 'object' && error !== null && 'digest' in error && String((error as any).digest).startsWith('NEXT_REDIRECT')

    if (isNextRedirect) {
      throw error
    }

    logger.logError('Auth', 'fediverse.callback', err)

    if (error instanceof AccountLinkedToAnotherUserError) {
      // Course avec une autre liaison du même id entre la vérification et l'écriture.
      if (offerOnRace) {
        try {
          return await offerOnRace()
        } catch {
          // La relecture a échoué : l'erreur seule, ci-dessous.
        }
      }
      return NextResponse.redirect(new URL(connectionErrorPath('FediverseAccountAlreadyLinked', cookiePayload.redirectTo), baseUrl))
    }
    if (error instanceof FediverseExchangeError) {
      return fail(502, 'ERR_FEDI_TOKEN_EXCHANGE_FAILED', 'Fediverse token exchange failed', { host: cookiePayload.host })
    }
    const failure = unexpectedApiError(error, 'Failed to complete Fediverse OAuth')
    return onboardingErrorResponse(failure, cookiePayload.redirectTo, request.nextUrl.origin)
  }
}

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
)

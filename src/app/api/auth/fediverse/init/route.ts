import crypto from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withPublicValidation } from '@/lib/validation/middleware'
import { pgFediverseInstanceRepository } from '@/lib/repositories/auth/pg-fediverse-instance-repository'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { assertSafeMastodonHost, MastodonHostError } from '@/lib/validation/mastodon-host'
import { appWebsite } from '@/lib/auth/app-origin'
import { readResponseJson, readResponseTextPrefix } from '@/lib/security/boundedResponse'

export const runtime = 'nodejs'

const BodySchema = z.object({
  handle: z.string().min(1).max(255),
  redirect: z.boolean().optional(),
  redirectTo: z.string().max(512).optional(),
})
// Pas de `userId` : la route est publique, le compte n'est jamais rattaché à un utilisateur désigné
// par le client. Le callback lie à la session ouverte, et à elle seule. Un `userId` encore envoyé
// (vieux front) est retiré par zod sans erreur. Pas de `.passthrough()` : un champ en plus, de
// taille quelconque, passerait au filtre anti-injection de la validation.

function base64url(input: Buffer): string {
  return input.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function generatePkce(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64url(crypto.randomBytes(64))
  const hash = crypto.createHash('sha256').update(codeVerifier).digest()
  return {
    codeVerifier,
    codeChallenge: base64url(hash),
  }
}

/**
 * Distingue « l'instance n'a pas répondu » de « quelque chose a cassé chez nous ».
 * Sans ça les deux sortaient en 500 et le front ne pouvait rien dire d'utile.
 */
class FediverseUnreachableError extends Error {
  constructor(public readonly host: string, message: string) {
    super(message)
    this.name = 'FediverseUnreachableError'
  }
}

function normalizeHost(raw: string): string {
  const trimmed = raw.trim()
  const candidate = trimmed.startsWith('@') ? trimmed.split('@').filter(Boolean).pop() ?? '' : trimmed
  const withoutProtocol = candidate.replace(/^https?:\/\//i, '')
  return withoutProtocol.replace(/\/.*$/, '').toLowerCase()
}

function getDefaultScopes(instanceType: 'mastodon' | 'misskey' | 'pixelfed'): string[] {
  return instanceType === 'misskey' ? ['read:account'] : ['read']
}

/**
 * Le premier appel à l'instance sert aussi de test de présence : pas de réponse ou 5xx →
 * FediverseUnreachableError. Sans ça, une instance DÉJÀ connue (aucune application à créer, donc
 * aucun autre appel) en panne envoyait le navigateur sur sa page d'autorisation morte.
 */
async function detectInstanceType(host: string): Promise<'mastodon' | 'misskey' | 'pixelfed'> {
  let nodeInfoResp: Response
  try {
    nodeInfoResp = await fetch(`https://${host}/.well-known/nodeinfo`, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    })
  } catch (networkError) {
    const cause = networkError instanceof Error ? networkError.message : String(networkError)
    throw new FediverseUnreachableError(host, `Instance did not respond: ${cause}`)
  }
  if (nodeInfoResp.status >= 500) {
    throw new FediverseUnreachableError(host, `Instance answered ${nodeInfoResp.status}`)
  }

  try {
    if (!nodeInfoResp.ok) {
      return 'mastodon'
    }

    const nodeInfoData = await readResponseJson<any>(nodeInfoResp).catch(() => null)
    const href = Array.isArray(nodeInfoData?.links)
      ? nodeInfoData.links.find((link: any) => typeof link?.href === 'string')?.href
      : null

    if (!href) {
      return 'mastodon'
    }

    // Le lien vient de la réponse de l'instance : seulement en https, sur ce même hôte.
    const softwareUrl = new URL(href)
    if (softwareUrl.protocol !== 'https:' || softwareUrl.port !== '' || softwareUrl.hostname.toLowerCase() !== host) {
      return 'mastodon'
    }

    const softwareResp = await fetch(softwareUrl.toString(), {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    })

    if (!softwareResp.ok) {
      return 'mastodon'
    }

    const softwareData = await readResponseJson<any>(softwareResp).catch(() => null)
    const softwareName = String(softwareData?.software?.name ?? '').toLowerCase()

    if (softwareName.includes('misskey')) {
      return 'misskey'
    }

    if (softwareName.includes('pixelfed')) {
      return 'pixelfed'
    }

    return 'mastodon'
  } catch {
    return 'mastodon'
  }
}

/**
 * Enregistre notre application sur l'instance, pour l'adresse de retour d'aujourd'hui. `website` :
 * l'origine de `NEXTAUTH_URL` (sinon de la requête), plus jamais écrite en dur.
 */
async function createOAuthApp(host: string, instanceType: 'mastodon' | 'misskey' | 'pixelfed', redirectUri: string, website: string | undefined) {
  const isMisskey = instanceType === 'misskey'
  const endpoint = isMisskey ? `https://${host}/api/app/create` : `https://${host}/api/v1/apps`
  const scopes = getDefaultScopes(instanceType)

  const payload = isMisskey
    ? {
        name: 'GPS.social',
        description: 'GPS.social',
        permission: scopes,
        callbackUrl: redirectUri,
      }
    : {
        client_name: 'GPS.social',
        redirect_uris: redirectUri,
        scopes: scopes.join(' '),
        ...(website ? { website } : {}),
      }

  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    })
  } catch (networkError) {
    const cause = networkError instanceof Error ? networkError.message : String(networkError)
    throw new FediverseUnreachableError(host, `Instance did not respond: ${cause}`)
  }

  if (!response.ok) {
    const text = await readResponseTextPrefix(response).catch(() => 'Unknown error')
    throw new FediverseUnreachableError(host, `OAuth app creation failed (${response.status}): ${text}`)
  }

  const json = await readResponseJson<any>(response).catch(() => {
    throw new FediverseUnreachableError(host, 'OAuth app creation: unreadable response')
  })

  const clientId = json.client_id ?? json.id
  const clientSecret = json.client_secret ?? json.secret ?? null

  if (!clientId) {
    throw new Error('Missing client_id from Fediverse instance')
  }

  return {
    host,
    instance_type: instanceType,
    client_id: String(clientId),
    client_secret: clientSecret ? String(clientSecret) : null,
    authorization_endpoint: isMisskey ? `https://${host}/oauth/authorize` : `https://${host}/oauth/authorize`,
    token_endpoint: isMisskey ? `https://${host}/api/auth/session/userkey` : `https://${host}/oauth/token`,
    userinfo_endpoint: isMisskey ? `https://${host}/api/i` : `https://${host}/api/v1/accounts/verify_credentials`,
    scopes,
    redirect_uri: redirectUri,
  }
}

export const POST = withPublicValidation(
  BodySchema,
  async (request: NextRequest, data: z.infer<typeof BodySchema>) => {
    // Instance déjà enregistrée : si elle ne répond pas, l'adresse est bonne, c'est une panne.
    let known = false
    try {
      const typedHost = normalizeHost(data.handle)
      if (!typedHost || !typedHost.includes('.')) {
        return apiError(400, 'ERR_FEDI_HANDLE_INVALID', 'Invalid handle or instance')
      }
      const existing = await pgFediverseInstanceRepository.getInstance(typedHost)
      known = Boolean(existing)

      // Garde SSRF avant tout appel à l'instance : nom d'hôte nu (sans port), qui ne résout vers
      // aucune adresse interne. Un nom qui ne résout pas est une instance injoignable (502), pas
      // une saisie invalide.
      let host: string
      try {
        host = await assertSafeMastodonHost(typedHost)
      } catch (hostError) {
        if (hostError instanceof MastodonHostError) {
          if (hostError.message.includes('could not be resolved')) {
            throw new FediverseUnreachableError(typedHost, hostError.message)
          }
          return apiError(400, 'ERR_FEDI_HANDLE_INVALID', 'Invalid handle or instance')
        }
        throw hostError
      }

      const callbackBase = process.env.NEXTAUTH_URL || request.nextUrl.origin
      const redirectUri = `${callbackBase}/api/auth/fediverse/callback`
      const instanceType = await detectInstanceType(host)
      // Une application n'accepte que l'adresse de retour de son enregistrement : quand le domaine
      // de l'app change (ou pour une application d'avant 158, adresse inconnue), on en enregistre une
      // nouvelle et elle remplace l'ancienne. Sans la colonne (158 pas appliquée), rien n'est comparé.
      const redirectChanged = existing != null && 'redirect_uri' in existing && existing.redirect_uri !== redirectUri
      const website = appWebsite(callbackBase)
      const instance = !existing
        ? await pgFediverseInstanceRepository.registerInstance(await createOAuthApp(host, instanceType, redirectUri, website))
        : redirectChanged
          ? await pgFediverseInstanceRepository.replaceApp(host, existing.client_id, await createOAuthApp(host, instanceType, redirectUri, website))
          : existing

      const { codeVerifier, codeChallenge } = generatePkce()
      const state = crypto.randomUUID()
      const scopes = getDefaultScopes(instance.instance_type as 'mastodon' | 'misskey' | 'pixelfed')

      const authParams = new URLSearchParams({
        client_id: instance.client_id,
        response_type: 'code',
        redirect_uri: redirectUri,
        scope: instance.instance_type === 'misskey' ? scopes.join(' ') : scopes.join(' '),
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state,
      })

      const authorizationEndpoint = instance.authorization_endpoint || `https://${host}/oauth/authorize`
      const authorizationUrl = `${authorizationEndpoint}?${authParams.toString()}`

      const response = data.redirect
        ? NextResponse.redirect(authorizationUrl)
        : NextResponse.json({ authorizationUrl, host, type: instance.instance_type, scopes })

      response.cookies.set('fediverse_oauth', JSON.stringify({
        host,
        state,
        codeVerifier,
        redirectTo: data.redirectTo ?? null,
        scopes,
      }), {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 15,
      })

      return response
    } catch (error) {
      const err = error instanceof Error ? error.message : String(error)
      logger.logError('Auth', 'fediverse.init', err)

      // L'instance est en cause, pas nous : le front doit pouvoir proposer d'en changer.
      if (error instanceof FediverseUnreachableError) {
        return apiError(502, 'ERR_FEDI_UNREACHABLE', 'Fediverse instance unreachable', { host: error.host, known })
      }

      return internalErrorResponse(error, 'Failed to initiate Fediverse OAuth')
    }
  },
  {
    applySecurityChecks: true,
    customRateLimit: { identifier: 'ip', windowMs: 60_000, maxRequests: 60 },
  }
)

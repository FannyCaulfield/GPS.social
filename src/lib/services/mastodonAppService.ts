import logger from '@/lib/log_utils'
import { pgMastodonInstanceRepository } from '@/lib/repositories/auth/pg-mastodon-instance-repository'
import { assertSafeMastodonHost, MastodonHostError } from '@/lib/validation/mastodon-host'
import { MASTODON_APP_SCOPES, MASTODON_LEGACY_SCOPES, mastodonScopesCover } from '@/lib/v3/mastodonScopes'
import { appWebsite } from '@/lib/auth/app-origin'
import { readResponseJson, readResponseTextPrefix } from '@/lib/security/boundedResponse';

/**
 * Notre application OAuth sur une instance Mastodon : une par instance, gardée dans
 * `instances.mastodon_instances` avec les droits de son enregistrement (migration 058).
 * Sortie de `src/app/auth.ts` le 06/10/2026 (F10) pour pouvoir être testée sans NextAuth.
 */

/** `scopes` : ce que l'autorisation peut demander avec cette application. */
export type MastodonAppCreds = { instance: string; client_id: string; client_secret: string; scopes: string }

// Error codes for Mastodon app creation
export type MastodonErrorCode =
  | 'INSTANCE_UNREACHABLE'
  | 'INSTANCE_INVALID'
  | 'OAUTH_CREATION_FAILED'
  | 'UNKNOWN_ERROR'

export class MastodonAppError extends Error {
  code: MastodonErrorCode
  instance: string

  constructor(code: MastodonErrorCode, instance: string, message: string) {
    super(message)
    this.name = 'MastodonAppError'
    this.code = code
    this.instance = instance
  }
}

/**
 * L'adresse de retour de NextAuth pour Mastodon, celle du domaine d'aujourd'hui (`NEXTAUTH_URL`).
 * Une application Mastodon n'accepte que l'adresse de son enregistrement.
 */
export function mastodonRedirectUri(): string {
  return `${process.env.NEXTAUTH_URL}/api/auth/callback/mastodon`
}

/**
 * Enregistre une application sur l'instance. Les droits et l'adresse de retour sont fixés ici, pour
 * toute sa vie. `website` : l'origine de `NEXTAUTH_URL` (le domaine n'est plus écrit en dur).
 */
async function registerMastodonApp(lcInstance: string, scopes: string, redirectUri: string): Promise<{ client_id: string; client_secret: string }> {
  const url = `https://${lcInstance}/api/v1/apps`;
  const website = appWebsite();
  const formData = {
    "client_name": "GPS.social",
    "redirect_uris": redirectUri,
    // https://docs.joinmastodon.org/api/oauth-scopes/#granular
    "scopes": scopes,
    ...(website ? { "website": website } : {}),
  };

  logger.logInfo('Auth', 'createMastodonApp', `Création d'une app OAuth pour ${lcInstance}`, undefined, {
    instance: lcInstance,
    redirectUri: formData.redirect_uris,
    scopes,
  });

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      body: JSON.stringify(formData),
      headers: {"Content-Type": "application/json"},
      // Une redirection n'est pas suivie : elle échoue comme une instance injoignable.
      redirect: 'error',
      signal: AbortSignal.timeout(10000) // 10s timeout
    });
  } catch (fetchError) {
    const errorMessage = fetchError instanceof Error ? fetchError.message : 'Unknown fetch error';
    logger.logError('Auth', 'createMastodonApp',
      `Instance ${lcInstance} injoignable: ${errorMessage}`,
      undefined,
      { instance: lcInstance, error: errorMessage }
    );
    throw new MastodonAppError(
      'INSTANCE_UNREACHABLE',
      lcInstance,
      `L'instance ${lcInstance} est injoignable. Vérifiez l'URL.`
    );
  }

  if (!response.ok) {
    const errorText = await readResponseTextPrefix(response).catch(() => 'Unknown error');
    logger.logError('Auth', 'createMastodonApp',
      `Erreur lors de la création de l'app OAuth Mastodon (${response.status})`,
      undefined,
      {
        instance: lcInstance,
        status: response.status,
        statusText: response.statusText,
        errorText
      }
    );

    // 404 = instance doesn't exist or doesn't support Mastodon API
    if (response.status === 404) {
      throw new MastodonAppError(
        'INSTANCE_INVALID',
        lcInstance,
        `L'instance ${lcInstance} n'existe pas ou n'est pas une instance Mastodon valide.`
      );
    }

    throw new MastodonAppError(
      'OAUTH_CREATION_FAILED',
      lcInstance,
      `Erreur lors de la création de l'app OAuth (${response.status}): ${errorText}`
    );
  }

  const json = await readResponseJson<any>(response).catch(() => null);
  if (typeof json?.client_id !== 'string' || typeof json?.client_secret !== 'string') {
    throw new MastodonAppError('OAUTH_CREATION_FAILED', lcInstance, `L'instance ${lcInstance} n'a pas rendu d'identifiants d'application.`);
  }

  logger.logInfo('Auth', 'createMastodonApp', `App OAuth créée avec succès pour ${lcInstance}`, undefined, {
    instance: lcInstance,
    clientId: json.client_id
  });

  return { client_id: json.client_id, client_secret: json.client_secret };
}

/**
 * L'application à utiliser pour connecter quelqu'un à cette instance, et les droits à demander.
 *
 * - instance inconnue : application enregistrée avec les droits voulus et l'adresse de retour
 *   d'aujourd'hui, ligne créée ;
 * - droits suffisants et même adresse de retour : rien à faire ;
 * - adresse de retour différente, ou inconnue (application d'avant 158) — le domaine de l'app a
 *   changé : NOUVELLE application, ligne remplacée. L'ancienne refuserait le retour sur le nouveau
 *   domaine : si l'enregistrement ou l'écriture échoue, l'erreur remonte (pas de repli possible).
 *   Les jetons déjà émis par l'ancienne restent valables : rien ne s'en sert après la connexion
 *   (ni révocation, ni actions du feed, ni le worker : relevé du 20/11/2026) ;
 * - droits insuffisants (application d'avant F10, sans `write:favourites`) : NOUVELLE application,
 *   ligne remplacée. Les jetons émis par l'ancienne restent valables, sans le nouveau droit — c'est
 *   le comportement attendu de Mastodon, à prouver sur une vraie instance (NOTE_feeds_F10).
 *   Si l'enregistrement ou l'écriture échoue, on garde l'ancienne application et ses droits : la
 *   personne se connecte quand même, sans pouvoir liker.
 *
 * Sans la colonne `redirect_uri` (158 pas appliquée), l'adresse n'est pas comparée : on ne pourrait
 * pas la garder, et chaque connexion enregistrerait une application de plus.
 */
export async function createMastodonApp(instance: string): Promise<MastodonAppCreds> {
  logger.logInfo('Auth', 'createMastodonApp', `Vérification de l'instance ${instance}`, undefined, { instance });

  // SSRF protection: validate the bare hostname and reject hosts resolving to
  // private/loopback/link-local/reserved IP ranges before any fetch (M1).
  let lcInstance: string
  try {
    lcInstance = await assertSafeMastodonHost(instance)
  } catch (hostError) {
    if (hostError instanceof MastodonHostError) {
      throw new MastodonAppError('INSTANCE_INVALID', String(instance), hostError.message)
    }
    throw hostError
  }

  const redirectUri = mastodonRedirectUri()
  const existing = await pgMastodonInstanceRepository.getInstance(lcInstance)

  if (!existing) {
    logger.logInfo('Auth', 'createMastodonApp', `Nouvelle instance Mastodon détectée: ${lcInstance}`, undefined, {
      instance: lcInstance
    });

    const app = await registerMastodonApp(lcInstance, MASTODON_APP_SCOPES, redirectUri)

    // Save to database (non-blocking, errors logged but not thrown)
    try {
      await pgMastodonInstanceRepository.createInstance({
        instance: lcInstance,
        client_id: app.client_id,
        client_secret: app.client_secret,
        scopes: MASTODON_APP_SCOPES,
        redirect_uri: redirectUri,
      })
      logger.logInfo('Auth', 'createMastodonApp',
        `Instance ${lcInstance} enregistrée avec succès`,
        undefined,
        { instance: lcInstance }
      );
    } catch (dbError: unknown) {
      const errorMessage = dbError instanceof Error ? dbError.message : 'Unknown error';
      logger.logError('Auth', 'createMastodonApp',
        `Erreur lors de l'enregistrement des informations d'OAuth`,
        undefined,
        { instance: lcInstance, error: errorMessage }
      );
    }

    return { instance: lcInstance, ...app, scopes: MASTODON_APP_SCOPES }
  }

  const current: MastodonAppCreds = {
    instance: existing.instance,
    client_id: existing.client_id,
    client_secret: existing.client_secret,
    // Colonne absente = migration 058 pas appliquée : l'application est celle d'avant F10.
    scopes: existing.scopes ?? MASTODON_LEGACY_SCOPES,
  }

  // Sans 058, une nouvelle application ne pourrait pas être gardée : chaque connexion en
  // enregistrerait une de plus sur l'instance. On ne tente rien.
  if (existing.scopes == null) {
    logger.logDebug('Auth', 'createMastodonApp', `Instance ${lcInstance} déjà enregistrée`, undefined, {
      instance: lcInstance
    });
    return current
  }

  const hasRedirectColumn = 'redirect_uri' in existing
  const redirectChanged = hasRedirectColumn && existing.redirect_uri !== redirectUri
  const scopesCovered = mastodonScopesCover(existing.scopes, MASTODON_APP_SCOPES)

  if (scopesCovered && !redirectChanged) {
    logger.logDebug('Auth', 'createMastodonApp', `Instance ${lcInstance} déjà enregistrée`, undefined, {
      instance: lcInstance
    });
    return current
  }

  logger.logInfo('Auth', 'createMastodonApp',
    redirectChanged
      ? `Adresse de retour changée sur ${lcInstance} : nouvelle application`
      : `Droits insuffisants sur ${lcInstance} : nouvelle application`,
    undefined,
    {
      instance: lcInstance,
      registered: existing.scopes,
      wanted: MASTODON_APP_SCOPES,
      registeredRedirectUri: hasRedirectColumn ? existing.redirect_uri : undefined,
      wantedRedirectUri: redirectUri,
      previousClientId: existing.client_id,
    }
  );

  try {
    const app = await registerMastodonApp(lcInstance, MASTODON_APP_SCOPES, redirectUri)
    const row = await pgMastodonInstanceRepository.replaceApp(lcInstance, existing.client_id, {
      client_id: app.client_id,
      client_secret: app.client_secret,
      scopes: MASTODON_APP_SCOPES,
      ...(hasRedirectColumn ? { redirect_uri: redirectUri } : {}),
    })
    // La ligne gardée en base (la nôtre, ou celle d'une connexion simultanée) : c'est elle que
    // relit le retour de la connexion.
    return {
      instance: row.instance,
      client_id: row.client_id,
      client_secret: row.client_secret,
      scopes: row.scopes ?? MASTODON_APP_SCOPES,
    }
  } catch (error) {
    if (redirectChanged) {
      logger.logError('Auth', 'createMastodonApp',
        `Nouvelle application impossible sur ${lcInstance} : l'ancienne refuserait l'adresse de retour`,
        undefined,
        { instance: lcInstance, error: error instanceof Error ? error.message : String(error) }
      );
      throw error
    }
    logger.logWarning('Auth', 'createMastodonApp',
      `Nouvelle application impossible sur ${lcInstance} : connexion avec l'ancienne, sans le droit de liker`,
      undefined,
      { instance: lcInstance, error: error instanceof Error ? error.message : String(error) }
    );
    return current
  }
}

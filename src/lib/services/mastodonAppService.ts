import logger from '@/lib/log_utils'
import { pgMastodonInstanceRepository } from '@/lib/repositories/auth/pg-mastodon-instance-repository'
import { assertSafeMastodonHost, MastodonHostError } from '@/lib/validation/mastodon-host'
import { MASTODON_APP_SCOPES, MASTODON_LEGACY_SCOPES, mastodonScopesCover } from '@/lib/v3/mastodonScopes'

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

/** Enregistre une application sur l'instance. Les droits sont fixés ici, pour toute sa vie. */
async function registerMastodonApp(lcInstance: string, scopes: string): Promise<{ client_id: string; client_secret: string }> {
  const url = `https://${lcInstance}/api/v1/apps`;
  const formData = {
    "client_name": "OpenPortability",
    "redirect_uris": `${process.env.NEXTAUTH_URL}/api/auth/callback/mastodon`,
    // https://docs.joinmastodon.org/api/oauth-scopes/#granular
    "scopes": scopes,
    "website": "https://openportability.org/"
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
    const errorText = await response.text().catch(() => 'Unknown error');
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

  const json = await response.json();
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
 * - instance inconnue : application enregistrée avec les droits voulus, ligne créée ;
 * - droits enregistrés suffisants : rien à faire ;
 * - droits insuffisants (application d'avant F10, sans `write:favourites`) : NOUVELLE application,
 *   ligne remplacée. Les jetons émis par l'ancienne restent valables, sans le nouveau droit — c'est
 *   le comportement attendu de Mastodon, à prouver sur une vraie instance (NOTE_feeds_F10).
 *   Si l'enregistrement ou l'écriture échoue, on garde l'ancienne application et ses droits : la
 *   personne se connecte quand même, sans pouvoir liker.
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

  const existing = await pgMastodonInstanceRepository.getInstance(lcInstance)

  if (!existing) {
    logger.logInfo('Auth', 'createMastodonApp', `Nouvelle instance Mastodon détectée: ${lcInstance}`, undefined, {
      instance: lcInstance
    });

    const app = await registerMastodonApp(lcInstance, MASTODON_APP_SCOPES)

    // Save to database (non-blocking, errors logged but not thrown)
    try {
      await pgMastodonInstanceRepository.createInstance({
        instance: lcInstance,
        client_id: app.client_id,
        client_secret: app.client_secret,
        scopes: MASTODON_APP_SCOPES,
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
  if (existing.scopes == null || mastodonScopesCover(existing.scopes, MASTODON_APP_SCOPES)) {
    logger.logDebug('Auth', 'createMastodonApp', `Instance ${lcInstance} déjà enregistrée`, undefined, {
      instance: lcInstance
    });
    return current
  }

  logger.logInfo('Auth', 'createMastodonApp', `Droits insuffisants sur ${lcInstance} : nouvelle application`, undefined, {
    instance: lcInstance,
    registered: existing.scopes,
    wanted: MASTODON_APP_SCOPES,
  });

  try {
    const app = await registerMastodonApp(lcInstance, MASTODON_APP_SCOPES)
    await pgMastodonInstanceRepository.updateInstance(lcInstance, {
      client_id: app.client_id,
      client_secret: app.client_secret,
      scopes: MASTODON_APP_SCOPES,
    })
    return { instance: lcInstance, ...app, scopes: MASTODON_APP_SCOPES }
  } catch (error) {
    logger.logWarning('Auth', 'createMastodonApp',
      `Nouvelle application impossible sur ${lcInstance} : connexion avec l'ancienne, sans le droit de liker`,
      undefined,
      { instance: lcInstance, error: error instanceof Error ? error.message : String(error) }
    );
    return current
  }
}

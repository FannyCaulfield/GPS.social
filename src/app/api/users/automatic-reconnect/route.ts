import { NextResponse } from 'next/server';
import logger from '@/lib/log_utils';
import { z } from 'zod';
import { withValidation } from '@/lib/validation/middleware';
import { isIP } from 'net';
import { pgUserRepository } from '@/lib/repositories/auth/pg-user-repository';
import { pgConsentRepository } from '@/lib/repositories/consent/pg-consent-repository';
import { apiError, internalErrorResponse } from '@/lib/api-errors';
import { hasPendingTransferChoices } from '@/lib/services/accountTransferPending';
import { followJobService, followJobsEnabled } from '@/lib/services/followJobService';
import type { FollowJobView } from '@/lib/types/followJob';

// Schéma vide pour les requêtes GET sans body
const EmptySchema = z.object({}).strict();

// Schéma pour la validation des requêtes POST
const AutomaticReconnectSchema = z.object({
  automatic_reconnect: z.boolean(),
  // 178 : l'écran « reprendre vos choix » d'un rattachement de compte ; absent = les Réglages.
  origin: z.enum(['transfer']).optional(),
}).strict();

// Handler pour récupérer le paramètre automatic_reconnect
async function getAutomaticReconnectHandler(
  request: Request,
  data: z.infer<typeof EmptySchema>,
  session: any
) {
  try {
    const userId = session.user.id;

    const user = await pgUserRepository.getUser(userId);

    return NextResponse.json({ automatic_reconnect: !!user?.automatic_reconnect });

  } catch (error) {
    const userId = session?.user?.id || 'unknown';
    const err = error instanceof Error ? error : new Error(String(error))

    logger.logError('API', 'GET /api/users/automatic-reconnect', err, userId, {
      context: 'Getting automatic reconnect setting'
    });

    return internalErrorResponse(error, 'Internal Server Error');
  }
}

/**
 * L'adresse gardée avec la ligne d'historique : `x-real-ip`, posée par le nginx devant l'app
 * (le navigateur ne peut pas l'écrire, contrairement au début de `x-forwarded-for`, V3-18).
 * Absente ou mal formée : null (la colonne est de type `inet`).
 */
function consentIp(request: Request): string | null {
  const value = request.headers.get('x-real-ip')?.trim() ?? '';
  return isIP(value) ? value : null;
}

// Handler pour mettre à jour le paramètre automatic_reconnect. Chaque changement de valeur
// s'écrit aussi dans l'historique des consentements (consent.newsletter_consents, type
// `automatic_reconnect`), dans la même transaction. C'est le seul
// écrivain : Réglages v3, onboarding, ancien front (/reconnect, /settings, modale newsletter)
// passent tous par cette route.
async function automaticReconnectHandler(
  request: Request,
  data: z.infer<typeof AutomaticReconnectSchema>,
  session: any
) {
  try {
    const userId = session.user.id;
    const { automatic_reconnect, origin } = data;

    // Origine `transfer` : seulement quand ces choix attendent côté serveur (comme /api/newsletter/request).
    if (origin === 'transfer' && !(await hasPendingTransferChoices(userId))) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'No pending transfer choices');
    }

    const { changed } = await pgConsentRepository.setAutomaticReconnect(userId, automatic_reconnect, {
      ip_address: consentIp(request),
      user_agent: request.headers.get('user-agent')?.slice(0, 1000) || null,
    }, origin ?? 'settings');

    logger.logInfo('API', 'POST /api/users/automatic-reconnect', 'Automatic reconnect setting updated', userId, {
      automatic_reconnect,
      changed,
    });

    // Passer à true suit tout À suivre (décision du 23/09) : le même job de follow que l'écran
    // Relations, cibles résolues par le worker. Le réglage est enregistré quoi qu'il arrive ; un
    // job qui ne part pas est journalisé, pas renvoyé en erreur. Rien tant que la file n'est pas
    // ouverte (FOLLOW_JOBS_ENABLED) : le worker prospectif reste alors seul à l'œuvre.
    let followJob: FollowJobView | null = null;
    if (automatic_reconnect && followJobsEnabled()) {
      try {
        followJob = await followJobService.start(userId, null, null, 'automatic_reconnect');
      } catch (followError) {
        logger.logWarning('API', 'POST /api/users/automatic-reconnect', 'Follow job not started', userId, {
          error: followError instanceof Error ? followError.message : String(followError),
        });
      }
    }
    // Passer à false arrête le job de la reconnexion automatique (054, décidé le 30/09) ; un suivi
    // lancé depuis Relations continue. Le réglage est enregistré quoi qu'il arrive : un arrêt qui
    // échoue (054 absente…) est journalisé, pas renvoyé en erreur. `followJob` = le job arrêté.
    if (!automatic_reconnect) {
      try {
        followJob = await followJobService.cancelAutomaticReconnect(userId);
      } catch (cancelError) {
        logger.logWarning('API', 'POST /api/users/automatic-reconnect', 'Follow job not cancelled', userId, {
          error: cancelError instanceof Error ? cancelError.message : String(cancelError),
        });
      }
    }

    return NextResponse.json({ success: true, automatic_reconnect, followJob });

  } catch (error) {
    const userId = session?.user?.id || 'unknown';
    const err = error instanceof Error ? error : new Error(String(error))
    
    logger.logError('API', 'POST /api/users/automatic-reconnect', err, userId, {
      context: 'Processing automatic reconnect request'
    });
    
    return internalErrorResponse(error, 'Internal Server Error');
  }
}

// Export du handler GET avec middleware de validation
export const GET = withValidation(
  EmptySchema,
  getAutomaticReconnectHandler,
  {
    requireAuth: true,
    applySecurityChecks: false,
    validateQueryParams: true
  }
);

// Export du handler avec middleware de validation
export const POST = withValidation(
  AutomaticReconnectSchema,
  automaticReconnectHandler,
  {
    requireAuth: true,
    applySecurityChecks: true,
    validateQueryParams: true
  }
);
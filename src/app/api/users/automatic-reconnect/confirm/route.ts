import { NextResponse } from 'next/server';
import { isIP } from 'net';
import { z } from 'zod';
import logger from '@/lib/log_utils';
import { withValidation } from '@/lib/validation/middleware';
import { pgConsentRepository } from '@/lib/repositories/consent/pg-consent-repository';
import { apiError, internalErrorResponse } from '@/lib/api-errors';

const EmptySchema = z.object({}).strict();

/**
 * POST /api/users/automatic-reconnect/confirm — « Oui, continuer » de la question « on continue ? » de
 * Relations (Fanny, 18/12) : une nouvelle ligne d'historique `automatic_reconnect` à true, datée de maintenant
 * (origine `settings`), qui rend la question plus due (`automaticFollowConfirmDue`). Le réglage ne change pas :
 * éteint entre-temps (un autre onglet, les Réglages), rien n'est écrit et la réponse le dit.
 * « Non, arrêter » passe par POST /api/users/automatic-reconnect `{ automatic_reconnect: false }`.
 * Le rattrapage part ensuite du navigateur (`POST /api/follow-jobs { automatic: 'catchup' }`).
 *
 * 200 { confirmed: true } · 200 { confirmed: false } (réglage éteint) · 401 · 429 · 500
 */
const ROUTE = 'POST /api/users/automatic-reconnect/confirm';

/** Même adresse que la route du réglage : `x-real-ip`, posée par le nginx devant l'app ; sinon null (`inet`). */
function consentIp(request: Request): string | null {
  const value = request.headers.get('x-real-ip')?.trim() ?? '';
  return isIP(value) ? value : null;
}

async function confirmHandler(request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  try {
    const userId = session?.user?.id;
    if (!userId) return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated');

    const { confirmed } = await pgConsentRepository.confirmAutomaticReconnect(userId, {
      ip_address: consentIp(request),
      user_agent: request.headers.get('user-agent')?.slice(0, 1000) || null,
    });
    logger.logInfo('API', ROUTE, 'Automatic reconnect confirmation', userId, { confirmed });
    return NextResponse.json({ confirmed });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Confirming automatic reconnect' });
    return internalErrorResponse(error, 'Internal Server Error');
  }
}

export const POST = withValidation(EmptySchema, confirmHandler, {
  requireAuth: true,
  applySecurityChecks: true,
  validateQueryParams: true,
  queryParamsSchema: z.object({}).strict(),
});

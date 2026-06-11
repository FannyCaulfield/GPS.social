import { NextResponse } from 'next/server';
import logger from '@/lib/log_utils';
import { z } from 'zod';
import { withValidation } from '@/lib/validation/middleware';
import { pgUserRepository } from '@/lib/repositories/auth/pg-user-repository';

// Schéma vide pour les requêtes GET sans body
const EmptySchema = z.object({}).strict();

// Schéma pour la validation des requêtes POST
const AutomaticReconnectSchema = z.object({
  automatic_reconnect: z.boolean()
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

    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

// Handler pour mettre à jour le paramètre automatic_reconnect
async function automaticReconnectHandler(
  request: Request,
  data: z.infer<typeof AutomaticReconnectSchema>,
  session: any
) {
  try {
    const userId = session.user.id;
    const { automatic_reconnect } = data;

    await pgUserRepository.updateUser(userId, { automatic_reconnect });

    logger.logInfo('API', 'POST /api/users/automatic-reconnect', 'Automatic reconnect setting updated', userId, {
      automatic_reconnect
    });
    
    return NextResponse.json({ success: true, automatic_reconnect });

  } catch (error) {
    const userId = session?.user?.id || 'unknown';
    const err = error instanceof Error ? error : new Error(String(error))
    
    logger.logError('API', 'POST /api/users/automatic-reconnect', err, userId, {
      context: 'Processing automatic reconnect request'
    });
    
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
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
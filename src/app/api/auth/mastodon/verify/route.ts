import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/log_utils';
import { pgMastodonInstanceRepository } from '@/lib/repositories/auth/pg-mastodon-instance-repository';
import { assertSafeMastodonHost, MastodonHostError } from '@/lib/validation/mastodon-host';
import { checkRateLimit, rateLimitResponse, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit';

function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

/**
 * API to verify a Mastodon instance before initiating OAuth flow
 * This allows the client to show an error message instead of redirecting to a broken OAuth flow
 */
export async function POST(request: NextRequest) {
  try {
    // Rate limit by IP: this route triggers a server-side fetch to a user-supplied
    // host, so it must not be usable as an unmetered scanning proxy (M1).
    const endpoint = '/api/auth/mastodon';
    const rateLimitResult = checkRateLimit(endpoint, getClientIp(request));
    if (!rateLimitResult.allowed) {
      return rateLimitResponse(rateLimitResult, RATE_LIMIT_CONFIGS[endpoint]);
    }

    const { instance } = await request.json();
    
    if (!instance || typeof instance !== 'string') {
      return NextResponse.json(
        { valid: false, error: 'INVALID_INPUT', message: 'Instance name is required' },
        { status: 400 }
      );
    }

    // SSRF protection: validate the bare hostname and reject hosts that resolve to
    // private/loopback/link-local/reserved IP ranges before issuing any fetch (M1).
    let lcInstance: string;
    try {
      lcInstance = await assertSafeMastodonHost(instance);
    } catch (hostError) {
      if (hostError instanceof MastodonHostError) {
        logger.logWarning('Auth', 'verifyMastodonInstance', `Rejected unsafe instance host: ${hostError.message}`, undefined, { instance });
        return NextResponse.json(
          { valid: false, error: 'INSTANCE_INVALID', message: `L'instance fournie n'est pas valide.` },
          { status: 400 }
        );
      }
      throw hostError;
    }
    
    logger.logInfo('Auth', 'verifyMastodonInstance', `Vérification de l'instance ${lcInstance}`, undefined, { instance: lcInstance });
    
    // Check if instance is already registered (known to work)
    const existing = await pgMastodonInstanceRepository.getInstance(lcInstance);
    if (existing) {
      logger.logInfo('Auth', 'verifyMastodonInstance', `Instance ${lcInstance} déjà enregistrée`, undefined, { instance: lcInstance });
      return NextResponse.json({ valid: true, cached: true });
    }
    
    // Try to reach the instance's API
    const url = `https://${lcInstance}/api/v1/instance`;
    
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(10000) // 10s timeout
      });
      
      if (!response.ok) {
        logger.logError('Auth', 'verifyMastodonInstance', 
          `Instance ${lcInstance} a retourné une erreur: ${response.status}`,
          undefined, 
          { instance: lcInstance, status: response.status }
        );
        
        if (response.status === 404) {
          return NextResponse.json({
            valid: false,
            error: 'INSTANCE_INVALID',
            message: `L'instance ${lcInstance} n'existe pas ou n'est pas un serveur Mastodon valide.`
          });
        }
        
        return NextResponse.json({
          valid: false,
          error: 'INSTANCE_ERROR',
          message: `L'instance ${lcInstance} a retourné une erreur (${response.status}).`
        });
      }
      
      // Instance is reachable and valid
      logger.logInfo('Auth', 'verifyMastodonInstance', `Instance ${lcInstance} est valide`, undefined, { instance: lcInstance });
      return NextResponse.json({ valid: true, cached: false });
      
    } catch (fetchError) {
      const errorMessage = fetchError instanceof Error ? fetchError.message : 'Unknown error';
      logger.logError('Auth', 'verifyMastodonInstance', 
        `Instance ${lcInstance} injoignable: ${errorMessage}`,
        undefined, 
        { instance: lcInstance, error: errorMessage }
      );
      
      return NextResponse.json({
        valid: false,
        error: 'INSTANCE_UNREACHABLE',
        message: `L'instance ${lcInstance} est injoignable. Vérifiez l'URL.`
      });
    }
    
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    logger.logError('Auth', 'verifyMastodonInstance', `Erreur inattendue: ${errorMessage}`, undefined, { error: errorMessage });
    
    return NextResponse.json(
      { valid: false, error: 'UNKNOWN_ERROR', message: 'Une erreur inattendue s\'est produite.' },
      { status: 500 }
    );
  }
}

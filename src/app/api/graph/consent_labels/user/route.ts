import { NextResponse } from 'next/server';
import { pgGraphNodesRepository } from '@/lib/repositories/graph/pg-graph-nodes-repository';
import { auth } from '@/app/auth';
import { apiError, internalErrorResponse } from '@/lib/api-errors';

export const dynamic = 'force-dynamic';

/**
 * GET /api/graph/consent_labels/user
 * 
 * Returns the current user's graph label consent level
 */
export async function GET() {
  try {
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Authentication required');
    }

    const consentLevel = await pgGraphNodesRepository.getNameConsent(userId);

    return NextResponse.json({
      success: true,
      consent_level: consentLevel || 'no_consent',
    });
  } catch (error) {
    console.error('Error fetching user consent:', error);
    return internalErrorResponse(error, 'Failed to fetch consent');
  }
}

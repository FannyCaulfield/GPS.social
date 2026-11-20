import { NextResponse } from 'next/server';
import { pgMatchingHashRepository } from '@/lib/repositories/network/pg-matching-hash-repository';
import { getOwnFollowerCommunityStats } from '@/lib/services/followerCommunityStats';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import { withValidation } from "@/lib/validation/middleware"
import { z } from "zod"
import { apiError, internalErrorResponse } from '@/lib/api-errors';

// Community labels - same as in FloatingFollowersCommunityPanel
const COMMUNITY_LABELS: Record<number, string> = {
  0: 'Gaming / Esports',
  1: 'Science / Environment',
  2: 'Sports / Business',
  3: 'Journalism / International',
  4: 'Entertainment / LGBTQ+',
  5: 'Spanish Media',
  6: 'French Media',
  7: 'Science / Research',
  8: 'Adult Content',
  9: 'Music / Art',
};

// Community colors - same as default in useCommunityColors
const COMMUNITY_COLORS: Record<number, string> = {
  0: '#FF6B6B',
  1: '#4ECDC4',
  2: '#45B7D1',
  3: '#96CEB4',
  4: '#FFEAA7',
  5: '#DDA0DD',
  6: '#98D8C8',
  7: '#F7DC6F',
  8: '#BB8FCE',
  9: '#85C1E9',
};

// Schéma vide car cet endpoint n'a pas besoin de données d'entrée
const EmptySchema = z.object({}).strict()

interface CommunityStatWithMeta {
  community: number;
  label: string;
  color: string;
  count: number;
  percentage: number;
}

async function getFollowersCommunityStatsHandler(_request: Request, _data: z.infer<typeof EmptySchema>, session: any) {
  try {
    if (!session?.user?.id) {
      console.log('📊 [followers-community-stats] Unauthorized access attempt');
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Unauthorized');
    }

    const userId = session.user.id;
    const hasOnboarded = session.user?.has_onboarded ?? false;
    const twitterId = session.user?.twitter_id?.toString();

    console.log('📊 [followers-community-stats] Fetching community stats for user:', userId, { hasOnboarded, hasTwitterId: !!twitterId });

    let communities: CommunityStatWithMeta[] = [];
    let totalFollowersInGraph = 0;

    if (hasOnboarded) {
      // Onboarded user: get follower community stats using user UUID
      const { data, error } = await getOwnFollowerCommunityStats(userId);
      if (error) {
        console.error('📊 [followers-community-stats] Error fetching stats:', error);
        return internalErrorResponse(error, 'Failed to fetch community stats');
      }
      if (data) {
        totalFollowersInGraph = data.totalFollowersInGraph;
        communities = data.communities.map((c: { community: number; count: number; percentage: number }) => ({
          ...c,
          label: COMMUNITY_LABELS[c.community] || `Community ${c.community}`,
          color: COMMUNITY_COLORS[c.community] || '#888888',
        }));
      }
    } else if (twitterId) {
      // Non-onboarded user: get stats for target
      const { data, error } = await pgMatchingHashRepository.getFollowerCommunityStatsForTarget(twitterId);
      if (error) {
        console.error('📊 [followers-community-stats] Error fetching stats for target:', error);
        return internalErrorResponse(error, 'Failed to fetch community stats');
      }
      if (data) {
        totalFollowersInGraph = data.totalFollowersInGraph;
        communities = data.communities.map((c: { community: number; count: number; percentage: number }) => ({
          ...c,
          label: COMMUNITY_LABELS[c.community] || `Community ${c.community}`,
          color: COMMUNITY_COLORS[c.community] || '#888888',
        }));
      }
    }

    // Les communautés masquées (159, « Contenus adultes ») ne sortent pas : Relations ne les montre nulle part.
    const hidden = await communityCatalogService.hidden();
    communities = communities.filter((c) => !hidden.has(c.community));

    console.log('📊 [followers-community-stats] Retrieved', communities.length, 'communities for', totalFollowersInGraph, 'followers');

    return NextResponse.json({
      communities,
      totalFollowersInGraph,
      // Include labels and colors for convenience
      meta: {
        labels: COMMUNITY_LABELS,
        colors: COMMUNITY_COLORS,
      }
    });

  } catch (error) {
    const userId = session?.user?.id || 'unknown';
    const err = error instanceof Error ? error : new Error(String(error))
    console.error('📊 [followers-community-stats] Error:', err, userId);
    return internalErrorResponse(error, 'Internal server error');
  }
}

// Configuration du middleware de validation
export const GET = withValidation(
  EmptySchema,
  getFollowersCommunityStatsHandler,
  {
    requireAuth: true,
    applySecurityChecks: false,
    skipRateLimit: false
  }
)

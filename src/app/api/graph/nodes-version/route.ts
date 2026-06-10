import { NextResponse } from 'next/server';
import { redis } from '@/lib/redis';

// Redis cache key for graph nodes version (used by frontend to detect changes)
const GRAPH_NODES_VERSION_KEY = 'graph:nodes:version';

/**
 * GET /api/graph/nodes-version
 *
 * Public-facing version poll for the graph nodes cache. Returns a single
 * monotonic counter the frontend compares against its IndexedDB cache to
 * decide whether to invalidate. Exposes no sensitive data.
 *
 * The actual mutation (marking nodes member/generic) lives at the internal,
 * signature-protected POST /api/internal/sync-member-node.
 */
export async function GET() {
  try {
    const version = await redis.get(GRAPH_NODES_VERSION_KEY) || '0';
    return NextResponse.json({
      success: true,
      version: parseInt(version, 10),
    });
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to get version' },
      { status: 500 }
    );
  }
}

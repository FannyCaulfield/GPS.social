import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/log_utils';

const MOSAIC_BASE_URL =
  process.env.DUCKDB_MOSAIC_BASE_URL ?? 'http://duckdb-server:8765';
const DUCKDB_API_KEY = process.env.DUCKDB_API_KEY ?? '';
const GRAPH_VERSION = '03_11_25';
const DEFAULT_LIMIT = 150000;
const MAX_LIMIT = 300000;

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const communityParam = searchParams.get('community');
  const limitParam = searchParams.get('limit');

  if (!communityParam) {
    return NextResponse.json(
      { error: 'Missing required parameter: community' },
      { status: 400 },
    );
  }

  const community = parseInt(communityParam, 10);
  let limit = limitParam ? parseInt(limitParam, 10) : DEFAULT_LIMIT;

  if (!Number.isFinite(community)) {
    return NextResponse.json({ error: 'Invalid community parameter' }, { status: 400 });
  }

  if (!Number.isFinite(limit) || limit < 1) {
    limit = DEFAULT_LIMIT;
  }
  limit = Math.min(limit, MAX_LIMIT);

  try {
    const sql = `
      SELECT label, x, y, community, degree, tier, node_type
      FROM postgres_db.public.graph_nodes_${GRAPH_VERSION}
      WHERE community = ${community}
      ORDER BY degree DESC
      LIMIT ${limit}
    `;

    const forwardUrl = new URL('/query', MOSAIC_BASE_URL);
    forwardUrl.searchParams.set('sql', sql);

    const headers: Record<string, string> = {
      Accept: 'application/vnd.apache.arrow.stream',
    };
    if (DUCKDB_API_KEY) {
      headers['X-API-Key'] = DUCKDB_API_KEY;
    }

    const upstreamResponse = await fetch(forwardUrl, {
      method: 'POST',
      headers,
      cache: 'no-store',
    });

    if (!upstreamResponse.ok) {
      const errorText = await upstreamResponse.text();
      logger.logError('API', 'GET /api/graph/v3/community-nodes', `DuckDB error: ${errorText}`, 'system');
      return NextResponse.json(
        { error: 'Query execution failed', details: errorText },
        { status: upstreamResponse.status },
      );
    }

    const arrayBuffer = await upstreamResponse.arrayBuffer();

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apache.arrow.stream',
        'Content-Length': String(arrayBuffer.byteLength),
        'Cache-Control': 'no-store',
        'X-Graph-Version': GRAPH_VERSION,
        'X-Community-Id': String(community),
      },
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    logger.logError('API', 'GET /api/graph/v3/community-nodes', err, 'system');
    return NextResponse.json({ error: 'Unexpected server error' }, { status: 500 });
  }
}

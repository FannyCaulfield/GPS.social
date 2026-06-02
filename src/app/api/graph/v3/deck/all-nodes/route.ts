import { NextResponse } from 'next/server';
import logger from '@/lib/log_utils';

const MOSAIC_BASE_URL =
  process.env.DUCKDB_MOSAIC_BASE_URL ?? 'http://duckdb-server:8765';
const DUCKDB_API_KEY = process.env.DUCKDB_API_KEY ?? '';
const GRAPH_VERSION = '03_11_25';

export async function GET(request: Request) {
  try {
    const requestUrl = new URL(request.url);

    logger.logInfo('API', 'GET /api/graph/v3/deck/all-nodes', 'Route handler entered', 'system', {
      requestUrl: requestUrl.toString(),
      pathname: requestUrl.pathname,
      search: requestUrl.search,
      mosaicBaseUrl: MOSAIC_BASE_URL,
      hasDuckdbApiKey: Boolean(DUCKDB_API_KEY),
      graphVersion: GRAPH_VERSION,
    });

    const sql = `
      SELECT label, x, y, community, degree, tier, node_type
      FROM postgres_db.public.graph_nodes_${GRAPH_VERSION}
      WHERE community != 8
      ORDER BY degree DESC
    `;

    logger.logInfo('API', 'GET /api/graph/v3/deck/all-nodes', 'Prepared DuckDB SQL query', 'system', {
      graphVersion: GRAPH_VERSION,
      sqlPreview: sql.replace(/\s+/g, ' ').trim(),
    });

    const forwardUrl = new URL('/query', MOSAIC_BASE_URL);
    forwardUrl.searchParams.set('sql', sql);

    logger.logInfo('API', 'GET /api/graph/v3/deck/all-nodes', 'Forwarding request to DuckDB', 'system', {
      forwardUrl: forwardUrl.toString(),
      forwardOrigin: forwardUrl.origin,
      forwardPath: forwardUrl.pathname,
      sqlLength: sql.length,
    });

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

    logger.logInfo('API', 'GET /api/graph/v3/deck/all-nodes', 'DuckDB response received', 'system', {
      status: upstreamResponse.status,
      ok: upstreamResponse.ok,
      contentType: upstreamResponse.headers.get('Content-Type'),
      contentLength: upstreamResponse.headers.get('Content-Length'),
      graphVersion: upstreamResponse.headers.get('X-Graph-Version'),
    });

    if (!upstreamResponse.ok) {
      const errorText = await upstreamResponse.text();
      logger.logError('API', 'GET /api/graph/v3/deck/all-nodes', `DuckDB error: ${errorText}`, 'system', {
        upstreamStatus: upstreamResponse.status,
        upstreamOk: upstreamResponse.ok,
        forwardUrl: forwardUrl.toString(),
        graphVersion: GRAPH_VERSION,
      });
      return NextResponse.json(
        { error: 'Query execution failed', details: errorText },
        { status: upstreamResponse.status }
      );
    }

    const arrayBuffer = await upstreamResponse.arrayBuffer();

    logger.logInfo('API', 'GET /api/graph/v3/deck/all-nodes', 'DuckDB Arrow payload received', 'system', {
      byteLength: arrayBuffer.byteLength,
      graphVersion: GRAPH_VERSION,
      contentType: upstreamResponse.headers.get('Content-Type'),
    });

    return new NextResponse(arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apache.arrow.stream',
        'Content-Length': String(arrayBuffer.byteLength),
        'Cache-Control': 'public, max-age=3600, s-maxage=604800',
        'X-Graph-Version': GRAPH_VERSION,
      },
    });
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error));
    logger.logError('API', 'GET /api/graph/v3/deck/all-nodes', err, 'system', {
      mosaicBaseUrl: MOSAIC_BASE_URL,
      hasDuckdbApiKey: Boolean(DUCKDB_API_KEY),
      graphVersion: GRAPH_VERSION,
    });
    return NextResponse.json({ error: 'Unexpected server error' }, { status: 500 });
  }
}

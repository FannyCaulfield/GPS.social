import { NextRequest, NextResponse } from 'next/server';
import { redis } from '@/lib/redis';
import { auth } from '@/app/auth';
import logger from '@/lib/log_utils';
import { SSE_GRAPH_CHANNEL, SSE_HEARTBEAT_INTERVAL_MS, type SSEEvent } from '@/lib/sse/constants';
import { checkRateLimit, rateLimitResponse, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit';
import { ERROR_CACHE_CONTROL } from '@/lib/api-errors';
import { clientIp } from '@/lib/clientIp';
import { createSseHub, sseClientKey, type SseHub, type SseStream } from '@/lib/sse/hub';

/**
 * GET /api/sse
 * 
 * Server-Sent Events endpoint for real-time graph updates.
 * Replaces polling for:
 * - Labels version changes
 * - Node type changes
 * - Follower/following hash updates
 * - Stats updates
 * 
 * Authentication is optional:
 * - Authenticated users receive user-specific events + public events
 * - Anonymous users receive only public events (labels, nodeTypes, stats:global)
 *
 * Un seul abonné Redis par processus (`sseHub`), qui distribue aux flux ouverts ; un plafond de flux
 * ouverts en même temps par personne, ou par adresse pour un anonyme (V3-09) : au-delà, 429.
 */
declare global {
  // eslint-disable-next-line no-var
  var __sseHub: SseHub | undefined;
}

/** Le registre du processus (gardé sur globalThis : un rechargement du module en dev n'ouvre pas un second abonné). */
function processHub(): SseHub {
  globalThis.__sseHub ??= createSseHub(() => redis.createSubscriber(), SSE_GRAPH_CHANNEL);
  return globalThis.__sseHub;
}

export async function GET(request: NextRequest) {
  const ip = clientIp(request);
  const rateLimitResult = await checkRateLimit('/api/sse', ip);
  if (!rateLimitResult.allowed) {
    return rateLimitResponse(rateLimitResult, RATE_LIMIT_CONFIGS['/api/sse']);
  }

  // Get session (optional - anonymous users can still receive public events)
  let userId: string | null = null;
  try {
    const session = await auth();
    userId = session?.user?.id || null;
  } catch {
    // Anonymous user - will only receive public events
  }

  const hub = processHub();
  const encoder = new TextEncoder();
  let heartbeatInterval: NodeJS.Timeout | null = null;
  let isControllerClosed = false;
  let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;

  const send = (chunk: string) => {
    if (isControllerClosed || !streamController) return;
    streamController.enqueue(encoder.encode(chunk));
  };

  // La place est prise avant d'ouvrir le flux : au-delà du plafond, rien n'est ouvert.
  const registration: SseStream | null = hub.open(sseClientKey(userId, ip), userId, (event) => {
    send(`data: ${JSON.stringify(event)}\n\n`);
  });
  if (!registration) {
    logger.logWarning('SSE', 'Too many concurrent streams', userId ? 'person' : 'anonymous address', userId || 'anonymous');
    return NextResponse.json(
      { error: 'Too many open event streams', code: 'ERR_SRV_RATE_LIMITED', retryAfter: 30 },
      { status: 429, headers: { 'Cache-Control': ERROR_CACHE_CONTROL, 'Retry-After': '30' } },
    );
  }

  const release = () => {
    isControllerClosed = true;
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
    registration.close();
  };

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      streamController = controller;
      try {
        // L'abonnement du processus (fait une fois)
        await hub.ready();

        logger.logInfo('SSE', 'Client connected', `User: ${userId || 'anonymous'}`, userId || 'anonymous');

        // Send initial connection event
        send(`data: ${JSON.stringify({ type: 'connected', userId, timestamp: Date.now() })}\n\n`);

        // Send initial global stats from Redis cache
        try {
          const cachedStats = await redis.get('stats:global');
          if (cachedStats) {
            const stats = JSON.parse(cachedStats);
            const initialStatsEvent: SSEEvent = {
              type: 'stats:global',
              data: stats,
              userId: null,
              timestamp: Date.now(),
            };
            send(`data: ${JSON.stringify(initialStatsEvent)}\n\n`);
            logger.logInfo('SSE', 'Sent initial global stats', `users.total=${stats.users?.total}`, userId || 'anonymous');
          }
        } catch (statsError) {
          logger.logWarning('SSE', 'Failed to send initial stats', statsError instanceof Error ? statsError.message : String(statsError), userId || 'anonymous');
        }

        // Send initial user stats from Redis cache (authenticated users only)
        if (userId) {
          try {
            const cachedUserStats = await redis.get(`user:stats:${userId}`);
            if (cachedUserStats) {
              const stats = JSON.parse(cachedUserStats);
              const initialUserStatsEvent: SSEEvent = {
                type: 'stats:user',
                data: stats,
                userId,
                timestamp: Date.now(),
              };
              send(`data: ${JSON.stringify(initialUserStatsEvent)}\n\n`);
              logger.logInfo('SSE', 'Sent initial user stats', `User: ${userId}`, userId);
            }
          } catch (userStatsError) {
            logger.logWarning('SSE', 'Failed to send initial user stats', userStatsError instanceof Error ? userStatsError.message : String(userStatsError), userId);
          }
        }

        // Heartbeat to keep connection alive (prevents proxy/load balancer timeouts)
        heartbeatInterval = setInterval(() => {
          if (isControllerClosed) {
            if (heartbeatInterval) clearInterval(heartbeatInterval);
            return;
          }
          try {
            // SSE comment (starts with :) - doesn't trigger onmessage but keeps connection alive
            send(`: heartbeat ${Date.now()}\n\n`);
          } catch {
            // Controller closed: free the slot
            release();
          }
        }, SSE_HEARTBEAT_INTERVAL_MS);

      } catch (error) {
        logger.logError('SSE', 'Failed to setup SSE stream', error instanceof Error ? error.message : String(error), userId || 'anonymous');
        if (!isControllerClosed) {
          release();
          controller.close();
        }
      }
    },

    cancel() {
      // Cleanup when client disconnects
      release();
      logger.logInfo('SSE', 'Client disconnected', `User: ${userId || 'anonymous'}`, userId || 'anonymous');
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no', // Disable nginx buffering
    },
  });
}

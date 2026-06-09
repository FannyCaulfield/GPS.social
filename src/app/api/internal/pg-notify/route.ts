import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { z } from 'zod';
import {
  startPgNotifyListener,
  stopPgNotifyListener,
  isPgNotifyListenerRunning,
  sendTestNotification,
  PG_NOTIFY_CHANNELS,
} from '@/lib/pg-notify-listener';
import { withInternalValidation } from '@/lib/validation/internal-middleware';
import logger from '@/lib/log_utils';

export const runtime = 'nodejs';

/**
 * Body schema for POST /api/internal/pg-notify.
 *
 * For the `test` action the `channel` is restricted to the known internal
 * channels (allowlist). sendTestNotification() re-validates the channel and
 * uses pg_notify() with bound parameters as a second layer of defense.
 */
const PgNotifyBodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('stop') }),
  z.object({
    action: z.literal('test'),
    channel: z.nativeEnum(PG_NOTIFY_CHANNELS),
    payload: z.record(z.any()),
  }),
]);

type PgNotifyBody = z.infer<typeof PgNotifyBodySchema>;

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * GET /api/internal/pg-notify
 *
 * Returns the status of the PostgreSQL NOTIFY listener.
 * Protected: in production a valid X-API-Key (INTERNAL_API_KEY) is required so
 * the listener state / channel list is not publicly disclosed.
 */
export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV !== 'development') {
    const apiKey = request.headers.get('X-API-Key');
    const expected = process.env.INTERNAL_API_KEY;
    if (!expected || !apiKey || !timingSafeEqualStr(apiKey, expected)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const isRunning = isPgNotifyListenerRunning();
  return NextResponse.json({
    status: isRunning ? 'running' : 'stopped',
    channels: Object.values(PG_NOTIFY_CHANNELS),
    timestamp: new Date().toISOString(),
  });
}

/**
 * POST /api/internal/pg-notify
 *
 * Start/stop the listener or emit a test notification.
 * Protected by withInternalValidation (X-API-Key + HMAC signature + timestamp),
 * identical to the other /api/internal/* endpoints.
 *
 * Body: { action: 'start' | 'stop' }
 *   or: { action: 'test', channel: <allowed channel>, payload: object }
 */
async function handlePgNotify(_request: NextRequest, body: PgNotifyBody): Promise<NextResponse> {
  switch (body.action) {
    case 'start': {
      if (isPgNotifyListenerRunning()) {
        return NextResponse.json({
          success: true,
          message: 'Listener already running',
          status: 'running',
        });
      }

      const started = await startPgNotifyListener();

      if (started) {
        logger.logInfo('PgNotifyAPI', 'Listener started via API', '', 'system');
        return NextResponse.json({
          success: true,
          message: 'Listener started successfully',
          status: 'running',
          channels: Object.values(PG_NOTIFY_CHANNELS),
        });
      }

      return NextResponse.json({
        success: false,
        message: 'Failed to start listener',
        status: 'stopped',
      }, { status: 500 });
    }

    case 'stop': {
      await stopPgNotifyListener();
      logger.logInfo('PgNotifyAPI', 'Listener stopped via API', '', 'system');

      return NextResponse.json({
        success: true,
        message: 'Listener stopped',
        status: 'stopped',
      });
    }

    case 'test': {
      if (!isPgNotifyListenerRunning()) {
        return NextResponse.json({
          success: false,
          message: 'Listener not running. Start it first.',
        }, { status: 400 });
      }

      const sent = await sendTestNotification(body.channel, body.payload);

      return NextResponse.json({
        success: sent,
        message: sent ? 'Test notification sent' : 'Failed to send test notification',
        channel: body.channel,
      });
    }
  }
}

export const POST = withInternalValidation(PgNotifyBodySchema, handlePgNotify, {
  disableInDev: true,        // local dev/testing works without signing
  requireSignature: true,    // production: HMAC signature required
  logSecurityEvents: true,
  allowEmptyBody: false,
});

import { NextRequest, NextResponse } from "next/server";
import { OAuthResponseError, type NodeOAuthClient } from "@atproto/oauth-client-node";
import { createBlueskyOAuthClient } from "@/lib/services/blueskyOAuthClient";
import { BLUESKY_LEGACY_SCOPE, BLUESKY_REQUESTED_SCOPE } from "@/lib/auth/bluesky-scopes";
import { withPublicValidation } from "@/lib/validation/middleware";
import { classifyBlueskyAuthorizeError, redirectPathFromState } from "@/lib/auth/bluesky-oauth-errors";
import { onboardingErrorResponse } from "@/lib/auth/onboarding-error-redirect";
import { isStartFromOurPages } from "@/lib/auth/same-origin-start";
import { apiError } from "@/lib/api-errors";
import { z } from "zod";
import logger from "@/lib/log_utils";

export const runtime = 'nodejs';

// Strict query params validation for GET /api/auth/bluesky/oauth
const handleRegex = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;
const QuerySchema = z.object({
  handle: z.string()
    .trim()
    .transform((s) => (s.startsWith('@') ? s.slice(1) : s))
    // Auto-append .bsky.social if handle has no dot (e.g., "alice" -> "alice.bsky.social")
    .transform((s) => (s.includes('.') ? s : `${s}.bsky.social`))
    .refine((s) => s.length >= 1 && s.length <= 253, {
      message: 'Invalid Bluesky handle length',
    })
    .refine((s) => handleRegex.test(s), {
      message: 'Invalid Bluesky handle',
    }),
  state: z.string().max(512).optional(),
}).passthrough();

/**
 * Demande les droits précis (`BLUESKY_REQUESTED_SCOPE`). Un PDS qui ne les connaît pas encore
 * (hébergement perso resté sur une ancienne version) répond `invalid_scope` : on redemande alors
 * l'ancien droit large, plutôt que de bloquer la connexion. Le refus arrive à la demande poussée
 * (PAR), avant que la personne ne voie quoi que ce soit.
 */
async function authorizeBluesky(client: NodeOAuthClient, handle: string, state: string | undefined) {
  try {
    return await client.authorize(handle, { state, scope: BLUESKY_REQUESTED_SCOPE });
  } catch (err) {
    if (!(err instanceof OAuthResponseError) || err.error !== 'invalid_scope') throw err;
    logger.logWarning('API', 'GET /api/auth/bluesky/oauth', 'Granular scopes refused, falling back to transition:generic', 'system', {
      handle,
      description: err.errorDescription ?? null,
    });
    return await client.authorize(handle, { state, scope: BLUESKY_LEGACY_SCOPE });
  }
}

export const GET = withPublicValidation(
  z.object({}).passthrough(),
  async (request: NextRequest) => {
    // Le callback lie le compte Bluesky à la session ouverte : le départ n'est accepté que depuis
    // une page de l'app (voir isStartFromOurPages).
    if (!isStartFromOurPages(request)) {
      return apiError(403, 'ERR_SRV_SECURITY_REJECTED', 'OAuth start not initiated from the app');
    }

    let handle = request.nextUrl.searchParams.get("handle")!;
    const state = request.nextUrl.searchParams.get("state") || undefined;

    // Normalize handle: remove @ prefix and auto-append .bsky.social if no domain
    if (handle.startsWith('@')) {
      handle = handle.slice(1);
    }
    if (!handle.includes('.')) {
      handle = `${handle}.bsky.social`;
    }

    try {
      const client = await createBlueskyOAuthClient();
      const url = await authorizeBluesky(client, handle, state);
      return NextResponse.redirect(url);
    } catch (err: unknown) {
      // Le message de la bibliothèque va dans les journaux, jamais dans la réponse.
      logger.logError('API', 'GET /api/auth/bluesky/oauth', `Failed to authorize handle: ${handle}`, 'system', {
        error: err instanceof Error ? err.message : String(err),
        cause: (err as { cause?: { message?: string } })?.cause?.message,
      });
      // Navigation, pas un fetch : depuis l'onboarding v3, l'échec revient sur l'écran d'erreur
      // de la page de retour plutôt qu'en JSON à la place de l'écran.
      const failure = await classifyBlueskyAuthorizeError(err, handle);
      return onboardingErrorResponse(failure, redirectPathFromState(state), request.nextUrl.origin);
    }
  },
  {
    // Validate URL params strictly
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    applySecurityChecks: true,
    // Le handle échappe au filtre anti-injection : son `--` (« a--b.bsky.social », domaines
    // accentués en `xn--`) y passerait pour un commentaire SQL et le départ tomberait sur un 400 JSON.
    // Il reste tenu par QuerySchema (lettres, chiffres, `.` et `-` seulement).
    excludeQueryParamsFromSecurity: ['handle'],
    // Modest rate-limiting on authorize initiation by IP
    customRateLimit: { identifier: 'ip', windowMs: 60_000, maxRequests: 60 },
  }
);

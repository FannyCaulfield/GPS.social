import { NextRequest, NextResponse } from "next/server";
import { OAuthResponseError, type NodeOAuthClient } from "@atproto/oauth-client-node";
import { createBlueskyOAuthClient } from "@/lib/services/blueskyOAuthClient";
import { BLUESKY_LOGIN_SERVERS, BLUESKY_LOGIN_SERVER_IDS, type BlueskyLoginServer } from "@/lib/auth/bluesky-login-servers";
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
    })
    .optional(),
  // Partir chez un serveur connu sans pseudo : son nom dans la liste, jamais une adresse.
  server: z.enum(BLUESKY_LOGIN_SERVER_IDS).optional(),
  state: z.string().max(512).optional(),
}).passthrough()
  .refine((query) => (query.handle === undefined) !== (query.server === undefined), {
    message: 'Either handle or server is required',
    path: ['handle'],
  });

/**
 * Demande les droits précis (`BLUESKY_REQUESTED_SCOPE`). Un PDS qui ne les connaît pas encore
 * (hébergement perso resté sur une ancienne version) répond `invalid_scope` : on redemande alors
 * l'ancien droit large, plutôt que de bloquer la connexion. Le refus arrive à la demande poussée
 * (PAR), avant que la personne ne voie quoi que ce soit.
 * `target` : un handle, ou l'adresse d'un serveur de `BLUESKY_LOGIN_SERVERS`.
 */
async function authorizeBluesky(client: NodeOAuthClient, target: string, state: string | undefined) {
  try {
    return await client.authorize(target, { state, scope: BLUESKY_REQUESTED_SCOPE });
  } catch (err) {
    if (!(err instanceof OAuthResponseError) || err.error !== 'invalid_scope') throw err;
    logger.logWarning('API', 'GET /api/auth/bluesky/oauth', 'Granular scopes refused, falling back to transition:generic', 'system', {
      target,
      description: err.errorDescription ?? null,
    });
    return await client.authorize(target, { state, scope: BLUESKY_LEGACY_SCOPE });
  }
}

/** Sans le @ de tête, et complété en .bsky.social s'il n'a pas de domaine. */
function normalizeHandle(raw: string): string {
  const handle = raw.startsWith('@') ? raw.slice(1) : raw;
  return handle.includes('.') ? handle : `${handle}.bsky.social`;
}

export const GET = withPublicValidation(
  z.object({}).passthrough(),
  async (request: NextRequest) => {
    // Le callback lie le compte Bluesky à la session ouverte : le départ n'est accepté que depuis
    // une page de l'app (voir isStartFromOurPages).
    if (!isStartFromOurPages(request)) {
      return apiError(403, 'ERR_SRV_SECURITY_REJECTED', 'OAuth start not initiated from the app');
    }

    const state = request.nextUrl.searchParams.get("state") || undefined;
    // Validé par QuerySchema : l'un ou l'autre, et `server` dans la liste.
    const server = request.nextUrl.searchParams.get("server") as BlueskyLoginServer | null;
    const handle = server ? null : normalizeHandle(request.nextUrl.searchParams.get("handle")!);
    const target = handle ?? BLUESKY_LOGIN_SERVERS[server!];

    try {
      const client = await createBlueskyOAuthClient();
      const url = await authorizeBluesky(client, target, state);
      return NextResponse.redirect(url);
    } catch (err: unknown) {
      // Le message de la bibliothèque va dans les journaux, jamais dans la réponse.
      logger.logError('API', 'GET /api/auth/bluesky/oauth', `Failed to authorize: ${target}`, 'system', {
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

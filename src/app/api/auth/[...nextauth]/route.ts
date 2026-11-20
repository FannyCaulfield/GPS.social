import type { NextRequest } from "next/server"
import { handlers } from "@/app/auth"
import { isValidMastodonHostname } from "@/lib/validation/mastodon-host"
import { mastodonInstanceSetCookie } from "@/lib/auth/mastodon-instance-cookie"
import { withMastodonCallbackOutage } from "@/lib/auth/mastodon-callback-outage"

/**
 * Départ d'une connexion Mastodon : l'instance est posée dans un cookie signé, relu au retour
 * (`/api/auth/callback/mastodon`) pour construire le provider de cette connexion-là (`auth.ts`).
 * Retour : un échec générique de NextAuth alors que l'instance ne répond plus devient
 * ERR_MASTO_INSTANCE_UNREACHABLE (`withMastodonCallbackOutage`).
 */
async function withMastodonInstanceCookie(
  request: NextRequest,
  handler: (request: NextRequest) => Promise<Response>,
): Promise<Response> {
  const response = await handler(request)
  if (request.nextUrl.pathname.endsWith("/callback/mastodon")) return withMastodonCallbackOutage(request, response)
  if (!request.nextUrl.pathname.endsWith("/signin/mastodon")) return response

  const host = (request.nextUrl.searchParams.get("instance") || "mastodon.social").toLowerCase().trim()
  if (!isValidMastodonHostname(host)) return response

  // Derrière le proxy, l'URL vue par l'app peut être en http : le schéma public est celui de NEXTAUTH_URL.
  const secure = (process.env.NEXTAUTH_URL ?? request.nextUrl.origin).startsWith("https:")
  const withCookie = new Response(response.body, response)
  withCookie.headers.append("Set-Cookie", mastodonInstanceSetCookie(host, secure))
  return withCookie
}

export const GET = (request: NextRequest) => withMastodonInstanceCookie(request, handlers.GET)
export const POST = (request: NextRequest) => withMastodonInstanceCookie(request, handlers.POST)

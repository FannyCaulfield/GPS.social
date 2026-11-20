import type { NextRequest, NextResponse } from 'next/server'

/**
 * Les routes publiques de « Explorer incognito » (`/api/discover/…`) : `X-Robots-Tag: noindex` sur
 * TOUTE réponse — succès, erreurs de la route, et celles du middleware (429 par IP, 400 de
 * validation) —, posé après coup sur la réponse.
 */
export const DISCOVER_NOINDEX = 'noindex'

/** Cache public court des noms et des fiches : 2 min au CDN (+ 5 min dans Redis : 7 min au plus). */
export const DISCOVER_PUBLIC_CACHE = 'public, max-age=60, s-maxage=120'
/** La recherche et la position : jamais dans un cache partagé. */
export const DISCOVER_NO_STORE = 'private, no-store'

export function withNoindex(handler: (request: NextRequest) => Promise<NextResponse>) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const response = await handler(request)
    response.headers.set('X-Robots-Tag', DISCOVER_NOINDEX)
    return response
  }
}

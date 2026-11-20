import { z } from 'zod'

/**
 * Curseur opaque de GET /api/search (S6) : la suite de « Tous » à champ vide. Même encodage que
 * celui de GET /api/my_network (base64url SANS padding : les filtres de sécurité des paramètres
 * d'URL rejettent `=` et une fin en `--` ; le paramètre en est exclu par la route et validé ici).
 *
 * { v: 1, k } — `k` est la clé de tri de la dernière ligne reçue (`sort_key` de
 * network.search_accounts_page, 068) : `i:<md5>` pour une personne, `x:<md5>` pour une personne
 * morale sans identité. Le curseur ne porte ni graine ni rang : la base les recalcule à chaque
 * appel, un curseur fabriqué à la main ne mène pas au-delà du plafond du jour.
 */
export const SEARCH_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

const SORT_KEY_PATTERN = /^[ix]:[0-9a-f]{32}$/

const CursorSchema = z.object({
  v: z.literal(1),
  k: z.string().regex(SORT_KEY_PATTERN),
}).strict()

export function encodeSearchCursor(sortKey: string): string {
  return Buffer.from(JSON.stringify({ v: 1, k: sortKey }), 'utf8').toString('base64url')
}

/** La clé de tri portée par le curseur ; null s'il est illisible ou d'une autre version (→ 400). */
export function decodeSearchCursor(raw: string): string | null {
  if (!SEARCH_CURSOR_PATTERN.test(raw)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const result = CursorSchema.safeParse(parsed)
  return result.success ? result.data.k : null
}

import { z } from 'zod'

/**
 * Curseur opaque de GET /api/my_network/common : la suite de la liste des relations en commun.
 * Même encodage que ceux de GET /api/my_network et GET /api/search (base64url SANS padding : les
 * filtres de sécurité des paramètres d'URL rejettent `=` et une fin en `--`), validé par motif +
 * schéma.
 *
 * { v: 1, k } — `k` est la clé de tri de la dernière ligne reçue (`sort_key` de
 * network.common_relations_list, 143) : `<suiveurs>:<identité>`. La base relit droit et ordre à
 * chaque appel : un curseur fabriqué ne donne rien de plus que la liste elle-même.
 */
export const COMMON_RELATIONS_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,160}$/

const SORT_KEY_PATTERN = /^[0-9]{1,9}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const CursorSchema = z.object({
  v: z.literal(1),
  k: z.string().regex(SORT_KEY_PATTERN),
}).strict()

export function encodeCommonRelationsCursor(sortKey: string): string {
  return Buffer.from(JSON.stringify({ v: 1, k: sortKey }), 'utf8').toString('base64url')
}

/** La clé de tri portée par le curseur ; null s'il est illisible ou d'une autre version (→ 400). */
export function decodeCommonRelationsCursor(raw: string): string | null {
  if (!COMMON_RELATIONS_CURSOR_PATTERN.test(raw)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const result = CursorSchema.safeParse(parsed)
  return result.success ? result.data.k : null
}

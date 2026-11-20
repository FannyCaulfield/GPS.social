import { z } from 'zod'
import type { MyNetworkTab } from '@/lib/types/myNetwork'
import { SUB_COMMUNITY_KEY_PATTERN } from '@/lib/v3/routes'

/**
 * Curseur opaque de GET /api/my_network. Encodage base64url SANS padding : les filtres de
 * sécurité des paramètres d'URL (`validateQueryParameters`) rejettent `=` (motif `on\w+=`) et
 * une fin en `--` ; le paramètre est de plus exclu de ces contrôles par la route et validé ici.
 *
 * Deux formes, jamais mélangées :
 * - onglets paginés par segment (`followers`, `following`, `mutual`) : { v, t, s, k } —
 *   segment de source et dernière clé keyset de la page (my_network_page) ; Vous suit filtré par
 *   communauté (090) y ajoute `c` (la communauté) et `g` (la version du graphe) : un curseur ne
 *   sert que pour le même filtre ET la même version (une autre version renumérote les communautés) ;
 *   filtré par sous-communauté (122, desktop DK5), `sc` en plus (la clé `C.k`) ;
 * - `to_follow` : { v: 2, t, at, i } — date de tri (ISO ; première apparition depuis 052) et
 *   identité de la dernière ligne (la v1 portait l'id X, absent des contacts de sync) ;
 * - bloc « Suivis ces 7 derniers jours » (052) : { v: 1, t: 'recent', at, k } — date du suivi
 *   et clé de personne de la dernière ligne (my_network_recent_follows).
 * Un curseur d'un autre onglet, d'une autre version ou illisible → null (la route répond 400).
 */

export const MY_NETWORK_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/

/** `gps` (059) : suivis via GPS.social qu'aucune arête ne porte — Suivi et Lien mutuel, en dernier. */
export const MY_NETWORK_SEGMENTS = ['x', 'bsky', 'masto', 'gps'] as const
export type MyNetworkSegment = (typeof MY_NETWORK_SEGMENTS)[number]

const SegmentCursorSchema = z.object({
  v: z.literal(1),
  t: z.enum(['followers', 'following', 'mutual']),
  s: z.enum(MY_NETWORK_SEGMENTS),
  k: z.string().min(1).max(400),
  /** 090 : Vous suit filtré par communauté — la communauté et la version du graphe. */
  c: z.number().int().min(0).optional(),
  g: z.number().int().optional(),
  /** 122 : Vous suit filtré par sous-communauté — la clé `C.k` (avec `c` et `g`). */
  sc: z.string().regex(SUB_COMMUNITY_KEY_PATTERN).optional(),
}).strict()

const ToFollowCursorSchema = z.object({
  v: z.literal(2),
  t: z.literal('to_follow'),
  at: z.string().datetime({ offset: true }),
  i: z.string().uuid(),
}).strict()

const RecentCursorSchema = z.object({
  v: z.literal(1),
  t: z.literal('recent'),
  at: z.string().datetime({ offset: true }),
  k: z.string().min(1).max(400),
}).strict()

const CursorSchema = z.union([SegmentCursorSchema, ToFollowCursorSchema, RecentCursorSchema])

export type MyNetworkSegmentCursor = z.infer<typeof SegmentCursorSchema>
export type MyNetworkToFollowCursor = z.infer<typeof ToFollowCursorSchema>
export type MyNetworkRecentCursor = z.infer<typeof RecentCursorSchema>
export type MyNetworkCursor = MyNetworkSegmentCursor | MyNetworkToFollowCursor | MyNetworkRecentCursor

export function encodeMyNetworkCursor(cursor: MyNetworkCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

/**
 * Le filtre d'une page de Vous suit (090) : une communauté de la version en cours du graphe ; avec
 * `sub` (122), une de ses sous-communautés.
 */
export type MyNetworkCommunityFilter = { community: number; version: number; sub?: string | null }

/**
 * null si le curseur est illisible, d'une autre version, ou ne correspond pas à `tab` (`'recent'`
 * pour le bloc « Suivis ces 7 derniers jours ») ou au filtre (090) : un curseur filtré demande le
 * même filtre et la même version du graphe, un curseur sans filtre une page sans filtre.
 */
export function decodeMyNetworkCursor(
  raw: string,
  tab: MyNetworkTab | 'recent',
  filter: MyNetworkCommunityFilter | null = null,
): MyNetworkCursor | null {
  if (!MY_NETWORK_CURSOR_PATTERN.test(raw)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  const result = CursorSchema.safeParse(parsed)
  if (!result.success || result.data.t !== tab) return null
  const cursor = result.data
  const c = 'c' in cursor ? cursor.c : undefined
  const g = 'g' in cursor ? cursor.g : undefined
  const sc = 'sc' in cursor ? cursor.sc : undefined
  if (filter) {
    if (c !== filter.community || g !== filter.version) return null
    // 122 : un curseur par sous-communauté ne sert que pour la même sous-communauté, un curseur
    // par communauté que sans sous-communauté.
    if ((sc ?? null) !== (filter.sub ?? null)) return null
  } else if (c !== undefined || g !== undefined || sc !== undefined) {
    return null
  }
  return cursor
}

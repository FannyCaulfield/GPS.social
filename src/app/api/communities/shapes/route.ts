import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import logger from '@/lib/log_utils'
import { withValidation } from '@/lib/validation/middleware'
import { apiError, internalErrorResponse } from '@/lib/api-errors'
import { transactionGraph } from '@/lib/database'
import { GRAPH_CURRENT_RELATION, MAP_READ_TIMEOUT_MS } from '@/lib/repositories/graph/pg-graph-map-repository'
import { encodeShapeSample, type ShapeSample } from '@/lib/v3/map/shapes'

/**
 * GET /api/communities/shapes?v=<version> — les formes des sous-communautés autres que les bulles :
 * l'essai des flaques sur la carte de l'app (`?forme=flaques`, `useClusterShapes`) et les pages de
 * travail `/dev/carte-formes` et `/dev/umap`. TOUS les comptes classés de la version en cours
 * (≈ 634 000 sur LC2 ; le bruit, sans sous-communauté, n'y est pas), avec leur position et leur
 * sous-communauté, compactés (`encodeShapeSample` : 6 octets par compte, ≈ 5 Mo en base64). Rien
 * n'est écrit. Ni id, ni label : des positions (que les tuiles publiques donnent déjà) et la clé `C.k`.
 *
 * Sortie de `/api/dev/` (V3-15) pour que les pages de travail puissent être fermées sans couper la
 * carte ; hors de `/api/graph/v3/` (zone de cache de nginx, clé sans cookie) : elle est authentifiée.
 * Gardée en mémoire du processus pour la dernière version lue (un seul parcours de la table par
 * version) ; à froid, un seul calcul à la fois, les appels simultanés attendent le même ; une heure
 * dans le navigateur, rien dans Redis.
 *
 * 200 ShapeSample · 400 ERR_SRV_VALIDATION · 401 ERR_AUTH_REQUIRED · 429 (30 / 5 min)
 * 503 ERR_SRV_UNAVAILABLE (aucune version en cours, au-delà de 10 s) · 500 ERR_SRV_INTERNAL
 */
const ROUTE = 'GET /api/communities/shapes'

const QuerySchema = z.object({ v: z.string().regex(/^[1-9][0-9]{0,8}$/) }).strict()

const PG_QUERY_CANCELED = '57014'
const PG_UNDEFINED_COLUMN = '42703'

/** La dernière version lue (un seul graphe en service à la fois). */
let cached: ShapeSample | null = null
/** La lecture en cours : les appels qui arrivent pendant un calcul l'attendent au lieu d'en lancer un autre. */
let inflight: Promise<ShapeSample | null> | null = null

/** Une seule lecture à la fois par processus (verrou), qu'elle réussisse ou non. */
function readShapes(): Promise<ShapeSample | null> {
  if (!inflight) {
    inflight = readAll().finally(() => {
      inflight = null
    })
  }
  return inflight
}

async function readAll(): Promise<ShapeSample | null> {
  return transactionGraph(async (client) => {
    await client.query(`SET LOCAL statement_timeout = ${MAP_READ_TIMEOUT_MS}`)
    const versionRes = await client.query<{ id: number | string }>(`SELECT id FROM graph.versions WHERE is_current LIMIT 1`)
    if (versionRes.rows.length === 0) return null
    const version = Number(versionRes.rows[0].id)
    if (cached?.version === version) return cached
    // Lignes en tableaux (pas d'objet par ligne : 634 000 lignes).
    const res = await client.query<[string, number | string, number | string]>({
      text: `SELECT sub_community, x, y
             FROM ${GRAPH_CURRENT_RELATION}
             WHERE sub_community IS NOT NULL AND community IS NOT NULL AND x IS NOT NULL AND y IS NOT NULL`,
      rowMode: 'array',
    })
    const index = new Map<string, number>()
    const subs: ShapeSample['subs'] = []
    const xs: number[] = []
    const ys: number[] = []
    const sub: number[] = []
    for (const [key, rawX, rawY] of res.rows) {
      if (!/^\d{1,4}\.\d{1,4}$/.test(key)) continue
      const x = Number(rawX)
      const y = Number(rawY)
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      let i = index.get(key)
      if (i === undefined) {
        // L'indice tient sur 16 bits (129 sous-communautés sur LC2).
        if (subs.length >= 65535) continue
        i = subs.length
        index.set(key, i)
        subs.push({ key, community: Number(key.split('.')[0]), size: 0 })
      }
      subs[i].size += 1
      xs.push(x)
      ys.push(y)
      sub.push(i)
    }
    cached = encodeShapeSample(version, subs, xs, ys, sub)
    return cached
  })
}

async function mapShapes(request: NextRequest, _data: {}, session: any) {
  try {
    if (!session?.user?.id) {
      return apiError(401, 'ERR_AUTH_REQUIRED', 'Not authenticated')
    }
    if (!QuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams)).success) {
      return apiError(400, 'ERR_SRV_VALIDATION', 'URL parameters validation failed')
    }
    let sample: ShapeSample | null
    try {
      sample = await readShapes()
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      if (code === PG_QUERY_CANCELED) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'Graph read timed out')
      // Une version sans sous-communautés (le 03/11) : rien à dessiner.
      if (code === PG_UNDEFINED_COLUMN) return NextResponse.json(encodeShapeSample(0, [], [], [], []))
      throw error
    }
    if (!sample) return apiError(503, 'ERR_SRV_UNAVAILABLE', 'No current graph version')
    return NextResponse.json(sample, { headers: { 'Cache-Control': 'private, max-age=3600' } })
  } catch (error) {
    const err = error instanceof Error ? error : new Error(String(error))
    if (err.name !== 'ApiError') {
      logger.logError('API', ROUTE, err, session?.user?.id || 'unknown', { context: 'Failed to read map shapes sample' })
    }
    return internalErrorResponse(error, 'Failed to read map shapes sample')
  }
}

export const GET = withValidation(
  z.object({}),
  mapShapes,
  {
    requireAuth: true,
    applySecurityChecks: false, // Pas de corps sur un GET
    validateQueryParams: true,
    queryParamsSchema: QuerySchema,
    customRateLimit: { windowMs: 5 * 60 * 1000, maxRequests: 30, identifier: 'userId' },
  }
)

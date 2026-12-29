import { describe, expect, it } from 'vitest'
import {
  API_ERROR_CODES,
  ApiError,
  ERROR_CACHE_CONTROL,
  apiError,
  internalErrorResponse,
  isUnavailableError,
} from '@/lib/api-errors'

/**
 * `src/lib/api-errors.ts` — la forme unique des erreurs API.
 * `next/server` est remplacé par le mock du dossier : `NextResponse.json(data, init)`
 * renvoie `{ data, ...init }`.
 */
describe('api-errors', () => {
  describe('apiError', () => {
    it('produit { error, code, ...contexte } avec le statut demandé', () => {
      const res = apiError(404, 'ERR_JOB_NOT_FOUND', 'Job not found', { jobId: 'j-1' }) as any
      expect(res.status).toBe(404)
      expect(res.data).toEqual({ error: 'Job not found', code: 'ERR_JOB_NOT_FOUND', jobId: 'j-1' })
    })

    it('jamais gardée par un cache partagé : Cache-Control private, no-store, quel que soit le statut', () => {
      for (const [status, code] of [[400, 'ERR_SRV_VALIDATION'], [401, 'ERR_AUTH_REQUIRED'], [404, 'ERR_JOB_NOT_FOUND'],
        [429, 'ERR_SRV_RATE_LIMITED'], [500, 'ERR_SRV_INTERNAL'], [503, 'ERR_SRV_UNAVAILABLE']] as const) {
        const res = apiError(status, code, 'x') as any
        expect(res.headers).toEqual({ 'Cache-Control': 'private, no-store' })
      }
      expect(ERROR_CACHE_CONTROL).toBe('private, no-store')
    })

    it("le contexte ne peut pas écraser `error` ni `code`", () => {
      const res = apiError(400, 'ERR_SRV_VALIDATION', 'Validation failed', { details: ['x'] }) as any
      expect(res.data.code).toBe('ERR_SRV_VALIDATION')
      expect(res.data.error).toBe('Validation failed')
      expect(res.data.details).toEqual(['x'])
    })
  })

  describe('convention de nommage', () => {
    it('tous les codes sont en ERR_<DOMAINE>_<CAS>, majuscules', () => {
      for (const code of API_ERROR_CODES) {
        expect(code).toMatch(/^ERR_(AUTH|BSKY|MASTO|FEDI|UPLOAD|JOB|USER|GRAPH|FEED|SEARCH|MAP|PROFILE|SRV)_[A-Z0-9_]+$/)
      }
    })

    it('aucun doublon', () => {
      expect(new Set(API_ERROR_CODES).size).toBe(API_ERROR_CODES.length)
    })
  })

  describe('isUnavailableError', () => {
    it.each([
      ['ECONNREFUSED', { code: 'ECONNREFUSED' }],
      ['ETIMEDOUT', { code: 'ETIMEDOUT' }],
      ['57P01 (admin shutdown)', { code: '57P01' }],
      ['08006 (connection failure)', { code: '08006' }],
      ['53300 (too many connections)', { code: '53300' }],
      ['message pg-pool', new Error('Connection terminated unexpectedly')],
      ['message timeout', new Error('timeout exceeded when trying to connect')],
    ])('reconnaît %s comme une indisponibilité', (_label, err) => {
      expect(isUnavailableError(err)).toBe(true)
    })

    it.each([
      ['erreur applicative', new Error('Cannot read properties of undefined')],
      ['violation de contrainte', { code: '23505' }],
      ['null', null],
      ['chaîne', 'boom'],
    ])("ne classe pas %s comme une indisponibilité", (_label, err) => {
      expect(isUnavailableError(err)).toBe(false)
    })
  })

  describe('internalErrorResponse', () => {
    it('500 ERR_SRV_INTERNAL pour une exception non classée, avec le message historique', () => {
      const res = internalErrorResponse(new Error('boom'), 'Failed to get version') as any
      expect(res.status).toBe(500)
      expect(res.data).toEqual({ error: 'Failed to get version', code: 'ERR_SRV_INTERNAL' })
    })

    it('503 ERR_SRV_UNAVAILABLE quand une dépendance est injoignable', () => {
      const res = internalErrorResponse({ code: 'ECONNREFUSED' }, 'Failed to get version') as any
      expect(res.status).toBe(503)
      expect(res.data.code).toBe('ERR_SRV_UNAVAILABLE')
    })

    it('500, 503 et ApiError levée : private, no-store', () => {
      for (const err of [new Error('boom'), { code: 'ECONNREFUSED' }, new ApiError(403, 'ERR_UPLOAD_ALREADY_ONBOARDED', 'nope')]) {
        expect((internalErrorResponse(err) as any).headers?.['Cache-Control']).toBe('private, no-store')
      }
    })

    it("ne fait jamais fuiter le message de l'exception", () => {
      const res = internalErrorResponse(new Error('password authentication failed for user "app"')) as any
      expect(JSON.stringify(res.data)).not.toContain('password')
    })

    it('respecte une ApiError levée par le handler', () => {
      const res = internalErrorResponse(new ApiError(403, 'ERR_UPLOAD_ALREADY_ONBOARDED', 'nope')) as any
      expect(res.status).toBe(403)
      expect(res.data.code).toBe('ERR_UPLOAD_ALREADY_ONBOARDED')
    })

    it('propage le contexte (success: false pour les routes qui le renvoient)', () => {
      const res = internalErrorResponse(new Error('x'), 'Internal server error', { success: false }) as any
      expect(res.data.success).toBe(false)
    })
  })
})

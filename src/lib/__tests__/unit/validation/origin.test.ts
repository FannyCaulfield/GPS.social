import { afterEach, describe, expect, it, vi } from 'vitest'
import { contentTypeIs, isCrossSiteRequest } from '@/lib/validation/origin'

/** V3-19 : une requête qui écrit, venue d'un autre site, est refusée ; le Content-Type doit désigner le type attendu. */

function req(method: string, headers: Record<string, string>) {
  return { method, headers: new Headers(headers) }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isCrossSiteRequest', () => {
  it('GET, HEAD, OPTIONS : jamais contrôlés, même avec un Origin étranger', () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      expect(isCrossSiteRequest(req(method, { origin: 'https://evil.example', host: 'app.example' }))).toBe(false)
    }
  })

  it('sans Origin (curl, serveur à serveur) : accepté', () => {
    expect(isCrossSiteRequest(req('POST', { host: 'app.example' }))).toBe(false)
  })

  it('Origin = hôte de NEXTAUTH_URL : accepté, même derrière un proxy qui réécrit Host', () => {
    vi.stubEnv('NEXTAUTH_URL', 'https://gps.social')
    expect(isCrossSiteRequest(req('POST', { origin: 'https://gps.social', host: '127.0.0.1:3000' }))).toBe(false)
  })

  it('Origin = hôte de la requête (Host ou X-Forwarded-Host) : accepté', () => {
    vi.stubEnv('NEXTAUTH_URL', 'https://gps.social')
    expect(isCrossSiteRequest(req('POST', { origin: 'https://beta.example', host: 'beta.example' }))).toBe(false)
    expect(isCrossSiteRequest(req('DELETE', { origin: 'https://beta.example', host: '127.0.0.1:3000', 'x-forwarded-host': 'beta.example' }))).toBe(false)
  })

  it('un autre site, un sous-domaine voisin, un autre port : refusés', () => {
    vi.stubEnv('NEXTAUTH_URL', 'https://gps.social')
    for (const origin of ['https://evil.example', 'https://blog.gps.social', 'https://gps.social:8443']) {
      expect(isCrossSiteRequest(req('POST', { origin, host: 'gps.social' }))).toBe(true)
    }
  })

  it('Origin: null ou illisible : refusé', () => {
    vi.stubEnv('NEXTAUTH_URL', 'https://gps.social')
    expect(isCrossSiteRequest(req('POST', { origin: 'null', host: 'gps.social' }))).toBe(true)
    expect(isCrossSiteRequest(req('PATCH', { origin: 'pas une url', host: 'gps.social' }))).toBe(true)
  })

  it('casse de l’hôte ignorée', () => {
    vi.stubEnv('NEXTAUTH_URL', 'https://gps.social')
    expect(isCrossSiteRequest(req('POST', { origin: 'https://GPS.Social', host: 'gps.social' }))).toBe(false)
  })
})

describe('contentTypeIs', () => {
  it('le type, avec ou sans paramètres, quelle que soit la casse', () => {
    expect(contentTypeIs('application/json', 'application/json')).toBe(true)
    expect(contentTypeIs('application/json; charset=utf-8', 'application/json')).toBe(true)
    expect(contentTypeIs('Application/JSON', 'application/json')).toBe(true)
  })

  it('un type qui ne fait que contenir application/json : refusé', () => {
    expect(contentTypeIs('text/plain; x=application/json', 'application/json')).toBe(false)
    expect(contentTypeIs('application/jsonx', 'application/json')).toBe(false)
    expect(contentTypeIs('text/plain', 'application/json')).toBe(false)
    expect(contentTypeIs(null, 'application/json')).toBe(false)
    expect(contentTypeIs('', 'application/json')).toBe(false)
  })
})

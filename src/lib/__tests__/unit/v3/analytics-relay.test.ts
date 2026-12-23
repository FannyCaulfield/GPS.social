import type { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_BODY_BYTES, POST } from '@/app/api/op/api/send/route'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'
import { visitorCountry } from '@/lib/services/visitorCountry'

const SITE = 'site-de-test'

/**
 * La requête reçue par le relais (`/api/op/api/send`), et ce qu'il envoie à Umami (faux fetch). Le
 * navigateur pose `Content-Length` ; une `Request` de test non : on le pose comme lui.
 */
function relay(body: unknown, headers: Record<string, string>) {
  const sent = vi.fn(async () => new Response('{"cache":"t"}', { status: 200, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', sent)
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  // `next/server` est remplacé par une coquille dans les tests ; la route ne lit qu'une Request standard.
  const request = new Request('https://app.example/api/op/api/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(text)), ...headers },
    body: text,
  }) as unknown as NextRequest
  return { response: POST(request), sent }
}

/** Un événement du script d'Umami, tel qu'il le construit (`getPayload` + nom + données). */
function event(name: string | undefined, data?: unknown, extra: Record<string, unknown> = {}) {
  return {
    type: 'event',
    payload: {
      website: SITE,
      screen: '1440x900',
      language: 'fr-FR',
      title: 'GPS.social — l’app',
      hostname: 'app.example',
      url: 'https://app.example/fr/app/feed',
      referrer: '',
      ...(name ? { name } : {}),
      ...(data ? { data } : {}),
      ...extra,
    },
  }
}

beforeEach(() => {
  vi.stubEnv('UMAMI_WEBSITE_ID', SITE)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('visitorCountry (base hors ligne)', () => {
  it('rend le pays d’une adresse IPv4 et IPv6, XX sinon', async () => {
    expect(await visitorCountry('8.8.8.8')).toBe('US')
    expect(await visitorCountry('2a01:cb00::1')).toBe('FR')
    expect(await visitorCountry('127.0.0.1')).toBe('XX')
    expect(await visitorCountry('pas une adresse')).toBe('XX')
    expect(await visitorCountry(null)).toBe('XX')
  })
})

describe('le relais d’Umami', () => {
  it('ne transmet que le nécessaire : jamais les cookies', async () => {
    const { response, sent } = relay(
      event('feed_like_click', { network: 'bluesky' }),
      { Cookie: 'next-auth.session-token=secret', 'X-Real-IP': '8.8.8.8', 'User-Agent': 'UA', 'x-umami-cache': 'c' },
    )
    // Le navigateur a déjà son jeton de visite : 202 tout de suite, l'envoi part derrière (15/12/2026).
    expect((await response).status).toBe(202)
    const [url, init] = sent.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://gateway.umami.is/api/send')
    const headers = init.headers as Record<string, string>
    expect(Object.keys(headers).map((name) => name.toLowerCase()).sort()).toEqual(['content-type', 'user-agent', 'x-forwarded-for', 'x-umami-cache'])
    expect(headers['X-Forwarded-For']).toBe('8.8.8.8')
    // Un autre événement passe tel quel.
    expect(JSON.parse(init.body as string).payload.data).toEqual({ network: 'bluesky' })
  })

  it('avec le jeton de visite : répond sans attendre Umami, avec ce même jeton', async () => {
    let answer: (value: Response) => void = () => undefined
    const pending = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve }))
    vi.stubGlobal('fetch', pending)
    const text = JSON.stringify(event('feed_like_click'))
    const request = new Request('https://app.example/api/op/api/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(text)), 'X-Real-IP': '8.8.8.9', 'x-umami-cache': 'eyJh.eyJi.c2ln-_' },
      body: text,
    }) as unknown as NextRequest
    // Umami ne répond pas encore : la réponse est là quand même.
    const response = await POST(request)
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ cache: 'eyJh.eyJi.c2ln-_' })
    expect(pending).toHaveBeenCalledTimes(1)
    answer(new Response('{"cache":"t"}', { status: 200 }))
  })

  it('sans jeton (premier envoi d’une page), ou un jeton d’une autre forme : attend Umami et rend sa réponse', async () => {
    for (const headers of [{ 'X-Real-IP': '8.8.8.10' }, { 'X-Real-IP': '8.8.8.11', 'x-umami-cache': 'pas un jeton' }]) {
      const { response } = relay(event('feed_like_click'), headers)
      const answered = await response
      expect(answered.status).toBe(200)
      expect(await answered.json()).toEqual({ cache: 't' })
    }
  })

  it('visit_country reçoit le pays du visiteur, à la place de ce que le navigateur y met', async () => {
    const { response, sent } = relay(
      event('visit_country', { country: 'ZZ' }),
      { 'X-Real-IP': '2a01:cb00::1' },
    )
    await response
    const [, init] = sent.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string).payload.data).toEqual({ country: 'FR' })
  })

  it('prend l’adresse posée par nginx, pas une adresse ajoutée par le navigateur', async () => {
    const { response, sent } = relay(
      event('visit_country'),
      { 'X-Forwarded-For': '1.2.3.4, 8.8.8.8' },
    )
    await response
    const [, init] = sent.mock.calls[0] as unknown as [string, RequestInit]
    expect((init.headers as Record<string, string>)['X-Forwarded-For']).toBe('8.8.8.8')
    expect(JSON.parse(init.body as string).payload.data).toEqual({ country: 'US' })
  })

  it('envoie à l’Umami installé à côté de l’app quand UMAMI_HOST est posée', async () => {
    vi.stubEnv('UMAMI_HOST', 'http://127.0.0.1:3007/')
    const { response, sent } = relay(event('feed_like_click'), {})
    await response
    const [url] = sent.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:3007/api/send')
  })

  it('transmet une vue de page (sans nom)', async () => {
    const { response, sent } = relay(event(undefined), { 'X-Real-IP': '8.8.4.4' })
    expect((await response).status).toBe(200)
    expect(JSON.parse((sent.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).payload.url).toBe('https://app.example/fr/app/feed')
  })

  it('refuse sans Content-Length, ou au-delà de la taille, sans lire le corps ni relayer', async () => {
    const sent = vi.fn()
    vi.stubGlobal('fetch', sent)
    const sansLongueur = new Request('https://app.example/api/op/api/send', { method: 'POST', body: JSON.stringify(event('feed_like_click')) })
    expect((await POST(sansLongueur as unknown as NextRequest)).status).toBe(400)
    const text = vi.fn(async () => '')
    const tropGros = { headers: new Headers({ 'Content-Length': String(MAX_BODY_BYTES + 1) }), text } as unknown as NextRequest
    expect((await POST(tropGros)).status).toBe(400)
    expect(text).not.toHaveBeenCalled()
    expect(sent).not.toHaveBeenCalled()
  })

  it.each([
    ['un nom hors de la liste', event('pas_un_evenement')],
    ['un nom balisé', event('<img src=x onerror=alert(1)>')],
    ['un autre site', { ...event('feed_like_click'), payload: { ...event('feed_like_click').payload, website: 'autre-site' } }],
    ['un champ inconnu', event('feed_like_click', undefined, { cookie: 'x' })],
    ['un autre type que event', { ...event(undefined), type: 'identify' }],
    ['des données imbriquées', event('feed_like_click', { network: { deep: 1 } })],
    ['une valeur balisée', event('feed_like_click', { network: '<script>' })],
    ['des données sans nom', event(undefined, { network: 'bluesky' })],
    ['trop de données', event('feed_like_click', Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, i])))],
    ['un JSON illisible', '{pas du json'],
  ])('refuse %s : 400, rien ne part', async (_cas, body) => {
    const { response, sent } = relay(body, { 'X-Real-IP': '9.9.9.9' })
    expect((await response).status).toBe(400)
    expect(sent).not.toHaveBeenCalled()
  })

  it('limite les envois par adresse, une autre adresse passe', async () => {
    const { maxRequests } = RATE_LIMIT_CONFIGS['/api/op/api/send']
    for (let i = 0; i < maxRequests; i += 1) {
      expect((await relay(event('feed_like_click'), { 'X-Real-IP': '203.0.113.50' }).response).status).toBe(200)
    }
    const { response, sent } = relay(event('feed_like_click'), { 'X-Real-IP': '203.0.113.50', 'X-Forwarded-For': '203.0.113.51' })
    expect((await response).status).toBe(429)
    expect(sent).not.toHaveBeenCalled()
    expect((await relay(event('feed_like_click'), { 'X-Real-IP': '203.0.113.52' }).response).status).toBe(200)
  })

  it('transmet les mesures de performance d’une page (data-performance)', async () => {
    const body = { type: 'performance', payload: { ...event(undefined).payload, ttfb: 120, fcp: 640.5, lcp: 1800, inp: 96, cls: 0.02, duration: 15234 } }
    const { response, sent } = relay(body, { 'X-Real-IP': '8.8.4.4' })
    expect((await response).status).toBe(200)
    const forwarded = JSON.parse((sent.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(forwarded).toEqual(body)
  })

  it('transmet les mesures d’une page atteinte dans l’app (sans TTFB, FCP ni LCP)', async () => {
    const { response } = relay({ type: 'performance', payload: { ...event(undefined).payload, cls: 0, inp: 40 } }, { 'X-Real-IP': '8.8.4.4' })
    expect((await response).status).toBe(200)
  })

  it.each([
    ['un nom', { type: 'performance', payload: { ...event('feed_like_click').payload, lcp: 1000 } }],
    ['des données', { type: 'performance', payload: { ...event(undefined).payload, data: { network: 'bluesky' }, lcp: 1000 } }],
    ['un champ inconnu', { type: 'performance', payload: { ...event(undefined).payload, lcp: 1000, cookie: 'x' } }],
    ['un temps au-delà de 60 s', { type: 'performance', payload: { ...event(undefined).payload, lcp: 60_001 } }],
    ['un temps négatif', { type: 'performance', payload: { ...event(undefined).payload, ttfb: -1 } }],
    ['un CLS au-delà de 100', { type: 'performance', payload: { ...event(undefined).payload, cls: 101 } }],
    ['un temps en texte', { type: 'performance', payload: { ...event(undefined).payload, lcp: '1000' } }],
    ['un autre site', { type: 'performance', payload: { ...event(undefined).payload, website: 'autre-site', lcp: 1000 } }],
    ['une mesure dans un événement', event('feed_like_click', undefined, { lcp: 1000 })],
  ])('refuse une performance avec %s : 400, rien ne part', async (_cas, body) => {
    const { response, sent } = relay(body, { 'X-Real-IP': '9.9.9.8' })
    expect((await response).status).toBe(400)
    expect(sent).not.toHaveBeenCalled()
  })

  it('refuse un envoi vide', async () => {
    const sent = vi.fn()
    vi.stubGlobal('fetch', sent)
    const response = await POST(new Request('https://app.example/api/op/api/send', { method: 'POST', body: '' }) as unknown as NextRequest)
    expect(response.status).toBe(400)
    expect(sent).not.toHaveBeenCalled()
  })
})

describe('le relais d’Umami : les textes libres, l’e-mail et les curseurs de l’avis des beta testeurs', () => {
  const TEXT = 'J’aimerais suivre mes collègues, c’est génial ! « Bravo » — vraiment ? (100 %) 🙂'
  const future = (data: Record<string, unknown>) =>
    event('beta_survey_future_sent', { wanted: 'instagram_threads', version: 'abc1234', ...data })
  let ip = 0
  const nextIp = () => ({ 'X-Real-IP': `198.51.100.${(ip += 1) % 250}` })

  /** Chaque texte libre du cadrage du 20/11, sur son événement. */
  const FREE: [string, string][] = [
    ['beta_survey_context_sent', 'reason_other'],
    ['beta_survey_context_sent', 'networks_other'],
    ['beta_survey_experience_sent', 'blockers_other'],
    ['beta_survey_rating_sent', 'friction'],
    ['beta_survey_trust_sent', 'reassure'],
    ['beta_survey_trust_sent', 'nps_why'],
    ['beta_survey_future_sent', 'future_use'],
    ['beta_survey_future_sent', 'wanted_other'],
    ['beta_survey_future_sent', 'one_thing'],
    ['beta_survey_future_sent', 'other_feedback'],
  ]

  it('accepte un texte accentué et ponctué sur les clés de la partie, et le transmet tel quel', async () => {
    const { response, sent } = relay(future({ future_use: TEXT, one_thing: TEXT, other_feedback: TEXT, interview_email: 'prenom.nom@exemple.fr' }), nextIp())
    expect((await response).status).toBe(200)
    const [, init] = sent.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string).payload.data).toEqual({
      wanted: 'instagram_threads',
      version: 'abc1234',
      future_use: TEXT,
      one_thing: TEXT,
      other_feedback: TEXT,
      interview_email: 'prenom.nom@exemple.fr',
    })
  })

  it.each(FREE)('accepte un texte libre sur %s → %s', async (name, key) => {
    expect((await relay(event(name, { [key]: TEXT, version: 'v' }), nextIp()).response).status).toBe(200)
  })

  it.each(FREE)('refuse le texte libre de %s → %s sur les autres événements', async (name, key) => {
    for (const other of ['beta_survey_context_sent', 'beta_survey_experience_sent', 'beta_survey_rating_sent', 'beta_survey_trust_sent', 'beta_survey_future_sent', 'feed_like_click']) {
      if (other === name) continue
      // L'ancien format (quatre parties, jusqu'au 17/12) : `friction` reste accepté sur `experience`.
      if (other === 'beta_survey_experience_sent' && key === 'friction') continue
      const { response, sent } = relay(event(other, { [key]: TEXT }), nextIp())
      expect((await response).status).toBe(400)
      expect(sent).not.toHaveBeenCalled()
    }
  })

  it('accepte 500 caractères', async () => {
    expect((await relay(future({ one_thing: 'é'.repeat(500) }), nextIp()).response).status).toBe(200)
  })

  it('les curseurs passent en nombres entiers dans leurs bornes, sur l’événement de leur partie', async () => {
    const ok = [
      event('beta_survey_rating_sent', { scale_interface: 1, scale_content: 5, scale_navigation: 3, scale_reliability: 4, friction: TEXT }),
      event('beta_survey_trust_sent', { trust: 2, nps: 0 }),
      event('beta_survey_trust_sent', { trust: 5, nps: 10 }),
    ]
    for (const body of ok) expect((await relay(body, nextIp()).response).status).toBe(200)
  })

  it('l’ancien format (quatre parties) : les quatre notes et « friction » encore acceptés sur experience (page ouverte avant le déploiement)', async () => {
    const old = event('beta_survey_experience_sent', {
      success: 'partly',
      blockers: 'long_other',
      scale_interface: 1,
      scale_content: 5,
      scale_navigation: 3,
      scale_reliability: 4,
      friction: TEXT,
    })
    expect((await relay(old, nextIp()).response).status).toBe(200)
  })

  it.each([
    ['un curseur hors de ses bornes', event('beta_survey_trust_sent', { nps: 11 })],
    ['un curseur sous sa borne', event('beta_survey_rating_sent', { scale_interface: 0 })],
    ['un curseur sous sa borne, ancien format', event('beta_survey_experience_sent', { scale_interface: 0 })],
    ['une note de l’expérience sur une autre partie', event('beta_survey_trust_sent', { scale_interface: 4 })],
    ['une note de l’expérience sur la première partie', event('beta_survey_context_sent', { scale_content: 4 })],
    ['un curseur décimal', event('beta_survey_trust_sent', { trust: 2.5 })],
    ['un curseur en texte', event('beta_survey_trust_sent', { trust: '3' })],
    ['un curseur sur une autre partie', event('beta_survey_future_sent', { nps: 9 })],
  ])('refuse %s : 400, rien ne part', async (_cas, body) => {
    const { response, sent } = relay(body, nextIp())
    expect((await response).status).toBe(400)
    expect(sent).not.toHaveBeenCalled()
  })

  it.each([
    ['au-delà de 500 caractères', future({ one_thing: 'é'.repeat(501) })],
    ['un retour à la ligne', future({ one_thing: 'ligne 1\nligne 2' })],
    ['un caractère de contrôle', future({ other_feedback: 'a\u0007b' })],
    ['sur une clé à codes du même événement', future({ wanted: TEXT })],
    ['sur une clé inventée du même événement', future({ comment: TEXT })],
    ['« Précisez » d’une question sans « Autre »', event('beta_survey_experience_sent', { success_other: TEXT })],
    ['sur un ancien événement de l’avis', event('beta_survey_1_future_sent', { one_thing: TEXT })],
    ['sur un ancien événement, même sans texte', event('beta_survey_1_you_sent', { skill: 'expert' })],
    ['un e-mail invalide', future({ interview_email: 'prenom@exemple' })],
    ['un e-mail avec un espace', future({ interview_email: 'pre nom@exemple.fr' })],
    ['un e-mail trop long', future({ interview_email: `${'a'.repeat(64)}@${'b'.repeat(188)}.fr` })],
    ['un e-mail sur une autre partie', event('beta_survey_trust_sent', { interview_email: 'prenom@exemple.fr' })],
    ['un e-mail sur un autre événement', event('feed_like_click', { interview_email: 'prenom@exemple.fr' })],
  ])('refuse %s : 400, rien ne part', async (_cas, body) => {
    const { response, sent } = relay(body, nextIp())
    expect((await response).status).toBe(400)
    expect(sent).not.toHaveBeenCalled()
  })

  it('un e-mail de 254 caractères passe', async () => {
    expect((await relay(future({ interview_email: `${'a'.repeat(64)}@${'b'.repeat(186)}.fr` }), nextIp()).response).status).toBe(200)
  })
})

describe('relais Umami : la saisie d’une recherche sans résultat (Fanny, 18/12 et 22/12)', () => {
  let ip = 0
  const fresh = () => ({ 'X-Real-IP': `198.51.100.${++ip}` })

  it('accepte la saisie, accentuée et ponctuée, quand la recherche de l’app ou celle de /discover ne trouve rien', async () => {
    for (const name of ['search_no_result', 'discover_search_no_result']) {
      const { response, sent } = relay(event(name, { length: 14, query: 'Hélène d’Arc 🌍' }), fresh())
      expect((await response).status).toBe(200)
      const [, init] = sent.mock.calls[0] as unknown as [string, RequestInit]
      expect(JSON.parse(init.body as string).payload.data.query).toBe('Hélène d’Arc 🌍')
    }
  })

  it('refuse la saisie sur tout autre événement, même en texte simple', async () => {
    for (const other of ['search_query', 'search_posts_empty', 'discover_search_query']) {
      const { response, sent } = relay(event(other, { query: 'martin' }), fresh())
      expect((await response).status).toBe(400)
      expect(sent).not.toHaveBeenCalled()
    }
  })

  it('refuse plus de 64 caractères, un caractère de contrôle, une saisie vide', async () => {
    for (const query of ['a'.repeat(65), 'mar\ntin', '']) {
      expect((await relay(event('search_no_result', { list: 'all', length: 3, query }), fresh()).response).status).toBe(400)
    }
    expect((await relay(event('search_no_result', { list: 'all', length: 64, query: 'é'.repeat(64) }), fresh()).response).status).toBe(200)
  })
})

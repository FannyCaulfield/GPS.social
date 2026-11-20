import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit'

/**
 * POST /api/contents/report — signaler un post d'un feed (F15 C2a).
 * Route, service et envoi (mail, Telegram) réels ; middleware, repository, nodemailer, logger et
 * `fetch` mockés (`TEST_SKIP_DB=1`). Rien ici ne parle à Telegram ni à un SMTP. La table
 * network.feed_reports (migration 061) est testée sur vraie base dans pg-feed-reports.test.ts.
 * `NextResponse.json` est mocké par setup.ts : la réponse est `{ data, status? }`.
 */

const mockCreate = vi.fn()
const mockListReported = vi.fn()
const mockCreateTransport = vi.fn()
const mockSendMail = vi.fn()
const mockFetch = vi.fn()
const log = { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn(), logDebug: vi.fn() }

vi.mock('@/lib/validation/middleware', () => ({
  withValidation: (_schema: unknown, handler: (request: any, data: any, session: any) => Promise<any>) => {
    return async (request: any, data: any, session: any) => handler(request, data, session)
  },
}))
vi.mock('@/lib/repositories/network/pg-feed-reports-repository', () => ({
  pgFeedReportsRepository: { create: mockCreate, listReportedUris: mockListReported },
}))
vi.mock('nodemailer', () => ({ default: { createTransport: mockCreateTransport } }))
vi.mock('@/lib/log_utils', () => ({ default: log }))

const SESSION = { user: { id: 'user-1' } }
const TOKEN = '123456:jeton-du-bot-a-ne-jamais-journaliser'
const DID = 'did:plc:zyxwvutsrqponmlkjihgfedc'
const AT_URI = `at://${DID}/app.bsky.feed.post/3lpost`
const POST_URL = `https://bsky.app/profile/${DID}/post/3lpost`
const STATUS_URL = 'https://mamot.fr/@mediapart/113000000000000042'

const request = () => ({ nextUrl: { searchParams: new URLSearchParams() } })

async function report(body: unknown, session: any = SESSION) {
  const { POST } = await import('@/app/api/contents/report/route')
  return (POST as any)(request(), body, session)
}

/** Le mail et Telegram partent sans être attendus par la route : on laisse la file se vider. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const logged = () => JSON.stringify([...log.logError.mock.calls, ...log.logWarning.mock.calls])

beforeEach(() => {
  vi.stubEnv('SMTP_HOST', 'smtp.example.org')
  vi.stubEnv('EMAIL_USER', 'support@example.org')
  vi.stubEnv('EMAIL_PASS', 'mot-de-passe')
  vi.stubEnv('TELEGRAM_BOT_TOKEN', TOKEN)
  vi.stubEnv('TELEGRAM_CHAT_ID', '-1001234')
  vi.stubGlobal('fetch', mockFetch)
  for (const mock of [mockCreate, mockListReported, mockCreateTransport, mockSendMail, mockFetch, ...Object.values(log)]) {
    mock.mockReset()
  }
  mockCreate.mockResolvedValue(42)
  mockCreateTransport.mockReturnValue({ sendMail: mockSendMail })
  mockSendMail.mockResolvedValue({})
  mockFetch.mockResolvedValue({ ok: true, status: 200 })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('POST /api/contents/report', () => {
  it('401 sans session : rien écrit, rien envoyé', async () => {
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' }, null)
    await settle()
    expect(response.status).toBe(401)
    expect(response.data.code).toBe('ERR_AUTH_REQUIRED')
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockSendMail).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it.each([
    ['motif inconnu', { platform: 'bluesky', uri: AT_URI, reason: 'boring' }],
    ['motif absent', { platform: 'bluesky', uri: AT_URI }],
    ['uri d’un autre réseau', { platform: 'mastodon', uri: AT_URI, reason: 'spam' }],
    ['« Autre » sans commentaire', { platform: 'bluesky', uri: AT_URI, reason: 'other' }],
    ['« Autre » avec un commentaire vide', { platform: 'bluesky', uri: AT_URI, reason: 'other', comment: '   ' }],
    ['commentaire trop long', { platform: 'bluesky', uri: AT_URI, reason: 'spam', comment: 'a'.repeat(501) }],
    ['champ en trop', { platform: 'bluesky', uri: AT_URI, reason: 'spam', author: 'did:plc:x' }],
    ['vidéo : une adresse qui n’est pas celle d’une vidéo YouTube', { platform: 'youtube', uri: 'https://example.org/watch?v=dQw4w9WgXcQ', reason: 'spam' }],
  ])('400 ERR_SRV_VALIDATION : %s', async (_label, body) => {
    const response = await report(body)
    await settle()
    expect(response.status).toBe(400)
    expect(response.data.code).toBe('ERR_SRV_VALIDATION')
    expect(mockCreate).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('premier envoi : une ligne, un mail, un message Telegram', async () => {
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'harassment', comment: ' C\'est "limite" -- vraiment ; #non ' })
    await settle()

    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({ platform: 'bluesky', uri: AT_URI, reported: true })

    // La ligne : la personne de la session, le lien et l'auteur tirés de l'uri, le commentaire tel que saisi.
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockCreate).toHaveBeenCalledWith({
      userId: 'user-1', platform: 'bluesky', uri: AT_URI, postUrl: POST_URL, author: DID,
      reason: 'harassment', comment: 'C\'est "limite" -- vraiment ; #non',
    })

    // Le mail : au support, en texte brut seulement, sans la personne qui signale.
    expect(mockSendMail).toHaveBeenCalledTimes(1)
    const mail = mockSendMail.mock.calls[0][0]
    expect(mail.to).toBe('support@example.org')
    expect(mail.subject).toBe('Signalement nº 42 : harcèlement')
    expect(mail.text).toContain(POST_URL)
    expect(mail.text).toContain('C\'est "limite" -- vraiment ; #non')
    expect(mail.html).toBeUndefined()
    expect(JSON.stringify(mail)).not.toContain('user-1')

    // Telegram : numéro, motif, lien ; ni la personne, ni le commentaire ; aperçu du lien coupé.
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`)
    const sent = JSON.parse(init.body)
    expect(sent.chat_id).toBe('-1001234')
    expect(sent.text).toBe(`Signalement nº 42\nMotif : harcèlement\nRéseau : Bluesky\n${POST_URL}`)
    expect(sent.link_preview_options).toEqual({ is_disabled: true })
    expect(init.body).not.toContain('user-1')
    expect(init.body).not.toContain('limite')

    expect(log.logError).not.toHaveBeenCalled()
  })

  it('une vidéo YouTube (Y3) : une ligne `youtube`, le lien de la vidéo, l’auteur en libellé fixe', async () => {
    const video = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
    const response = await report({ platform: 'youtube', uri: video, reason: 'illegal' })
    await settle()
    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({ platform: 'youtube', uri: video, reported: true })
    expect(mockCreate).toHaveBeenCalledWith({
      userId: 'user-1', platform: 'youtube', uri: video, postUrl: video,
      author: 'personne morale (chaîne YouTube : voir le lien)', reason: 'illegal', comment: null,
    })
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).text).toContain('Réseau : YouTube')
  })

  it('second envoi par la même personne : même réponse, ni mail ni message de plus', async () => {
    mockCreate.mockResolvedValue(null)
    const response = await report({ platform: 'mastodon', uri: STATUS_URL, reason: 'spam' })
    await settle()

    expect(response.status ?? 200).toBe(200)
    expect(response.data).toEqual({ platform: 'mastodon', uri: STATUS_URL, reported: true })
    expect(mockCreate).toHaveBeenCalledTimes(1)
    expect(mockSendMail).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('sans commentaire : null en base', async () => {
    await report({ platform: 'mastodon', uri: STATUS_URL, reason: 'spam' })
    await settle()
    expect(mockCreate.mock.calls[0][0]).toMatchObject({ postUrl: STATUS_URL, author: '@mediapart@mamot.fr', comment: null })
  })

  it('mail en échec : la route répond quand même, erreur au journal, Telegram part', async () => {
    mockSendMail.mockRejectedValue(new Error('connect ECONNREFUSED'))
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' })
    await settle()

    expect(response.data).toEqual({ platform: 'bluesky', uri: AT_URI, reported: true })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(log.logError).toHaveBeenCalledTimes(1)
    expect(log.logError.mock.calls[0][0]).toBe('FeedReport')
    expect(log.logError.mock.calls[0][2]).toContain('mail NOT sent')
  })

  it('Telegram en échec (HTTP) : la route répond quand même, erreur au journal sans le jeton, mail parti', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 502 })
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' })
    await settle()

    expect(response.data.reported).toBe(true)
    expect(mockSendMail).toHaveBeenCalledTimes(1)
    expect(log.logError).toHaveBeenCalledTimes(1)
    expect(log.logError.mock.calls[0][2]).toContain('HTTP 502')
    expect(logged()).not.toContain(TOKEN)
  })

  it('Telegram en échec (réseau) : jamais rejoué, et le jeton n’est pas journalisé même si l’erreur le cite', async () => {
    mockFetch.mockRejectedValue(new Error(`request to https://api.telegram.org/bot${TOKEN}/sendMessage failed`))
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' })
    await settle()

    expect(response.data.reported).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(log.logError).toHaveBeenCalledTimes(1)
    expect(logged()).not.toContain(TOKEN)
    expect(logged()).toContain('[secret]')
  })

  it.each([['TELEGRAM_BOT_TOKEN'], ['TELEGRAM_CHAT_ID']])('%s absente : pas d’appel à Telegram, sans erreur ; le mail part', async (name) => {
    vi.stubEnv(name, '')
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' })
    await settle()

    expect(response.data.reported).toBe(true)
    expect(mockFetch).not.toHaveBeenCalled()
    expect(mockSendMail).toHaveBeenCalledTimes(1)
    expect(log.logError).not.toHaveBeenCalled()
  })

  it('SMTP non configuré : pas de mail, sans erreur ; Telegram part', async () => {
    vi.stubEnv('SMTP_HOST', '')
    await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' })
    await settle()

    expect(mockCreateTransport).not.toHaveBeenCalled()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(log.logError).not.toHaveBeenCalled()
  })

  it('écriture en échec (061 absente) → 500, rien envoyé', async () => {
    mockCreate.mockRejectedValue(new Error('relation "network.feed_reports" does not exist'))
    const response = await report({ platform: 'bluesky', uri: AT_URI, reason: 'spam' })
    await settle()

    expect(response.status).toBe(500)
    expect(response.data.code).toBe('ERR_SRV_INTERNAL')
    expect(mockSendMail).not.toHaveBeenCalled()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('limite de débit : 30 / 5 min par personne', () => {
    expect(RATE_LIMIT_CONFIGS['/api/contents/report']).toMatchObject({ windowMs: 5 * 60 * 1000, maxRequests: 30, identifier: 'userId' })
  })
})

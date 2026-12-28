import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Le dernier post de la carte de profil (feedAuthorService.getLastPost) : ce peut être une vidéo
 * YouTube du membre, montrée par sa capture (service 022, 28/10). Sans base : les deux
 * dépôts sont simulés.
 */
const fetchAuthorPost = vi.fn()
const getConsentingOwner = vi.fn()
const fetchPublicAccountPosts = vi.fn()
const getUnregisteredPublicAccount = vi.fn()

vi.mock('@/lib/repositories/content/feed-api-repository', () => ({
  feedApiRepository: {
    fetchAuthorPost: (owner: string) => fetchAuthorPost(owner),
    fetchPublicAccountPosts: (id: string, limit: number) => fetchPublicAccountPosts(id, limit),
  },
}))
vi.mock('@/lib/repositories/network/pg-feed-author-repository', () => ({
  pgFeedAuthorRepository: {
    getConsentingOwner: (identity: string) => getConsentingOwner(identity),
    getUnregisteredPublicAccount: (key: string) => getUnregisteredPublicAccount(key),
  },
}))
vi.mock('@/lib/repositories/network/pg-my-network-repository', () => ({ pgMyNetworkRepository: {} }))
vi.mock('@/lib/services/memberLinkedinService', () => ({ linkedinAccountsOf: vi.fn(async () => new Map()) }))

const IDENTITY = '00000000-0000-4000-8000-000000000001'
const KEY = `i:${IDENTITY}`
const ORG = 'cbeb1aef-8b0a-4866-95d6-e0724f52675c'
const ORG_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3mxbsteabti2x'
const ORG_POST = {
  platform: 'bluesky', uri: ORG_URI, url: 'https://bsky.app/profile/legorafi.bsky.social/post/3mxbsteabti2x', handle: 'legorafi.bsky.social',
  display_name: 'Le Gorafi', text: 'Un titre', created_at: '2026-12-28T09:00:00Z', likes: 1, reposts: 0, replies: 0, score: 1, public_account_id: ORG,
}
const VIDEO_URL = 'https://www.youtube.com/watch?v=vidmember01'
const MEMBER_VIDEO = {
  platform: 'youtube', uri: VIDEO_URL, url: VIDEO_URL, handle: 'flora.bsky.social', display_name: 'Flora',
  text: 'Ma vidéo', created_at: '2026-10-28T09:00:00Z', likes: 0, reposts: 0, replies: 0, views: 12,
  author_platform: 'bluesky', author_id: 'did:plc:abcdefghijklmnopqrstuvwx', channel_handle: 'florafougeard1408',
  media: [{ url: 'https://i.ytimg.com/vi/vidmember01/hqdefault.jpg', type: 'video/youtube', alt: 'Ma vidéo' }],
}

describe('feedAuthorService.getLastPost', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getConsentingOwner.mockResolvedValue('owner-1')
    getUnregisteredPublicAccount.mockResolvedValue(null)
  })

  it('rend la vidéo du membre quand c’est son contenu le plus récent, avec sa vignette et ses vues', async () => {
    fetchAuthorPost.mockResolvedValue(MEMBER_VIDEO)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(KEY)).toMatchObject({
      platform: 'youtube', url: VIDEO_URL, views: 12, author: { platform: 'bluesky' },
      media: [{ url: 'https://i.ytimg.com/vi/vidmember01/hqdefault.jpg' }],
    })
  })

  it('écarte une vidéo sans compte auteur (celle d’une personne morale)', async () => {
    const { author_platform: _p, author_id: _i, ...publicVideo } = MEMBER_VIDEO
    fetchAuthorPost.mockResolvedValue(publicVideo)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(KEY)).toBeNull()
  })

  it('personne morale sans identité (clé x:) : son dernier post, par sa fiche, sans chercher de membre', async () => {
    getUnregisteredPublicAccount.mockResolvedValue(ORG)
    fetchPublicAccountPosts.mockResolvedValue([ORG_POST])
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    const post = await feedAuthorService.getLastPost('x:492648852')
    expect(getUnregisteredPublicAccount).toHaveBeenCalledWith('x:492648852')
    expect(fetchPublicAccountPosts).toHaveBeenCalledWith(ORG, 1)
    expect(getConsentingOwner).not.toHaveBeenCalled()
    expect(fetchAuthorPost).not.toHaveBeenCalled()
    expect(post).toMatchObject({ platform: 'bluesky', uri: ORG_URI, displayName: 'Le Gorafi' })
    // L'id de la fiche ne part jamais à l'écran.
    expect(JSON.stringify(post)).not.toContain(ORG)
  })

  it('identité sans membre : le post de sa fiche', async () => {
    getConsentingOwner.mockResolvedValue(null)
    getUnregisteredPublicAccount.mockResolvedValue(ORG)
    fetchPublicAccountPosts.mockResolvedValue([ORG_POST])
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(KEY)).toMatchObject({ uri: ORG_URI })
    expect(getUnregisteredPublicAccount).toHaveBeenCalledWith(KEY)
  })

  it('un membre qui partage ses posts : jamais la fiche, même s’il en a une et aucun post', async () => {
    fetchAuthorPost.mockResolvedValue(null)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(KEY)).toBeNull()
    expect(getUnregisteredPublicAccount).not.toHaveBeenCalled()
  })

  it('aucun post (service pas à jour compris) : null ; service en panne : getLastPostOrNull rend null', async () => {
    getUnregisteredPublicAccount.mockResolvedValue(ORG)
    fetchPublicAccountPosts.mockResolvedValueOnce([])
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost('x:492648852')).toBeNull()
    fetchPublicAccountPosts.mockRejectedValueOnce(new Error('down'))
    expect(await feedAuthorService.getLastPostOrNull('user-1', 'x:492648852')).toBeNull()
  })

  it('personne qui ne partage pas ses posts : null, sans appel au service', async () => {
    getConsentingOwner.mockResolvedValue(null)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(KEY)).toBeNull()
    expect(fetchAuthorPost).not.toHaveBeenCalled()
    expect(fetchPublicAccountPosts).not.toHaveBeenCalled()
  })
})

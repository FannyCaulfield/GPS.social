import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Le dernier post de la carte de profil (feedAuthorService.getLastPost) : ce peut être une vidéo
 * YouTube du membre, montrée par sa capture (service 022, 28/10). Sans base : les deux
 * dépôts sont simulés.
 */
const fetchAuthorPost = vi.fn()
const getConsentingOwner = vi.fn()

vi.mock('@/lib/repositories/content/feed-api-repository', () => ({
  feedApiRepository: { fetchAuthorPost: (owner: string) => fetchAuthorPost(owner) },
}))
vi.mock('@/lib/repositories/network/pg-feed-author-repository', () => ({
  pgFeedAuthorRepository: { getConsentingOwner: (identity: string) => getConsentingOwner(identity) },
}))
vi.mock('@/lib/repositories/network/pg-my-network-repository', () => ({ pgMyNetworkRepository: {} }))
vi.mock('@/lib/services/memberLinkedinService', () => ({ linkedinAccountsOf: vi.fn(async () => new Map()) }))

const IDENTITY = '00000000-0000-4000-8000-000000000001'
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
  })

  it('rend la vidéo du membre quand c’est son contenu le plus récent, avec sa vignette et ses vues', async () => {
    fetchAuthorPost.mockResolvedValue(MEMBER_VIDEO)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(IDENTITY)).toMatchObject({
      platform: 'youtube', url: VIDEO_URL, views: 12, author: { platform: 'bluesky' },
      media: [{ url: 'https://i.ytimg.com/vi/vidmember01/hqdefault.jpg' }],
    })
  })

  it('écarte une vidéo sans compte auteur (celle d’une personne morale)', async () => {
    const { author_platform: _p, author_id: _i, ...publicVideo } = MEMBER_VIDEO
    fetchAuthorPost.mockResolvedValue(publicVideo)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(IDENTITY)).toBeNull()
  })

  it('personne qui ne partage pas ses posts : null, sans appel au service', async () => {
    getConsentingOwner.mockResolvedValue(null)
    const { feedAuthorService } = await import('@/lib/services/feedAuthorService')
    expect(await feedAuthorService.getLastPost(IDENTITY)).toBeNull()
    expect(fetchAuthorPost).not.toHaveBeenCalled()
  })
})

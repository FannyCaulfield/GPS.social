import { describe, expect, it } from 'vitest'
import type { FeedNetworkPost } from '@/lib/types/feed'
import type { FeedAuthorProfile } from '@/lib/types/feedAuthor'
import type { MyNetworkFollowTarget } from '@/lib/types/myNetwork'
import {
  authorLastPost,
  FeedAuthorBodySchema,
  feedAuthorLookup,
  feedProfileAction,
  followNetworksLabel,
  provisionalProfile,
} from '@/lib/v3/feedAuthor'

/** Carte de profil d'un auteur du feed et Suivre (F8) — règles pures. */

const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const BSKY_URI = `at://${DID}/app.bsky.feed.post/3mxbsteabti2x`
const MASTO_URI = 'https://piaille.fr/@politis/117399327480783860'

const target = (network: 'bluesky' | 'mastodon', status: MyNetworkFollowTarget['status']): MyNetworkFollowTarget => ({
  network, accountId: 'id', handle: 'h', instance: network === 'mastodon' ? 'piaille.fr' : null, status,
})

const profile = (targets: MyNetworkFollowTarget[], over: Partial<FeedAuthorProfile> = {}): FeedAuthorProfile => ({
  id: 'i:1', name: 'Politis', avatarUrl: null, community: null, relation: null, accounts: [],
  follow: { identityId: '00000000-0000-4000-8000-000000000001', nodeId: null, targets },
  becameFollowableAt: null, commonRelations: null, self: false, ...over,
})

const BOTH = { bluesky: true, mastodon: true }
const BSKY_ONLY = { bluesky: true, mastodon: false }
const NONE = { bluesky: false, mastodon: false }

describe('désigner l’auteur', () => {
  it('Bluesky : le DID de l’uri ; le pseudo en plus s’il n’est pas un DID', () => {
    expect(feedAuthorLookup('bluesky', BSKY_URI, 'politis.fr')).toEqual({ platform: 'bluesky', accountId: DID, username: 'politis.fr', instance: null })
    expect(feedAuthorLookup('bluesky', BSKY_URI, DID)).toEqual({ platform: 'bluesky', accountId: DID, username: null, instance: null })
    expect(feedAuthorLookup('bluesky', BSKY_URI, '')).toMatchObject({ accountId: DID })
  })

  it('Mastodon : nom@instance du pseudo, instance en minuscules, jamais d’identifiant de compte', () => {
    expect(feedAuthorLookup('mastodon', MASTO_URI, 'politis@Piaille.FR')).toEqual({ platform: 'mastodon', accountId: null, username: 'politis', instance: 'piaille.fr' })
    expect(feedAuthorLookup('mastodon', MASTO_URI, '@politis@piaille.fr')).toMatchObject({ username: 'politis', instance: 'piaille.fr' })
  })

  it('Mastodon sans instance dans le pseudo : l’hôte de l’adresse du statut', () => {
    expect(feedAuthorLookup('mastodon', MASTO_URI, 'politis')).toMatchObject({ username: 'politis', instance: 'piaille.fr' })
    expect(feedAuthorLookup('mastodon', MASTO_URI, '')).toMatchObject({ username: 'politis', instance: 'piaille.fr' })
  })

  it('rien qui désigne un compte : null', () => {
    expect(feedAuthorLookup('mastodon', 'https://misskey.example/notes/abc', '')).toBeNull()
    expect(feedAuthorLookup('mastodon', MASTO_URI, 'politis@-bad-')).toBeNull()
  })

  it('le corps de la route : uri du bon réseau, pseudo bien formé, aucun champ en trop', () => {
    expect(FeedAuthorBodySchema.safeParse({ platform: 'bluesky', uri: BSKY_URI, handle: 'politis.fr' }).success).toBe(true)
    expect(FeedAuthorBodySchema.safeParse({ platform: 'mastodon', uri: MASTO_URI, handle: 'politis@xn--pilot-gra.example' }).success).toBe(true)
    expect(FeedAuthorBodySchema.safeParse({ platform: 'mastodon', uri: MASTO_URI, handle: '' }).success).toBe(true)
    for (const body of [
      { platform: 'bluesky', uri: MASTO_URI, handle: 'x' },
      { platform: 'mastodon', uri: BSKY_URI, handle: 'x' },
      { platform: 'bluesky', uri: BSKY_URI, handle: "x'; DROP TABLE" },
      { platform: 'bluesky', uri: BSKY_URI, handle: 'a b' },
      { platform: 'twitter', uri: BSKY_URI, handle: 'x' },
      { platform: 'bluesky', uri: BSKY_URI, handle: 'x', identityId: '00000000-0000-4000-8000-000000000001' },
      { platform: 'bluesky', uri: BSKY_URI },
    ]) {
      expect(FeedAuthorBodySchema.safeParse(body).success).toBe(false)
    }
  })
})

describe('le bouton de la carte', () => {
  it('suivable sur un réseau lié : « Suivre », sur les réseaux liés seulement', () => {
    expect(feedProfileAction(profile([target('bluesky', 'available'), target('mastodon', 'available')]), BOTH))
      .toEqual({ kind: 'follow', back: false, networks: ['bluesky', 'mastodon'] })
    expect(feedProfileAction(profile([target('bluesky', 'available'), target('mastodon', 'available')]), BSKY_ONLY))
      .toEqual({ kind: 'follow', back: false, networks: ['bluesky'] })
  })

  it('il me suit : « Suivre en retour » ; lien mutuel ou déjà suivi par ailleurs : « Suivre »', () => {
    expect(feedProfileAction(profile([target('bluesky', 'available')], { relation: 'follows_you' }), BOTH)).toMatchObject({ kind: 'follow', back: true })
    expect(feedProfileAction(profile([target('mastodon', 'available'), target('bluesky', 'followed')], { relation: 'mutual' }), BOTH))
      .toEqual({ kind: 'follow', back: false, networks: ['mastodon'] })
  })

  it('échec passager : toujours suivable', () => {
    expect(feedProfileAction(profile([target('bluesky', 'failed_retry')]), BOTH)).toMatchObject({ kind: 'follow', networks: ['bluesky'] })
  })

  it('aucun de ses réseaux n’est lié : « Connecter … », le réseau du post d’abord', () => {
    expect(feedProfileAction(profile([target('mastodon', 'available')]), BSKY_ONLY)).toEqual({ kind: 'connect', network: 'mastodon' })
    expect(feedProfileAction(profile([target('bluesky', 'available'), target('mastodon', 'available')]), NONE, { preferred: 'mastodon' }))
      .toEqual({ kind: 'connect', network: 'mastodon' })
    expect(feedProfileAction(profile([target('bluesky', 'available'), target('mastodon', 'available')]), NONE)).toEqual({ kind: 'connect', network: 'bluesky' })
  })

  it('un réseau lié suffit : pas de « Connecter » pour l’autre', () => {
    expect(feedProfileAction(profile([target('bluesky', 'available'), target('mastodon', 'available')]), BSKY_ONLY)).toMatchObject({ kind: 'follow', networks: ['bluesky'] })
  })

  it('déjà suivi sur un réseau : pas de « Connecter … » pour le suivre aussi ailleurs (08/10)', () => {
    // suivi sur Bluesky, encore suivable sur Mastodon non lié
    expect(feedProfileAction(profile([target('bluesky', 'followed'), target('mastodon', 'available')]), BSKY_ONLY)).toEqual({ kind: 'none' })
    expect(feedProfileAction(profile([target('mastodon', 'available')], { relation: 'following' }), BSKY_ONLY)).toEqual({ kind: 'none' })
    expect(feedProfileAction(profile([target('mastodon', 'available')], { relation: 'mutual' }), BSKY_ONLY)).toEqual({ kind: 'none' })
    // il me suit sans que je le suive : « Connecter … » reste proposé
    expect(feedProfileAction(profile([target('mastodon', 'available')], { relation: 'follows_you' }), BSKY_ONLY)).toEqual({ kind: 'connect', network: 'mastodon' })
    // un réseau lié où il reste suivable : « Suivre » reste proposé
    expect(feedProfileAction(profile([target('bluesky', 'followed'), target('mastodon', 'available')]), BOTH)).toMatchObject({ kind: 'follow', networks: ['mastodon'] })
  })

  it('compte à reconnecter : reconnexion, sauf si un autre réseau lié reste utilisable', () => {
    expect(feedProfileAction(profile([target('bluesky', 'available')]), BOTH, { needsReauth: ['bluesky'] })).toEqual({ kind: 'reconnect', network: 'bluesky' })
    expect(feedProfileAction(profile([target('bluesky', 'available'), target('mastodon', 'available')]), BOTH, { needsReauth: ['bluesky'] }))
      .toEqual({ kind: 'follow', back: false, networks: ['mastodon'] })
  })

  it('suivi en cours dans le job : bouton inactif', () => {
    expect(feedProfileAction(profile([target('bluesky', 'available')]), BOTH, { pending: true })).toEqual({ kind: 'pending' })
  })

  it('rien à proposer : déjà suivi, introuvable, injoignable, moi-même, profil inconnu', () => {
    expect(feedProfileAction(profile([target('bluesky', 'followed'), target('mastodon', 'followed')]), BOTH)).toEqual({ kind: 'none' })
    expect(feedProfileAction(profile([target('bluesky', 'unavailable'), target('mastodon', 'unreachable')]), BOTH)).toEqual({ kind: 'none' })
    expect(feedProfileAction(profile([target('mastodon', 'instance_down')]), NONE)).toEqual({ kind: 'none' })
    expect(feedProfileAction(profile([target('bluesky', 'available')], { self: true }), BOTH)).toEqual({ kind: 'none' })
    expect(feedProfileAction(profile([], { follow: null }), BOTH)).toEqual({ kind: 'none' })
    expect(feedProfileAction(null, BOTH)).toEqual({ kind: 'none' })
  })

  it('Umami : le réseau, ou both', () => {
    expect(followNetworksLabel(['mastodon'])).toBe('mastodon')
    expect(followNetworksLabel(['bluesky', 'mastodon'])).toBe('both')
  })
})

describe('la carte depuis un post', () => {
  const post = (over: Partial<FeedNetworkPost>): FeedNetworkPost => ({
    platform: 'bluesky', uri: BSKY_URI, url: 'https://bsky.app/x', handle: 'politis.fr', displayName: ' Politis ', avatarUrl: 'https://cdn/a.jpg',
    text: 't', createdAt: '2026-10-07T10:00:00Z', likes: 1, reposts: 0, replies: 0, media: [],
    actions: { liked: false, reposted: false }, twin: null, ...over,
  })

  it('carte provisoire : ce que le post dit, sans relation ni cible', () => {
    expect(provisionalProfile(post({}))).toEqual({
      id: `p:${BSKY_URI}`, name: 'Politis', avatarUrl: 'https://cdn/a.jpg', community: null, relation: null,
      accounts: [{ network: 'bluesky', accountId: null, handle: 'politis.fr', instance: null, followedViaGps: false }],
      follow: null, becameFollowableAt: null, commonRelations: null,
    })
    expect(provisionalProfile(post({ displayName: null, handle: '@politis@piaille.fr', platform: 'mastodon' })).name).toBe('@politis@piaille.fr')
  })

  it('dernier post : le plus récent du même auteur dans la liste, sinon celui tapé', () => {
    const tapped = post({ uri: 'a', createdAt: '2026-10-07T08:00:00Z' })
    const newer = post({ uri: 'b', createdAt: '2026-10-07T09:30:00Z', handle: '@Politis.fr' })
    const other = post({ uri: 'c', createdAt: '2026-10-07T11:00:00Z', handle: 'mediapart.fr' })
    const otherNetwork = post({ uri: 'd', createdAt: '2026-10-07T12:00:00Z', platform: 'mastodon' })
    expect(authorLastPost([other, tapped, newer, otherNetwork], tapped).uri).toBe('b')
    expect(authorLastPost([other], tapped).uri).toBe('a')
    expect(authorLastPost([], tapped).uri).toBe('a')
  })
})

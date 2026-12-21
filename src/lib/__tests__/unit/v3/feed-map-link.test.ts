import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { FeedAuthorPositions, FeedNetworkPost, FeedPost, FeedVideoPost } from '@/lib/types/feed'
import {
  FEED_POSITIONS_MAX,
  feedMapLink,
  feedPositionKey,
  feedPositionRequests,
  sameFeedMapLink,
  toFeedAuthorPositions,
} from '@/lib/v3/feedAuthorPositions'
import { feedRequestUrl, GLOBAL_PILL, PERSONAL_PILL } from '@/lib/v3/feedScreen'
import { FEED_FOLLOW_DWELL_MS, FEED_FOLLOW_GESTURE_PAUSE_MS, FEED_FOLLOW_ZONE_SHARE, isInFollowZone } from '@/lib/v3/map/feedLink'

/**
 * Desktop DK4 — le lien feed → carte (05/11 et 06/11 ; esquisse D3 v2) : la place des
 * auteurs (121, par la route du feed), le post lu et les autres posts à l'écran, « Suivre la lecture ».
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const OTHER_DID = 'did:plc:zyxwvutsrqponmlkjihgfedc'
const post = (over: Partial<FeedNetworkPost> = {}): FeedNetworkPost => ({
  platform: 'bluesky', uri: `at://${DID}/app.bsky.feed.post/3kabc`, url: 'https://bsky.app/x', handle: 'sport.bsky.social',
  displayName: 'Sport', avatarUrl: null, text: 't', createdAt: '2026-11-06T10:00:00Z', likes: 0, reposts: 0, replies: 0,
  media: [], actions: { liked: false, reposted: false }, twin: null, ...over,
})
const masto = (handle: string, uri = 'https://Piaille.fr/@Marcel/113') => post({ platform: 'mastodon', uri, url: uri, handle })
const video = (over: Partial<FeedVideoPost>): FeedVideoPost => ({
  ...post(), platform: 'youtube', uri: 'https://www.youtube.com/watch?v=x', twin: null, author: null, authorKey: null, views: null,
  channelHandle: null, handle: 'FRANCE24', displayName: 'FRANCE 24', ...over,
})

describe('DK4 : la clé et la demande de chaque auteur (ce que la route envoie à 121)', () => {
  it('Bluesky par le DID de l’at-uri ; Mastodon par pseudo@instance ; une personne morale par la clé de sa carte', () => {
    expect(feedPositionKey(post())).toBe(`b:${DID}`)
    expect(feedPositionKey(masto('@Marcel@Piaille.fr'))).toBe('m:marcel@piaille.fr')
    expect(feedPositionKey(video({ authorKey: 'x:1234567890123456789' }))).toBe('x:1234567890123456789')
    expect(feedPositionKey(video({ authorKey: 'i:22222222-2222-4222-8222-222222222222' }))).toBe('i:22222222-2222-4222-8222-222222222222')
    // Le post d'une personne morale (13/11) : la clé de sa carte, pas son compte Bluesky.
    expect(feedPositionKey(post({ authorKey: 'x:1234567' }))).toBe('x:1234567')
    expect(feedPositionKey(post({ authorKey: 'pas une clé' }))).toBe(`b:${DID}`)
    // La vidéo d'un membre : son compte auteur, pas la carte d'une personne morale.
    expect(feedPositionKey(video({ author: { platform: 'bluesky', id: DID }, authorKey: null }))).toBe(`b:${DID}`)
    expect(feedPositionKey(video({ authorKey: null }))).toBeNull()
    expect(feedPositionKey(video({ authorKey: 'pas-une-cle' }))).toBeNull()
  })

  it('chaque auteur une fois ; le pseudo Mastodon à la casse du post, l’instance normalisée', () => {
    const requests = feedPositionRequests([post(), post({ uri: `at://${DID}/app.bsky.feed.post/autre` }), masto('@Marcel@Piaille.fr'), video({ authorKey: 'x:42' })])
    expect(requests).toEqual([
      { k: `b:${DID}`, did: DID },
      { k: 'm:marcel@piaille.fr', username: 'Marcel', instance: 'piaille.fr' },
      { k: 'x:42', person: 'x:42' },
    ])
  })

  it('un auteur qu’on ne sait pas retrouver n’est pas demandé ; 200 au plus', () => {
    expect(feedPositionRequests([video({ authorKey: null }), post({ uri: 'at://pas-un-did/x' , handle: '' })])).toEqual([])
    const many = Array.from({ length: 250 }, (_, i) => post({ uri: `at://did:plc:${String(i).padStart(24, 'a')}/app.bsky.feed.post/p` }))
    expect(feedPositionRequests(many)).toHaveLength(FEED_POSITIONS_MAX)
  })

  it('la réponse : seules les clés demandées et lisibles sortent, la sous-communauté validée', () => {
    const asked = feedPositionRequests([post(), masto('marcus@piaille.fr')])
    const positions = toFeedAuthorPositions(7, [
      { author_key: `b:${DID}`, x: '0.4123456789', y: 0.6, community: 2, sub_community: '2.1' },
      { author_key: 'm:marcus@piaille.fr', x: 0.1, y: 0.2, community: '3', sub_community: 'pas-une-cle' },
      { author_key: 'b:did:plc:jamais-demande', x: 0.5, y: 0.5, community: 1, sub_community: null },
      { author_key: null, x: null, y: null, community: null, sub_community: null },
    ], asked)
    expect(positions).toEqual({
      version: 7,
      authors: {
        [`b:${DID}`]: { x: 0.412346, y: 0.6, community: 2, sub: '2.1' },
        'm:marcus@piaille.fr': { x: 0.1, y: 0.2, community: 3, sub: null },
      },
    })
  })
})

describe('DK4 : ce que le panneau allume sur la carte', () => {
  const positions: FeedAuthorPositions = { version: 7, authors: { [`b:${DID}`]: { x: 0.4, y: 0.6, community: 2, sub: '2.1' } } }
  const placed = post()
  const unplaced = post({ uri: `at://${OTHER_DID}/app.bsky.feed.post/1`, handle: 'cache.bsky.social' })
  const posts: FeedPost[] = [placed, unplaced, post({ uri: `at://${DID}/app.bsky.feed.post/2` })]

  it('un auteur sans place (non visible sur le graphe, que je ne suis pas) n’a aucun point', () => {
    const link = feedMapLink(posts, positions, 1)
    expect(link?.reading).toBeNull()
    expect(JSON.stringify(link)).not.toContain(OTHER_DID)
    expect(link?.labels).toEqual(['@sport.bsky.social'])
  })

  it('le post lu : son auteur et son @pseudo, lui seul (les autres posts à l’écran n’allument rien, 06/11)', () => {
    const link = feedMapLink(posts, positions, 0)
    expect(link?.reading).toEqual({ key: `b:${DID}`, label: '@sport.bsky.social', x: 0.4, y: 0.6, community: 2, sub: '2.1' })
    expect(Object.keys(link ?? {}).sort()).toEqual(['labels', 'reading', 'version'])
    expect(link?.version).toBe(7)
  })

  it('sans positions (mobile, 121 absente, lecture en échec) : rien', () => {
    expect(feedMapLink(posts, null, 0)).toBeNull()
    expect(feedMapLink(posts, undefined, 0)).toBeNull()
  })

  it('deux liens qui montrent la même chose : la carte ne redessine rien', () => {
    expect(sameFeedMapLink(feedMapLink(posts, positions, 0), feedMapLink(posts, positions, 2))).toBe(true)
    expect(sameFeedMapLink(feedMapLink(posts, positions, 0), feedMapLink(posts, positions, 1))).toBe(false)
    expect(sameFeedMapLink(null, null)).toBe(true)
  })
})

describe('DK4 : « Suivre la lecture » (06/11 : la courbe retirée, la carte centrée sur l’auteur)', () => {
  const camera = { target: [0.5, 0.5, 0] as [number, number, number], zoom: 9 }
  const inset = 456

  it('un auteur dans la zone centrale de la partie visible : la carte ne bouge pas ; près d’un bord ou dehors : elle glisse', () => {
    const size = { width: 1352, height: 900 }
    const scale = 2 ** camera.zoom
    const visible = size.width - inset
    // Le point à l'écran (sx, sy) → ses coordonnées sur la carte, pour cette caméra.
    const at = (sx: number, sy: number): [number, number] => [
      (sx - size.width / 2) / scale + camera.target[0],
      (sy - size.height / 2) / scale + camera.target[1],
    ]
    const halfW = (visible * FEED_FOLLOW_ZONE_SHARE) / 2
    const halfH = (size.height * FEED_FOLLOW_ZONE_SHARE) / 2
    expect(isInFollowZone(at(visible / 2, size.height / 2), camera, size, inset)).toBe(true)
    expect(isInFollowZone(at(visible / 2 + halfW - 1, size.height / 2 - halfH + 1), camera, size, inset)).toBe(true)
    expect(isInFollowZone(at(visible / 2 + halfW + 1, size.height / 2), camera, size, inset)).toBe(false)
    expect(isInFollowZone(at(visible / 2, size.height / 2 + halfH + 1), camera, size, inset)).toBe(false)
    // Sous le panneau : dehors.
    expect(isInFollowZone(at(visible + 100, size.height / 2), camera, size, inset)).toBe(false)
    // La zone suit la partie visible, pas le canevas : le centre du canevas est hors de la zone à 1024 px.
    expect(isInFollowZone(at(size.width / 2, size.height / 2), camera, { width: 936, height: 900 }, inset)).toBe(false)
  })

  it('glisse à la même échelle, après un moment de lecture, jamais juste après un geste ; éteint : la flèche', () => {
    expect(FEED_FOLLOW_DWELL_MS).toBeGreaterThanOrEqual(300)
    expect(FEED_FOLLOW_GESTURE_PAUSE_MS).toBeGreaterThan(FEED_FOLLOW_DWELL_MS)
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    // Le glissement de la flèche (même zoom, mouvement réduit : un saut) ; la flèche seulement sans suivi.
    expect(canvas).toContain('glideToRef.current(point);')
    // La flèche dès que la carte ne suit pas : bouton éteint, pointeur sur la carte, carte reprise à la main.
    expect(canvas).toContain('() => followFeed && !pointerOnMapRef.current && !followTakenOverRef.current')
    expect(canvas).toContain('hidden: feedFollowingNow')
    expect(canvas).not.toContain('others')
    expect(canvas).toContain('if (pointerOnMapRef.current || Date.now() - lastGestureAtRef.current < FEED_FOLLOW_GESTURE_PAUSE_MS) {')
    // La carte ne suivra pas ce post : sa flèche reste, même le pointeur parti.
    expect(canvas).toMatch(/FEED_FOLLOW_GESTURE_PAUSE_MS\) \{\s*\/\/[^\n]*\n\s*followTakenOverRef\.current = true;/)
    // Le pointeur sur la carte la suspend (06/11 : on ne pouvait plus cliquer sur un autre point) ;
    // un ref, aucun état React ; elle ne repart pas en quittant la carte (seulement au post suivant).
    expect(canvas).toMatch(/onPointerEnter=\{\(\) => \{\s*pointerOnMapRef\.current = true;/)
    expect(canvas).toMatch(/onPointerLeave=\{\(\) => \{\s*pointerOnMapRef\.current = false;/)
    expect(canvas).toContain('}, [followFeed, feedReadingKey, size, rightInset]);')
    // Plus de courbe.
    expect(canvas).not.toContain('PathLayer')
    expect(canvas).not.toContain('curve')
  })

  it('le bouton : sur desktop seulement, le feed à l’écran ; allumé par défaut ; un nom Umami par cas', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('let rememberedFollowFeed = true;')
    expect(map).toContain('follow={feedShown ? { checked: followFeed, onCheckedChange: setFollowFeed } : undefined}')
    const controls = read('src/components/v3/map/MapControls.tsx')
    // L'icône dit l'état : le maillon fermé (allumé), cassé (éteint) ; aria-pressed.
    expect(controls).toContain('const Icon = checked ? LinkSimple : LinkSimpleBreak;')
    expect(controls).toContain('aria-pressed={checked}')
    expect(map).toContain("trackUmami(next ? 'home_feed_follow_on' : 'home_feed_follow_off')")
  })
})

describe('DK4 : mobile inchangé, desktop seulement', () => {
  it('l’adresse du feed ne change pas sans le panneau', () => {
    expect(feedRequestUrl(PERSONAL_PILL)).toBe('/api/contents/feed')
    expect(feedRequestUrl(GLOBAL_PILL)).toBe('/api/contents/feed?mode=global')
    expect(feedRequestUrl({ kind: 'community', id: 3 })).toBe('/api/contents/feed?mode=community&community=3')
    expect(feedRequestUrl(PERSONAL_PILL, { positions: true })).toBe('/api/contents/feed?positions=1')
    expect(feedRequestUrl({ kind: 'community', id: 3 }, { positions: true })).toBe('/api/contents/feed?mode=community&community=3&positions=1')
  })

  it('seul le feed du panneau demande les places et allume la carte', () => {
    const screen = read('src/app/[locale]/(app)/app/feed/FeedScreen.tsx')
    expect(screen).toContain('useFeed(pill, arrival?.response ?? null, { positions: inPanel, verified, networks })')
    expect(screen).toMatch(/useFeedMapLink\(\{ enabled: inPanel && /)
  })

  it('la carte n’allume les auteurs que sur desktop, panneau déplié, le feed à l’écran, sur sa version', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    // Depuis le 09/11 (le feed détaché de la fiche) : pas sous la fiche seule.
    expect(map).toMatch(/const feedShown =\s*isDesktop && onHome && !panelCollapsed && home\.profile === null && !home\.covered && \(home\.selection === null \|\| home\.feedOpen \|\| home\.listShown\);/)
    expect(map).toContain('feedLinkFromPanel.version !== versionId')
  })

  it('le halo du post lu n’existe que dans le panneau', () => {
    const css = read('src/app/globals.css')
    expect(css).toContain('[data-v3-panel] [data-map-reading] > article')
    expect(css).not.toMatch(/^\[data-map-reading\]/m)
    // Ses couleurs par thème (06/11 : en dark, le bord ne se voyait pas) : deux tokens, light et dark.
    expect(css).toContain('0 0 0 2px var(--color-reading-ring)')
    const tokens = read('src/app/tokens.css')
    expect(tokens.match(/--color-reading-ring:/g)).toHaveLength(2)
    expect(tokens.match(/--color-reading-glow:/g)).toHaveLength(2)
  })

  it('les points des auteurs ne se touchent pas (un clic passe à la bulle dessous) ; seule la flèche', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    const feedLayers = canvas.slice(canvas.indexOf('// ── Desktop (DK4) : les auteurs du feed du panneau'), canvas.indexOf('return list.filter((layer): layer is Layer => layer !== null);'))
    const pickable = feedLayers.match(/pickable: true/g) ?? []
    expect(pickable).toHaveLength(2)
    expect(feedLayers.indexOf('pickable: true')).toBeGreaterThan(feedLayers.indexOf('FEED_ARROW_LAYER_PREFIX'))
  })
})

import { describe, expect, it } from 'vitest'
import { isFeedPostUri } from '@/lib/v3/feedActions'
import { isNetworkPost, type FeedMeta, type FeedNetworkPost, type FeedResponse, type FeedVideoPost } from '@/lib/types/feed'
import {
  FEED_PERSONAL_STALE_AFTER_MS,
  FEED_STALE_AFTER_MS,
  GLOBAL_PILL,
  PERSONAL_PILL,
  applyFeedAction,
  authorHandle,
  authorName,
  countAddedPosts,
  countNewPosts,
  fallbackNotice,
  feedActionSheetKind,
  feedBody,
  feedErrorCanRetry,
  feedPills,
  feedListKey,
  feedRequestUrl,
  feedStaleness,
  isActionActive,
  nextFeed,
  pillKey,
  planFeedAction,
  postAge,
  postPlatforms,
  readFeedActionFailure,
  safeHttpUrl,
  shortLinkLabel,
  textSegments,
  timelineCapsuleShows,
  timelineMarker,
  memberVideoAuthorPost,
  videoAuthorAccount,
  publicAccountPostAccount,
  videoAuthorName,
  videoThumbnail,
} from '@/lib/v3/feedScreen'

/** Écran Feeds (F7) — règles pures, sans rendu. */

const NOW = Date.parse('2026-10-06T12:00:00Z')
const MIN = 60_000
const HOUR = 60 * MIN
const ago = (ms: number) => new Date(NOW - ms).toISOString()

const AT_URI = 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost'
const STATUS = 'https://mamot.fr/@mediapart/113000000000000042'

function post(over: Partial<FeedNetworkPost> = {}): FeedNetworkPost {
  return {
    platform: 'bluesky', uri: AT_URI, url: 'https://bsky.app/profile/mediapart.fr/post/3lpost',
    handle: 'mediapart.fr', displayName: 'Mediapart', avatarUrl: null, text: 'Un article',
    createdAt: ago(HOUR), likes: 12, reposts: 3, replies: 1, media: [],
    actions: { liked: false, reposted: false }, twin: null,
    ...over,
  }
}

/** Une vidéo YouTube d'une personne morale (Y3), comme la route la sert. */
function video(over: Partial<FeedVideoPost> = {}): FeedVideoPost {
  return {
    platform: 'youtube', uri: 'https://www.youtube.com/watch?v=abc', url: 'https://www.youtube.com/watch?v=abc',
    handle: 'FRANCE24', displayName: 'FRANCE 24', avatarUrl: null, text: 'Un titre',
    createdAt: ago(HOUR), likes: 0, reposts: 0, replies: 0,
    media: [{ url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg', alt: null, type: 'video/youtube' }],
    actions: { liked: false, reposted: false }, twin: null, author: null, authorKey: 'x:1234567', views: 12400, channelHandle: 'FRANCE24',
    ...over,
  }
}

const TWIN = { platform: 'mastodon' as const, uri: STATUS, url: STATUS, actions: { liked: false, reposted: false } }

function meta(over: Partial<FeedMeta> = {}): FeedMeta {
  return { served: 'global', fallbackReason: null, community: null, computedAt: ago(2 * MIN), windowPosts: 1803, snapshot: false, ...over }
}

function response(over: Partial<FeedResponse> & { meta?: FeedMeta } = {}): FeedResponse {
  return { mode: 'global', posts: [post()], meta: meta(), ...over }
}

describe('pastilles', () => {
  it('« Mes abonnements », Global, puis les communautés dans l\'ordre de la route (la mienne d\'abord)', () => {
    const pills = feedPills({ mine: 3, communities: [{ id: 3, mine: true }, { id: 0, mine: false }, { id: 1, mine: false }] })
    expect(pills.map((item) => item.key)).toEqual(['personal', 'global', 'community:3', 'community:0', 'community:1'])
    expect(pills.filter((item) => item.mine).map((item) => item.key)).toEqual(['community:3'])
  })

  it('sans communauté (`mine: null`) : aucune punaise', () => {
    const pills = feedPills({ mine: null, communities: [{ id: 0, mine: false }, { id: 1, mine: false }] })
    expect(pills.some((item) => item.mine)).toBe(false)
  })

  it('liste inconnue (pas lue, route en échec) : les deux premières pastilles ; doublons et ids invalides écartés', () => {
    expect(feedPills(null).map((item) => item.key)).toEqual(['personal', 'global'])
    const pills = feedPills({ mine: null, communities: [{ id: 2, mine: false }, { id: 2, mine: false }, { id: -1, mine: false }, { id: 1.5, mine: false }] })
    expect(pills.map((item) => item.key)).toEqual(['personal', 'global', 'community:2'])
  })

  it('une communauté sans libellé (id hors table) garde sa pastille', () => {
    expect(feedPills({ mine: null, communities: [{ id: 42, mine: false }] }).map((item) => item.key)).toContain('community:42')
  })

  it('appel de la route : jamais d\'autre paramètre que mode et community', () => {
    expect(feedRequestUrl(PERSONAL_PILL)).toBe('/api/contents/feed')
    expect(feedRequestUrl(GLOBAL_PILL)).toBe('/api/contents/feed?mode=global')
    expect(feedRequestUrl({ kind: 'community', id: 6 })).toBe('/api/contents/feed?mode=community&community=6')
  })

  it('« Vérifiés » (08/12) : verified=1 en plus, avec ou sans positions ; la liste filtrée a sa clé', () => {
    expect(feedRequestUrl(PERSONAL_PILL, { verified: true })).toBe('/api/contents/feed?verified=1')
    expect(feedRequestUrl(GLOBAL_PILL, { verified: true })).toBe('/api/contents/feed?mode=global&verified=1')
    expect(feedRequestUrl({ kind: 'community', id: 6 }, { positions: true, verified: true })).toBe('/api/contents/feed?mode=community&community=6&positions=1&verified=1')
    expect(feedRequestUrl(PERSONAL_PILL, { positions: true })).toBe('/api/contents/feed?positions=1')
    expect(feedListKey(GLOBAL_PILL, false)).toBe('global')
    expect(feedListKey(GLOBAL_PILL, true)).toBe('global:verified')
    expect(feedListKey({ kind: 'community', id: 6 }, true)).toBe('community:6:verified')
    // Filtrer par plateforme (18/12) : la liste filtrée a sa clé et son paramètre.
    expect(feedListKey(GLOBAL_PILL, false, ['mastodon', 'youtube'])).toBe('global:net=mastodon,youtube')
    expect(feedListKey(GLOBAL_PILL, true, ['bluesky'])).toBe('global:net=bluesky:verified')
    expect(feedRequestUrl(GLOBAL_PILL, { networks: ['mastodon', 'youtube'] })).toBe('/api/contents/feed?mode=global&networks=mastodon,youtube')
  })

  it('pied « Vous êtes à jour » : un seul lien — le Global, ou « Mes abonnements » depuis le Global', () => {
    expect(pillKey(nextFeed(PERSONAL_PILL))).toBe('global')
    expect(pillKey(nextFeed({ kind: 'community', id: 3 }))).toBe('global')
    expect(pillKey(nextFeed(GLOBAL_PILL))).toBe('personal')
  })
})

describe('feedBody — l\'état à afficher', () => {
  it('chargement sans liste', () => {
    expect(feedBody({ loading: true, response: null, code: null })).toEqual({ kind: 'loading' })
  })

  it('une liste', () => {
    expect(feedBody({ loading: false, response: response(), code: null })).toEqual({ kind: 'list' })
  })

  it('service en panne AVEC une liste déjà affichée : on la garde', () => {
    expect(feedBody({ loading: false, response: response(), code: 'ERR_FEED_SERVICE_UNAVAILABLE' })).toEqual({ kind: 'list' })
    expect(feedBody({ loading: true, response: response(), code: null })).toEqual({ kind: 'list' })
  })

  it('service en panne sans liste : l\'erreur, avec son code', () => {
    expect(feedBody({ loading: false, response: null, code: 'ERR_FEED_SERVICE_UNAVAILABLE' })).toEqual({ kind: 'error', code: 'ERR_FEED_SERVICE_UNAVAILABLE' })
    expect(feedBody({ loading: false, response: null, code: 'ERR_SRV_INTERNAL' })).toEqual({ kind: 'error', code: 'ERR_SRV_INTERNAL' })
  })

  it('communauté sans post récent : pas de repli, on reste sur la pastille', () => {
    for (const state of ['members', 'empty'] as const) {
      const empty = response({ mode: 'community', posts: [], meta: meta({ served: 'community', community: { id: 7, state } }) })
      expect(feedBody({ loading: false, response: empty, code: null })).toEqual({ kind: 'noPost', community: true })
    }
  })

  it('« Vérifiés » allumé et liste vide (08/12) : son état à lui, sur toute pastille ; une liste filtrée reste une liste', () => {
    const filtered = (served: 'personal' | 'community') =>
      response({ posts: [], meta: meta({ served, verified: true, ...(served === 'community' ? { community: { id: 7, state: 'ranked' as const } } : {}) }) })
    expect(feedBody({ loading: false, response: filtered('personal'), code: null })).toEqual({ kind: 'noVerified' })
    expect(feedBody({ loading: false, response: filtered('community'), code: null })).toEqual({ kind: 'noVerified' })
    expect(feedBody({ loading: false, response: response({ meta: meta({ verified: true }) }), code: null })).toEqual({ kind: 'list' })
    expect(feedBody({ loading: false, response: null, code: 'ERR_FEED_FILTER_UNAVAILABLE' })).toEqual({ kind: 'error', code: 'ERR_FEED_FILTER_UNAVAILABLE' })
    expect(feedErrorCanRetry('ERR_FEED_FILTER_UNAVAILABLE')).toBe(true)
  })

  it('des plateformes décochées et liste vide (18/12) : son état à lui, qui dit si « Vérifiés » est allumé aussi', () => {
    const filtered = (verified: boolean) => response({ posts: [], meta: meta({ networks: ['mastodon'], ...(verified ? { verified: true } : {}) }) })
    expect(feedBody({ loading: false, response: filtered(false), code: null })).toEqual({ kind: 'noNetworks', verified: false })
    expect(feedBody({ loading: false, response: filtered(true), code: null })).toEqual({ kind: 'noNetworks', verified: true })
    expect(feedBody({ loading: false, response: response({ meta: meta({ networks: ['mastodon'] }) }), code: null })).toEqual({ kind: 'list' })
  })

  it('liste vide hors communauté : même état, sans parler de communauté', () => {
    expect(feedBody({ loading: false, response: response({ posts: [] }), code: null })).toEqual({ kind: 'noPost', community: false })
  })

  it('« Réessayer » : la famille retry, sauf ERR_SRV_INTERNAL (support)', () => {
    expect(feedErrorCanRetry('ERR_FEED_SERVICE_UNAVAILABLE')).toBe(true)
    expect(feedErrorCanRetry('ERR_SRV_UNAVAILABLE')).toBe(true)
    expect(feedErrorCanRetry('ERR_SRV_RATE_LIMITED')).toBe(true)
    expect(feedErrorCanRetry('ERR_NET_OFFLINE')).toBe(true)
    expect(feedErrorCanRetry('ERR_SRV_INTERNAL')).toBe(false)
    expect(feedErrorCanRetry('ERR_AUTH_REQUIRED')).toBe(false)
  })
})

describe('fallbackNotice — « Mes abonnements » vide', () => {
  it('un texte par raison', () => {
    for (const reason of ['no_posts', 'no_consent', 'empty'] as const) {
      expect(fallbackNotice(response({ mode: 'personal', meta: meta({ served: 'global', fallbackReason: reason }) }))).toBe(reason)
    }
  })

  it('aucun bandeau : Personnel servi, Global demandé, filet `no_community`, rien de lu', () => {
    expect(fallbackNotice(response({ mode: 'personal', meta: meta({ served: 'personal' }) }))).toBeNull()
    expect(fallbackNotice(response())).toBeNull()
    expect(fallbackNotice(response({ mode: 'community', meta: meta({ served: 'global', fallbackReason: 'no_community' }) }))).toBeNull()
    expect(fallbackNotice(null)).toBeNull()
  })
})

describe('feedStaleness — bandeau « pas à jour »', () => {
  it('Global et communautés : classement vieux de plus de 30 min', () => {
    expect(feedStaleness(response({ meta: meta({ computedAt: ago(FEED_STALE_AFTER_MS - MIN) }) }), NOW).stale).toBe(false)
    const old = feedStaleness(response({ meta: meta({ computedAt: ago(FEED_STALE_AFTER_MS + MIN) }) }), NOW)
    expect(old).toEqual({ stale: true, since: NOW - FEED_STALE_AFTER_MS - MIN })
    const community = response({ mode: 'community', meta: meta({ served: 'community', community: { id: 3, state: 'ranked' }, computedAt: ago(2 * HOUR) }) })
    expect(feedStaleness(community, NOW).stale).toBe(true)
  })

  it('« Mes abonnements » remplacé par le Global : c\'est l\'âge du classement qui compte', () => {
    const fallback = response({ mode: 'personal', meta: meta({ served: 'global', fallbackReason: 'empty', computedAt: ago(HOUR) }) })
    expect(feedStaleness(fallback, NOW).stale).toBe(true)
  })

  it('« Mes abonnements » servi : computedAt (l\'heure de la requête) ne dit rien, le post le plus récent si — seuil de 12 h', () => {
    const personal = (createdAt: string) =>
      response({ mode: 'personal', posts: [post({ createdAt: ago(40 * HOUR) }), post({ createdAt })], meta: meta({ served: 'personal', computedAt: ago(0) }) })
    expect(feedStaleness(personal(ago(FEED_PERSONAL_STALE_AFTER_MS - MIN)), NOW).stale).toBe(false)
    expect(feedStaleness(personal(ago(FEED_PERSONAL_STALE_AFTER_MS + MIN)), NOW)).toEqual({ stale: true, since: NOW - FEED_PERSONAL_STALE_AFTER_MS - MIN })
    // Liste gardée longtemps à l'écran : computedAt vieillit, sans effet.
    const kept = response({ mode: 'personal', posts: [post({ createdAt: ago(HOUR) })], meta: meta({ served: 'personal', computedAt: ago(3 * HOUR) }) })
    expect(feedStaleness(kept, NOW).stale).toBe(false)
  })

  it('réponse de secours (`snapshot`) : bandeau à elle seule, dans tous les modes', () => {
    expect(feedStaleness(response({ meta: meta({ snapshot: true }) }), NOW).stale).toBe(true)
    expect(feedStaleness(response({ mode: 'personal', meta: meta({ served: 'personal', snapshot: true }) }), NOW).stale).toBe(true)
  })

  it('relecture en échec avec une liste gardée : bandeau', () => {
    expect(feedStaleness(response(), NOW, true)).toEqual({ stale: true, since: NOW - 2 * MIN })
    expect(feedStaleness(response({ mode: 'personal', meta: meta({ served: 'personal' }) }), NOW, true).stale).toBe(true)
  })

  it('âge inconnu ou liste vide : pas de bandeau', () => {
    expect(feedStaleness(response({ meta: meta({ computedAt: null }) }), NOW)).toEqual({ stale: false, since: null })
    expect(feedStaleness(response({ posts: [], meta: meta({ computedAt: ago(5 * HOUR) }) }), NOW).stale).toBe(false)
    expect(feedStaleness(null, NOW).stale).toBe(false)
  })
})

describe('countNewPosts — par date, pas par uri', () => {
  const shown = [post({ uri: 'a', createdAt: ago(10 * MIN) }), post({ uri: 'b', createdAt: ago(HOUR) })]

  it('compte les posts plus récents que le plus récent affiché', () => {
    const fresh = [post({ uri: 'd', createdAt: ago(MIN) }), post({ uri: 'c', createdAt: ago(5 * MIN) }), ...shown]
    expect(countNewPosts(shown, fresh)).toBe(2)
  })

  it('un changement de jumeau (nouvel uri, même date ou plus ancienne) ne fait pas un faux nouveau', () => {
    const fresh = [post({ uri: 'a-jumeau', createdAt: ago(10 * MIN) }), post({ uri: 'z', createdAt: ago(3 * HOUR) })]
    expect(countNewPosts(shown, fresh)).toBe(0)
  })

  it('rien d\'affiché, ou dates illisibles : 0', () => {
    expect(countNewPosts([], [post()])).toBe(0)
    expect(countNewPosts(shown, [post({ createdAt: 'pas une date' })])).toBe(0)
  })
})

describe('countAddedPosts — après un suivi : par post, quelle que soit la date (05/11)', () => {
  const shown = [post({ uri: 'a', createdAt: ago(10 * MIN) }), post({ uri: 'b', createdAt: ago(HOUR) })]
  const twinOf = (uri: string) => ({ platform: 'mastodon' as const, uri, url: `https://m.a/${uri}`, actions: { liked: false, reposted: false } })

  it('compte les posts absents de l\'écran, même plus anciens que le premier affiché', () => {
    const fresh = [...shown, post({ uri: 'suivi-1', createdAt: ago(5 * HOUR) }), post({ uri: 'suivi-2', createdAt: ago(30 * HOUR) })]
    expect(countAddedPosts(shown, fresh)).toBe(2)
    expect(countNewPosts(shown, fresh)).toBe(0)
  })

  it('un changement de jumeau ne fait pas un faux nouveau, dans un sens comme dans l\'autre', () => {
    const withTwin = [post({ uri: 'a', twin: twinOf('a-masto') }), post({ uri: 'b' })]
    expect(countAddedPosts(withTwin, [post({ uri: 'a-masto' }), post({ uri: 'b' })])).toBe(0)
    expect(countAddedPosts(shown, [post({ uri: 'a-masto', twin: twinOf('a') })])).toBe(0)
  })

  it('rien d\'affiché : 0 (la liste est remplacée sans bandeau)', () => {
    expect(countAddedPosts([], [post()])).toBe(0)
  })
})

describe('postAge', () => {
  it('« À l\'instant », minutes, « 6h », « Hier », « Il y a 2 jours », « Le 27/06 »', () => {
    expect(postAge(ago(20_000), NOW)).toEqual({ kind: 'now' })
    expect(postAge(ago(12 * MIN), NOW)).toEqual({ kind: 'minutes', count: 12 })
    expect(postAge(ago(59 * MIN + 59_000), NOW)).toEqual({ kind: 'minutes', count: 59 })
    expect(postAge(ago(6 * HOUR + 20 * MIN), NOW)).toEqual({ kind: 'hours', count: 6 })
    expect(postAge(ago(23 * HOUR + 59 * MIN), NOW)).toEqual({ kind: 'hours', count: 23 })
    expect(postAge(ago(24 * HOUR), NOW)).toEqual({ kind: 'yesterday' })
    expect(postAge(ago(47 * HOUR), NOW)).toEqual({ kind: 'yesterday' })
    expect(postAge(ago(48 * HOUR), NOW)).toEqual({ kind: 'days', count: 2 })
    expect(postAge(ago(8 * 24 * HOUR), NOW)).toEqual({ kind: 'date', time: NOW - 8 * 24 * HOUR })
  })

  it('date illisible ou dans le futur (horloges décalées) : « À l\'instant »', () => {
    expect(postAge('pas une date', NOW)).toEqual({ kind: 'now' })
    expect(postAge(new Date(NOW + 68_000).toISOString(), NOW)).toEqual({ kind: 'now' })
  })
})

describe('timelineMarker — pastille « Maintenant »', () => {
  it('suit l\'âge du post en haut de l\'écran, de « Maintenant » jusqu\'à 48 h', () => {
    expect(timelineMarker(ago(10 * MIN), NOW)).toEqual({ kind: 'now' })
    expect(timelineMarker(ago(59 * MIN), NOW)).toEqual({ kind: 'now' })
    expect(timelineMarker(ago(HOUR), NOW)).toEqual({ kind: 'hours', count: 1 })
    expect(timelineMarker(ago(13 * HOUR + 30 * MIN), NOW)).toEqual({ kind: 'hours', count: 13 })
    expect(timelineMarker(ago(30 * HOUR), NOW)).toEqual({ kind: 'yesterday' })
    expect(timelineMarker(ago(48 * HOUR + MIN), NOW)).toEqual({ kind: 'days', count: 2 })
  })

  it('aucun post visible : « Maintenant »', () => {
    expect(timelineMarker(null, NOW)).toEqual({ kind: 'now' })
    expect(timelineMarker('pas une date', NOW)).toEqual({ kind: 'now' })
  })
})

describe('timelineCapsuleShows — la capsule de temps pendant le défilement', () => {
  it('se montre dès le premier mouvement, vers le bas comme vers le haut', () => {
    expect(timelineCapsuleShows(0, 12)).toBe(true)
    expect(timelineCapsuleShows(900, 640)).toBe(true)
  })

  it('pas sans mouvement (tic de l\'horloge, chargement)', () => {
    expect(timelineCapsuleShows(640, 640)).toBe(false)
  })

  it('pas sur un retour en haut (pastille, « Revenir en haut », « N nouveaux posts »)', () => {
    expect(timelineCapsuleShows(3_200, 0)).toBe(false)
  })

  it('rebond de Safari iOS en haut : compte pour 0', () => {
    expect(timelineCapsuleShows(0, -30)).toBe(false)
    expect(timelineCapsuleShows(-30, 0)).toBe(false)
  })
})

describe('liens du texte', () => {
  it('safeHttpUrl : http(s) seulement', () => {
    expect(safeHttpUrl('https://exemple.fr/a?b=1')).toBe('https://exemple.fr/a?b=1')
    expect(safeHttpUrl('http://exemple.fr')).toBe('http://exemple.fr/')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('JaVaScRiPt:alert(1)')).toBeNull()
    expect(safeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(safeHttpUrl('exemple.fr/a')).toBeNull()
    expect(safeHttpUrl('')).toBeNull()
    expect(safeHttpUrl(null)).toBeNull()
  })

  it('un lien complet est cliquable et affiché raccourci ; la ponctuation de fin reste du texte', () => {
    const href = 'https://www.mediapart.fr/journal/france/061026/un-titre-tres-long-qui-n-en-finit-pas'
    expect(textSegments(`À lire : ${href}. Et après ?`)).toEqual([
      { type: 'text', value: 'À lire : ' },
      { type: 'link', href, label: 'mediapart.fr/journal/france/061…' },
      { type: 'text', value: '. Et après ?' },
    ])
    expect(shortLinkLabel('https://exemple.fr/')).toBe('exemple.fr')
    expect(shortLinkLabel(href).length).toBe(32)
  })

  it('un lien déjà tronqué par Bluesky reste du texte simple', () => {
    expect(textSegments('Voir https://www.lemonde.fr/politique/arti… maintenant')).toEqual([
      { type: 'text', value: 'Voir https://www.lemonde.fr/politique/arti… maintenant' },
    ])
    expect(textSegments('https://exemple.fr/un/chemin...')).toEqual([{ type: 'text', value: 'https://exemple.fr/un/chemin...' }])
    // Sans protocole (la forme la plus courante chez Bluesky) : jamais un lien.
    expect(textSegments('lemonde.fr/politique/arti...')).toEqual([{ type: 'text', value: 'lemonde.fr/politique/arti...' }])
  })

  it('`javascript:` et autres protocoles : du texte ; mentions et mots-dièse : du texte', () => {
    expect(textSegments('javascript:alert(1) @alice@mamot.fr #Politique')).toEqual([
      { type: 'text', value: 'javascript:alert(1) @alice@mamot.fr #Politique' },
    ])
  })

  it('plusieurs liens, texte vide', () => {
    expect(textSegments('https://a.fr/x et https://b.fr/y').map((segment) => segment.type)).toEqual(['link', 'text', 'link'])
    expect(textSegments('')).toEqual([])
  })
})

describe('auteur et réseaux', () => {
  it('nom rogné de ses espaces ; sans nom, le pseudo', () => {
    expect(authorName({ displayName: 'Jeanne Martin ', handle: 'jeannemartin.bsky.social' })).toBe('Jeanne Martin')
    expect(authorName({ displayName: '   ', handle: 'jeannemartin.bsky.social' })).toBe('@jeannemartin.bsky.social')
    expect(authorName({ displayName: null, handle: '@paul@mastodon.social' })).toBe('@paul@mastodon.social')
    expect(authorHandle({ handle: '' })).toBe('')
  })

  it('deux icônes de réseau avec un jumeau', () => {
    expect(postPlatforms(post())).toEqual(['bluesky'])
    expect(postPlatforms(post({ twin: TWIN }))).toEqual(['bluesky', 'mastodon'])
  })
})

describe('planFeedAction — le post ET son jumeau', () => {
  const both = { bluesky: true, mastodon: true }
  const onlyBluesky = { bluesky: true, mastodon: false }
  const onlyMastodon = { bluesky: false, mastodon: true }
  const none = { bluesky: false, mastodon: false }
  const OWN = { platform: 'bluesky', uri: AT_URI, source: 'post' }
  const OTHER = { platform: 'mastodon', uri: STATUS, source: 'twin' }

  it('les deux réseaux liés : l\'action part sur le post et sur son jumeau', () => {
    expect(planFeedAction(post({ twin: TWIN }), 'like', both)).toEqual({ undo: false, targets: [OWN, OTHER], connect: null })
    expect(planFeedAction(post({ twin: TWIN }), 'repost', both)).toEqual({ undo: false, targets: [OWN, OTHER], connect: null })
  })

  it('un seul réseau lié : celui-là seulement', () => {
    expect(planFeedAction(post({ twin: TWIN }), 'like', onlyBluesky)).toEqual({ undo: false, targets: [OWN], connect: null })
    expect(planFeedAction(post({ twin: TWIN }), 'repost', onlyMastodon)).toEqual({ undo: false, targets: [OTHER], connect: null })
  })

  it('sans jumeau : le post', () => {
    expect(planFeedAction(post(), 'like', both)).toEqual({ undo: false, targets: [OWN], connect: null })
  })

  it('aucun réseau utilisable : rien ne part, le réseau du post est à connecter', () => {
    expect(planFeedAction(post(), 'like', onlyMastodon)).toEqual({ undo: false, targets: [], connect: 'bluesky' })
    expect(planFeedAction(post({ twin: TWIN }), 'like', none)).toEqual({ undo: false, targets: [], connect: 'bluesky' })
  })

  it('bouton plein : on retire partout où c\'est fait, et seulement là', () => {
    const likedOnBoth = post({ actions: { liked: true, reposted: false }, twin: { ...TWIN, actions: { liked: true, reposted: false } } })
    expect(planFeedAction(likedOnBoth, 'like', both)).toEqual({ undo: true, targets: [OWN, OTHER], connect: null })
    expect(planFeedAction(likedOnBoth, 'like', onlyMastodon)).toEqual({ undo: true, targets: [OTHER], connect: null })
    // ↻ n'est pas fait : il se fait, sur les deux.
    expect(planFeedAction(likedOnBoth, 'repost', both)).toEqual({ undo: false, targets: [OWN, OTHER], connect: null })

    // Fait sur un seul des deux (avant le 07/10, ou l'autre a échoué) : on ne retire que celui-là.
    const likedOnPost = post({ actions: { liked: true, reposted: false }, twin: TWIN })
    expect(planFeedAction(likedOnPost, 'like', both)).toEqual({ undo: true, targets: [OWN], connect: null })
    const likedOnTwin = post({ twin: { ...TWIN, actions: { liked: true, reposted: false } } })
    expect(planFeedAction(likedOnTwin, 'like', both)).toEqual({ undo: true, targets: [OTHER], connect: null })
  })

  it('bouton plein sur un réseau délié depuis : à connecter', () => {
    const liked = post({ actions: { liked: true, reposted: false } })
    expect(planFeedAction(liked, 'like', onlyMastodon)).toEqual({ undo: true, targets: [], connect: 'bluesky' })
  })

  it('un jumeau sur le même réseau que le post (ne devrait pas arriver) est ignoré', () => {
    const same = post({ twin: { ...TWIN, platform: 'bluesky' } })
    expect(planFeedAction(same, 'like', both).targets).toEqual([OWN])
  })
})

describe('applyFeedAction — compteur optimiste et retour en arrière', () => {
  it('+1 au clic, −1 au retour en arrière : le post revient à l\'identique', () => {
    const before = post()
    const liked = applyFeedAction(before, 'like', 'post', true)
    expect(liked.likes).toBe(13)
    expect(liked.actions).toEqual({ liked: true, reposted: false })
    expect(liked.reposts).toBe(3)
    expect(applyFeedAction(liked, 'like', 'post', false)).toEqual(before)
  })

  it('sur le jumeau : le compteur du post affiché bouge de même', () => {
    const before = post({ twin: TWIN })
    const reposted = applyFeedAction(before, 'repost', 'twin', true)
    expect(reposted.reposts).toBe(4)
    expect(reposted.actions.reposted).toBe(false)
    expect(reposted.twin?.actions).toEqual({ liked: false, reposted: true })
    expect(isActionActive(reposted, 'repost')).toBe(true)
    expect(applyFeedAction(reposted, 'repost', 'twin', false)).toEqual(before)
  })

  it('pas de double compte : le bouton reste plein tant que l\'un des deux l\'est', () => {
    const likedOnBoth = post({ likes: 5, actions: { liked: true, reposted: false }, twin: { ...TWIN, actions: { liked: true, reposted: false } } })
    const one = applyFeedAction(likedOnBoth, 'like', 'post', false)
    expect(one.likes).toBe(5)
    expect(isActionActive(one, 'like')).toBe(true)
    expect(applyFeedAction(one, 'like', 'twin', false).likes).toBe(4)
  })

  it('valeur confirmée identique à la valeur attendue : rien ne bouge ; compteur jamais négatif', () => {
    const liked = applyFeedAction(post(), 'like', 'post', true)
    expect(applyFeedAction(liked, 'like', 'post', true)).toEqual(liked)
    const zero = post({ likes: 0, actions: { liked: true, reposted: false } })
    expect(applyFeedAction(zero, 'like', 'post', false).likes).toBe(0)
  })

  it('deux actions sur le même post ne s\'écrasent pas', () => {
    const liked = applyFeedAction(post(), 'like', 'post', true)
    const both = applyFeedAction(liked, 'repost', 'post', true)
    // Le ♡ échoue, le ↻ reste.
    const rolledBack = applyFeedAction(both, 'like', 'post', false)
    expect(rolledBack.actions).toEqual({ liked: false, reposted: true })
    expect([rolledBack.likes, rolledBack.reposts]).toEqual([12, 4])
  })

  it('jumeau absent : sans effet', () => {
    const before = post()
    expect(applyFeedAction(before, 'like', 'twin', true)).toEqual(before)
  })
})

describe('une vidéo YouTube (Y3)', () => {
  it('jamais une cible d’action : le type ne prend que les posts d’un réseau d’action', () => {
    const linked = { bluesky: true, mastodon: true }
    // @ts-expect-error — une vidéo n'est pas un FeedNetworkPost : ni ♡ ni ↻.
    planFeedAction(video(), 'like', linked)
    // @ts-expect-error — idem pour le compteur optimiste.
    applyFeedAction(video(), 'repost', 'post', true)
    // @ts-expect-error — ni ses réseaux (les icônes d'un post) : la carte vidéo a la sienne.
    postPlatforms(video())
    expect(isNetworkPost(video())).toBe(false)
    expect(isNetworkPost(post())).toBe(true)
    expect(isNetworkPost(post({ platform: 'mastodon' }))).toBe(true)
  })

  it('le nom : celui de la personne morale, sinon son pseudo X sans « @ », sinon vide', () => {
    expect(videoAuthorName(video())).toBe('FRANCE 24')
    expect(videoAuthorName(video({ displayName: '  ' }))).toBe('FRANCE24')
    expect(videoAuthorName(video({ displayName: null, handle: '@AFPfr ' }))).toBe('AFPfr')
    expect(videoAuthorName(video({ displayName: null, handle: '' }))).toBe('')
  })

  it('vidéo d’un membre sans nom : son pseudo avec « @ », jamais le DID ; sinon le pseudo de la chaîne', () => {
    const author = { platform: 'bluesky' as const, id: 'did:plc:abcdefghijklmnopqrstuvwx' }
    expect(videoAuthorName(video({ author, displayName: 'Flora', handle: 'flora.bsky.social' }))).toBe('Flora')
    expect(videoAuthorName(video({ author, displayName: null, handle: 'flora.bsky.social' }))).toBe('@flora.bsky.social')
    expect(videoAuthorName(video({ author, displayName: null, handle: author.id, channelHandle: 'florafougeard1408' }))).toBe('@florafougeard1408')
    expect(videoAuthorName(video({ author, displayName: null, handle: author.id, channelHandle: null }))).toBe('')
  })

  it('la carte de la personne morale : la ligne de la recherche, sans identité ou avec', () => {
    expect(videoAuthorAccount(video())).toEqual({
      id: 'x:1234567', identityId: null, handle: 'FRANCE24', handleNetwork: 'twitter', name: 'FRANCE 24',
      avatarUrl: null, community: null, relation: null, level: 'legal', networks: ['twitter', 'youtube'],
    })
    const identity = '00000000-0000-4000-8000-000000000001'
    expect(videoAuthorAccount(video({ authorKey: `i:${identity}`, handle: '', displayName: null }))).toMatchObject({
      id: `i:${identity}`, identityId: identity, handle: null, name: null,
    })
    expect(videoAuthorAccount(video({ authorKey: null }))).toBeNull()
  })

  it('la carte de la personne morale d’un post (13/11) : la ligne de la recherche, sur son compte', () => {
    expect(publicAccountPostAccount(post({ authorKey: 'x:1234567', handle: '@lemonde.fr', displayName: 'Le Monde', avatarUrl: 'https://cdn.bsky.app/a.jpg' }))).toEqual({
      id: 'x:1234567', identityId: null, handle: 'lemonde.fr', handleNetwork: 'bluesky', name: 'Le Monde',
      avatarUrl: 'https://cdn.bsky.app/a.jpg', community: null, relation: null, level: 'legal', networks: ['bluesky'],
    })
    const identity = '00000000-0000-4000-8000-000000000001'
    expect(publicAccountPostAccount(post({ authorKey: `i:${identity}`, handle: 'did:plc:abc', displayName: null }))).toMatchObject({
      identityId: identity, handle: null, name: null,
    })
    // Le post d'un membre : pas de clé, la carte d'auteur habituelle.
    expect(publicAccountPostAccount(post())).toBeNull()
    expect(publicAccountPostAccount(post({ authorKey: null }))).toBeNull()
  })

  it('la vignette : le premier média en http(s), ou rien', () => {
    expect(videoThumbnail(video())?.url).toBe('https://i.ytimg.com/vi/abc/hqdefault.jpg')
    expect(videoThumbnail(video({ media: [] }))).toBeNull()
    expect(videoThumbnail(video({ media: [{ url: 'javascript:alert(1)', alt: null, type: 'video/youtube' }] }))).toBeNull()
  })

  it('compte comme un post : nouveaux posts, « pas à jour », état de l’écran', () => {
    expect(countNewPosts([post({ createdAt: ago(2 * HOUR) })], [video({ createdAt: ago(MIN) }), post({ createdAt: ago(2 * HOUR) })])).toBe(1)
    expect(countNewPosts([video({ createdAt: ago(MIN) })], [post({ createdAt: ago(30_000) })])).toBe(1)
    expect(feedBody({ loading: false, response: response({ posts: [video()] }), code: null })).toEqual({ kind: 'list' })
    const personal = response({ mode: 'personal', posts: [video({ createdAt: ago(13 * HOUR) })], meta: meta({ served: 'personal' }) })
    expect(feedStaleness(personal, NOW).stale).toBe(true)
  })
})

describe('sheet d\'une action qui n\'aboutit pas', () => {
  it('ce que chaque code propose (tableau de la note F10)', () => {
    expect(feedActionSheetKind('ERR_AUTH_PROVIDER_MISSING')).toBe('connect')
    expect(feedActionSheetKind('ERR_AUTH_REAUTH_REQUIRED')).toBe('reconnect')
    expect(feedActionSheetKind('ERR_FEED_SCOPE_MISSING', true)).toBe('reconnect')
    expect(feedActionSheetKind('ERR_FEED_SCOPE_MISSING', false)).toBe('unavailable')
    expect(feedActionSheetKind('ERR_FEED_POST_NOT_FOUND')).toBe('close')
    expect(feedActionSheetKind('ERR_FEED_POST_UNREACHABLE')).toBe('close')
    expect(feedActionSheetKind('ERR_FEED_INSTANCE_DOWN')).toBe('close')
    expect(feedActionSheetKind('ERR_FEED_NETWORK_UNAVAILABLE')).toBe('retry')
    expect(feedActionSheetKind('ERR_SRV_UNAVAILABLE')).toBe('retry')
    expect(feedActionSheetKind('ERR_NET_OFFLINE')).toBe('retry')
    expect(feedActionSheetKind('ERR_SRV_INTERNAL')).toBe('close')
    expect(feedActionSheetKind('ERR_AUTH_REQUIRED')).toBe('close')
  })

  it('un quota n\'est jamais une reconnexion, ni un « Réessayer » immédiat', () => {
    expect(feedActionSheetKind('ERR_FEED_NETWORK_RATE_LIMITED')).toBe('later')
    expect(feedActionSheetKind('ERR_SRV_RATE_LIMITED')).toBe('later')
  })

  it('lecture du corps d\'erreur : code, canReconnect', () => {
    expect(readFeedActionFailure({ error: 'x', code: 'ERR_FEED_SCOPE_MISSING', network: 'mastodon', scope: 'write:favourites', canReconnect: false }))
      .toEqual({ code: 'ERR_FEED_SCOPE_MISSING', canReconnect: false })
    expect(readFeedActionFailure({ code: 'ERR_FEED_SCOPE_MISSING', canReconnect: true })).toEqual({ code: 'ERR_FEED_SCOPE_MISSING', canReconnect: true })
    expect(readFeedActionFailure({ code: 'ERR_FEED_POST_NOT_FOUND' })).toEqual({ code: 'ERR_FEED_POST_NOT_FOUND', canReconnect: true })
    expect(readFeedActionFailure({ code: 'ERR_INCONNU' })).toEqual({ code: 'ERR_SRV_INTERNAL', canReconnect: true })
    expect(readFeedActionFailure(null)).toEqual({ code: 'ERR_SRV_INTERNAL', canReconnect: true })
  })
})

describe('memberVideoAuthorPost — la carte d’auteur d’une vidéo de membre (28/10)', () => {
  const DID = 'did:plc:abcdefghijklmnopqrstuvwx'

  it('Bluesky : une uri at:// sur le DID de l’auteur, son pseudo, son avatar ; un post sans action', () => {
    const author = memberVideoAuthorPost(video({ author: { platform: 'bluesky', id: DID }, handle: 'flora.bsky.social', avatarUrl: 'https://cdn/a.jpg', authorKey: null }))
    expect(author).toMatchObject({
      platform: 'bluesky', uri: `at://${DID}/app.bsky.feed.post/abc`, handle: 'flora.bsky.social', avatarUrl: 'https://cdn/a.jpg',
      twin: null, actions: { liked: false, reposted: false },
    })
    // La route de la carte la valide comme un post Bluesky.
    expect(isFeedPostUri('bluesky', author!.uri)).toBe(true)
  })

  it('Bluesky sans pseudo humain (le DID en repli) : pseudo vide, la route lit le DID dans l’uri', () => {
    expect(memberVideoAuthorPost(video({ author: { platform: 'bluesky', id: DID }, handle: DID }))).toMatchObject({ handle: '' })
  })

  it('Mastodon : nom@instance, uri sur l’instance', () => {
    const author = memberVideoAuthorPost(video({ author: { platform: 'mastodon', id: 'camille@piaille.fr' }, handle: 'camille@piaille.fr' }))
    expect(author).toMatchObject({ platform: 'mastodon', uri: 'https://piaille.fr/@camille', handle: 'camille@piaille.fr' })
    expect(isFeedPostUri('mastodon', author!.uri)).toBe(true)
  })

  it('une personne morale : null (sa carte est celle de la recherche)', () => {
    expect(memberVideoAuthorPost(video())).toBeNull()
  })
})

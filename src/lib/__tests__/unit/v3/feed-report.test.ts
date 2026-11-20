import { describe, expect, it } from 'vitest'
import {
  FEED_REPORT_COMMENT_MAX,
  FEED_REPORT_REASONS,
  FEED_REPORT_VIDEO_AUTHOR,
  FeedReportBodySchema,
  cleanReportComment,
  feedReportMail,
  feedReportTarget,
  feedReportTelegramText,
  feedReportUris,
  isReportedPost,
  reportNeedsComment,
  withoutReportedPosts,
} from '@/lib/v3/feedReport'
import enMessages from '../../../../../messages/en.json'
import frMessages from '../../../../../messages/fr.json'

/** Règles pures de F15 C2a : motifs, corps de la route, cible, message Telegram, posts cachés. */

const DID = 'did:plc:abcdefghijklmnopqrstuvwx'
const AT_URI = `at://${DID}/app.bsky.feed.post/3lxyzabc2def`
const STATUS = 'https://mamot.fr/@mediapart/113000000000000042'
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'

describe('motifs', () => {
  it('cinq motifs, liste fermée', () => {
    expect(FEED_REPORT_REASONS).toEqual(['illegal', 'harassment', 'spam', 'sensitive', 'other'])
  })

  it('chaque motif a son libellé à l’écran, fr ET en', () => {
    for (const messages of [frMessages, enMessages]) {
      const reasons = (messages as any).v3Feed.report.reasons
      expect(Object.keys(reasons).sort()).toEqual([...FEED_REPORT_REASONS].sort())
      for (const reason of FEED_REPORT_REASONS) expect(reasons[reason].length).toBeGreaterThan(0)
    }
  })
})

describe('corps de POST /api/contents/report', () => {
  it('accepte un post Bluesky ou Mastodon, avec ou sans commentaire', () => {
    expect(FeedReportBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, reason: 'spam' }).success).toBe(true)
    expect(FeedReportBodySchema.safeParse({ platform: 'mastodon', uri: STATUS, reason: 'other', comment: 'C\'est "limite" -- vraiment ; #non' }).success).toBe(true)
  })

  it('refuse un motif inconnu, un uri qui n’est pas celui du réseau, un champ en trop', () => {
    expect(FeedReportBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, reason: 'boring' }).success).toBe(false)
    expect(FeedReportBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI }).success).toBe(false)
    expect(FeedReportBodySchema.safeParse({ platform: 'bluesky', uri: STATUS, reason: 'spam' }).success).toBe(false)
    expect(FeedReportBodySchema.safeParse({ platform: 'mastodon', uri: AT_URI, reason: 'spam' }).success).toBe(false)
    expect(FeedReportBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, reason: 'spam', reporter: 'x' }).success).toBe(false)
    expect(FeedReportBodySchema.safeParse({ platform: 'bluesky', uri: AT_URI, reason: 'spam', postUrl: 'https://evil.example' }).success).toBe(false)
  })

  it('une vidéo YouTube (Y3) : son adresse telle que GET /feed la sert, rien d’autre', () => {
    expect(FeedReportBodySchema.safeParse({ platform: 'youtube', uri: VIDEO, reason: 'illegal' }).success).toBe(true)
    for (const uri of [
      'https://youtube.com/watch?v=dQw4w9WgXcQ',
      'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=x',
      'https://www.youtube.com/watch?v=court',
      'https://www.youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
      AT_URI,
      STATUS,
    ]) {
      expect(FeedReportBodySchema.safeParse({ platform: 'youtube', uri, reason: 'spam' }).success).toBe(false)
    }
    // Une adresse de vidéo n'est pas un post Bluesky ou Mastodon.
    expect(FeedReportBodySchema.safeParse({ platform: 'mastodon', uri: VIDEO, reason: 'spam' }).success).toBe(false)
    expect(FeedReportBodySchema.safeParse({ platform: 'tiktok', uri: VIDEO, reason: 'spam' }).success).toBe(false)
  })

  it('commentaire : 500 caractères au plus', () => {
    const body = (comment: string) => ({ platform: 'bluesky', uri: AT_URI, reason: 'spam', comment })
    expect(FeedReportBodySchema.safeParse(body('a'.repeat(FEED_REPORT_COMMENT_MAX))).success).toBe(true)
    expect(FeedReportBodySchema.safeParse(body('a'.repeat(FEED_REPORT_COMMENT_MAX + 1))).success).toBe(false)
  })

  it('« Autre » : le commentaire est obligatoire, et des espaces ne comptent pas', () => {
    const other = (comment?: string) => ({ platform: 'bluesky', uri: AT_URI, reason: 'other', ...(comment === undefined ? {} : { comment }) })
    expect(FeedReportBodySchema.safeParse(other()).success).toBe(false)
    expect(FeedReportBodySchema.safeParse(other('')).success).toBe(false)
    expect(FeedReportBodySchema.safeParse(other('  \n ')).success).toBe(false)
    expect(FeedReportBodySchema.safeParse(other('Usurpation d’identité')).success).toBe(true)
    expect(reportNeedsComment('other')).toBe(true)
    for (const reason of ['illegal', 'harassment', 'spam', 'sensitive'] as const) expect(reportNeedsComment(reason)).toBe(false)
    expect(reportNeedsComment(null)).toBe(false)
  })

  it('commentaire nettoyé : caractères de contrôle retirés, retours à la ligne gardés, vide → null', () => {
    expect(cleanReportComment('  bonjour\u0000\u0007\n suite\t ')).toBe('bonjour\n suite')
    expect(cleanReportComment(' \n ')).toBeNull()
    expect(cleanReportComment(undefined)).toBeNull()
    expect(cleanReportComment('c\'est "ça" ; -- #')).toBe('c\'est "ça" ; -- #')
  })
})

describe('lien public et auteur, tirés de l’uri', () => {
  it('Bluesky : bsky.app par le DID, auteur = le DID', () => {
    expect(feedReportTarget('bluesky', AT_URI)).toEqual({
      postUrl: `https://bsky.app/profile/${DID}/post/3lxyzabc2def`,
      author: DID,
    })
  })

  it('Mastodon : l’adresse du statut, auteur = @nom@hôte', () => {
    expect(feedReportTarget('mastodon', STATUS)).toEqual({ postUrl: STATUS, author: '@mediapart@mamot.fr' })
    expect(feedReportTarget('mastodon', 'https://piaille.fr/users/ldh/statuses/114').author).toBe('@ldh@piaille.fr')
    // Un statut vu depuis une autre instance : le nom seul, l'hôte de l'adresse.
    expect(feedReportTarget('mastodon', 'https://piaille.fr/@ldh@mamot.fr/114').author).toBe('@ldh@piaille.fr')
    expect(feedReportTarget('mastodon', 'https://example.social/notes/abc').author).toBe('example.social')
  })

  it('YouTube : l’adresse de la vidéo, auteur = un libellé fixe (l’adresse ne dit pas la chaîne)', () => {
    expect(feedReportTarget('youtube', VIDEO)).toEqual({ postUrl: VIDEO, author: FEED_REPORT_VIDEO_AUTHOR })
    expect(feedReportTelegramText({ id: 7, platform: 'youtube', reason: 'spam', postUrl: VIDEO })).toBe(`Signalement nº 7\nMotif : spam\nRéseau : YouTube\n${VIDEO}`)
  })
})

describe('message Telegram', () => {
  const notice = { id: 42, platform: 'mastodon' as const, reason: 'harassment' as const, postUrl: STATUS }

  it('numéro, motif, réseau, lien public', () => {
    expect(feedReportTelegramText(notice)).toBe(`Signalement nº 42\nMotif : harcèlement\nRéseau : Mastodon\n${STATUS}`)
  })

  it('aucune identité, aucun texte de post, aucun commentaire — même si on les lui passe', () => {
    const text = feedReportTelegramText({
      ...notice,
      // Champs que le type ne porte pas : un appelant distrait ne doit rien faire fuiter.
      ...({ userId: 'user-secret', comment: 'commentaire-secret', text: 'texte-du-post', author: '@mediapart@mamot.fr', uri: STATUS } as object),
    })
    expect(text).not.toContain('user-secret')
    expect(text).not.toContain('commentaire-secret')
    expect(text).not.toContain('texte-du-post')
    expect(text.split('\n')).toHaveLength(4)
  })

  it('le mail porte en plus l’auteur du post, l’uri et le commentaire — pas la personne qui signale', () => {
    const mail = feedReportMail({ ...notice, uri: STATUS, author: '@mediapart@mamot.fr', comment: 'c\'est du harcèlement' })
    expect(mail.subject).toBe('Signalement nº 42 : harcèlement')
    expect(mail.text).toContain('@mediapart@mamot.fr')
    expect(mail.text).toContain('c\'est du harcèlement')
    expect(feedReportMail({ ...notice, uri: STATUS, author: 'x', comment: null }).text).toContain('(aucun)')
  })
})

describe('post caché à la personne qui l’a signalé', () => {
  const twin = { platform: 'mastodon' as const, uri: STATUS, url: STATUS, actions: { liked: false, reposted: false } }
  const posts = [
    { uri: AT_URI, twin },
    { uri: 'https://piaille.fr/@ldh/114', twin: null },
    { uri: 'at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.post/3lautre', twin: null },
  ]

  it('les uri à chercher : ceux des posts ET de leurs jumeaux', () => {
    expect(feedReportUris(posts as any)).toEqual([AT_URI, STATUS, posts[1].uri, posts[2].uri])
  })

  it('le post signalé sort, les autres restent, dans l’ordre', () => {
    const shown = withoutReportedPosts(posts, new Set([posts[1].uri]))
    expect(shown.map((post) => post.uri)).toEqual([AT_URI, posts[2].uri])
  })

  it('jumeau caché : signaler le jumeau cache le post, et l’inverse', () => {
    expect(isReportedPost(posts[0], new Set([STATUS]))).toBe(true)
    expect(isReportedPost(posts[0], new Set([AT_URI]))).toBe(true)
    // Le service sert l'autre version en tête : toujours caché.
    expect(isReportedPost({ uri: STATUS, twin: { ...twin, platform: 'bluesky', uri: AT_URI } }, new Set([AT_URI]))).toBe(true)
    expect(isReportedPost(posts[1], new Set([AT_URI, STATUS]))).toBe(false)
  })

  it('rien de signalé : la liste telle quelle', () => {
    expect(withoutReportedPosts(posts, new Set())).toEqual(posts)
  })
})

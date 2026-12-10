import { describe, expect, it } from 'vitest'
import { fitWithin } from '@/lib/v3/composeImage'
import {
  BLUESKY_MAX_GRAPHEMES,
  blueskyLength,
  blueskyPostUrl,
  composeBlocker,
  composeRemaining,
  graphemeCount,
  initialComposeNetworks,
  mastodonLength,
  readMastodonLimits,
  safePostUrl,
  sniffImageType,
  type FeedComposeLimits,
} from '@/lib/v3/feedCompose'
import { readComposeForm } from '@/lib/validation/feedComposeForm'
import { shareLine, videoShareText, videoShareTexts, videoShareUrl, youtubeThumbnailUrl } from '@/lib/v3/feedVideoShare'

/**
 * Publier un post depuis Feeds (bouton +, 04/11/2026) : les règles pures que la sheet et la route
 * partagent (comptage par réseau, ce qui bloque « Publier », lecture du formulaire).
 */

const LIMITS: FeedComposeLimits = {
  bluesky: { maxCharacters: 300, maxImages: 4 },
  mastodon: { maxCharacters: 500, urlLength: 23, maxImages: 4 },
  sharesPosts: true,
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
const WEBP = new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBP'].map((c) => c.charCodeAt(0))))
const KEY = '7f9c2a1e-4b3d-4e8f-9a6b-1c2d3e4f5a6b'

describe('comptage des caractères, comme chaque réseau', () => {
  it('un émoji composé compte pour un graphème', () => {
    expect(graphemeCount('👩‍👩‍👧‍👦')).toBe(1)
    expect(graphemeCount('é')).toBe(1)
    expect(blueskyLength('Bonjour 👋🏽')).toBe(9)
  })

  it('Mastodon : une adresse compte pour 23 caractères, quelle que soit sa longueur', () => {
    const url = 'https://exemple.org/un/chemin/tres/long/qui/depasse/largement/vingt-trois/caracteres'
    expect(mastodonLength(`Lire ${url}`)).toBe(5 + 23)
    expect(mastodonLength('http://a.b')).toBe(23)
  })

  it('Mastodon : @pseudo@instance ne compte que pour @pseudo', () => {
    expect(mastodonLength('salut @flora@piaille.fr !')).toBe('salut @flora !'.length)
    expect(mastodonLength('ecrire a moi@exemple.org')).toBe('ecrire a moi@exemple.org'.length)
  })

  it('Bluesky compte une adresse en entier', () => {
    expect(blueskyLength('https://exemple.org/abc')).toBe(23)
  })

  it('caractères restants par réseau, négatifs au-delà', () => {
    const text = 'x'.repeat(301)
    expect(composeRemaining('bluesky', text, LIMITS)).toBe(-1)
    expect(composeRemaining('mastodon', text, LIMITS)).toBe(199)
  })
})

describe('ce qui bloque « Publier »', () => {
  const ready = { text: 'Bonjour', networks: ['bluesky', 'mastodon'] as const, images: [] }

  it('rien : prêt', () => {
    expect(composeBlocker({ ...ready, networks: [...ready.networks] }, LIMITS)).toBeNull()
  })

  it('aucun réseau coché, texte vide ou blanc', () => {
    expect(composeBlocker({ ...ready, networks: [] }, LIMITS)).toBe('noNetwork')
    expect(composeBlocker({ ...ready, networks: ['bluesky'], text: '   \n' }, LIMITS)).toBe('emptyText')
  })

  it('trop long pour UN des réseaux cochés seulement', () => {
    const text = 'x'.repeat(BLUESKY_MAX_GRAPHEMES + 1)
    expect(composeBlocker({ ...ready, networks: ['bluesky', 'mastodon'], text }, LIMITS)).toBe('tooLong')
    expect(composeBlocker({ ...ready, networks: ['mastodon'], text }, LIMITS)).toBeNull()
  })

  it('une image sans description bloque (obligatoire, 04/11) ; une image en préparation aussi', () => {
    expect(composeBlocker({ ...ready, networks: ['bluesky'], images: [{ alt: 'Un chat' }, { alt: ' ' }] }, LIMITS)).toBe('missingAlt')
    expect(composeBlocker({ ...ready, networks: ['bluesky'], images: [{ alt: 'Un chat' }], imagesPending: true }, LIMITS)).toBe('imagePending')
  })

  it('une instance Mastodon qui accepte moins d’images', () => {
    const small = { ...LIMITS, mastodon: { maxCharacters: 500, urlLength: 23, maxImages: 2 } }
    const images = [{ alt: 'a' }, { alt: 'b' }, { alt: 'c' }]
    expect(composeBlocker({ ...ready, networks: ['mastodon'], images }, small)).toBe('tooManyImages')
    expect(composeBlocker({ ...ready, networks: ['bluesky'], images }, small)).toBeNull()
  })

  it('les deux réseaux liés sont cochés au départ', () => {
    expect(initialComposeNetworks({ bluesky: true, mastodon: true })).toEqual(['bluesky', 'mastodon'])
    expect(initialComposeNetworks({ bluesky: false, mastodon: true })).toEqual(['mastodon'])
  })
})

describe('images et adresses', () => {
  it('le type se lit dans les octets', () => {
    expect(sniffImageType(JPEG)).toBe('image/jpeg')
    expect(sniffImageType(PNG)).toBe('image/png')
    expect(sniffImageType(WEBP)).toBe('image/webp')
    expect(sniffImageType(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
  })

  it('réduction : le plus grand côté à 2000 px, jamais agrandie', () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2000, height: 1500 })
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(3000, 6000, 1500)).toEqual({ width: 750, height: 1500 })
  })

  it('adresse bsky.app d’un post', () => {
    expect(blueskyPostUrl('at://did:plc:abc123/app.bsky.feed.post/3lxyz')).toBe('https://bsky.app/profile/did:plc:abc123/post/3lxyz')
    expect(blueskyPostUrl('at://did:plc:abc123/app.bsky.feed.like/3lxyz')).toBeNull()
  })

  it('un lien de post rendu par un réseau : https seulement', () => {
    expect(safePostUrl('https://piaille.fr/@flora/1')).toBe('https://piaille.fr/@flora/1')
    expect(safePostUrl('javascript:alert(1)')).toBeNull()
    expect(safePostUrl(42)).toBeNull()
  })
})

describe('limites lues sur /api/v2/instance', () => {
  it('reprend celles de l’instance, et les valeurs par défaut pour ce qui manque', () => {
    expect(readMastodonLimits({ configuration: { statuses: { max_characters: 5000, characters_reserved_per_url: 23, max_media_attachments: 8 } } }))
      .toEqual({ maxCharacters: 5000, urlLength: 23, maxImages: 4 })
    expect(readMastodonLimits({})).toEqual({ maxCharacters: 500, urlLength: 23, maxImages: 4 })
    expect(readMastodonLimits({ configuration: { statuses: { max_characters: '9000' } } }).maxCharacters).toBe(500)
  })
})

describe('le formulaire de POST /api/contents/post', () => {
  const form = (entries: Array<[string, string | Blob]>) => {
    const data = new FormData()
    for (const [key, value] of entries) data.append(key, value)
    return data
  }
  const base: Array<[string, string | Blob]> = [['network', 'bluesky'], ['text', '  Bonjour  '], ['key', KEY]]

  it('texte seul : le texte est rogné aux bords', async () => {
    const parsed = await readComposeForm(form(base))
    expect(parsed).toEqual({ ok: true, post: { network: 'bluesky', text: 'Bonjour', key: KEY, images: [], link: null } })
  })

  it('une image avec sa description et ses dimensions', async () => {
    const parsed = await readComposeForm(form([...base, ['image', new Blob([JPEG])], ['alt', ' Un chat '], ['width', '800'], ['height', '600']]))
    expect(parsed.ok && parsed.post.images[0]).toMatchObject({ type: 'image/jpeg', alt: 'Un chat', width: 800, height: 600 })
  })

  it('refuse : réseau inconnu, texte vide, clé absente, image sans description, image qui n’en est pas une, 5 images', async () => {
    expect(await readComposeForm(form([['network', 'twitter'], ['text', 'a'], ['key', KEY]]))).toMatchObject({ ok: false, reason: 'network' })
    expect(await readComposeForm(form([['network', 'mastodon'], ['text', '   '], ['key', KEY]]))).toMatchObject({ ok: false, reason: 'text' })
    expect(await readComposeForm(form([['network', 'mastodon'], ['text', 'a'], ['key', 'x']]))).toMatchObject({ ok: false, reason: 'key' })
    expect(await readComposeForm(form([...base, ['image', new Blob([JPEG])], ['alt', '  ']]))).toMatchObject({ ok: false, reason: 'alt' })
    expect(await readComposeForm(form([...base, ['image', new Blob([JPEG])]]))).toMatchObject({ ok: false, reason: 'images' })
    expect(await readComposeForm(form([...base, ['image', new Blob(['<html>'])], ['alt', 'a']]))).toMatchObject({ ok: false, reason: 'image type' })
    const five: Array<[string, string | Blob]> = Array.from({ length: 5 }, () => [['image', new Blob([JPEG])], ['alt', 'a']] as Array<[string, string | Blob]>).flat()
    expect(await readComposeForm(form([...base, ...five]))).toMatchObject({ ok: false, reason: 'images' })
  })

  it('refuse une image au-delà de 1 000 000 octets', async () => {
    const big = new Uint8Array(1_000_001)
    big.set(JPEG)
    expect(await readComposeForm(form([...base, ['image', new Blob([big])], ['alt', 'a']]))).toMatchObject({ ok: false, reason: 'image' })
  })
})

describe('partager une vidéo YouTube (10/12)', () => {
  const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  const form = (entries: Array<[string, string | Blob]>) => {
    const data = new FormData()
    for (const [key, value] of entries) data.append(key, value)
    return data
  }
  const base: Array<[string, string | Blob]> = [['network', 'mastodon'], ['text', 'À voir'], ['key', KEY]]

  it('l’adresse réécrite sous sa forme watch?v= ; rien qui ne soit une vidéo YouTube', () => {
    expect(videoShareUrl('https://youtu.be/dQw4w9WgXcQ?t=42')).toBe(VIDEO)
    expect(videoShareUrl('https://m.youtube.com/shorts/dQw4w9WgXcQ')).toBe(VIDEO)
    expect(videoShareUrl('https://exemple.org/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(videoShareUrl('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull()
    expect(videoShareUrl('https://www.youtube.com/watch?v=court')).toBeNull()
    expect(youtubeThumbnailUrl('dQw4w9WgXcQ')).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
  })

  it('un texte par réseau : Bluesky le texte seul (l’adresse dans la carte), Mastodon l’adresse à la fin', () => {
    expect(videoShareTexts('  Un titre  ', VIDEO)).toEqual({ bluesky: 'Un titre', mastodon: `Un titre\n\n${VIDEO}` })
    expect(videoShareText('mastodon', '   ', VIDEO)).toBe(VIDEO)
  })

  it('les longueurs : l’adresse ne compte pas sur Bluesky, 23 sur Mastodon (+ 2 sauts de ligne)', () => {
    const text = 'x'.repeat(300)
    const texts = videoShareTexts(text, VIDEO)
    expect(composeRemaining('bluesky', texts.bluesky, LIMITS)).toBe(0)
    expect(mastodonLength(texts.mastodon)).toBe(300 + 2 + 23)
    // Mastodon serré à 320 : le même texte y est trop long, et « Publier » le dit.
    const tight: FeedComposeLimits = { ...LIMITS, mastodon: { maxCharacters: 320, urlLength: 23, maxImages: 4 } }
    expect(composeBlocker({ text, networks: ['bluesky'], images: [], texts }, tight)).toBeNull()
    expect(composeBlocker({ text, networks: ['bluesky', 'mastodon'], images: [], texts }, tight)).toBe('tooLong')
  })

  it('une ligne de la carte : sans caractère de contrôle, blancs réduits, coupée', () => {
    expect(shareLine(' Un\u0000 titre\n\n sur  deux lignes ', 300)).toBe('Un titre sur deux lignes')
    expect(shareLine('abcdef', 4)).toBe('abc…')
  })

  it('le formulaire : le lien relu, le titre et la description nettoyés', async () => {
    const parsed = await readComposeForm(form([...base, ['link', 'https://youtu.be/dQw4w9WgXcQ'], ['linkTitle', ' Le\ttitre '], ['linkDescription', 'Arte · @arte']]))
    expect(parsed).toMatchObject({ ok: true, post: { text: 'À voir', link: { videoId: 'dQw4w9WgXcQ', url: VIDEO, title: 'Le titre', description: 'Arte · @arte' } } })
  })

  it('refuse : une adresse qui n’est pas YouTube, un titre sans adresse, un titre trop long, un lien avec une image', async () => {
    expect(await readComposeForm(form([...base, ['link', 'https://exemple.org/video']]))).toMatchObject({ ok: false, reason: 'link' })
    expect(await readComposeForm(form([...base, ['link', 'javascript:alert(1)']]))).toMatchObject({ ok: false, reason: 'link' })
    expect(await readComposeForm(form([...base, ['linkTitle', 'Sans adresse']]))).toMatchObject({ ok: false, reason: 'link' })
    expect(await readComposeForm(form([...base, ['link', VIDEO], ['linkTitle', 'x'.repeat(301)]]))).toMatchObject({ ok: false, reason: 'link text' })
    expect(await readComposeForm(form([...base, ['link', VIDEO], ['image', new Blob([JPEG])], ['alt', 'a']]))).toMatchObject({ ok: false, reason: 'link with images' })
  })
})

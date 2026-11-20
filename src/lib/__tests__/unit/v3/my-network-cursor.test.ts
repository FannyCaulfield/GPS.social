import { describe, expect, it } from 'vitest'
import {
  MY_NETWORK_CURSOR_PATTERN,
  decodeMyNetworkCursor,
  encodeMyNetworkCursor,
} from '@/lib/v3/myNetworkCursor'

describe('curseur de GET /api/my_network', () => {
  it('aller-retour, onglet paginé par segment', () => {
    const cursor = { v: 1 as const, t: 'followers' as const, s: 'bsky' as const, k: 'did:plc:abc' }
    const raw = encodeMyNetworkCursor(cursor)
    expect(decodeMyNetworkCursor(raw, 'followers')).toEqual(cursor)
  })

  it('aller-retour, À suivre', () => {
    const cursor = { v: 2 as const, t: 'to_follow' as const, at: '2025-01-23T08:07:08.838Z', i: '4c12c3a2-044f-4d3f-bb24-37c98042b1fa' }
    const raw = encodeMyNetworkCursor(cursor)
    expect(decodeMyNetworkCursor(raw, 'to_follow')).toEqual(cursor)
  })

  it('aller-retour, bloc « Suivis ces 7 derniers jours » (052) ; refusé comme curseur d’onglet', () => {
    const cursor = { v: 1 as const, t: 'recent' as const, at: '2026-09-30T10:00:00.000Z', k: 'i:4c12c3a2-044f-4d3f-bb24-37c98042b1fa' }
    const raw = encodeMyNetworkCursor(cursor)
    expect(decodeMyNetworkCursor(raw, 'recent')).toEqual(cursor)
    expect(decodeMyNetworkCursor(raw, 'following')).toBeNull()
    expect(decodeMyNetworkCursor(encodeMyNetworkCursor({ v: 1, t: 'following', s: 'x', k: '1' }), 'recent')).toBeNull()
  })

  it('base64url sans padding : passe les filtres de sécurité des URL', () => {
    const raw = encodeMyNetworkCursor({ v: 1, t: 'mutual', s: 'x', k: '4192677803' })
    expect(raw).toMatch(MY_NETWORK_CURSOR_PATTERN)
    expect(raw).not.toContain('=')
    expect(raw).not.toContain('+')
    expect(raw).not.toContain('/')
  })

  it('un curseur d’un autre onglet est refusé', () => {
    const raw = encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'x', k: '12' })
    expect(decodeMyNetworkCursor(raw, 'following')).toBeNull()
    expect(decodeMyNetworkCursor(raw, 'to_follow')).toBeNull()
  })

  it('illisible, mauvaise version, champ en trop, clé vide : null', () => {
    expect(decodeMyNetworkCursor('', 'followers')).toBeNull()
    expect(decodeMyNetworkCursor('pas du base64url!', 'followers')).toBeNull()
    expect(decodeMyNetworkCursor(Buffer.from('{"v":2,"t":"followers","s":"x","k":"1"}').toString('base64url'), 'followers')).toBeNull()
    expect(decodeMyNetworkCursor(Buffer.from('{"v":1,"t":"followers","s":"x","k":"1","extra":1}').toString('base64url'), 'followers')).toBeNull()
    expect(decodeMyNetworkCursor(Buffer.from('{"v":1,"t":"followers","s":"x","k":""}').toString('base64url'), 'followers')).toBeNull()
    expect(decodeMyNetworkCursor(Buffer.from('{"v":1,"t":"followers","s":"yt","k":"1"}').toString('base64url'), 'followers')).toBeNull()
    expect(decodeMyNetworkCursor(Buffer.from('[1,2]').toString('base64url'), 'followers')).toBeNull()
  })

  it('À suivre : la date doit être ISO et l’id numérique', () => {
    expect(decodeMyNetworkCursor(Buffer.from('{"v":2,"t":"to_follow","at":"hier","i":"4c12c3a2-044f-4d3f-bb24-37c98042b1fa"}').toString('base64url'), 'to_follow')).toBeNull()
    expect(decodeMyNetworkCursor(Buffer.from('{"v":2,"t":"to_follow","at":"2025-01-01T00:00:00Z","i":"abc"}').toString('base64url'), 'to_follow')).toBeNull()
    // v1 (id X, avant 048) : refusé, la route répond 400 et le front repart de la première page
    expect(decodeMyNetworkCursor(Buffer.from('{"v":1,"t":"to_follow","at":"2025-01-01T00:00:00Z","n":"1"}').toString('base64url'), 'to_follow')).toBeNull()
  })
})

describe('segment gps (059)', () => {
  it('suivis via GPS.social sans arête : le curseur porte l’identité, sur Suivi et Lien mutuel', async () => {
    const { encodeMyNetworkCursor, decodeMyNetworkCursor } = await import('@/lib/v3/myNetworkCursor')
    const cursor = { v: 1 as const, t: 'following' as const, s: 'gps' as const, k: '00000000-0000-4000-8000-000000000001' }
    expect(decodeMyNetworkCursor(encodeMyNetworkCursor(cursor), 'following')).toEqual(cursor)
    expect(decodeMyNetworkCursor(encodeMyNetworkCursor(cursor), 'mutual')).toBeNull()
  })
})


describe('Vous suit filtré par communauté (090)', () => {
  const FILTER = { community: 17, version: 2 }
  const filtered = { v: 1 as const, t: 'followers' as const, s: 'x' as const, k: '42', c: 17, g: 2 }

  it('aller-retour : le curseur porte la communauté et la version du graphe', () => {
    const raw = encodeMyNetworkCursor(filtered)
    expect(raw).toMatch(MY_NETWORK_CURSOR_PATTERN)
    expect(raw).not.toContain('=')
    expect(decodeMyNetworkCursor(raw, 'followers', FILTER)).toEqual(filtered)
  })

  it('refusé pour un autre filtre, une autre version, ou une page sans filtre', () => {
    const raw = encodeMyNetworkCursor(filtered)
    expect(decodeMyNetworkCursor(raw, 'followers', { community: 3, version: 2 })).toBeNull()
    expect(decodeMyNetworkCursor(raw, 'followers', { community: 17, version: 3 })).toBeNull()
    expect(decodeMyNetworkCursor(raw, 'followers')).toBeNull()
    expect(decodeMyNetworkCursor(raw, 'followers', null)).toBeNull()
  })

  it('un curseur sans filtre est refusé pour une page filtrée, et reste valable sans filtre', () => {
    const raw = encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'bsky', k: 'did:plc:abc' })
    expect(decodeMyNetworkCursor(raw, 'followers', FILTER)).toBeNull()
    expect(decodeMyNetworkCursor(raw, 'followers')).toEqual({ v: 1, t: 'followers', s: 'bsky', k: 'did:plc:abc' })
  })

  it('un curseur à moitié filtré (c sans g, ou g sans c) est refusé', () => {
    const sansVersion = encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'x', k: '42', c: 17 })
    const sansCommunaute = encodeMyNetworkCursor({ v: 1, t: 'followers', s: 'x', k: '42', g: 2 })
    for (const raw of [sansVersion, sansCommunaute]) {
      expect(decodeMyNetworkCursor(raw, 'followers', FILTER)).toBeNull()
      expect(decodeMyNetworkCursor(raw, 'followers')).toBeNull()
    }
  })

  it('communauté négative ou non entière : illisible', () => {
    const bad = (c: number) => Buffer.from(JSON.stringify({ v: 1, t: 'followers', s: 'x', k: '1', c, g: 2 })).toString('base64url')
    expect(decodeMyNetworkCursor(bad(-1), 'followers', { community: -1, version: 2 })).toBeNull()
    expect(decodeMyNetworkCursor(bad(1.5), 'followers', { community: 1.5, version: 2 })).toBeNull()
  })
})

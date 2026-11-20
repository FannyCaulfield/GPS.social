import { describe, expect, it } from 'vitest'
import { SEARCH_CURSOR_PATTERN, decodeSearchCursor, encodeSearchCursor } from '@/lib/v3/searchCursor'

const KEY = `i:${'0123456789abcdef'.repeat(2)}`
const encode = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')

describe('recherche v3 : le curseur de « Tous »', () => {
  it('aller-retour, pour une personne comme pour une personne morale sans identité', () => {
    for (const key of [KEY, `x:${'f'.repeat(32)}`]) {
      const cursor = encodeSearchCursor(key)
      expect(cursor).toMatch(SEARCH_CURSOR_PATTERN)
      expect(decodeSearchCursor(cursor)).toBe(key)
    }
  })

  it('ni `=` ni `--` : il passe les filtres de sécurité des URL', () => {
    const cursor = encodeSearchCursor(KEY)
    expect(cursor).not.toContain('=')
    expect(cursor).not.toContain('--')
  })

  it('illisible, d’une autre version, mal formé ou porteur d’un champ en trop : null', () => {
    for (const raw of [
      '',
      'a=b',
      'pas du base64 !',
      'x'.repeat(129),
      encode('i:abc'),
      encode({ v: 2, k: KEY }),
      encode({ v: 1 }),
      encode({ v: 1, k: 'i:abc' }),
      encode({ v: 1, k: `y:${'0'.repeat(32)}` }),
      encode({ v: 1, k: `i:${'G'.repeat(32)}` }),
      // Ni graine ni rang dans un curseur : la base les recalcule.
      encode({ v: 1, k: KEY, seed: 42 }),
      encode({ v: 1, k: KEY, rank: 0 }),
    ]) {
      expect(decodeSearchCursor(raw)).toBeNull()
    }
  })
})

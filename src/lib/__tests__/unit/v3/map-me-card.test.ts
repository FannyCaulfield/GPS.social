import { describe, expect, it } from 'vitest'
import { meCardFollowers, meCardFollowing } from '@/lib/v3/map/meCard'

const rel = (community: number, found: boolean) => ({ community, found })
const all = () => true

describe('la carte « Vous êtes ici » : mes abonnements par communauté', () => {
  it('les trois plus grosses, puis « Autres »', () => {
    const relations = [
      ...Array.from({ length: 5 }, () => rel(2, true)),
      ...Array.from({ length: 3 }, (_, i) => rel(7, i === 0)),
      rel(1, false), rel(1, true),
      rel(4, true),
      rel(9, false),
    ]
    expect(meCardFollowing(relations, all)).toEqual({
      rows: [
        { community: 2, count: 5, found: 5 },
        { community: 7, count: 3, found: 1 },
        { community: 1, count: 2, found: 1 },
      ],
      others: { count: 2, found: 1 },
    })
  })

  it('quatre communautés ou moins : toutes, sans « Autres »', () => {
    const relations = [rel(2, true), rel(2, false), rel(3, true), rel(4, false), rel(5, true)]
    const { rows, others } = meCardFollowing(relations, all)
    expect(rows.map((r) => r.community)).toEqual([2, 3, 4, 5])
    expect(others).toBeNull()
  })

  it('une communauté sans nom (masquée, hors version) va dans « Autres »', () => {
    const relations = [rel(2, true), rel(2, true), rel(6, false), rel(6, true)]
    expect(meCardFollowing(relations, (c) => c !== 6)).toEqual({
      rows: [{ community: 2, count: 2, found: 2 }],
      others: { count: 2, found: 1 },
    })
  })

  it('aucun abonnement : rien', () => {
    expect(meCardFollowing([], all)).toEqual({ rows: [], others: null })
  })
})

describe('la carte « Vous êtes ici » : mes followers', () => {
  it('les trois plus grosses parts nommées, au-dessus de 0', () => {
    const shares = [
      { community: 1, share: 9 },
      { community: 2, share: 40 },
      { community: 3, share: 0 },
      { community: 4, share: 22 },
      { community: 5, share: 30 },
    ]
    expect(meCardFollowers(shares, (c) => c !== 5)).toEqual([
      { community: 2, share: 40 },
      { community: 4, share: 22 },
      { community: 1, share: 9 },
    ])
  })
})

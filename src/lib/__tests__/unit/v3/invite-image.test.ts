import { readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'
import {
  INVITE_GALAXY_AREA,
  INVITE_IMAGE_HEIGHT,
  INVITE_IMAGE_WIDTH,
  cutLines,
  inviteImageLayout,
  mePillText,
  placeLabels,
  seededRandom,
  shortLabel,
} from '@/lib/v3/inviteImageLayout'
import { inviteImageRequest, type InviteImageTranslate } from '@/lib/v3/inviteImageRequest'
import type { CommunityCatalog } from '@/lib/v3/communities'

vi.mock('@/lib/log_utils', () => ({ default: { logError: vi.fn(), logWarning: vi.fn(), logInfo: vi.fn() } }))
const { readTokens } = await import('@/lib/services/inviteImageService')

/** L'image de l'invitation (10/12/2026, la galaxie) : la mise en page pure, le choix de l'image, les couleurs lues dans les tokens. */

// Des disques fictifs (coordonnées du graphe, comme 085).
const SUBS = [
  { key: '1.0', size: 0.03, x: 0.52, y: 0.4, r: 0.03, name: 'Météo et climat' },
  { key: '1.1', size: 0.026, x: 0.585, y: 0.455, r: 0.026, name: 'Océans et biodiversité' },
  { key: '1.2', size: 0.022, x: 0.495, y: 0.475, r: 0.022, name: 'Énergie' },
  { key: '1.3', size: 0.016, x: 0.56, y: 0.375, r: 0.016, name: 'Agroécologie' },
  { key: '1.4', size: 0.014, x: 0.535, y: 0.515, r: 0.014, name: 'Santé publique' },
  { key: '1.5', size: 0.01, x: 0.61, y: 0.4, r: 0.01, name: null },
]
const ME = { x: 0.59, y: 0.46 }

const inside = (x: number, y: number) => x >= 0 && y >= 0 && x <= INVITE_IMAGE_WIDTH && y <= INVITE_IMAGE_HEIGHT
/** La moitié gauche (la galaxie) : rien ne déborde sur le texte de droite. */
const LEFT = 2 * INVITE_GALAXY_AREA.cx
const boxesOverlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('la coupe des noms', () => {
  it('mots entiers, deux lignes, « … » si ça dépasse', () => {
    expect(cutLines('Énergie', 16, 2)).toEqual(['Énergie'])
    expect(cutLines('Océans et biodiversité', 16, 2)).toEqual(['Océans et', 'biodiversité'])
    expect(cutLines('Une communauté au nom vraiment très long', 16, 2)).toEqual(['Une communauté', 'au nom vraiment…'])
    expect(cutLines('   ', 10, 2)).toEqual([])
  })
  it('légendes et étiquette coupées, « Moi · S »', () => {
    expect(shortLabel('Diplomatie, défense et relations internationales')).toHaveLength(26)
    expect(shortLabel('Énergie')).toBe('Énergie')
    expect(mePillText('Moi', 'Océans')).toBe('Moi · Océans')
    expect(mePillText('Me', null)).toBe('Me')
  })
  it('le tirage est le même à chaque fois', () => {
    const a = seededRandom(42)
    const b = seededRandom(42)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })
})

describe('les légendes ne se chevauchent pas', () => {
  it('ni entre elles, ni sur « Moi » ; une légende qui ne tient nulle part est retirée', () => {
    const blocked = [{ x: 330, y: 345, w: 60, h: 30 }]
    const candidates = Array.from({ length: 12 }, (_, i) => ({ text: `Sous-communauté ${i}`, x: 360, y: 360, size: 12 - i }))
    const labels = placeLabels(candidates, blocked)
    expect(labels.length).toBeLessThan(12)
    const boxes = labels.map((l) => ({ x: l.x, y: l.y, w: l.width, h: 20 }))
    boxes.forEach((box, i) => {
      expect(boxesOverlap(box, blocked[0])).toBe(false)
      boxes.slice(i + 1).forEach((other) => expect(boxesOverlap(box, other)).toBe(false))
    })
    // Les plus grosses passent d'abord.
    expect(labels[0].text).toBe('Sous-communauté 0')
  })
})

describe('ma communauté : la galaxie', () => {
  const layout = inviteImageLayout({ kind: 'community', community: 'Écologie', mine: { key: '1.1', name: 'Océans et biodiversité' }, subs: SUBS, me: ME }, 'Moi')
  it('des points dans l’image, l’amas de ma communauté dans la moitié gauche', () => {
    expect(layout.dots.length).toBeGreaterThan(1000)
    for (const dot of layout.dots) expect(inside(dot.x, dot.y)).toBe(true)
    const mine = layout.dots.filter((dot) => dot.group === -1)
    expect(mine.filter((dot) => dot.x > LEFT + 40).length / mine.length).toBeLessThan(0.02)
  })
  it('« Moi » dans la zone, avec « Moi · ma sous-communauté »', () => {
    expect(layout.me).not.toBeNull()
    expect(layout.me!.pill.text).toBe('Moi · Océans et biodiversité')
    expect(layout.me!.x + layout.me!.r).toBeLessThanOrEqual(LEFT)
    expect(layout.me!.pill.x + layout.me!.pill.width).toBeLessThanOrEqual(LEFT)
  })
  it('les autres sous-communautés en légende (pas la mienne, pas celle sans nom), jamais sur « Moi »', () => {
    const texts = layout.labels.map((label) => label.text)
    expect(texts).not.toContain('Océans et biodiversité')
    expect(texts.length).toBeGreaterThanOrEqual(3)
    const me = layout.me!
    const photo = { x: me.x - me.r, y: me.y - me.r, w: 2 * me.r, h: 2 * me.r }
    const pill = { x: me.pill.x, y: me.pill.y, w: me.pill.width, h: 30 }
    for (const label of layout.labels) {
      const box = { x: label.x, y: label.y, w: label.width, h: 20 }
      expect(boxesOverlap(box, photo)).toBe(false)
      expect(boxesOverlap(box, pill)).toBe(false)
      expect(label.x + label.width).toBeLessThanOrEqual(LEFT)
    }
  })
  it('toujours la même image pour les mêmes données', () => {
    const again = inviteImageLayout({ kind: 'community', community: 'Écologie', mine: { key: '1.1', name: 'Océans et biodiversité' }, subs: SUBS, me: ME }, 'Moi')
    expect(again).toEqual(layout)
  })
  it('sans sous-communauté ni place : « Moi » seul, au centre de la communauté', () => {
    const other = inviteImageLayout({ kind: 'community', community: 'Écologie', mine: null, subs: SUBS, me: null }, 'Moi')
    expect(other.me!.pill.text).toBe('Moi')
    expect(other.labels.map((l) => l.text)).toContain('Océans et biodiversité')
  })
  it('le titre', () => {
    expect(layout.title).toEqual(['Écologie'])
    expect(layout.within).toBeNull()
  })
})

describe('ma sous-communauté de près', () => {
  const layout = inviteImageLayout({ kind: 'sub', community: 'Écologie', mine: SUBS[1], siblings: SUBS, me: ME }, 'Moi')
  it('les voisines nommées, jamais la mienne ; tout dans la zone', () => {
    expect(layout.labels.map((l) => l.text)).not.toContain('Océans et biodiversité')
    for (const label of layout.labels) expect(label.x + label.width).toBeLessThanOrEqual(LEFT)
    expect(layout.me!.pill.text).toBe('Moi')
  })
  it('le titre est ma sous-communauté, « dans » la communauté', () => {
    expect(layout.title).toEqual(['Océans et', 'biodiversité'])
    expect(layout.within).toBe('Écologie')
  })
})

describe('hors de la carte', () => {
  it('des amas de communautés autour du logo, ni « Moi » ni légende', () => {
    const layout = inviteImageLayout({ kind: 'outside', groups: 10 })
    expect(new Set(layout.dots.map((d) => d.group)).size).toBe(10)
    expect(layout.me).toBeNull()
    expect(layout.labels).toEqual([])
    expect(layout.logo).not.toBeNull()
  })
})

describe('quelle image dessiner', () => {
  const catalog: CommunityCatalog = {
    version: 1,
    communities: [{ id: 3, name: { fr: 'Écologie', en: 'Ecology' }, hue: 1 }, { id: 4, name: { fr: 'Tech', en: 'Tech' }, hue: 2 }],
    subCommunities: [{ key: '3.1', community: 3, name: { fr: 'Océans', en: 'Oceans' } }],
  }
  const t: InviteImageTranslate = (key, values) => (values ? `${key}:${JSON.stringify(values)}` : key)
  const disc = (key: string) => ({ key, size: 0.02, x: 0.5, y: 0.5, r: 0.02 })
  const placed = { found: 312, community: 3, sub: '3.1', subs: [disc('3.1'), disc('3.2')], siblings: [disc('3.2')], photo: 'https://cdn.example.org/a.jpg', me: { x: 0.5, y: 0.5 } }

  it('ma communauté, ma sous-communauté, ma place, la teinte, la photo, le chiffre ; les autres teintes pour les coins', () => {
    const request = inviteImageRequest('community', placed, catalog, 'fr', t)!
    expect(request.layout).toMatchObject({ kind: 'community', community: 'Écologie', mine: { key: '3.1', name: 'Océans' }, me: { x: 0.5, y: 0.5 } })
    expect(request.hue).toBe(1)
    expect(request.groupHues).toEqual([2])
    expect(request.photo).toBe(placed.photo)
    expect(request.texts.count).toBe('312')
  })
  it('`sub` : de près ; null sans sous-communauté ou sans son disque (la route rend 400)', () => {
    expect(inviteImageRequest('sub', placed, catalog, 'en', t)!.layout).toMatchObject({ kind: 'sub', community: 'Ecology', mine: { key: '3.1', name: 'Oceans' } })
    expect(inviteImageRequest('sub', { ...placed, sub: null }, catalog, 'fr', t)).toBeNull()
    expect(inviteImageRequest('sub', { ...placed, community: null }, catalog, 'fr', t)).toBeNull()
    expect(inviteImageRequest('sub', { ...placed, subs: [disc('3.2')] }, catalog, 'fr', t)).toBeNull()
  })
  it('hors de la carte (ou sans nom de communauté) : la galaxie autour du logo, sans photo ; sous 10, pas de chiffre', () => {
    const outside = inviteImageRequest('community', { ...placed, community: null, sub: null, found: 9 }, catalog, 'fr', t)!
    expect(outside.layout.kind).toBe('outside')
    expect(outside.photo).toBeNull()
    expect(outside.texts.count).toBeNull()
    expect(outside.groupHues).toEqual([1, 2])
    expect(inviteImageRequest('community', { ...placed, community: 99 }, catalog, 'fr', t)!.layout.kind).toBe('outside')
  })
})

describe('les couleurs viennent des tokens', () => {
  it('teintes, rose et fond (violet nuit des sheets) lus dans tokens.css', () => {
    const css = readFileSync(path.join(process.cwd(), 'src/app/tokens.css'), 'utf8')
    const tokens = readTokens(css)
    expect(tokens.hues.size).toBeGreaterThanOrEqual(12)
    const hue1 = css.match(/--color-hue-1:\s*([^;]+);/)![1].trim()
    expect(tokens.hues.get(1)).toBe(hue1)
    expect(tokens.background).toBe(css.match(/\[data-theme="dark"\] \.v3-sheet \{[^}]*--color-surface:\s*([^;]+);/)![1].trim())
    expect(tokens.brand).toBe(css.match(/--color-brand:\s*([^;]+);/)![1].trim())
  })
})

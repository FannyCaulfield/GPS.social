import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MOSAIC_FICHE_TRANSITION, MOSAIC_LAYOUTS, MOSAIC_TRANSITION_MS, mosaicColumns, mosaicTransitionName, runMosaicTransition } from '@/lib/v3/communityMosaic'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('DK10 — la mosaïque : des tuiles à l’aspect de la fiche du panneau (09/11)', () => {
  it('une tuile = la fiche du panneau, avec toutes les sous-communautés, le rang et les deux liens', () => {
    const list = read('src/components/v3/map/CommunityList.tsx')
    expect(list).toMatch(/<CommunitySheetContent\s+panel\s+listCard/)
    expect(list).toContain('subCommunities={subs.get(card.community) ?? []}')
    expect(list).not.toMatch(/\.slice\(0, [23]\)/)
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    // Le rang et le pied ne viennent qu’avec `listCard` : la fiche du panneau de l’accueil n’en passe pas.
    expect(sheet).toContain('listCard && rank !== null ?')
    expect(sheet).toContain('listCard && (onSeeMap || onSeeFeed) ?')
  })

  it('une mosaïque en CSS, jamais par une mesure (16/11) : une répartition par nombre de colonnes, une seule affichée par requête de conteneur', () => {
    const list = read('src/components/v3/map/CommunityList.tsx')
    expect(list).toContain('@container')
    expect(list).toContain('MOSAIC_LAYOUTS.map((layout)')
    expect(list).toContain('mosaicColumns(')
    expect(list).not.toMatch(/ResizeObserver|getBoundingClientRect|offsetWidth|innerWidth|offsetHeight|scrollHeight/)
    expect(list).not.toMatch(/grid-template-rows|masonry|columns-\d/)
    expect(MOSAIC_LAYOUTS.map((layout) => layout.columns)).toEqual([1, 2, 3, 4])
    // Les seuils de la grille d'avant : 736, 1200, 1664 px de zone ; à chaque largeur, une seule répartition visible.
    expect(MOSAIC_LAYOUTS.map((layout) => layout.className)).toEqual([
      'flex @min-[46rem]:hidden',
      'hidden @min-[46rem]:flex @min-[75rem]:hidden',
      'hidden @min-[75rem]:flex @min-[104rem]:hidden',
      'hidden @min-[104rem]:flex',
    ])
  })

  it('les tuiles à tour de rôle : la tuile i dans la colonne i mod N, les rangs de gauche à droite, ligne après ligne', () => {
    const ranks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    expect(mosaicColumns(ranks, 1)).toEqual([ranks])
    expect(mosaicColumns(ranks, 3)).toEqual([
      [1, 4, 7, 10],
      [2, 5, 8],
      [3, 6, 9],
    ])
    // Les quatre plus grosses sur la première ligne, jamais empilées dans la première colonne.
    expect(mosaicColumns(ranks, 4).map((column) => column[0])).toEqual([1, 2, 3, 4])
    expect(mosaicColumns(ranks, 4).flat().sort((a, b) => a - b)).toEqual(ranks)
    expect(mosaicColumns([], 2)).toEqual([[], []])
  })

  it('le lecteur d’écran : chaque tuile dit son rang ; la profondeur (Umami) se lit sur l’index de la tuile', () => {
    const list = read('src/components/v3/map/CommunityList.tsx')
    expect(list).toContain('role="list"')
    expect(list).toContain('aria-posinset={index + 1}')
    expect(list).toContain('aria-setsize={cards.length}')
    expect(list).toContain('data-index={index}')
  })
})

describe('DK10 — le mouvement (View Transitions, 09/11 : « A »)', () => {
  it('un nom de transition par communauté, distinct de celui de la fiche', () => {
    expect(mosaicTransitionName(3)).not.toBe(mosaicTransitionName(4))
    expect(mosaicTransitionName(0)).not.toBe(MOSAIC_FICHE_TRANSITION)
    // Le nom n'a que des caractères permis à un `view-transition-name`.
    expect(mosaicTransitionName(11)).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  it('sans l’API : on passe d’un état à l’autre, tout de suite', () => {
    const update = vi.fn()
    expect(runMosaicTransition(update, { doc: {}, reducedMotion: false })).toBe('instant')
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('sous prefers-reduced-motion : aucun mouvement, même avec l’API', () => {
    const update = vi.fn()
    const startViewTransition = vi.fn()
    expect(runMosaicTransition(update, { doc: { startViewTransition }, reducedMotion: true })).toBe('instant')
    expect(startViewTransition).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('avec l’API : le navigateur photographie l’état de départ, puis le nouvel état rendu d’un coup', () => {
    const update = vi.fn()
    let callback: (() => void) | null = null
    const startViewTransition = vi.fn((cb: () => void) => {
      callback = cb
    })
    expect(runMosaicTransition(update, { doc: { startViewTransition }, reducedMotion: false })).toBe('animated')
    expect(update).not.toHaveBeenCalled()
    callback!()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('400 ms, dans le code et dans le CSS ; coupé sous prefers-reduced-motion', () => {
    expect(MOSAIC_TRANSITION_MS).toBe(400)
    const css = read('src/app/globals.css')
    expect(css).toContain(`animation-duration: ${MOSAIC_TRANSITION_MS}ms`)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*::view-transition-group\(\*\)/)
  })
})

describe('DK10 — mobile inchangé', () => {
  it('la mosaïque ne se donne qu’au-dessus du seuil, sur l’accueil ; sans elle, la liste en colonne de 412 px', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toMatch(/isDesktop && onHome\s*\?\s*\{\s*selected:/)
    const list = read('src/components/v3/map/CommunityList.tsx')
    expect(list).toContain('return props.mosaic ? <CommunityMosaic {...props} mosaic={props.mosaic} /> : <CommunityColumn {...props} />;')
    // La colonne de la liste mobile (C4) : ses classes d'avant DK10.
    expect(list).toContain('<div className="mx-auto max-w-[412px]">')
    expect(list).toContain("'scrollbar-fine absolute inset-x-0 top-[55px] bottom-0 overflow-y-auto overscroll-contain desktop:top-0'")
  })

  it('le panneau ne cache sa fiche que pour la mosaïque (L3), jamais celle d’une sous-communauté', () => {
    const panel = read('src/components/v3/HomePanel.tsx')
    expect(panel).toContain('const ficheInList = listShown && chosen !== null && !chosen.sub;')
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MobileOnly } from '@/components/v3/MobileOnly'
import { useDesktopLayout, useIsDesktop } from '@/hooks/useIsDesktop'
import { DESKTOP_TABS, desktopRailEntry, desktopTabForPath, tabForPath } from '@/lib/v3/appTabs'
import {
  DESKTOP_MAP_RIGHT_INSET,
  DESKTOP_MAP_RIGHT_INSET_WIDE,
  DESKTOP_MEDIA_QUERY,
  DESKTOP_PANEL_COLUMN_WIDE,
  DESKTOP_PANEL_WIDTH_WIDE,
  DESKTOP_WIDE_MEDIA_QUERY,
  DESKTOP_WIDE_MIN_WIDTH,
  DESKTOP_MIN_WIDTH,
  DESKTOP_PANEL_INSET,
  DESKTOP_PANEL_WIDTH,
  DESKTOP_RAIL_WIDTH,
  desktopFeedTarget,
  desktopHomeFicheHref,
  homeProfileBack,
  homeSelectionHref,
  homeSelectionPushes,
  homeSelectionKey,
  panelOpensOn,
  panelStartsCollapsed,
} from '@/lib/v3/desktop'
import { EDGE_ARROW_MARGIN_PX, edgeArrow, sameEdgeArrow } from '@/lib/v3/map/edgeArrow'
import { profileMapKey } from '@/lib/v3/mapAccount'
import { SELECTED_BUBBLE_STYLE, selectionRingSegments } from '@/lib/v3/map/bubbles'
import { cameraTargetFor, focusOfCamera, interpolateAroundFocus } from '@/lib/v3/map/view'
import { identityNoticeOpensOn } from '@/lib/v3/memberIdentity'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('le seuil desktop : une seule largeur', () => {
  it('1024px, la même valeur dans le CSS (variant `desktop:`) et dans le code (`matchMedia`)', () => {
    expect(DESKTOP_MIN_WIDTH).toBe(1024)
    const css = read('src/app/globals.css')
    const breakpoint = css.match(/--breakpoint-desktop:\s*([\d.]+)rem/)
    expect(breakpoint).not.toBeNull()
    expect(Number(breakpoint![1]) * 16).toBe(DESKTOP_MIN_WIDTH)
    expect(DESKTOP_MEDIA_QUERY).toBe(`(min-width: ${breakpoint![1]}rem)`)
    // La réserve de la NavTab tombe à 0 au même seuil.
    expect(css).toMatch(new RegExp(`@media \\(min-width: ${breakpoint![1]}rem\\) \\{\\s*\\.v3-app-shell \\{\\s*--v3-nav-space: 0px;`))
  })

  it('aucune autre largeur dans le v3 : ni `lg:`, ni `md:`, ni `xl:` dans le shell, la carte et le feed', () => {
    for (const file of [
      'src/components/v3/AppScrollShell.tsx',
      'src/components/v3/DesktopRail.tsx',
      'src/components/v3/HomePanel.tsx',
      'src/components/v3/AppHeader.tsx',
      'src/components/v3/map/CommunityMap.tsx',
      'src/components/v3/map/CommunityList.tsx',
      'src/app/[locale]/(app)/app/layout.tsx',
      'src/app/[locale]/(app)/app/MapScreen.tsx',
    ]) {
      expect(read(file), file).not.toMatch(/\b(sm|md|lg|xl|2xl):[a-z-[]/)
    }
  })

  it('la place du panneau dans les classes de la carte = la constante (440 + 16)', () => {
    expect(DESKTOP_MAP_RIGHT_INSET).toBe(DESKTOP_PANEL_WIDTH + DESKTOP_PANEL_INSET)
    expect(read('src/components/v3/map/CommunityMap.tsx')).toContain(`desktop:mr-[${DESKTOP_MAP_RIGHT_INSET}px]`)
    // Le panneau replié (chevron) glisse de toute sa place.
    expect(read('src/components/v3/HomePanel.tsx')).toContain(`translate-x-[${DESKTOP_MAP_RIGHT_INSET}px]`)
    expect(read('src/components/v3/map/CommunityList.tsx')).toContain(`desktop:right-[${DESKTOP_MAP_RIGHT_INSET}px]`)
    expect(read('src/components/v3/HomePanel.tsx')).toContain(`w-[${DESKTOP_PANEL_WIDTH}px]`)
  })

  it('les grands écrans (20/11) : à partir de 1600px, le panneau et sa colonne s’élargissent de 60px, la carte leur laisse la place', () => {
    expect(DESKTOP_WIDE_MIN_WIDTH).toBe(1600)
    const breakpoint = read('src/app/globals.css').match(/--breakpoint-wide:\s*([\d.]+)rem/)
    expect(breakpoint).not.toBeNull()
    expect(Number(breakpoint![1]) * 16).toBe(DESKTOP_WIDE_MIN_WIDTH)
    expect(DESKTOP_WIDE_MEDIA_QUERY).toBe(`(min-width: ${breakpoint![1]}rem)`)
    expect(DESKTOP_PANEL_WIDTH_WIDE).toBe(500)
    expect(DESKTOP_MAP_RIGHT_INSET_WIDE).toBe(DESKTOP_PANEL_WIDTH_WIDE + DESKTOP_PANEL_INSET)
    expect(DESKTOP_PANEL_COLUMN_WIDE).toBe(472)
    const panel = read('src/components/v3/HomePanel.tsx')
    expect(panel).toContain(`wide:w-[${DESKTOP_PANEL_WIDTH_WIDE}px] wide:[--v3-panel-column:${DESKTOP_PANEL_COLUMN_WIDE}px]`)
    expect(panel).toContain(`wide:translate-x-[${DESKTOP_MAP_RIGHT_INSET_WIDE}px]`)
    expect(read('src/components/v3/map/CommunityMap.tsx')).toContain(`wide:mr-[${DESKTOP_MAP_RIGHT_INSET_WIDE}px]`)
    expect(read('src/components/v3/map/CommunityList.tsx')).toContain(`wide:right-[${DESKTOP_MAP_RIGHT_INSET_WIDE}px]`)
    expect(read('src/components/v3/AppScrollShell.tsx')).toContain('max-w-[var(--v3-panel-column,412px)]')
    const discover = read('src/components/v3/discover/DiscoverScreen.tsx')
    expect(discover).toContain(`wide:w-[${DESKTOP_PANEL_WIDTH_WIDE}px]`)
    expect(discover).toContain(`wide:max-w-[${DESKTOP_PANEL_COLUMN_WIDE}px]`)
  })
})

describe('mobile inchangé sous le seuil', () => {
  it('useIsDesktop vaut faux au rendu serveur (et donc à l’hydratation) : rien de desktop n’est monté', () => {
    function Probe() {
      return createElement('span', null, useIsDesktop() ? 'desktop' : 'mobile')
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>mobile</span>')
  })

  it('le feed du panneau n’est monté qu’au-dessus du seuil ; sous le seuil, le cadre n’est que `display: contents`', () => {
    const panel = read('src/components/v3/HomePanel.tsx')
    expect(panel).toContain('if (!isDesktop) return null;')
    // DK5 : le cadre entoure `<main>` sur toutes les largeurs ; ses classes ne valent qu’au-dessus du seuil.
    expect(panel).toMatch(/'contents',\s*active &&\s*clsx\(\s*'desktop:absolute desktop:top-4 desktop:right-4 desktop:z-20 desktop:flex desktop:w-\[440px\]/)
    // Pleine hauteur, sauf la fiche seule (09/11) : à la hauteur de son contenu, plafonnée.
    expect(panel).toContain("compact ? HOME_PANEL_COMPACT_MAX_H : 'desktop:bottom-4',")
    expect(panel).toContain('const compact = shown && homePanelCompact({ selection, feedOpen, listShown, profileOpen, covered });')
    expect(panel).toContain("const shown = active && isDesktop;")
  })

  it('la NavTab et l’en-tête mobile restent sous le seuil, cachés au-dessus seulement', () => {
    expect(read('src/components/v3/AppScrollShell.tsx')).toMatch(/<NavTab [^>]*className="[^"]*desktop:hidden"/)
    expect(read('src/components/v3/AppHeader.tsx')).toContain("'flex h-[55px] shrink-0 items-center justify-between px-6 desktop:hidden'")
    expect(read('src/components/v3/DesktopRail.tsx')).toMatch(/'hidden h-full w-\[88px\][^']*desktop:flex'/)
  })

  it('les onglets mobiles ne bougent pas', () => {
    expect(tabForPath('/app/search')).toBe('map')
    expect(tabForPath('/app/feed')).toBe('feed')
  })
})

describe('la barre latérale', () => {
  it('Accueil, Feed, Relations, Recherche, Réglages (05/11 et 09/11) ; Accueil et Feed mènent à l’accueil', () => {
    expect(DESKTOP_TABS.map((tab) => [tab.id, tab.href])).toEqual([
      ['home', '/app/communaute'],
      ['feed', '/app/communaute?feed=1'],
      ['network', '/app/network'],
      ['search', '/app/search'],
      ['settings', '/app/settings'],
    ])
  })

  it.each([
    ['/app', 'home'],
    ['/fr/app/', 'home'],
    ['/app/communaute', 'home'],
    ['/en/app/feed', 'home'],
    ['/app/search', 'search'],
    ['/fr/app/search/', 'search'],
    ['/app/network', 'network'],
    ['/app/settings/accounts', 'settings'],
    ['/app/error', null],
    ['/app/searching', null],
    ['/settings', null],
    [null, null],
  ] as const)('%s → %s', (pathname, tab) => {
    expect(desktopTabForPath(pathname)).toBe(tab)
  })
})

describe('la carte seule à l’arrivée, l’entrée Feed qui ouvre le panneau (09/11)', () => {
  it('le panneau part replié sur l’accueil sans communauté ; déplié avec une communauté dans l’adresse et ailleurs', () => {
    expect(panelStartsCollapsed('/app', null)).toBe(true)
    expect(panelStartsCollapsed('/app/communaute', null)).toBe(true)
    expect(panelStartsCollapsed('/app/communaute', { community: 3, sub: null })).toBe(false)
    expect(panelStartsCollapsed('/app/network', null)).toBe(false)
    expect(panelStartsCollapsed('/app/search', null)).toBe(false)
    expect(panelStartsCollapsed('/app/feed', null)).toBe(false)
  })

  it('arriver sur Relations, la Recherche ou /app/feed déplie le panneau ; pas l’accueil ni une page à part', () => {
    expect(panelOpensOn('/app/network')).toBe(true)
    expect(panelOpensOn('/app/search')).toBe(true)
    expect(panelOpensOn('/app/feed')).toBe(true)
    expect(panelOpensOn('/app/communaute')).toBe(false)
    expect(panelOpensOn('/app')).toBe(false)
    expect(panelOpensOn('/app/settings')).toBe(false)
  })

  it.each([
    ['/app/communaute', true, 'home'],
    ['/fr/app', true, 'home'],
    ['/app/communaute', false, 'feed'],
    ['/en/app/', false, 'feed'],
    ['/app/feed', true, 'feed'],
    ['/fr/app/feed', true, 'feed'],
    ['/app/network', false, 'network'],
    ['/app/network', true, 'network'],
    ['/app/search', false, 'search'],
    ['/app/settings', true, 'settings'],
    [null, true, null],
  ] as const)('%s, panneau replié %s → %s allumé', (pathname, collapsed, tab) => {
    expect(desktopRailEntry(pathname, collapsed)).toBe(tab)
  })

  it('la fiche d’une communauté dans le panneau laisse Accueil allumé, son feed allume Feed (13/11)', () => {
    expect(desktopRailEntry('/app/communaute', false, true)).toBe('home')
    expect(desktopRailEntry('/fr/app/communaute', false, false)).toBe('feed')
    expect(desktopRailEntry('/app/communaute', true, true)).toBe('home')
    // `/app/feed` et les autres pages ne regardent pas la fiche.
    expect(desktopRailEntry('/app/feed', false, true)).toBe('feed')
    expect(desktopRailEntry('/app/network', false, true)).toBe('network')
  })

  it('homePanelShowsFiche : une communauté choisie, ni son feed, ni la mosaïque L3 (sauf une sous-communauté)', async () => {
    const { homePanelShowsFiche } = await import('@/lib/v3/desktop')
    const chosen = { community: 3, sub: null }
    expect(homePanelShowsFiche({ selection: null, feedOpen: false, listShown: false })).toBe(false)
    expect(homePanelShowsFiche({ selection: chosen, feedOpen: false, listShown: false })).toBe(true)
    expect(homePanelShowsFiche({ selection: chosen, feedOpen: true, listShown: false })).toBe(false)
    expect(homePanelShowsFiche({ selection: chosen, feedOpen: false, listShown: true })).toBe(false)
    expect(homePanelShowsFiche({ selection: { community: 3, sub: '3.1' }, feedOpen: false, listShown: true })).toBe(true)
    const rail = read('src/components/v3/DesktopRail.tsx')
    expect(rail).toContain('desktopRailEntry(pathname, collapsed, ficheShown)')
  })

  it('une entrée de la barre remet la vue à zéro (13/11) : panneau, feed du panneau — sauf la caméra (17/11) et le choix Carte / Liste (27/11)', () => {
    const rail = read('src/components/v3/DesktopRail.tsx')
    expect(rail).toMatch(/const onEntry = [^\n]*\n\s*resetView\(\);/)
    expect(rail).not.toContain('setFeedOpen(true)')
    const state = read('src/components/v3/HomePanelState.tsx')
    expect(state).toMatch(/const resetView = useCallback\(\(\) => \{\s*closeProfile\(\);[\s\S]*?setSelection\(null\);\s*setFeedOpen\(false\);[\s\S]*?setResetToken/)
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toMatch(/lastResetRef\.current = resetToken;\s*closeSelection\(\);\s*closeRelationsModal\(\);\s*setAccountMark\(null\);/)
    // 17/11 : changer d'onglet ne change pas la vue de la carte — plus de retour à la vue d'ensemble.
    // 27/11 : ni le choix Carte / Liste.
    expect(map).toContain("setAccountMark(null);\n  }, [resetToken")
    expect(map).not.toContain("ask({ kind: 'level', level: 'map' });\n  }, [resetToken")
    expect(read('src/components/v3/HomePanel.tsx')).toContain('key={resetToken}')
  })

  it('Relations repart de zéro à chaque entrée de la barre (13/11) : l’écran remonté, la sélection gardée effacée, en haut', () => {
    const page = read('src/app/[locale]/(app)/app/network/page.tsx')
    expect(page).toMatch(/<RailResetBoundary>\s*<RelationsScreen/)
    const boundary = read('src/components/v3/RailResetBoundary.tsx')
    expect(boundary).toContain('<Fragment key={resetToken}>{children}</Fragment>')
    expect(boundary).toContain('scrollRootOf(markRef.current)?.scrollTo({ top: 0 });')
    expect(read('src/components/v3/HomePanelState.tsx')).toMatch(/setFeedOpen\(false\);\s*\/\/[^\n]*\n\s*saveSelection\(null\);\s*setResetToken/)
  })

  it('la barre : Feed avec l’icône Megaphone de la NavTab et le libellé « Feed », Accueil replie, Feed déplie', () => {
    const rail = read('src/components/v3/DesktopRail.tsx')
    expect(rail).toContain('feed: Megaphone')
    expect(rail).toContain("feed: 'railFeed'")
    expect(rail).toMatch(/if \(id === 'home'\) \{\s*if \(from === 'entry'\) trackUmami\('rail_home_click'\);\s*setCollapsed\(true\);/)
    expect(rail).toMatch(/else if \(id === 'feed'\) \{\s*trackUmami\('rail_feed_click'\);\s*setCollapsed\(false\);/)
    const fr = JSON.parse(read('messages/fr.json')).v3App.nav
    const en = JSON.parse(read('messages/en.json')).v3App.nav
    expect([fr.railFeed, en.railFeed]).toEqual(['Feed', 'Feed'])
    // L'entrée de la carte : « Communautés », comme la NavTab (13/11).
    expect(rail).toContain("home: 'map'")
    expect([fr.map, en.map]).toEqual(['Communautés', 'Communities'])
    // 84px de large : « Communautés » fait 83px en 12px (General Sans).
    expect(rail).toContain("'flex h-[62px] w-[84px] flex-col")
    // La NavTab mobile garde « Feeds ».
    expect(fr.feed).toBe('Feeds')
  })
})

describe('la carte vise le centre de la partie visible (à gauche du panneau)', () => {
  it('sans panneau (mobile), rien ne change', () => {
    expect(cameraTargetFor([0.3, 0.7], 9, 0)).toEqual([0.3, 0.7])
    expect(focusOfCamera([0.3, 0.7, 0], 9, 0)).toEqual([0.3, 0.7])
  })

  it('avec le panneau, la caméra se décale de la moitié de sa place, en pixels du zoom', () => {
    const zoom = 10
    const [x, y] = cameraTargetFor([0.5, 0.25], zoom, DESKTOP_MAP_RIGHT_INSET)
    expect((x - 0.5) * 2 ** zoom).toBeCloseTo(DESKTOP_MAP_RIGHT_INSET / 2)
    expect(y).toBe(0.25)
    // Le point visé est bien au centre de la partie visible : à (largeur − 456) / 2 du bord gauche.
    const width = 1352
    const screenX = (0.5 - x) * 2 ** zoom + width / 2
    expect(screenX).toBeCloseTo((width - DESKTOP_MAP_RIGHT_INSET) / 2)
  })

  it('focusOfCamera est l’inverse de cameraTargetFor', () => {
    const target = cameraTargetFor([0.12, -0.4], 7.5, DESKTOP_MAP_RIGHT_INSET)
    const [fx, fy] = focusOfCamera(target, 7.5, DESKTOP_MAP_RIGHT_INSET)
    expect(fx).toBeCloseTo(0.12)
    expect(fy).toBeCloseTo(-0.4)
  })
})

describe('changer d’échelle ne fait pas partir la carte de côté (05/11)', () => {
  const inset = DESKTOP_MAP_RIGHT_INSET
  const focus: [number, number] = [0.42, 0.61]

  it('pendant tout le zoom, le centre de la partie visible reste sur le même point', () => {
    const start = { target: cameraTargetFor(focus, 8, inset), zoom: 8 }
    const end = { target: cameraTargetFor(focus, 11.5, inset), zoom: 11.5 }
    for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const step = interpolateAroundFocus(start, end, t, inset)
      const [x, y] = focusOfCamera(step.target, step.zoom, inset)
      expect(x).toBeCloseTo(focus[0], 10)
      expect(y).toBeCloseTo(focus[1], 10)
    }
  })

  it('l’interpolation linéaire de deck.gl, elle, dérivait en cours de route', () => {
    const start = { target: cameraTargetFor(focus, 8, inset), zoom: 8 }
    const end = { target: cameraTargetFor(focus, 11.5, inset), zoom: 11.5 }
    const t = 0.5
    const zoom = 8 + 3.5 * t
    const linearX = start.target[0] + (end.target[0] - start.target[0]) * t
    const drift = (focusOfCamera([linearX, 0], zoom, inset)[0] - focus[0]) * 2 ** zoom
    expect(Math.abs(drift)).toBeGreaterThan(20) // en pixels : le mouvement vu sur la beta
  })

  it('sans panneau (mobile) : l’interpolation linéaire d’avant', () => {
    const step = interpolateAroundFocus({ target: [0.1, 0.2, 0], zoom: 6 }, { target: [0.3, 0.6, 0], zoom: 9 }, 0.5, 0)
    expect(step.zoom).toBe(7.5)
    expect(step.target[0]).toBeCloseTo(0.2)
    expect(step.target[1]).toBeCloseTo(0.4)
  })
})

describe('un lien vers le feed, sur desktop', () => {
  it('mène à l’accueil, avec la communauté demandée — sur son feed (`&feed=1`, le feed détaché de la fiche, 09/11)', () => {
    expect(desktopFeedTarget('/app/communaute', null)).toBe('/app/communaute?feed=1')
    expect(desktopFeedTarget('/app/communaute', 3)).toBe('/app/communaute?community=3&feed=1')
  })

  it('la sheet « Un seul nom » attend la sheet d’information du partage des posts, sur toutes les pages (131)', () => {
    expect(identityNoticeOpensOn('/app/communaute', '/app/settings/identity', false)).toBe(false)
    expect(identityNoticeOpensOn('/app', '/app/settings/identity', false)).toBe(false)
    expect(identityNoticeOpensOn('/app/communaute', '/app/settings/identity', true)).toBe(true)
  })
})

describe('DK2 : la communauté choisie sur l’accueil', () => {
  it('l’adresse : `?community=`, et `&sub=` pour une sous-communauté ; rien de choisi : la page seule', () => {
    expect(homeSelectionHref('/app/communaute', null)).toBe('/app/communaute')
    expect(homeSelectionHref('/app/communaute', { community: 4, sub: null })).toBe('/app/communaute?community=4')
    expect(homeSelectionHref('/app', { community: 4, sub: '4.2' })).toBe('/app?community=4&sub=4.2')
    // P3 (04/12) : le feed de la communauté ouvert a son adresse.
    expect(homeSelectionHref('/app/communaute', { community: 4, sub: null }, true)).toBe('/app/communaute?community=4&feed=1')
    expect(homeSelectionHref('/app', { community: 4, sub: '4.2' }, true)).toBe('/app?community=4&sub=4.2&feed=1')
    expect(homeSelectionHref('/app/communaute', null, true)).toBe('/app/communaute')
    expect(homeSelectionKey(null)).toBe('')
    expect(homeSelectionKey({ community: 4, sub: '4.2' })).not.toBe(homeSelectionKey({ community: 4, sub: null }))
  })

  it('une fiche demandée d’ailleurs (carte de profil) s’ouvre sur l’accueil ; sur la carte, la même page', () => {
    expect(desktopHomeFicheHref('/app/network', { community: 2, sub: null })).toBe('/app/communaute?community=2')
    expect(desktopHomeFicheHref('/app/search', { community: 2, sub: '2.1' })).toBe('/app/communaute?community=2&sub=2.1')
    expect(desktopHomeFicheHref('/app', { community: 2, sub: null })).toBe('/app?community=2')
    expect(desktopHomeFicheHref('/app/communaute', { community: 2, sub: null })).toBe('/app/communaute?community=2')
  })

  it('l’anneau pointillé : 12px au-delà du bord, 3px tracés tous les 10px, au zoom donné', () => {
    const zoom = 3 // 8 px par unité
    const r = 10
    const segments = selectionRingSegments(0, 0, r, zoom)
    const radius = r + SELECTED_BUBBLE_STYLE.ringGapPx / 8
    for (const [a, b] of segments) {
      expect(Math.hypot(a[0], a[1])).toBeCloseTo(radius, 9)
      expect(Math.hypot(b[0], b[1])).toBeCloseTo(radius, 9)
    }
    const circumferencePx = 2 * Math.PI * radius * 8
    expect(segments.length).toBe(Math.round(circumferencePx / 10))
    const [a, b] = segments[0]
    expect(Math.hypot(b[0] - a[0], b[1] - a[1]) * 8).toBeCloseTo(3, 1)
    // Mesures de l’esquisse D2 v2.
    expect(SELECTED_BUBBLE_STYLE).toMatchObject({ fillAlpha: 0.3, strokePx: 2.5, dimmed: 0.32, ringPx: 1.2, ringAlpha: 0.55, dashPx: 3, dashGapPx: 7 })
  })

  it('l’anneau : rien pour un rayon nul ou un zoom illisible', () => {
    expect(selectionRingSegments(0, 0, 0, 3)).toEqual([])
    expect(selectionRingSegments(0, 0, 1, Number.NaN)).toEqual([])
  })
})

describe('DK2 : mobile inchangé', () => {
  it('la mise en page n’est pas connue au rendu serveur : la fiche mobile n’y est pas montée', () => {
    function Probe() {
      return createElement('span', null, String(useDesktopLayout()))
    }
    expect(renderToStaticMarkup(createElement(Probe))).toBe('<span>null</span>')
    expect(renderToStaticMarkup(createElement(MobileOnly, null, createElement('b', null, 'fiche')))).toBe('')
  })

  it('la fiche mobile de `?community=` ne se monte que sous le seuil', () => {
    expect(read('src/app/[locale]/(app)/app/MapScreen.tsx')).toMatch(/<MobileOnly>\s*<CommunitySheet/)
  })

  it('sur la carte, la sélection et le « @ » dans le panneau ne valent qu’au-dessus du seuil', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('const openCommunity = isDesktop ? (onHome ? (home.selection?.community ?? null) : null) : openCommunityFromPage;')
    expect(map).toContain('selectedCommunity={isDesktop ? (relationsModal ? relationsModal.community : openCommunity) : null}')
    // Mobile : toujours l’accueil (la carte de la page).
    expect(map).toContain("const onHome = !isDesktop || mode === 'home';")
    expect(map).toContain('open={selectionOpen && !selectionCollapsed && !isDesktop}')
    // Desktop : pas de ⌄ (la sélection ne survit pas à sa liste) ; mobile : ⌄ et sa barre, comme avant.
    expect(map).toContain('onCollapse: isDesktop ? undefined : collapseSelection,')
    expect(map).toMatch(/if \(isDesktop && selectionOpen\) cancelSelection\(\);/)
    // Le tap d’une bulle sur mobile : l’adresse, comme avant.
    expect(map).toMatch(/noteCommunitySheetOrigin\('map'\);\s*router\.replace\(`\$\{basePath\}\?\$\{V3_COMMUNITY_PARAM\}=\$\{community\}`/)
  })

  it('desktop, une communauté choisie : sa pastille, avec ✕ (09/11, « A » ; avant, le 05/11 : aucune) ; retirée, le feed d’avant', () => {
    const feed = read('src/app/[locale]/(app)/app/feed/FeedScreen.tsx')
    expect(feed).toContain('<FeedTabs pills={pills} active={pill} onChange={clickTab} panelId={panelId} onRemoveCommunity={communityPill ? onCloseCommunity : undefined} />')
    expect(feed).toContain('const communityPill = chosenCommunity !== null && onCloseCommunity !== undefined;')
    expect(read('src/components/v3/HomePanel.tsx')).toContain('onCloseCommunity={closeFiche}')
    expect(feed).toContain("pill.kind === 'community' ? lastOpenPillRef.current : null")
    // Au même endroit : le post qu'on lisait, remis sous les pastilles.
    expect(feed).toContain("readingRef.current?.key === pillKey(next) ? readingRef.current : null")
  })

  it('desktop : un clic ailleurs sur la carte retire la communauté choisie (05/11)', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    // Aux échelles Carte et Clusters seulement : à l'échelle Réseau, un clic raté ne ferme rien.
    expect(canvas.match(/onEmptyPress\?\.\(\);/g)?.length).toBe(2)
    expect(canvas).toMatch(/if \(mapFade < 0\.5\) return;/)
    expect(read('src/components/v3/map/CommunityMap.tsx')).toContain('const chosen = isDesktop ? home.selection : null;')
  })

  it('desktop : Mes abonnements, Global et la communauté choisie seulement — pas une pastille par communauté (05/11 et 09/11) ; la pilule compacte des nouveaux posts', () => {
    const feed = read('src/app/[locale]/(app)/app/feed/FeedScreen.tsx')
    expect(feed).toContain("const base = listedPills.filter((item) => item.pill.kind !== 'community');")
    expect(feed).toContain('return [...base, { pill: chosen, key: pillKey(chosen), mine: false }];')
    expect(feed).toContain('compact={inPanel}')
  })

  it('l’écran Feeds de mobile choisit sa pastille seul (pas de communauté imposée)', () => {
    expect(read('src/app/[locale]/(app)/app/feed/page.tsx')).not.toContain('selectedCommunity')
    expect(read('src/components/v3/HomePanel.tsx')).toContain('selectedCommunity={chosen?.community ?? null}')
  })

  it('l’étiquette de communauté d’une carte de profil : la fiche par-dessus sur mobile, le panneau sur desktop', () => {
    const profile = read('src/components/v3/relations/ProfileSheet.tsx')
    // Depuis le 09/11, la carte quittée est notée juste avant (la flèche de la fiche la rouvre).
    // Sa fiche déjà là : la carte de profil se ferme, la carte la montre (09/11).
    expect(profile).toMatch(/if \(isDesktop\) \{[\s\S]*?onOpenChange\(false\);\s*home\.showSelection\(\);\s*return;\s*\}[\s\S]*?if \(source\) noteProfileBeforeFiche\([^\n]*\n\s*onOpenChange\(false\);\s*router\.push\(desktopHomeFicheHref\(pathname, target\)\);\s*return;\s*\}\s*setFiche/)
  })
})

describe('DK2 : le fond de la fiche du panneau (05/11 : la C)', () => {
  it('le fond des posts et une bande à gauche à la couleur ; plus de dégradé, plus de variantes', () => {
    const css = read('src/app/globals.css')
    expect(css).not.toContain('linear-gradient(149deg')
    expect(css).toMatch(/\.v3-fiche \{[^}]*border-left: 4px solid var\(--v3-tint\);[^}]*background-color: var\(--color-surface-raised\);/)
    expect(css).not.toMatch(/\.v3-fiche-[abc]\b/)
    expect(read('src/lib/v3/routes.ts')).not.toContain('V3_FICHE_LOOK_PARAM')
  })
})

describe('DK3 : la carte de profil dans le panneau (esquisse D6)', () => {
  it('le retour dit où il ramène : la liste du « @ », la fiche, le feed de la communauté, sinon le feed lu', () => {
    const chosen = { community: 4, sub: null }
    expect(homeProfileBack({ listOpen: true, fromFiche: true, selection: chosen, feedView: 'community' })).toEqual({ kind: 'list' })
    expect(homeProfileBack({ listOpen: false, fromFiche: true, selection: chosen, feedView: 'community' })).toEqual({ kind: 'fiche' })
    expect(homeProfileBack({ listOpen: false, fromFiche: false, selection: chosen, feedView: 'community' })).toEqual({ kind: 'community', community: 4 })
    // Sans communauté choisie, un compte influent (vue Liste) ramène au feed lu.
    expect(homeProfileBack({ listOpen: false, fromFiche: true, selection: null, feedView: 'global' })).toEqual({ kind: 'global' })
    expect(homeProfileBack({ listOpen: false, fromFiche: false, selection: null, feedView: 'personal' })).toEqual({ kind: 'personal' })
  })

  it('dans le panneau, la position est lue aussi pour une carte ouverte depuis la carte (sa balise), jamais sur mobile', () => {
    const item = { id: 'i:00000000-0000-0000-0000-000000000001', community: 2 }
    expect(profileMapKey(item, 'map', 9)).toBeNull()
    expect(profileMapKey(item, 'map', 9, true)).toBe(item.id)
    expect(profileMapKey(item, 'feed', 9, true)).toBe(item.id)
    // Sans communauté : dans le panneau, lue quand même (09/11 : une de mes relations non visible sur
    // le graphe a sa place pour moi, `mine=1`, la route décide) ; hors du panneau, aucune lecture, pas de bouton.
    expect(profileMapKey({ ...item, community: null }, 'relations', 9, true)).toBe(item.id)
    expect(profileMapKey({ ...item, community: null }, 'feed', 9)).toBeNull()
  })

  it('le panneau seulement au-dessus du seuil et sur l’accueil ; ailleurs et sur mobile, la sheet du bas avec « Voir sur la carte »', () => {
    const sheet = read('src/components/v3/relations/ProfileSheet.tsx')
    expect(sheet).toContain('const inPanel = isDesktop && home.profileSlot !== null;')
    expect(sheet).toContain('<BottomSheet open={item !== null && !inPanel}')
    expect(sheet).toContain('const mapKey = mapAccount && !inPanel ? mapAccount.key : null;')
    // L'emplacement n'existe que dans le panneau de l'accueil, caché sous le seuil.
    expect(read('src/components/v3/HomePanel.tsx')).toContain('ref={setProfileSlot}')
  })

  it('la flèche, l’infobulle et la balise de la carte de profil ne valent qu’au-dessus du seuil', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).toContain('accountArrow = false,')
    expect(canvas).toContain('nameTooltips = false,')
    // DK6 : aussi le survol d'une sous-communauté, dit par la carte du layout au-dessus du seuil seulement.
    expect(canvas).toContain('onHover={nameTooltips || onSubHover ? handleHover : undefined}')
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('accountArrow={isDesktop}')
    expect(map).toContain('nameTooltips={isDesktop}')
    expect(map).toContain('onSubHover={isDesktop ? setHoveredSub : undefined}')
    expect(map).toContain('isDesktop && profileMark')
  })
})

describe('DK3 : la flèche au bord vers un compte hors de l’écran', () => {
  const size = { width: 1352, height: 900 }
  const camera = { target: [0, 0] as [number, number], zoom: 0 }

  it('un compte dans la partie visible : pas de flèche', () => {
    expect(edgeArrow([-200, 0], camera, size, DESKTOP_MAP_RIGHT_INSET)).toBeNull()
  })

  it('sous le panneau, c’est hors de l’écran : la flèche au bord gauche du panneau, vers la droite', () => {
    // x = 500 → 1176 px à l'écran, sous le panneau (la partie visible s'arrête à 896 px).
    const arrow = edgeArrow([500, 0], camera, size, DESKTOP_MAP_RIGHT_INSET)
    expect(arrow).not.toBeNull()
    expect(arrow!.angle).toBeCloseTo(0)
    const visible = size.width - DESKTOP_MAP_RIGHT_INSET
    expect(arrow!.position[0] + size.width / 2).toBeCloseTo(visible - EDGE_ARROW_MARGIN_PX)
    expect(arrow!.position[1]).toBeCloseTo(0)
  })

  it('au-dessus de l’écran : vers le haut (90°, sens de deck.gl) ; en bas à gauche : entre les deux', () => {
    expect(edgeArrow([-228, -2000], camera, size, DESKTOP_MAP_RIGHT_INSET)!.angle).toBeCloseTo(90)
    const corner = edgeArrow([-5000, 5000], camera, size, DESKTOP_MAP_RIGHT_INSET)!
    expect(corner.angle).toBeLessThan(-90)
    expect(corner.angle).toBeGreaterThan(-180)
  })

  it('la flèche reste dans la partie visible, à la marge du bord, quel que soit le zoom', () => {
    const zoomed = { target: [10, -4] as [number, number], zoom: 3 }
    const arrow = edgeArrow([400, 300], zoomed, size, DESKTOP_MAP_RIGHT_INSET)!
    const scale = 2 ** zoomed.zoom
    const sx = (arrow.position[0] - zoomed.target[0]) * scale + size.width / 2
    const sy = (arrow.position[1] - zoomed.target[1]) * scale + size.height / 2
    expect(sx).toBeGreaterThanOrEqual(EDGE_ARROW_MARGIN_PX - 1e-6)
    expect(sx).toBeLessThanOrEqual(size.width - DESKTOP_MAP_RIGHT_INSET - EDGE_ARROW_MARGIN_PX + 1e-6)
    expect(sy).toBeGreaterThanOrEqual(EDGE_ARROW_MARGIN_PX - 1e-6)
    expect(sy).toBeLessThanOrEqual(size.height - EDGE_ARROW_MARGIN_PX + 1e-6)
  })

  it('deux flèches à moins d’un demi-pixel : la même (rien n’est redessiné)', () => {
    const a = { position: [1, 1] as [number, number], angle: 10 }
    expect(sameEdgeArrow(a, { position: [1.001, 1], angle: 10.2 }, 100)).toBe(true)
    expect(sameEdgeArrow(a, { position: [1.01, 1], angle: 10 }, 100)).toBe(false)
    expect(sameEdgeArrow(null, null, 1)).toBe(true)
    expect(sameEdgeArrow(a, null, 1)).toBe(false)
  })
})

describe('« Ne plus suivre » sur desktop : un lien discret (06/11 : B)', () => {
  it('le lien dans le panneau de l’accueil seulement ; la sheet du bas (mobile, Recherche, Relations) garde le bouton', () => {
    const sheet = read('src/components/v3/relations/ProfileSheet.tsx')
    expect(sheet).toContain("unfollowLook = 'button',")
    expect(sheet).toContain("unfollowLook={inPanel ? 'link' : 'button'}")
    expect(sheet).toContain('{inPanel ? null : body}')
    expect(sheet).not.toMatch(/'compact'|'header'/)
  })
})

describe('le panneau de l’accueil garde le dessin des posts du mobile (06/11)', () => {
  it('aucune variable des cartes redéfinie en dark sous le panneau ; la fiche n’a plus de textes blancs en dark', () => {
    const css = read('src/app/globals.css')
    expect(css).not.toMatch(/\[data-theme="dark"\] \[data-v3-panel\]/)
    const tokens = read('src/app/tokens.css')
    const dark = tokens.slice(tokens.indexOf('[data-theme="dark"] {'))
    expect(dark).not.toMatch(/--color-tint-/)
  })
})

describe('DK5 : la carte dans le layout de /app, Relations dans le panneau (esquisse D8)', () => {
  it('les pages du panneau : l’accueil, le feed, Relations, la Recherche ; les Réglages et l’erreur à part', async () => {
    const { desktopMapMode, desktopProfileInPanel, isDesktopPanelPath } = await import('@/lib/v3/desktop')
    for (const path of ['/app', '/app/communaute', '/app/feed', '/app/network', '/app/search']) expect(isDesktopPanelPath(path), path).toBe(true)
    for (const path of ['/app/settings', '/app/settings/consent', '/app/error']) expect(isDesktopPanelPath(path), path).toBe(false)
    expect(desktopMapMode('/app')).toBe('home')
    expect(desktopMapMode('/app/communaute')).toBe('home')
    expect(desktopMapMode('/app/feed')).toBe('home')
    expect(desktopMapMode('/app/network')).toBe('relations')
    expect(desktopMapMode('/app/search')).toBe('search')
    expect(desktopMapMode('/app/settings')).toBe('hidden')
    // La carte de profil dans le panneau : l’accueil, Relations et, depuis DK7, la Recherche.
    expect(desktopProfileInPanel('/app/network')).toBe(true)
    expect(desktopProfileInPanel('/app/communaute')).toBe(true)
    expect(desktopProfileInPanel('/app/search')).toBe(true)
    expect(desktopProfileInPanel('/app/settings')).toBe(false)
  })

  it('sur Relations, la carte de profil revient par « ← Mes relations » (06/11)', () => {
    expect(homeProfileBack({ listOpen: false, fromFiche: false, selection: null, feedView: 'personal', onRelations: true })).toEqual({ kind: 'relations' })
    // Ailleurs, rien ne change.
    expect(homeProfileBack({ listOpen: false, fromFiche: false, selection: null, feedView: 'personal' })).toEqual({ kind: 'personal' })
    const profile = read('src/components/v3/relations/ProfileSheet.tsx')
    expect(profile).toContain("? 'profile_back_to_relations_click'")
  })

  it('une seule carte : celle du layout au-dessus du seuil (cachée, pas démontée, hors du panneau), celle de la page en dessous', () => {
    const stage = read('src/components/v3/DesktopMapStage.tsx')
    expect(stage).toContain('if (!isDesktop) return null;')
    expect(stage).toContain(`left-[${DESKTOP_RAIL_WIDTH}px]`)
    expect(stage).toContain("hidden && 'invisible'")
    const screen = read('src/app/[locale]/(app)/app/MapScreen.tsx')
    expect(screen).toMatch(/<MobileOnly>\s*<CommunityMap/)
    expect(screen).toContain('<div data-map-full-width className="relative isolate min-h-0 flex-1 overflow-hidden desktop:hidden">')
    const layout = read('src/app/[locale]/(app)/app/layout.tsx')
    expect(layout).toMatch(/<DesktopMapStage [^>]*\/>\s*<AppScrollShell>/)
  })

  it('`<main>` reste le même élément sur toutes les pages : le cadre du panneau l’entoure, la NavTab reste mobile', () => {
    const shell = read('src/components/v3/AppScrollShell.tsx')
    expect(shell).toMatch(/<HomePanelFrame active=\{inPanel\}[^>]*>\s*<main/)
    expect(shell).toMatch(/<NavTab [^>]*className="[^"]*desktop:hidden"/)
    // Le panneau replié glisse de toute sa place (440 + 16).
    expect(read('src/components/v3/HomePanel.tsx')).toContain(`desktop:translate-x-[${DESKTOP_MAP_RIGHT_INSET}px]`)
  })

  it('mobile : une pastille de « Communautés de vos followers » filtre la liste, comme avant ; desktop : la modale', () => {
    const screen = read('src/app/[locale]/(app)/app/network/RelationsScreen.tsx')
    expect(screen).toMatch(/if \(isDesktop\) \{[\s\S]*?relationsMap\.openModal\(\{ community, sub: null, anchor: null \}\);\s*return;\s*\}\s*const next = nextCommunityFilter\(communityFilter, community\);/)
  })

  it('les points de la modale : à plat, dans l’espace de la carte, retrouvés et à retrouver à part ; un triplet illisible est sauté', async () => {
    const { splitRelationPoints } = await import('@/lib/v3/relationsMap')
    const { toMapSpace } = await import('@/lib/v3/map/view')
    const { found, missing } = splitRelationPoints([0.1, 0.2, 1, 0.3, 0.4, 0, Number.NaN, 0.5, 1, 0.6, 0.7, 1])
    expect(found.length).toBe(4)
    expect(missing.length).toBe(2)
    const [x, y] = toMapSpace(0.1, 0.2)
    expect(found[0]).toBeCloseTo(x, 6)
    expect(found[1]).toBeCloseTo(y, 6)
    const [mx, my] = toMapSpace(0.3, 0.4)
    expect(missing[0]).toBeCloseTo(mx, 6)
    expect(missing[1]).toBeCloseTo(my, 6)
  })

  it('les adresses : la modale suit l’onglet ouvert (10/11) — lignes consentantes et mutuelles (129), points, part ; « Voir les N » sur Vous suit seulement', async () => {
    const { relationsModalRowsUrl, relationsModalSeesAll, relationsModalKey, relationsPointsUrl, relationsSharesUrl, RELATIONS_MODAL_ROWS } = await import('@/lib/v3/relationsMap')
    expect(RELATIONS_MODAL_ROWS).toBe(4)
    // Plus la liste Vous suit (elle nomme aussi les abonnés seuls non consentants) : la route de la carte.
    expect(relationsModalRowsUrl(9, 4, null)).toBe('/api/graph/v3/map/relations/rows?v=9&community=4&tab=followers')
    expect(relationsModalRowsUrl(9, 4, '4.2', 'following')).toBe('/api/graph/v3/map/relations/rows?v=9&community=4&sub=4.2&tab=following')
    // Vous suit garde l'adresse de 122 ; les autres onglets, 129.
    expect(relationsPointsUrl(9, 4, '4.2')).toBe('/api/graph/v3/map/relations/points?v=9&community=4&sub=4.2')
    expect(relationsPointsUrl(9, 4, null, 'to_follow')).toBe('/api/graph/v3/map/relations/points?v=9&community=4&tab=to_follow')
    expect(relationsSharesUrl(9, 'to_follow')).toBe('/api/graph/v3/map/relations?v=9&tab=to_follow')
    // Une modale ouverte, l'onglet change : une autre clé, une autre lecture.
    expect(relationsModalKey({ community: 4, sub: null }, 'followers')).not.toBe(relationsModalKey({ community: 4, sub: null }, 'mutual'))
    expect(relationsModalKey(null, 'mutual')).toBe('')
    expect(['followers', 'following', 'mutual', 'to_follow'].filter((tab) => relationsModalSeesAll(tab as never))).toEqual(['followers'])
    expect(relationsSharesUrl(9)).toBe('/api/graph/v3/map/relations?v=9&tab=followers')
    expect(relationsSharesUrl(9, 'mutual')).toBe('/api/graph/v3/map/relations?v=9&tab=mutual')
  })

  it('l’onglet ouvert de Relations allume ses personnes : Suivi, Vous suit, Lien mutuel, À suivre (06/11 et 09/11)', async () => {
    const { relationsMapTab, relationsTabPointsUrl } = await import('@/lib/v3/relationsMap')
    expect(relationsMapTab('following')).toBe('following')
    expect(relationsMapTab('followers')).toBe('followers')
    expect(relationsMapTab('mutual')).toBe('mutual')
    // À suivre aussi (09/11).
    expect(relationsMapTab('to_follow')).toBe('to_follow')
    expect(relationsMapTab('autre')).toBeNull()
    expect(relationsTabPointsUrl(9, 'following')).toBe('/api/graph/v3/map/relations/tab-points?v=9&tab=following')
    const map = read('src/components/v3/map/CommunityMap.tsx')
    // La modale ouverte prend la place ; mes abonnements de map_me ne sont pas dessinés en plus.
    expect(map).toContain('const tabRelations = relationsTab && !relationsModal ? (tabPointsByTab[relationsTab] ?? null) : null;')
    expect(map).toContain('onRelations && me ? { ...me, relations: [] } : me')
    // Mobile : l’écran ne publie aucun onglet.
    expect(read('src/app/[locale]/(app)/app/network/RelationsScreen.tsx')).toContain('setMapTab(isDesktop ? relationsMapTab(activeTab) : null);')
  })

  it('la modale se pose en CSS, à côté du clic, dans la partie visible (aucune mesure)', async () => {
    const { relationsModalPlacement } = await import('@/components/v3/map/RelationsMapModal')
    // Place à gauche du clic : la modale y va (300 + 24).
    expect(relationsModalPlacement([600, 300]).left).toBe('clamp(16px, 276px, calc(100% - 316px))')
    // Pas la place : à droite du clic.
    expect(relationsModalPlacement([100, 300]).left).toBe('clamp(16px, 124px, calc(100% - 316px))')
    // Une pastille : à gauche du centre de la partie visible.
    expect(relationsModalPlacement(null).left).toBe('max(16px, calc(50% - 348px))')
  })
})

describe('DK5 : sur la carte de Relations, rien d’écrit sous les bulles ni à côté des points (09/11)', () => {
  it('la part de mes relations se lit dans la modale, au clic ; plus sous les bulles', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).not.toContain('v3-map-bubble-shares')
    expect(canvas).not.toContain('v3-map-cluster-shares')
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('share={modalShare}')
    expect(map).not.toContain('shareLabels')
  })

  it('les noms des relations au survol de leurs points (l’infobulle de DK3), plus aucun nom écrit ; plus de `?noms=`', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).not.toContain('v3-map-relation-names')
    expect(canvas).toContain('id: `${TAB_LAYER_PREFIX}found`,')
    expect(canvas).toMatch(/id: `\$\{TAB_LAYER_PREFIX\}found`,\s*data: tabFound,\s*pickable: true,/)
    expect(canvas).toContain("info.layer?.id.startsWith(TAB_LAYER_PREFIX) && info.object")
    expect(read('src/lib/v3/routes.ts')).not.toContain('V3_MAP_NAMES_LOOK_PARAM')
    expect(read('src/components/v3/DesktopMapStage.tsx')).not.toContain('noms')
  })

  it('« Voir les N dans le panneau → » ferme d’abord une carte de profil ouverte dans le panneau (09/11)', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toMatch(/home\.profile\?\.close\(\);\s*requestRelationsFilter\(/)
  })

  it('un point sans nom laisse passer le clic à la bulle dessous (la modale)', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).toMatch(/if \(named\) \{\s*onNamePress\(named\);\s*return;\s*\}\s*\}/)
  })
})

describe('le panneau court (09/11) : la fiche seule, le sélecteur d’échelle dessous', () => {
  it('seulement la fiche seule ; la place du sélecteur suit la largeur du panneau', async () => {
    const { homePanelCompact, HOME_PANEL_COMPACT_MAX_H } = await import('@/lib/v3/desktop')
    const base = { selection: { community: 3, sub: null }, feedOpen: false, listShown: false, profileOpen: false, covered: false }
    expect(homePanelCompact(base)).toBe(true)
    for (const over of [{ selection: null }, { feedOpen: true }, { listShown: true }, { profileOpen: true }, { covered: true }]) {
      expect(homePanelCompact({ ...base, ...over })).toBe(false)
    }
    // Le panneau s'arrête au-dessus du sélecteur (il ne le couvre jamais).
    // 16px en haut + le sélecteur (3 × 44px + 2 × 16px) à 20px du bas + 16px d'air = 216px.
    expect(HOME_PANEL_COMPACT_MAX_H).toBe(`desktop:max-h-[calc(100%-${(16 + 3 * 44 + 2 * 16 + 20 + 16) / 16}rem)]`)
    // 20px du bord de l'écran : la colonne de la carte s'arrête DESKTOP_MAP_RIGHT_INSET avant.
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain(`const MAP_SCALE_UNDER_PANEL = 'desktop:right-[-${DESKTOP_MAP_RIGHT_INSET - 20}px] wide:right-[-${DESKTOP_MAP_RIGHT_INSET_WIDE - 20}px]';`)
  })

  it('les feeds de l’accueil posés sur la carte (09/11) : le panneau sans fond, l’en-tête du feed sans fond ; ailleurs, le verre', async () => {
    const { homePanelOverMap } = await import('@/lib/v3/desktop')
    const base = { onHome: true, selection: { community: 3, sub: null }, feedOpen: true, listShown: false, profileOpen: false, covered: false }
    expect(homePanelOverMap(base)).toBe(true)
    // Mes abonnements, Global : aussi.
    expect(homePanelOverMap({ ...base, selection: null, feedOpen: false })).toBe(true)
    for (const over of [{ onHome: false }, { feedOpen: false }, { listShown: true }, { profileOpen: true }, { covered: true }]) {
      expect(homePanelOverMap({ ...base, ...over })).toBe(false)
    }
    const panel = read('src/components/v3/HomePanel.tsx')
    expect(panel).toContain("active && !overMap && 'desktop:border desktop:border-panel desktop:shadow-panel',")
    expect(panel).toContain('{shown && !overMap ? <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-panel backdrop-blur-panel" /> : null}')
    expect(read('src/components/v3/AppScrollShell.tsx')).toContain("onHome={desktopMapMode(pathname) === 'home'}")
    expect(read('src/app/[locale]/(app)/app/feed/FeedScreen.tsx')).toContain("inPanel && 'bg-transparent!',")
  })
})


describe('la même vue redemandée passe (13/11 : « la carte garde son zoom », sauf la première fois)', () => {
  it('freshInitialView : même cible et même zoom que la vue d’avant → le zoom décalé d’un rien ; sinon la vue telle quelle', async () => {
    const { freshInitialView, REPEATED_VIEW_NUDGE } = await import('@/lib/v3/map/view')
    const overview = { target: [10, 20, 0] as [number, number, number], zoom: 2, minZoom: 0, maxZoom: 8 }
    expect(freshInitialView(null, overview)).toBe(overview)
    expect(freshInitialView({ ...overview, zoom: 3 }, overview)).toBe(overview)
    expect(freshInitialView({ ...overview, target: [11, 20, 0] }, overview)).toBe(overview)
    const again = freshInitialView(overview, { ...overview })
    expect(again.zoom).toBe(2 + REPEATED_VIEW_NUDGE)
    expect(again.target).toEqual(overview.target)
    // Une troisième fois : la vue d'avant était décalée, la vue d'ensemble repasse telle quelle.
    expect(freshInitialView(again, overview)).toBe(overview)
  })

  it('MapCanvas passe toute demande de caméra et tout glissement par freshInitialView', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas.match(/setInitialView\(\(previous\) => freshInitialView\(previous, nextView\)\);/g)).toHaveLength(2)
  })
})

describe('navigation, les retours (04/12, N1)', () => {
  it('P1 : une communauté choisie hors de l’accueil pousse l’adresse, sur l’accueil la remplace', () => {
    expect(homeSelectionPushes('/app/search')).toBe(true)
    expect(homeSelectionPushes('/app/post/abc')).toBe(true)
    expect(homeSelectionPushes('/app/soutenir')).toBe(true)
    expect(homeSelectionPushes('/app/avis')).toBe(true)
    expect(homeSelectionPushes('/app/communaute')).toBe(false)
    expect(homeSelectionPushes('/app')).toBe(false)
    expect(homeSelectionPushes(null)).toBe(false)
    const state = readFileSync(join(process.cwd(), 'src/components/v3/HomePanelState.tsx'), 'utf8')
    expect(state).toMatch(/if \(homeSelectionPushes\(pathnameRef\.current\)\) router\.push\(href, \{ scroll: false \}\);\s*else router\.replace\(href, \{ scroll: false \}\);/)
  })

  it('P3 : « Voir le feed de <nom> → » et « ← <fiche> » passent par l’adresse', () => {
    const panel = readFileSync(join(process.cwd(), 'src/components/v3/HomePanel.tsx'), 'utf8')
    expect(panel).toMatch(/const openFeed = useCallback\(\(\) => \{[\s\S]*?showCommunityFeed\(true\);/)
    expect(panel).toMatch(/const backToFiche = useCallback\(\(\) => \{[\s\S]*?showCommunityFeed\(false\);/)
    expect(panel).not.toContain('setFeedOpen')
    const state = readFileSync(join(process.cwd(), 'src/components/v3/HomePanelState.tsx'), 'utf8')
    expect(state).toMatch(/const showCommunityFeed = useCallback\([\s\S]*?router\.replace\(homeSelectionHref\(basePath, current, open\), \{ scroll: false \}\);/)
    // Rechargé sur `&feed=1` (mémoire vide) : le feed du panneau part de la communauté choisie, sa pastille allumée.
    const feed = readFileSync(join(process.cwd(), 'src/app/[locale]/(app)/app/feed/FeedScreen.tsx'), 'utf8')
    expect(feed).toContain('const startCommunity = controlled ? selectedCommunity : initialCommunity;')
    expect(feed).toContain("arrival?.pill ?? (startCommunity === null ? PERSONAL_PILL : { kind: 'community', id: startCommunity })")
    // La flèche d'une carte de profil quittée pour une autre fiche rouvre le feed d'où elle venait.
    expect(state).toContain("applySelect(back.selection, 'sheet', rest, back.feed === true);")
  })
})

describe('le feed d’une communauté quitté par une pastille (04/12)', () => {
  it('Mes abonnements ou Global depuis le feed d’une communauté : le panneau reste déplié sur ce feed', () => {
    const state = readFileSync(join(process.cwd(), 'src/components/v3/HomePanelState.tsx'), 'utf8')
    expect(state).toMatch(/if \(next === null && origin === 'feed'\) collapseOnCloseRef\.current = false;\s*followSelection\(next\);/)
    const panel = readFileSync(join(process.cwd(), 'src/components/v3/HomePanel.tsx'), 'utf8')
    expect(panel).toContain("onSelectCommunity={(community) => select(community === null ? null : { community, sub: null }, 'feed')}")
  })
})


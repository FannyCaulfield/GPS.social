import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MIN_ZOOM_BELOW_FIT, zoomBoundsBeside } from '@/lib/v3/map/lod'
import { cameraOnLayoutChange, fitZoom, forgetMapViews, rememberedMapView, rememberedMapViewMode, rememberMapView, rememberMapViewMode, type MapBounds } from '@/lib/v3/map/view'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

/**
 * 17/11 : entre Feed, Communauté et Recherche, toute la vue de la carte reste — le zoom et l'endroit
 * regardé ; elle ne bouge que sur un geste qui demande d'y aller.
 */
describe('la carte garde sa vue d’un onglet à l’autre (17/11)', () => {
  const bounds: MapBounds = { minX: -1, maxX: 1, minY: -0.5, maxY: 0.5 }
  const other: MapBounds = { minX: -2, maxX: 2, minY: -1, maxY: 1 }
  const at = (width: number, b: MapBounds = bounds) => ({ width, height: 900, bounds: b })

  afterEach(() => forgetMapViews())

  it('le panneau qui se déplie ou se replie (même canevas) ne recadre jamais, geste ou pas', () => {
    expect(cameraOnLayoutChange(at(1352), at(1352), true, false)).toBe('keep')
    expect(cameraOnLayoutChange(at(1352), at(1352), true, true)).toBe('keep')
  })

  it('la première vue, ou la fenêtre redimensionnée / une autre carte sans geste : la vue d’ensemble', () => {
    expect(cameraOnLayoutChange(null, at(1352), false, false)).toBe('frame')
    expect(cameraOnLayoutChange(at(1352), at(1352), false, false)).toBe('frame')
    expect(cameraOnLayoutChange(at(1352), at(1100), true, false)).toBe('frame')
    expect(cameraOnLayoutChange(at(1352), at(1352, other), true, false)).toBe('frame')
    // La personne a bougé la carte : sa vue reste, même la fenêtre redimensionnée.
    expect(cameraOnLayoutChange(at(1352), at(1100), true, true)).toBe('keep')
  })

  it('les échelles se mesurent sur le canevas entier (desktop) ; le dézoom va sous la vue d’ensemble de la partie visible', () => {
    const fit = fitZoom(bounds, 1352, 800)
    const viewFit = fitZoom(bounds, 1352 - 456, 800)
    expect(viewFit).toBeLessThan(fit)
    const limits = zoomBoundsBeside(fit, viewFit, 7)
    expect(limits.minZoom).toBeCloseTo(viewFit - MIN_ZOOM_BELOW_FIT)
    expect(limits.maxZoom).toBeCloseTo(fit + 7)
    // Mobile, `/discover` : les deux sont égaux, les bornes d'avant.
    expect(zoomBoundsBeside(fit, fit, 7)).toEqual({ minZoom: fit - MIN_ZOOM_BELOW_FIT, maxZoom: fit + 7 })
  })

  it('la vue gardée en mémoire, par carte : revenir sur l’onglet (mobile) ou de la vue Liste la retrouve', () => {
    expect(rememberedMapView('12:1:mobile')).toBeNull()
    rememberMapView('12:1:mobile', { target: [3, 4, 9], zoom: 5.5 })
    expect(rememberedMapView('12:1:mobile')).toEqual({ target: [3, 4, 0], zoom: 5.5 })
    expect(rememberedMapView('13:1:mobile')).toBeNull()
    rememberMapView(null, { target: [1, 1, 0], zoom: 1 })
    expect(rememberedMapView(null)).toBeNull()
  })

  it('Carte ou Liste (27/11) : la dernière vue montrée sur Communauté, gardée d’un onglet à l’autre pour la visite', () => {
    expect(rememberedMapViewMode()).toBe('map')
    rememberMapViewMode('list')
    expect(rememberedMapViewMode()).toBe('list')
    forgetMapViews()
    expect(rememberedMapViewMode()).toBe('map')
    const map = read('src/components/v3/map/CommunityMap.tsx')
    // Lue au montage (mobile : la page remontée), pas sur /discover, sauf une adresse qui vise la carte.
    expect(map).toMatch(/!isPublic && openCommunityFromPage == null && openSubFromPage == null && focusSub == null && focusAccount == null\s*\?\s*rememberedMapViewMode\(\)/)
    expect(map).toContain('if (!isPublic) rememberMapViewMode(view);')
    // Desktop : hors de l'accueil, la carte se montre ; ni la barre ni le départ de l'accueil ne remettent Carte.
    expect(map).toContain("const showList = (view === 'list' && onHome) || unsupported;")
    expect(map).not.toContain("if (view === 'list') applyView('map');")
    // La liste d'arrivée se lit sans attendre un canevas qui n'est pas dessiné.
    expect(map).toContain("(drawn || unsupported || view === 'list') && cards.status === 'idle'")
  })

  it('le câblage : la barre ne demande plus la vue d’ensemble ; la carte de l’app garde sa vue, pas celle de /discover', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("fitInset={isDesktop ? 0 : undefined}")
    expect(map).toContain('viewMemoryKey={viewMemoryKey}')
    expect(map).toMatch(/const viewMemoryKey = !isPublic && /)
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).toContain('cameraOnLayoutChange(framedRef.current, layout, current !== null, userMovedRef.current)')
    expect(canvas).toContain('rememberMapView(viewMemoryKey, viewRef.current)')
    // La vue d'ensemble demandée (le sélecteur, « Communautés ») : celle de la partie visible.
    expect(canvas).toContain('zoom = viewFit ?? fit;')
  })
})

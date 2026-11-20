import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { describe, expect, it } from 'vitest'
import { DEV_CLUSTERS } from '@/app/[locale]/dev/devClusters'
import { ActionDegreeSelector } from '@/components/v3/map/MapControls'
import { CLUSTER_PULL_SHARE, CLUSTER_STYLE, clusterAt, clustersInMapSpace, HOVERED_CLUSTER_STYLE, pullInsideCluster } from '@/lib/v3/map/clusters'
import fr from '../../../../../messages/fr.json'
import en from '../../../../../messages/en.json'

/**
 * Desktop DK6 — les sous-communautés mises en valeur (esquisse D7 `139:9193`) : le sélecteur d'échelle
 * avec des mots, la fiche et la carte liées au survol, l'infobulle d'une bulle, l'auteur du post lu
 * posé dans sa sous-communauté à l'échelle Clusters (09/11, A).
 */
const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

describe('DK6 — l’auteur du post lu dans sa sous-communauté (pullInsideCluster)', () => {
  const disc = { x: 0, y: 0, r: 10 }

  it('un point déjà dans la bulle ne bouge pas', () => {
    expect(pullInsideCluster([3, 4], disc, 1)).toEqual([3, 4])
  })

  it('un point hors de la bulle est ramené à CLUSTER_PULL_SHARE du rayon, de son côté', () => {
    const [x, y] = pullInsideCluster([15, 0], disc, 1)
    expect(x).toBeCloseTo(10 * CLUSTER_PULL_SHARE, 9)
    expect(y).toBeCloseTo(0, 9)
    const [dx, dy] = pullInsideCluster([-9, 12], disc, 1)
    expect(Math.hypot(dx, dy)).toBeCloseTo(10 * CLUSTER_PULL_SHARE, 9)
    expect(dx).toBeLessThan(0)
    expect(dy).toBeGreaterThan(0)
  })

  it('suit le fondu de l’échelle Clusters : t = 0 sa vraie place, à mi-chemin à t = 0,5', () => {
    expect(pullInsideCluster([15, 0], disc, 0)).toEqual([15, 0])
    const [x] = pullInsideCluster([15, 0], disc, 0.5)
    expect(x).toBeCloseTo((15 + 10 * CLUSTER_PULL_SHARE) / 2, 9)
  })

  it('sans bulle (sous-communauté inconnue, bruit) : sa vraie place', () => {
    expect(pullInsideCluster([15, 0], undefined, 1)).toEqual([15, 0])
    expect(pullInsideCluster([15, 0], { x: 0, y: 0, r: 0 }, 1)).toEqual([15, 0])
  })

  it('sur les 129 disques du 22/07 : un auteur à 1,5 rayon (le cas médian), ramené, se lit dans SA sous-communauté', () => {
    const clusters = clustersInMapSpace(DEV_CLUSTERS)
    let total = 0
    let own = 0
    for (const c of clusters) {
      for (let k = 0; k < 8; k += 1) {
        const angle = (k * Math.PI) / 4
        const real: [number, number] = [c.x + Math.cos(angle) * c.r * 1.5, c.y + Math.sin(angle) * c.r * 1.5]
        const pulled = pullInsideCluster(real, c, 1)
        total += 1
        if (clusterAt(pulled, clusters) === c.key) own += 1
      }
    }
    // 09/11 : 1 032 sur 1 032 (129 disques × 8 directions) ; à sa vraie place, aucun n'était dans sa bulle.
    expect(own).toBe(total)
  })
})

describe('DK6 — la bulle survolée', () => {
  it('plus franche que les autres sous-communautés, plus discrète que la bulle choisie', () => {
    expect(HOVERED_CLUSTER_STYLE.fillAlpha).toBeGreaterThan(CLUSTER_STYLE.fillAlpha)
    expect(HOVERED_CLUSTER_STYLE.strokePx).toBeGreaterThan(CLUSTER_STYLE.strokePx)
  })

  it('la carte ne dit le survol qu’au-dessus du seuil : sur mobile, ni survol ni infobulle', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain('onSubHover={isDesktop ? setHoveredSub : undefined}')
    expect(map).toContain('subTooltipFor={isDesktop ? subTooltipFor : undefined}')
    expect(map).toContain('hoveredSub={isDesktop ? hoveredSub : null}')
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    expect(canvas).toContain('onHover={nameTooltips || onSubHover ? handleHover : undefined}')
  })

  it('sur Relations, l’infobulle dit « n % de vos relations », le chiffre de la modale (09/11)', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("lines.push(onRelations ? t('relationsShare', { percent }) : t('subTooltip.share', { percent }))")
    expect(fr.v3Map.relationsShare).toBe('{percent} de vos relations')
    expect(en.v3Map.relationsShare).toBe('{percent} of your relations')
  })

  it('la fiche du panneau seule dit son survol (les pilules de la fiche mobile n’en ont pas)', () => {
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    expect(sheet.match(/onHoverSub=\{/g)?.length).toBe(1)
  })
})

describe('DK6 — le sélecteur d’échelle d’avant, avec le nom des échelles (09/11)', () => {
  const render = (props: Parameters<typeof ActionDegreeSelector>[0], locale: 'fr' | 'en' = 'fr') =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, { locale, messages: locale === 'fr' ? fr : en, children: createElement(ActionDegreeSelector, props) }),
    )

  it('les trois boutons gardés ; le nom de chaque échelle à côté, au-dessus du seuil', () => {
    const html = render({ value: 'cluster', onChange: () => undefined, namedOnDesktop: true })
    expect(html.match(/<button/g)?.length).toBe(3)
    expect(html.match(/aria-pressed="true"/g)?.length).toBe(1)
    // L'échelle choisie : son libellé d'aujourd'hui sous le seuil, son nom au-dessus.
    expect(html).toContain('<span class="desktop:hidden">Cluster</span><span class="hidden desktop:inline">Sous-communautés</span>')
    // Les autres : leur nom, au-dessus du seuil seulement.
    const others = html.match(/data-scale-name=""[^>]*>([^<]*)</g) ?? []
    expect(others.map((o) => o.replace(/.*>/, '').replace('<', ''))).toEqual(['Communautés', 'Réseau'])
    expect(html.match(/data-scale-name=""[^>]*class="[^"]*\bhidden\b[^"]*desktop:block/g)?.length).toBe(2)
  })

  it('sans sous-communautés dans la version : « Sous-communautés » reste, atténué « bientôt »', () => {
    const html = render({ value: 'map', onChange: () => undefined, clusterSoon: true, namedOnDesktop: true })
    expect(html).toMatch(/data-scale-name=""[^>]*opacity-40[^>]*>Sous-communautés</)
    expect(html).toContain('aria-disabled="true"')
  })

  it('en anglais aussi', () => {
    const html = render({ value: 'network', onChange: () => undefined, namedOnDesktop: true }, 'en')
    expect(html).toContain('>Communities<')
    expect(html).toContain('>Sub-communities<')
    expect(html).toContain('<span class="hidden desktop:inline">Network</span>')
  })

  it('sans `namedOnDesktop` : le sélecteur d’aujourd’hui, à l’identique (la bulle de l’échelle choisie seule)', () => {
    const html = render({ value: 'map', onChange: () => undefined })
    expect(html).not.toContain('data-scale-name')
    expect(html).not.toContain('desktop:')
    expect(html).toContain('aria-label="Carte"')
  })

  it('sur la carte : un seul sélecteur, à sa place d’avant (en bas à droite), avec les noms', () => {
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map.match(/<ActionDegreeSelector/g)?.length).toBe(1)
    expect(map).toMatch(/<ActionDegreeSelector[\s\S]*?namedOnDesktop[\s\S]*?absolute right-3 z-10'[\s\S]*?'desktop:right-5'/)
    // Sous le panneau court (la fiche seule, 09/11) : dans le coin de l'écran.
    expect(map).toContain("panelCompact ? MAP_SCALE_UNDER_PANEL : 'desktop:right-5',")
  })
})

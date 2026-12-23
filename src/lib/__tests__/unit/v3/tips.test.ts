import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOWTO_SECTIONS, HOWTO_TARGETS, howtoSectionEvent } from '@/lib/v3/howto'
import { PUBLIC_HOWTO_PATH, V3_APP_COMMUNITY_PATH, V3_APP_FEED_PATH, V3_APP_HOWTO_PATH, V3_APP_NETWORK_PATH, V3_APP_SEARCH_PATH } from '@/lib/v3/routes'
import { isDesktopPanelPath } from '@/lib/v3/desktop'
import { tabForPath } from '@/lib/v3/appTabs'
import {
  DEFAULT_TIPS_STATE,
  parseTipsState,
  pendingTips,
  TIP_ACCOUNT_KEYS,
  TIP_EVENT_KINDS,
  TIP_IDS,
  tipAnchor,
  tipById,
  tipHandoff,
  tipEvent,
  TIPS,
  tipScreenForPath,
  tipSelector,
  tipSeries,
  withDiscoverTipsSeen,
  withTipSeen,
  withTipsOff,
  withTipsOn,
  type TipsState,
} from '@/lib/v3/tips'
import { isUmamiEventName, umamiEventNames } from '@/lib/v3/umami'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const messages = (lang: string) => JSON.parse(read(`messages/${lang}.json`))

describe('le tutoriel : la table des astuces (10/12)', () => {
  it('neuf astuces et les trois de /discover, ids uniques, dans l’ordre de l’affichage', () => {
    expect(TIPS.map((tip) => tip.id)).toEqual([...TIP_IDS])
    expect(new Set(TIP_IDS).size).toBe(TIP_IDS.length)
    expect(TIP_IDS).toEqual(['map_you', 'map_lasso', 'map_list', 'relations_here', 'relations_to_follow', 'feed_here', 'feed_tabs', 'feed_actions', 'search_field', 'discover_map', 'discover_feed', 'discover_join'])
  })

  it('deux astuces au plus par écran à la première visite, plus « Ici, vos … » (11/12)', () => {
    const groups = new Map<string, number>()
    for (const tip of TIPS) if (!tip.after && !tip.account && !tip.id.endsWith('_here')) groups.set(tip.group, (groups.get(tip.group) ?? 0) + 1)
    for (const [group, count] of groups) expect(count, group).toBeLessThanOrEqual(2)
    expect(TIPS.filter((tip) => tip.mobileOnly).map((tip) => tip.id)).toEqual(['feed_here'])
    expect(TIPS.filter((tip) => tip.after).map((tip) => tip.id)).toEqual(['map_list'])
  })

  it('les textes fr et en : titre, texte, et « Cliquez » sur desktop pour la carte', () => {
    for (const lang of ['fr', 'en']) {
      const { v3Tips } = messages(lang)
      for (const key of ['label', 'done', 'next', 'skip', 'close', 'counter', 'counterLabel']) expect(v3Tips[key], `${lang} ${key}`).toBeTruthy()
      for (const tip of TIPS) {
        expect(v3Tips.tips[tip.id]?.title, `${lang} ${tip.id}`).toBeTruthy()
        expect(v3Tips.tips[tip.id]?.text, `${lang} ${tip.id}`).toBeTruthy()
        if (tip.pointer) expect(v3Tips.tips[tip.id].textDesktop, `${lang} ${tip.id}`).toBeTruthy()
        else expect(v3Tips.tips[tip.id].textDesktop, `${lang} ${tip.id}`).toBeUndefined()
      }
    }
    const fr = messages('fr').v3Tips.tips
    expect(fr.map_you.text).toContain('Touchez')
    expect(fr.map_you.textDesktop).toContain('Cliquez')
  })

  it('chaque astuce a son repère data-v3-tip dans le code de son écran', () => {
    expect(tipSelector('feed_tabs')).toBe('[data-v3-tip="feed_tabs"]')
    expect(tipAnchor('search_field')).toEqual({ 'data-v3-tip': 'search_field' })
    expect(tipAnchor(null)).toEqual({})
    const anchors: Record<string, string> = {
      map_you: 'src/components/v3/map/MapCanvas.tsx',
      map_lasso: 'src/components/v3/map/MapControls.tsx',
      relations_to_follow: 'src/app/[locale]/(app)/app/network/RelationsScreen.tsx',
      map_list: 'src/components/v3/map/MapControls.tsx',
      relations_here: 'src/components/v3/NavTab.tsx',
      feed_here: 'src/components/v3/NavTab.tsx',
      feed_tabs: 'src/components/v3/feed/FeedTabs.tsx',
      feed_actions: 'src/components/v3/feed/FeedPostCard.tsx',
      search_field: 'src/components/v3/search/SearchField.tsx',
      discover_map: 'src/components/v3/map/MapCanvas.tsx',
      discover_feed: 'src/components/v3/discover/DiscoverFeed.tsx',
      discover_join: 'src/components/v3/discover/DiscoverScreen.tsx',
    }
    for (const id of TIP_IDS) expect(read(anchors[id]), id).toContain(`'${id}'`)
  })

  it('l’écran d’un chemin : la carte, Relations, Feeds, la Recherche ; rien ailleurs', () => {
    expect(tipScreenForPath('/app')).toBe('map')
    expect(tipScreenForPath(V3_APP_COMMUNITY_PATH)).toBe('map')
    expect(tipScreenForPath(`/fr${V3_APP_COMMUNITY_PATH}`)).toBe('map')
    expect(tipScreenForPath(V3_APP_NETWORK_PATH)).toBe('relations')
    expect(tipScreenForPath(`/en${V3_APP_FEED_PATH}/`)).toBe('feed')
    expect(tipScreenForPath(V3_APP_SEARCH_PATH)).toBe('search')
    for (const path of ['/app/settings', '/app/soutenir', V3_APP_HOWTO_PATH, '/app/post/abc', '/landing', '/onboarding/network', null]) {
      expect(tipScreenForPath(path), String(path)).toBeNull()
    }
  })
})

describe('le tutoriel : une astuce absente ne retient pas les autres (vu sur la beta, 10/12)', () => {
  const bubble = read('src/components/v3/TipBubble.tsx')
  it('la suite ne compte que les astuces dont l’élément est à l’écran ; « Suivant » ne mène qu’à un élément là', () => {
    expect(bubble).toContain('tipSeries(state, tip, desktop === true).filter((id) => id === tip.id || visibleAnchor(id) !== null)')
    expect(bubble).toContain('!nextState.off && visibleAnchor(following)')
  })
  it('un bandeau du haut ne retient que l’astuce dont l’élément est sous lui ; la bulle se pose sous lui (11/12)', () => {
    const busy = bubble.match(/TIP_BUSY_SELECTOR =\s*'([^']+)'/)?.[1] ?? ''
    expect(busy).toContain('[data-v3-blocking-overlay]')
    expect(busy).toContain('[role="dialog"]')
    expect(busy).not.toContain('data-v3-top-banner')
    expect(bubble).toContain('banners.some((banner) => overlaps(rect, banner))')
    expect(bubble).toContain('height, panel && panel.width > 0 ? panel : null, topLimit,')
  })
  it('les bandeaux du haut s’empilent dans une colonne du layout, sans s’attendre (11/12)', () => {
    const layout = read('src/app/[locale]/(app)/app/layout.tsx')
    const column = layout.slice(layout.indexOf('flex flex-col items-center gap-2'))
    expect(column.indexOf('<AppSyncWatcher />')).toBeGreaterThan(0)
    expect(column.indexOf('<SurveyBanner />')).toBeGreaterThan(column.indexOf('<AppSyncWatcher />'))
    expect(column.indexOf('<InviteBanner />')).toBeGreaterThan(column.indexOf('<SurveyBanner />'))
    expect(column.indexOf('<InviteBanner />')).toBeLessThan(column.indexOf('</div>'))
    for (const file of ['src/components/v3/survey/SurveyEntries.tsx', 'src/components/v3/invite/InviteEntries.tsx', 'src/components/v3/AppSyncBanner.tsx']) {
      const source = read(file)
      expect(source, file).toContain('<div data-v3-top-banner="" className="pointer-events-auto w-full max-w-[380px]">')
      expect(source, file).not.toContain('absolute inset-x-0 top-0')
    }
    for (const file of ['src/components/v3/survey/SurveyEntries.tsx', 'src/components/v3/invite/InviteEntries.tsx']) {
      expect(read(file), file).toContain("const TOP_TAKEN = '[data-v3-blocking-overlay]';")
    }
  })
  it('« Vous » : le repère se pose dès la vue de départ, sans attendre un premier geste (11/12)', () => {
    const canvas = read('src/components/v3/map/MapCanvas.tsx')
    const anchor = canvas.slice(canvas.indexOf('function MeTipAnchor('))
    expect(anchor).toContain('const view = viewRef.current ?? initialView;')
    expect(canvas).toContain('<MeTipAnchor point={mePoint} viewRef={viewRef} initialView={initialView}')
  })
  it('desktop, fin de l’onboarding : « Découvrir ma position » déplie le panneau du feed, puis recentre (11/12)', () => {
    const overlay = read('src/components/v3/PositionLoadingOverlay.tsx')
    const click = overlay.slice(overlay.indexOf('onDiscover={() => {'))
    expect(click.indexOf('setCollapsed(false);')).toBeGreaterThan(click.indexOf('if (!desktop) {'))
    expect(click.indexOf('requestAnimationFrame(() => localize())')).toBeGreaterThan(click.indexOf('setCollapsed(false);'))
    expect(read('src/lib/v3/desktop.ts')).toContain('return isDesktopHomePath(pathname) && selection === null')
  })
  it('desktop, fin de l’onboarding : le panneau arrive déplié, l’overlay de position n’y est pas enfermé (11/12)', () => {
    const state = read('src/components/v3/HomePanelState.tsx')
    expect(state).toContain('fromOnboarding ? false : rememberedCollapsed ??')
    const stage = read('src/components/v3/DesktopMapStage.tsx')
    expect(stage).toContain('const fromOnboarding = home && params.get(V3_FROM_ONBOARDING_PARAM) === V3_FROM_ONBOARDING_VALUE;')
    expect(stage).toContain('fromOnboarding={fromOnboarding}')
  })
  it('outil de dev : « Rejouer l’arrivée sur la carte » remet les astuces à zéro et recharge /app?from=onboarding (11/12)', () => {
    const settings = read('src/app/[locale]/(app)/app/settings/SettingsScreen.tsx')
    const replay = settings.slice(settings.indexOf('const replayArrival = useCallback('))
    expect(replay.indexOf('writeTipsState(withTipsOn());')).toBeGreaterThan(0)
    expect(replay).toContain('window.location.assign(`/${locale}${V3_APP_PATH}?${V3_FROM_ONBOARDING_PARAM}=${V3_FROM_ONBOARDING_VALUE}`);')
    const devSection = settings.slice(settings.indexOf('{devCacheReset ? ('), settings.indexOf("{t('about.title')}"))
    expect(devSection).toContain('onClick={replayArrival}')
  })
  it('mobile : la carte mène au Feed, le Feed à Relations ; « Ici, vos … » ouvre la suite (11/12)', () => {
    const youSeen = withTipSeen(DEFAULT_TIPS_STATE, 'map_you')
    expect(tipHandoff(youSeen, 'map_lasso', false)).toEqual({ path: V3_APP_FEED_PATH, event: 'tip_map_lasso_to_feed', opensList: false })
    expect(tipHandoff(youSeen, 'map_lasso', true)).toBeNull()
    expect(tipHandoff(DEFAULT_TIPS_STATE, 'map_lasso', false)).toBeNull()
    expect(tipHandoff(withTipSeen(youSeen, 'feed_here'), 'map_lasso', false)).toBeNull()
    expect(tipHandoff(withTipsOff(youSeen), 'map_lasso', false)).toBeNull()
    expect(tipHandoff(youSeen, 'map_you', false)).toBeNull()
    const feedSeen = withTipSeen(DEFAULT_TIPS_STATE, 'feed_tabs')
    expect(tipHandoff(feedSeen, 'feed_actions', false)).toEqual({ path: V3_APP_NETWORK_PATH, event: 'tip_feed_actions_to_relations', opensList: false })
    expect(tipHandoff(feedSeen, 'feed_tabs', false)).toEqual({ path: V3_APP_NETWORK_PATH, event: 'tip_feed_tabs_to_relations', opensList: false })
    expect(tipHandoff(withTipSeen(feedSeen, 'relations_here'), 'feed_actions', false)).toBeNull()
    expect(tipHandoff(DEFAULT_TIPS_STATE, 'feed_actions', false)).toBeNull()
    // Desktop : le feed de l'accueil mène aussi à Relations, puis la carte (la liste), puis la Recherche ; jamais au Feed.
    expect(tipHandoff(feedSeen, 'feed_actions', true)).toEqual({ path: V3_APP_NETWORK_PATH, event: 'tip_feed_actions_to_relations', opensList: false })
    expect(tipHandoff(withTipSeen(DEFAULT_TIPS_STATE, 'relations_here'), 'relations_to_follow', true)).toEqual({ path: V3_APP_COMMUNITY_PATH, event: 'tip_relations_to_follow_to_map', opensList: false })
    expect(tipHandoff(withTipSeen(DEFAULT_TIPS_STATE, 'map_list'), 'map_list', true)).toEqual({ path: V3_APP_SEARCH_PATH, event: 'tip_map_list_to_search', opensList: false })
    const relationsSeen = withTipSeen(DEFAULT_TIPS_STATE, 'relations_here')
    expect(tipHandoff(relationsSeen, 'relations_to_follow', false)).toEqual({ path: V3_APP_COMMUNITY_PATH, event: 'tip_relations_to_follow_to_map', opensList: false })
    expect(tipHandoff(withTipSeen(relationsSeen, 'map_list'), 'relations_to_follow', false)).toBeNull()
    expect(tipHandoff(withTipSeen(relationsSeen, 'map_list'), 'map_list', false)).toEqual({ path: V3_APP_SEARCH_PATH, event: 'tip_map_list_to_search', opensList: false })
    expect(tipHandoff(withTipSeen(withTipSeen(relationsSeen, 'map_list'), 'search_field'), 'map_list', false)).toBeNull()
    expect(tipHandoff(DEFAULT_TIPS_STATE, 'search_field', false)).toBeNull()
    // La Recherche, dernière : retour à la carte en vue Liste, sans astuce d'arrivée (mobile et desktop).
    const listSeen = withTipSeen(relationsSeen, 'map_list')
    expect(tipHandoff(listSeen, 'search_field', false)).toEqual({ path: V3_APP_COMMUNITY_PATH, event: 'tip_search_field_to_map', opensList: true })
    expect(tipHandoff(listSeen, 'search_field', true)).toEqual({ path: V3_APP_COMMUNITY_PATH, event: 'tip_search_field_to_map', opensList: true })
    expect(tipHandoff(withTipsOff(listSeen), 'search_field', false)).toBeNull()
    // « La carte ou la liste » : sur mobile, seulement de retour sur la carte après Relations, jamais à la première visite.
    expect(pendingTips(DEFAULT_TIPS_STATE, 'map').map((tip) => tip.id)).toEqual(['map_you', 'map_lasso', 'feed_tabs', 'feed_actions'])
    expect(tipSeries(DEFAULT_TIPS_STATE, tipById('map_you'))).toEqual(['map_you', 'map_lasso'])
    const back = withTipSeen(withTipSeen(withTipSeen(DEFAULT_TIPS_STATE, 'map_you'), 'map_lasso'), 'relations_here')
    expect(pendingTips(back, 'map').map((tip) => tip.id)).toEqual(['map_list', 'feed_tabs', 'feed_actions'])
    expect(pendingTips(back, 'map', true).map((tip) => tip.id)).toEqual(['map_list', 'feed_tabs', 'feed_actions'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'map', true).map((tip) => tip.id)).toEqual(['map_you', 'map_lasso', 'feed_tabs', 'feed_actions'])
    expect(tipSeries(back, tipById('map_list'))).toEqual(['map_list'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'feed').map((tip) => tip.id)).toEqual(['feed_here', 'feed_tabs', 'feed_actions'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'feed', true).map((tip) => tip.id)).toEqual(['feed_tabs', 'feed_actions'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'map').map((tip) => tip.id)).not.toContain('feed_here')
    expect(tipSeries(DEFAULT_TIPS_STATE, tipById('feed_here'))).toEqual(['feed_here', 'feed_tabs', 'feed_actions'])
    expect(tipSeries(DEFAULT_TIPS_STATE, tipById('relations_here'))).toEqual(['relations_here', 'relations_to_follow'])
    const bubble = read('src/components/v3/TipBubble.tsx')
    expect(bubble).toContain("const handoff = following ? null : tipHandoff(nextState, current.id, desktop !== false);")
    expect(bubble).toContain('router.push(handoff.path);')
    // Pendant le chargement de l'écran suivant, rien sur celui qu'on quitte (« À suivre » en éclair, desktop, 11/12).
    expect(bubble).toMatch(/setCurrent\(null\);[\s\S]{0,400}setSettled\(false\);[\s\S]{0,400}router\.push\(handoff\.path\);/)
    expect(bubble).toContain('tipHandoff(withTipSeen(state, current.id), current.id, desktop !== false) !== null')
    expect(read('src/components/v3/NavTab.tsx')).toContain("{...tipAnchor(id === 'feed' ? 'feed_here' : id === 'network' ? 'relations_here' : null)}")
    expect(isUmamiEventName('tip_relations_here_shown')).toBe(true)
  })

  it('« La carte ou la liste » montre la liste : la bulle la demande, la carte passe en vue Liste (11/12)', () => {
    expect(TIPS.filter((tip) => tip.opensList).map((tip) => tip.id)).toEqual(['map_list'])
    const bubble = read('src/components/v3/TipBubble.tsx')
    expect(bubble).toContain('if (currentId && tipById(currentId).opensList) window.dispatchEvent(new CustomEvent(TIP_LIST_VIEW_EVENT));')
    // Le passage de la Recherche à la carte : la vue Liste gardée (mobile, page remontée) et annoncée (desktop, carte du layout).
    expect(bubble).toMatch(/if \(handoff\.opensList\) \{\s*rememberMapViewMode\('list'\);\s*window\.dispatchEvent\(new CustomEvent\(TIP_LIST_VIEW_EVENT\)\);\s*\}\s*router\.push\(handoff\.path\);/)
    const map = read('src/components/v3/map/CommunityMap.tsx')
    expect(map).toContain("const showListForTip = () => applyView('list');")
    expect(map).toContain('window.addEventListener(TIP_LIST_VIEW_EVENT, showListForTip);')
    for (const lang of ['fr', 'en']) {
      const tip = messages(lang).v3Tips.tips.map_list
      expect(tip.text, lang).toMatch(lang === 'fr' ? /touchez ici pour y revenir/ : /tap here to go back/)
      expect(tip.textDesktop, lang).toMatch(lang === 'fr' ? /cliquez ici pour y revenir/ : /click here to go back/)
    }
  })
  it('la bulle ne touche pas aux bandeaux : elle les lit, sans attribut ni état à elle sur eux', () => {
    for (const file of ['src/components/v3/survey/SurveyEntries.tsx', 'src/components/v3/invite/InviteEntries.tsx', 'src/components/v3/AppSyncBanner.tsx']) {
      expect(read(file), file).not.toMatch(/TipBubble|data-v3-tip|op\.v3\.tips|@\/lib\/v3\/tips/)
    }
  })
})

describe('le tutoriel : la mémoire sur l’appareil (op.v3.tips)', () => {
  it('lecture tolérante : rien, abîmé ou inconnu = tout à montrer', () => {
    expect(parseTipsState(null)).toEqual(DEFAULT_TIPS_STATE)
    expect(parseTipsState('pas du json')).toEqual(DEFAULT_TIPS_STATE)
    expect(parseTipsState('{"off":"oui","seen":["map_you","inconnue","map_you",3]}')).toEqual({ off: false, seen: ['map_you'] })
    expect(parseTipsState('{"off":true,"seen":[]}')).toEqual({ off: true, seen: [] })
  })

  it('vu : l’astuce ne revient plus ; la suivante de l’écran reste', () => {
    const seen = withTipSeen(DEFAULT_TIPS_STATE, 'map_you')
    expect(seen.seen).toEqual(['map_you'])
    expect(withTipSeen(seen, 'map_you')).toBe(seen)
    expect(pendingTips(seen, 'map').map((tip) => tip.id)).toEqual(['map_lasso', 'feed_tabs', 'feed_actions'])
  })

  it('« Passer les astuces » : plus rien ; rallumé : tout revient', () => {
    const off = withTipsOff(withTipSeen(DEFAULT_TIPS_STATE, 'search_field'))
    expect(pendingTips(off, 'search')).toEqual([])
    expect(pendingTips(off, 'feed')).toEqual([])
    const on = withTipsOn()
    expect(on).toEqual({ off: false, seen: [] })
    expect(pendingTips(on, 'search').map((tip) => tip.id)).toEqual(['search_field'])
  })

  it('les astuces de Feeds comptent aussi sur l’accueil (le feed du panneau desktop)', () => {
    expect(pendingTips(DEFAULT_TIPS_STATE, 'feed', true).map((tip) => tip.id)).toEqual(['feed_tabs', 'feed_actions'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'map', true).map((tip) => tip.id)).toEqual(['map_you', 'map_lasso', 'feed_tabs', 'feed_actions'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'relations').map((tip) => tip.id)).toEqual(['relations_here', 'relations_to_follow'])
    expect(pendingTips(DEFAULT_TIPS_STATE, 'relations', true).map((tip) => tip.id)).toEqual(['relations_here', 'relations_to_follow'])
    expect(read('src/components/v3/DesktopRail.tsx')).toContain("{...tipAnchor(id === 'network' ? 'relations_here' : null)}")
    expect(pendingTips(DEFAULT_TIPS_STATE, null)).toEqual([])
  })

  it('la suite d’un écran : « 1 / 2 » puis « 2 / 2 » ; seule si la première est déjà vue', () => {
    const tip = (id: string) => TIPS.find((candidate) => candidate.id === id)!
    expect(tipSeries(DEFAULT_TIPS_STATE, tip('map_you'))).toEqual(['map_you', 'map_lasso'])
    expect(tipSeries(DEFAULT_TIPS_STATE, tip('feed_tabs'))).toEqual(['feed_tabs', 'feed_actions'])
    const seen: TipsState = withTipSeen(DEFAULT_TIPS_STATE, 'map_you')
    expect(tipSeries(seen, tip('map_lasso'))).toEqual(['map_lasso'])
    expect(tipSeries(withTipSeen(DEFAULT_TIPS_STATE, 'feed_actions'), tip('feed_tabs'))).toEqual(['feed_tabs'])
    expect(tipSeries(DEFAULT_TIPS_STATE, tip('search_field'))).toEqual(['search_field'])
  })

  it('gardée à la déconnexion : la clé n’est pas dans le ménage du cache', () => {
    const clear = read('src/lib/utils/clearUserCache.ts')
    expect(clear).not.toContain('op.v3.tips')
    expect(clear).not.toContain('TIPS_STORAGE_KEY')
    expect(read('src/lib/v3/tips.ts')).toContain("export const TIPS_STORAGE_KEY = 'op.v3.tips'")
  })
})

describe('le petit tuto de /discover, sans compte (22/12)', () => {
  it('trois bulles qui se suivent, sur /discover seulement', () => {
    expect(tipScreenForPath('/fr/discover')).toBe('discover')
    for (const desktop of [false, true]) expect(pendingTips(DEFAULT_TIPS_STATE, 'discover', desktop).map((tip) => tip.id)).toEqual(['discover_map', 'discover_feed', 'discover_join'])
    expect(tipSeries(DEFAULT_TIPS_STATE, tipById('discover_map'))).toEqual(['discover_map', 'discover_feed', 'discover_join'])
    for (const screen of ['map', 'feed', 'relations', 'search'] as const) expect(pendingTips(DEFAULT_TIPS_STATE, screen).some((tip) => tip.account)).toBe(false)
    expect(tipHandoff(withTipSeen(DEFAULT_TIPS_STATE, 'discover_feed'), 'discover_join', false)).toBeNull()
  })

  it('« Passer les astuces » et ✕ : ces trois-là seulement, le tutoriel de l’app reste entier', () => {
    const skipped = withDiscoverTipsSeen(DEFAULT_TIPS_STATE)
    expect(skipped.off).toBe(false)
    expect(pendingTips(skipped, 'discover')).toEqual([])
    expect(pendingTips(skipped, 'map')).toEqual(pendingTips(DEFAULT_TIPS_STATE, 'map'))
    expect(read('src/components/v3/TipBubble.tsx')).toContain("screen === 'discover' ? withDiscoverTipsSeen(stored) : withTipsOff(stored)")
  })

  it('chaque bulle dit ce qu’un compte permet, en fr et en', () => {
    for (const lang of ['fr', 'en']) {
      const { v3Tips } = messages(lang)
      expect(v3Tips.exploreFirst, lang).toBeTruthy()
      for (const tip of TIPS.filter((candidate) => candidate.account)) {
        for (const key of ['accountIntro', ...TIP_ACCOUNT_KEYS]) expect(v3Tips.tips[tip.id][key], `${lang} ${tip.id} ${key}`).toBeTruthy()
      }
    }
  })
})

describe('le tutoriel : Umami (liste validée le 10/12)', () => {
  const names = umamiEventNames()

  it('trois noms par astuce : affichée, vue, passée', () => {
    expect(TIP_EVENT_KINDS).toEqual(['shown', 'done', 'skip'])
    const tipNames = names.filter((name) => name.startsWith('tip_'))
    expect(tipNames).toHaveLength(43)
    for (const name of ['tip_map_lasso_to_feed', 'tip_feed_tabs_to_relations', 'tip_feed_actions_to_relations', 'tip_relations_here_to_map', 'tip_relations_to_follow_to_map', 'tip_map_list_to_search', 'tip_search_field_to_map']) {
      expect(tipNames).toContain(name)
    }
    for (const id of TIP_IDS) for (const kind of TIP_EVENT_KINDS) expect(isUmamiEventName(tipEvent(id, kind))).toBe(true)
    expect(tipEvent('relations_to_follow', 'shown')).toBe('tip_relations_to_follow_shown')
  })

  it('l’interrupteur, les entrées de la page, « Revoir les astuces », les liens « → »', () => {
    for (const name of [
      'settings_tutorial_on',
      'settings_tutorial_off',
      'settings_howto_open',
      'rail_about_howto_click',
      'landing_howto_click',
      'discover_howto_click',
      'howto_replay_tips_click',
    ]) expect(isUmamiEventName(name), name).toBe(true)
    expect(HOWTO_SECTIONS).toEqual(['contacts', 'map', 'follow', 'feed', 'search', 'data'])
    for (const section of HOWTO_SECTIONS) expect(isUmamiEventName(howtoSectionEvent(section)), section).toBe(true)
  })
})

describe('la page « Comment ça marche » (10/12)', () => {
  it('publique et dans l’app ; dans le panneau desktop ; l’onglet Réglages allumé sur mobile', () => {
    expect(PUBLIC_HOWTO_PATH).toBe('/comment-ca-marche')
    expect(V3_APP_HOWTO_PATH).toBe('/app/comment-ca-marche')
    expect(isDesktopPanelPath(V3_APP_HOWTO_PATH)).toBe(true)
    expect(tabForPath(V3_APP_HOWTO_PATH)).toBe('settings')
    expect(read('src/app/[locale]/comment-ca-marche/page.tsx')).toContain('<HowtoScreen variant="public" />')
    expect(read('src/app/[locale]/(app)/app/comment-ca-marche/page.tsx')).toContain('<HowtoScreen />')
  })

  it('un lien « → » par section, vers son écran ; textes fr et en', () => {
    expect(HOWTO_TARGETS.map).toBe(V3_APP_COMMUNITY_PATH)
    expect(HOWTO_TARGETS.follow).toBe(V3_APP_NETWORK_PATH)
    expect(HOWTO_TARGETS.feed).toBe(V3_APP_FEED_PATH)
    expect(HOWTO_TARGETS.search).toBe(V3_APP_SEARCH_PATH)
    expect(HOWTO_TARGETS.contacts).toMatch(/^\/app\/settings/)
    expect(HOWTO_TARGETS.data).toMatch(/^\/app\/settings/)
    for (const lang of ['fr', 'en']) {
      const { v3Howto, v3Settings, landing } = messages(lang)
      for (const key of ['metaTitle', 'title', 'close', 'settingsRow', 'settingsRowDescription', 'rail', 'intro', 'replay', 'replayDone', 'contact', 'position']) {
        expect(v3Howto[key], `${lang} ${key}`).toBeTruthy()
      }
      for (const section of HOWTO_SECTIONS) for (const key of ['title', 'text', 'link']) expect(v3Howto.sections[section]?.[key], `${lang} ${section}.${key}`).toBeTruthy()
      expect(v3Howto.contact).toMatch(/<link>.+<\/link>/)
      expect(v3Settings.data.tutorial, lang).toBeTruthy()
      expect(v3Settings.data.tutorialDescription, lang).toBeTruthy()
      expect(landing.links.howto, lang).toBeTruthy()
    }
  })

  it('aucun chemin en dur dans les composants du tutoriel', () => {
    for (const file of ['src/components/v3/TipBubble.tsx', 'src/components/v3/howto/HowtoScreen.tsx', 'src/components/v3/settings/TutorialSettingsRow.tsx']) {
      const source = read(file)
      expect(source, file).not.toMatch(/['"`]\/(app|onboarding|comment-ca-marche)\b/)
      expect(source, file).not.toMatch(/\b(sm|md|lg|xl|2xl):[a-z-[]/)
    }
  })
})

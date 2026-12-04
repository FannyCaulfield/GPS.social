import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  armProfileReturn,
  FICHE_NOTE_FRESH_MS,
  noteProfileBeforeFiche,
  profileFicheBack,
  pendingProfileReturn,
  pushFiche,
  PROFILE_RETURN_FRESH_MS,
  rememberProfileOpen,
  takeProfileNote,
  takeProfileReturn,
  type FicheTrailEntry,
} from '@/lib/v3/ficheBack'

/**
 * Desktop — la flèche « ← » de la fiche d'une communauté ou d'une sous-communauté (09/11 :
 * revenir à la vue d'avant ; le ✕ ferme tout). Carte de profil : rouverte (A).
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const HOME = '/app/communaute'

describe('la piste des fiches', () => {
  const A: FicheTrailEntry = { key: '3:', back: { kind: 'page', page: 'search' } }

  it('une fiche ouverte de la carte, du feed, d’un lien : sans flèche, la piste repart de zéro', () => {
    expect(pushFiche([A], '5:', null, HOME)).toEqual([{ key: '5:', back: null }])
  })

  it('une sous-communauté ouverte depuis la fiche de sa communauté s’empile (sa flèche y ramène, et la fiche garde la sienne)', () => {
    const next = pushFiche([A], '3:3.1', { kind: 'fiche', selection: { community: 3, sub: null } }, HOME)
    expect(next).toEqual([A, { key: '3:3.1', back: { kind: 'fiche', selection: { community: 3, sub: null } } }])
  })

  it('depuis une carte de profil de la même page : empilée ; d’une autre page (la Recherche, Relations) ou depuis une page : repart de zéro', () => {
    const here = { kind: 'profile' as const, name: 'Martin', source: 'feed' as const, key: 'k', path: HOME, selection: null }
    expect(pushFiche([A], '7:', here, HOME)).toHaveLength(2)
    const there = { ...here, source: 'search' as const, path: '/app/search' }
    expect(pushFiche([A], '7:', there, HOME)).toEqual([{ key: '7:', back: there }])
    expect(pushFiche([A], '7:', { kind: 'page', page: 'relations' }, HOME)).toEqual([{ key: '7:', back: { kind: 'page', page: 'relations' } }])
  })
})

describe('la carte de profil quittée pour une fiche', () => {
  it('notée par son écran, prise une fois, fraîche seulement', () => {
    rememberProfileOpen('search', 'account-card', 'i:a', { id: 'i:a' })
    noteProfileBeforeFiche('search', 'Prof. Martin', '/app/search', null)
    expect(takeProfileNote()).toEqual({ kind: 'profile', name: 'Prof. Martin', source: 'search', key: 'i:a', path: '/app/search', selection: null })
    expect(takeProfileNote()).toBeNull()
    noteProfileBeforeFiche('search', 'Prof. Martin', '/app/search', null)
    expect(takeProfileNote(Date.now() + FICHE_NOTE_FRESH_MS + 1)).toBeNull()
  })

  it('ouverte depuis le feed d’une communauté (04/12) : la note le dit, la flèche rouvrira ce feed', () => {
    rememberProfileOpen('feed', 'author', 'i:b', { id: 'i:b' })
    noteProfileBeforeFiche('feed', 'Martin', HOME, { community: 3, sub: null }, true)
    expect(takeProfileNote()).toMatchObject({ kind: 'profile', selection: { community: 3, sub: null }, feed: true })
    // Sans communauté (Mes abonnements, Global) : pas de feed à rouvrir, la note n'en parle pas.
    noteProfileBeforeFiche('feed', 'Martin', HOME, null, true)
    expect(takeProfileNote()).not.toHaveProperty('feed')
  })

  it('une bulle cliquée pendant qu’une carte de profil est ouverte dans le panneau (Fanny, 04/12, « B ») : « ← <nom> »', () => {
    rememberProfileOpen('feed', 'author', 'i:c', { id: 'i:c' })
    expect(profileFicheBack('feed', 'Martin', HOME, { community: 3, sub: null }, true)).toEqual({
      kind: 'profile', name: 'Martin', source: 'feed', key: 'i:c', path: HOME, selection: { community: 3, sub: null }, feed: true,
    })
    const state = read('src/components/v3/HomePanelState.tsx')
    expect(state).toMatch(/const open = origin === 'map' && next !== null \? profileRef\.current : null;/)
    expect(state).toContain('pushFiche(trailRef.current, homeSelectionKey(next), fromProfile ?? back ?? null, pathnameRef.current)')
  })

  it('un écran qui n’a rien noté : pas de flèche vers une carte', () => {
    noteProfileBeforeFiche('map', 'X', HOME, null)
    expect(takeProfileNote()).toBeNull()
  })

  it('la flèche arme le billet : seul l’écran de la carte (sa source, sa sorte, sa page, la même carte) la rouvre, une fois', () => {
    const back = { kind: 'profile' as const, name: 'Prof. Martin', source: 'search' as const, key: 'i:a', path: '/app/search', selection: null }
    rememberProfileOpen('search', 'account-card', 'i:a', { id: 'i:a' })
    armProfileReturn(back)
    expect(pendingProfileReturn()).toMatchObject({ source: 'search', key: 'i:a', path: '/app/search' })
    expect(takeProfileReturn('feed', 'feed-author', '/app/search')).toBeNull()
    expect(takeProfileReturn('search', 'feed-author', '/app/search')).toBeNull()
    expect(takeProfileReturn('search', 'account-card', HOME)).toBeNull()
    expect(takeProfileReturn('search', 'account-card', '/app/search')).toEqual({ payload: { id: 'i:a' } })
    expect(takeProfileReturn('search', 'account-card', '/app/search')).toBeNull()
    // Une autre carte ouverte depuis : le billet ne la rouvre pas à la place.
    armProfileReturn(back)
    rememberProfileOpen('search', 'account-card', 'i:b', { id: 'i:b' })
    expect(takeProfileReturn('search', 'account-card', '/app/search')).toBeNull()
    // Trop tard : jeté.
    rememberProfileOpen('search', 'account-card', 'i:a', { id: 'i:a' })
    armProfileReturn(back)
    expect(takeProfileReturn('search', 'account-card', '/app/search', Date.now() + PROFILE_RETURN_FRESH_MS + 1)).toBeNull()
    expect(pendingProfileReturn()).toBeNull()
  })
})

describe('le code', () => {
  it('les écrans qui ouvrent une carte de profil la notent et savent la rouvrir', () => {
    const card = read('src/components/v3/relations/AccountCard.tsx')
    expect(card).toContain("rememberProfileOpen(source, 'account-card', next.id, next);")
    expect(card).toContain("useProfileReturn<SearchAccount>(source, 'account-card', (account) => {")
    expect(card).toContain("import { useProfileReturn } from '@/hooks/useProfileReturn';")
    expect(read('src/app/[locale]/(app)/app/network/RelationsScreen.tsx')).toContain("useProfileReturn<MyNetworkItem>('relations', 'relations', (item) => setProfile(item));")
    expect(read('src/app/[locale]/(app)/app/feed/FeedScreen.tsx')).toContain("useProfileReturn<FeedNetworkPost>('feed', 'feed-author', (post) => author.open(post));")
    expect(read('src/app/[locale]/(app)/app/search/SearchScreen.tsx')).toContain('onReopen: (account) => setHovered({ key: account.id, list: shownKeyRef.current }),')
  })

  it('l’étiquette d’une carte de profil, sur desktop, note la carte avant d’ouvrir la fiche', () => {
    expect(read('src/components/v3/relations/ProfileSheet.tsx')).toMatch(/noteProfileBeforeFiche\(source, name, pathname, home\.selection, home\.feedOpen\);\s*onOpenChange\(false\);\s*router\.push\(desktopHomeFicheHref/)
  })

  it('la flèche : un nom par destination (Umami, 09/11) ; une autre page par l’historique ; la même page, la carte une fois le panneau rendu', () => {
    const state = read('src/components/v3/HomePanelState.tsx')
    expect(state).toContain("trackUmami(back.kind === 'page' ? `community_back_to_${back.page}_click` : `community_back_to_${back.kind}_click`);")
    expect(state).toContain('router.back();')
    expect(state).toContain('window.setTimeout(() => armProfileReturn(back), 0);')
    const umami = read('src/lib/v3/umami.ts')
    for (const name of ['community_back_to_fiche_click', 'community_back_to_profile_click', 'community_back_to_search_click', 'community_back_to_relations_click']) {
      expect(umami).toContain(`'${name}'`)
    }
    const panel = read('src/components/v3/HomePanel.tsx')
    expect(panel).toContain('{backLabel ? <PanelBackLink label={backLabel} onClick={goBackFromFiche} /> : null}')
    expect(panel).toContain("select({ community: chosen.community, sub: key }, undefined, { kind: 'fiche', selection: chosen })")
    const fr = JSON.parse(read('messages/fr.json'))
    expect(fr.v3Community.back).toEqual({ search: 'La recherche', relations: 'Mes relations' })
  })
})

describe('le feed détaché de la fiche (09/11)', () => {
  it('une communauté choisie s’ouvre sur sa fiche seule ; « Voir le feed de <nom> → » ouvre son feed — sa pastille (✕) dans la rangée, « ← » vers la fiche', () => {
    const panel = read('src/components/v3/HomePanel.tsx')
    expect(panel).toContain('const ficheShown = chosen !== null && !ficheInList && !feedOpen;')
    expect(panel).toContain("trackUmami('community_feed_click', { community: chosen.community, from: 'panel' });")
    expect(panel).toContain("<div className={clsx('flex flex-1 flex-col', ficheShown && 'hidden')}>")
    // « A » (09/11) : la pastille de la communauté (✕) dans la rangée du feed, le retour vers la fiche au-dessus.
    expect(panel).toContain('{communityFeedShown && ficheLabel ? <PanelBackLink label={ficheLabel} onClick={backToFiche} className="mx-0.5 mt-3" /> : null}')
    // L'entrée Feed n'ouvre plus le feed de la communauté choisie : elle remet tout à zéro (13/11).
    expect(read('src/components/v3/DesktopRail.tsx')).not.toContain('setFeedOpen(true)')
    const state = read('src/components/v3/HomePanelState.tsx')
    // Toute communauté choisie : sa fiche (sauf la flèche vers une carte de profil ouverte depuis son feed,
    // 04/12) ; `&feed=1` (un lien vers le feed) : son feed.
    expect(state).toMatch(/setTrail\(nextTrail\);(\s*\/\/[^\n]*\n)+\s*const feedShown = feed && next !== null;\s*setFeedOpen\(feedShown\);/)
    expect(state).toMatch(/const applySelect = useCallback\(\s*\(next: HomeSelection, origin: CommunitySheetOrigin \| undefined, nextTrail: FicheTrailEntry\[\], feed = false\)/)
    expect(state).toContain('setFeedOpen(next !== null && feedFromAddressRef.current);')
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    expect(sheet).toContain("{t('seeFeedOf', { name: communityName })}")
    expect(sheet).toContain('post={sub ? null : (card?.data.post ?? null)}')
    const fr = JSON.parse(read('messages/fr.json'))
    expect(fr.v3Community.seeFeedOf).toBe('Voir le feed de {name} →')
  })

  it('la fiche du panneau sans cadre (09/11 : pas une sheet sous la sheet) : aux couleurs du verre, light et dark ; le post reste une carte de post ; la mosaïque garde ses cartes', () => {
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    expect(sheet).toMatch(/<CommunitySheetContent\s+panel\s+frameless/)
    expect(sheet).toContain("frameless ? 'v3-fiche-bare gap-3 px-1 pt-1 pb-2' : 'v3-fiche gap-4 rounded-[20px] border px-5 pt-4 pb-5'")
    // Dense (09/11 : le moins de défilement possible) : le titre à 24px, les chiffres sur une ligne, la vignette plus étroite.
    expect(sheet).toContain("frameless ? 'text-app-title' : 'text-display'")
    expect(sheet).toContain("frameless ? 'flex flex-wrap items-baseline gap-x-5 gap-y-1' : 'grid grid-cols-2 gap-5'")
    expect(sheet).toContain("frameless ? 'w-[28%]' : 'w-2/5'")
    expect(sheet).toContain("const postCard = frameless ? 'rounded-card border border-panel bg-surface-raised px-4' : '-my-1 rounded-field';")
    const css = read('src/app/globals.css')
    expect(css).toMatch(/\.v3-fiche-bare \{\s*--color-tint-text: var\(--color-text-on-bg\);\s*--color-tint-text-muted: var\(--color-text-on-bg-muted\);/)
    // Les tuiles de la mosaïque (panel + listCard) ne passent pas `frameless`.
    expect(read('src/components/v3/map/CommunityList.tsx')).not.toContain('frameless')
  })

  it('les comptes influents en mosaïque d’avatars, sur desktop (fiche du panneau et vue Liste) ; mobile : trois lignes (09/11)', () => {
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    // Puis (09/11) : les avatars seuls, 4 par ligne, 8 comptes ; le pseudo et « suivi par N » au survol ou au focus.
    // Plus petites (09/11) : les 8 sur une ligne, l'étiquette au-dessus.
    expect(sheet).toContain('<ul className="m-0 grid list-none grid-cols-8 gap-1.5 p-0">')
    expect(sheet).toContain("'pointer-events-none absolute bottom-full z-20 mb-1.5")
    expect(sheet).toContain('group-hover:opacity-100 group-focus-visible:opacity-100')
    expect(sheet).toContain('{influencers.slice(0, COMMUNITY_INFLUENCERS_MOBILE).map((entry) => {')
    // La branche mobile (hors `panel`) garde ses lignes : le bloc « Comptes influents » de la fiche mobile n'a pas de grille.
    const mobile = sheet.slice(sheet.indexOf('  return (\n    <div className="flex flex-col gap-6">'))
    expect(mobile).not.toContain('grid-cols-8')
  })
})


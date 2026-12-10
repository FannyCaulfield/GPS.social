import { NextRequest, NextResponse } from 'next/server'
import { createTranslator } from 'next-intl'
import sharp from 'sharp'
import { DEV_COMMUNITY_CATALOG } from '@/app/[locale]/dev/devCommunities'
import { messagesOf } from '@/i18n/request'
import { renderInviteImage } from '@/lib/services/inviteImageService'
import { devPagesEnabled } from '@/lib/v3/devPages'
import { inviteImageRequest } from '@/lib/v3/inviteImageRequest'
import type { InviteData, InviteScope } from '@/lib/v3/invite'

/**
 * GET /api/dev/invite-image?case=…&lang=fr|en — l'image de l'invitation dessinée sur des données
 * fictives, pour la vitrine `/dev/components` (section « Invitation »). Fermée comme les pages de
 * travail (`devPagesEnabled` : `next dev` ou `DEV_PAGES=on`) : sinon 404. Ni session, ni base, ni
 * appel réseau (la « photo » est un dégradé dessiné ici). Cas : `a1`, `a1_nophoto`, `a1_nosub`, `a4`,
 * `outside`, `outside_nocount`, `long`.
 */
const CASES = ['a1', 'a1_nophoto', 'a1_nosub', 'a4', 'outside', 'outside_nocount', 'long'] as const
type DevCase = (typeof CASES)[number]

// Des disques fictifs (coordonnées du graphe, comme 085) : une communauté d'environ 0,12 de large.
const SUBS = [
  { key: '3.0', size: 0.03, x: 0.52, y: 0.40, r: 0.03 },
  { key: '3.1', size: 0.026, x: 0.585, y: 0.455, r: 0.026 },
  { key: '3.2', size: 0.022, x: 0.495, y: 0.475, r: 0.022 },
  { key: '3.3', size: 0.016, x: 0.56, y: 0.375, r: 0.016 },
  { key: '3.4', size: 0.014, x: 0.535, y: 0.515, r: 0.014 },
  { key: '3.5', size: 0.01, x: 0.61, y: 0.4, r: 0.01 },
]
const ME = { x: 0.59, y: 0.46 }

type DevSource = Pick<InviteData, 'found' | 'community' | 'sub'> & { subs: typeof SUBS; siblings: typeof SUBS; me: { x: number; y: number } | null }

function source(devCase: DevCase): { scope: InviteScope; data: DevSource } {
  const placed = { found: 312, community: 3, sub: '3.1', subs: SUBS, siblings: SUBS.filter((sub) => sub.key !== '3.1').slice(0, 5), me: ME }
  switch (devCase) {
    case 'a4':
      return { scope: 'sub', data: placed }
    case 'a1_nosub':
      return { scope: 'community', data: { ...placed, found: 4, sub: null, siblings: SUBS.slice(0, 5), me: null } }
    case 'outside':
      return { scope: 'community', data: { found: 27, community: null, sub: null, subs: [], siblings: [], me: null } }
    case 'outside_nocount':
      return { scope: 'community', data: { found: 3, community: null, sub: null, subs: [], siblings: [], me: null } }
    case 'long':
      return {
        scope: 'community',
        data: { ...placed, community: 7, sub: '7.0', subs: SUBS.map((sub, i) => ({ ...sub, key: `7.${i}` })), siblings: [], me: ME },
      }
    default:
      return { scope: 'community', data: placed }
  }
}

/** Le catalogue des pages de travail, avec des noms de sous-communautés (et un nom très long pour `long`). */
function catalog(devCase: DevCase) {
  const names: Record<string, string> = {
    '3.0': 'Météo et climat',
    '3.1': 'Océans et biodiversité',
    '3.2': 'Énergie',
    '3.3': 'Agroécologie',
    '3.4': 'Santé publique',
    '3.5': 'Mobilités douces et vélo',
    '7.0': 'Diplomatie, défense et relations internationales en Europe de l’Est',
    '7.1': 'Organisations internationales et ONU',
    '7.2': 'Géopolitique du Moyen-Orient et de l’Afrique du Nord',
    '7.3': 'Union européenne',
    '7.4': 'Questions de défense',
  }
  return {
    ...DEV_COMMUNITY_CATALOG,
    communities: DEV_COMMUNITY_CATALOG.communities.map((c) =>
      devCase === 'long' && c.id === 7 ? { ...c, name: { fr: 'Relations internationales, géopolitique et diplomatie européenne', en: 'International relations, geopolitics and European diplomacy' } } : c,
    ),
    subCommunities: Object.entries(names).map(([key, name]) => ({ key, community: Number(key.split('.')[0]), name: { fr: name, en: name } })),
  }
}

async function fakePhoto(): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7c59f"/><stop offset="1" stop-color="#e98ca5"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/><circle cx="120" cy="95" r="42" fill="#fff" opacity=".9"/><ellipse cx="120" cy="215" rx="80" ry="60" fill="#fff" opacity=".9"/></svg>`
  const png = await sharp(Buffer.from(svg)).png().toBuffer()
  return `data:image/png;base64,${png.toString('base64')}`
}

export async function GET(request: NextRequest) {
  if (!devPagesEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const requested = request.nextUrl.searchParams.get('case') ?? 'a1'
  const devCase: DevCase = (CASES as readonly string[]).includes(requested) ? (requested as DevCase) : 'a1'
  const lang = request.nextUrl.searchParams.get('lang') === 'en' ? 'en' : 'fr'
  const { scope, data } = source(devCase)
  const translate = createTranslator({ locale: lang, messages: await messagesOf(lang) }) as unknown as (key: string, values?: Record<string, string | number>) => string
  const render = inviteImageRequest(scope, { ...data, photo: null }, catalog(devCase), lang, (key, values) => translate(`v3Invite.image.${key}`, values))
  if (!render) return NextResponse.json({ error: 'No sub-community' }, { status: 400 })
  const png = await renderInviteImage({ ...render, photoData: devCase === 'a1_nophoto' || devCase === 'a1_nosub' ? null : await fakePhoto() })
  return new NextResponse(await png.arrayBuffer(), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } })
}

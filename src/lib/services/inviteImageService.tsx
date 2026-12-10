import { readFile } from 'fs/promises'
import path from 'path'
import { ImageResponse } from 'next/og'
import sharp from 'sharp'
import { fetchSafeImage } from '@/lib/security/safeImageFetch'
import { parseCssColor } from '@/lib/v3/map/colors'
import {
  INVITE_IMAGE_HEIGHT,
  INVITE_IMAGE_WIDTH,
  INVITE_PILL_HEIGHT,
  inviteImageLayout,
  type InviteDot,
  type InviteImageLayout,
} from '@/lib/v3/inviteImageLayout'
import type { InviteImageRequest, InviteImageTexts } from '@/lib/v3/inviteImageRequest'

/**
 * Le dessin de l'image de l'invitation (10/12/2026, la galaxie, variante D choisie par Fanny), par `next/og`
 * (`ImageResponse`, Satori) : il suit la mise en page pure (`inviteImageLayout`) — les points en un seul
 * SVG, la lueur, les légendes, la photo cerclée de rose avec son étiquette ; à droite le titre, le chiffre,
 * le logo. Rien n'est gardé, ni en base ni sur disque. Le fond : le violet nuit des sheets, assombri.
 *
 * - Les teintes des communautés et le fond (le violet nuit des sheets) sont lus dans
 *   `src/app/tokens.css`, la seule source des couleurs, une fois par processus ;
 * - les polices : General Sans (Regular, Semibold, Bold), les fichiers de l'app (`public/fonts`), chargés
 *   une fois ; Fragment Mono (les titres de l'app) vient de Google et n'est pas dans le dépôt : l'image
 *   écrit tout en General Sans (écart noté pour David) ;
 * - le logo : `public/v3/logo/gps-social-dark.svg` ;
 * - la photo : `fetchSafeImage` (garde SSRF), redessinée en PNG carré par `sharp` ; tout échec → « Moi ».
 * Les fichiers lus ici sont ajoutés au build autonome par `next.invite-image.js` (`outputFileTracingIncludes`).
 */

export type { InviteImageRequest, InviteImageTexts }

const ROOT = process.cwd()
const FONT_DIR = path.join(ROOT, 'public/fonts/GeneralSans_Complete/Fonts/OTF')
const LOGO_FILE = path.join(ROOT, 'public/v3/logo/gps-social-dark.svg')
const TOKENS_FILE = path.join(ROOT, 'src/app/tokens.css')

type Assets = {
  fonts: { name: string; data: ArrayBuffer; weight: 400 | 600 | 700; style: 'normal' }[]
  logo: string
  tokens: Tokens
}

export type Tokens = {
  hues: Map<number, string>
  neutral: string
  background: string
  brand: string
  text: string
  muted: string
}

/** Un bloc de règles du CSS, par la fin exacte de son sélecteur (`[data-theme="light"]`, `[data-theme="dark"] .v3-sheet`). */
function cssBlock(css: string, selector: string): string {
  const start = css.search(new RegExp(`(^|[\\s,])${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`, 'm'))
  if (start < 0) return ''
  const open = css.indexOf('{', start)
  const close = css.indexOf('}', open)
  return close > open ? css.slice(open + 1, close) : ''
}

function cssVar(block: string, name: string): string | null {
  const match = block.match(new RegExp(`${name.replace(/[-]/g, '\\-')}\\s*:\\s*([^;]+);`))
  const value = match?.[1]?.trim() ?? null
  return value && parseCssColor(value) ? value : null
}

/** Les couleurs de l'image, lues dans les tokens (thème clair pour les teintes, sheet sombre pour le fond). */
export function readTokens(css: string): Tokens {
  // Les teintes et le rose : le thème clair (`:root, [data-theme="light"]`), la seule définition des teintes.
  const root = cssBlock(css, '[data-theme="light"]')
  const darkSheet = cssBlock(css, '[data-theme="dark"] .v3-sheet')
  const hues = new Map<number, string>()
  for (const match of root.matchAll(/--color-hue-(\d+)\s*:\s*([^;]+);/g)) {
    const value = match[2].trim()
    if (parseCssColor(value)) hues.set(Number(match[1]), value)
  }
  return {
    hues,
    neutral: cssVar(root, '--color-text-subtle') ?? '#8a84a8',
    background: cssVar(darkSheet, '--color-surface') ?? '#1e1550',
    brand: cssVar(root, '--color-brand') ?? '#d6346f',
    text: '#ffffff',
    muted: 'rgba(255, 255, 255, 0.72)',
  }
}

let assets: Promise<Assets> | null = null

function loadAssets(): Promise<Assets> {
  if (assets) return assets
  const loading: Promise<Assets> = (async (): Promise<Assets> => {
    const [regular, semibold, bold, logo, css] = await Promise.all([
      readFile(path.join(FONT_DIR, 'GeneralSans-Regular.otf')),
      readFile(path.join(FONT_DIR, 'GeneralSans-Semibold.otf')),
      readFile(path.join(FONT_DIR, 'GeneralSans-Bold.otf')),
      readFile(LOGO_FILE),
      readFile(TOKENS_FILE, 'utf8'),
    ])
    const buffer = (file: Buffer) => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
    return {
      fonts: [
        { name: 'General Sans', data: buffer(regular), weight: 400 as const, style: 'normal' as const },
        { name: 'General Sans', data: buffer(semibold), weight: 600 as const, style: 'normal' as const },
        { name: 'General Sans', data: buffer(bold), weight: 700 as const, style: 'normal' as const },
      ],
      logo: `data:image/svg+xml;base64,${logo.toString('base64')}`,
      tokens: readTokens(css),
    }
  })().catch((error: unknown) => {
    assets = null
    throw error
  })
  assets = loading
  return loading
}

/** La photo en PNG carré (Satori ne lit ni WebP ni les très grosses images) ; null sur tout échec. */
async function photoDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null
  const image = await fetchSafeImage(url)
  if (!image) return null
  try {
    const png = await sharp(image.bytes, { limitInputPixels: 40_000_000, animated: false }).resize(240, 240, { fit: 'cover' }).png().toBuffer()
    return `data:image/png;base64,${png.toString('base64')}`
  } catch {
    return null
  }
}

/** `#rrggbb` + alpha → `rgba(…)` (Satori n'a pas `color-mix`). */
function withAlpha(color: string, alpha: number): string {
  const rgb = parseCssColor(color)
  return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})` : color
}

/** Une teinte éclaircie vers le blanc (`tone` 0 → 1). */
function lighten(color: string, tone: number): [number, number, number] {
  const rgb = parseCssColor(color) ?? [128, 128, 128]
  return [0, 1, 2].map((i) => Math.round(rgb[i] + (255 - rgb[i]) * tone)) as [number, number, number]
}

/** Le violet nuit des sheets, assombri : le fond de la galaxie. */
function night(background: string): string {
  const rgb = parseCssColor(background) ?? [30, 21, 80]
  return `rgb(${rgb.map((v) => Math.round(v * 0.6)).join(', ')})`
}

const abs = (left: number, top: number, extra: Record<string, unknown> = {}) => ({ position: 'absolute' as const, left, top, display: 'flex', ...extra })

/** Tous les points en un seul SVG (des milliers de cercles : bien plus léger que des boîtes). */
function Dots({ dots, colorOf }: { dots: readonly InviteDot[]; colorOf: (group: number) => string }) {
  return (
    <svg width={INVITE_IMAGE_WIDTH} height={INVITE_IMAGE_HEIGHT} viewBox={`0 0 ${INVITE_IMAGE_WIDTH} ${INVITE_IMAGE_HEIGHT}`} style={abs(0, 0)}>
      {dots.map((dot, index) => {
        const [r, g, b] = lighten(colorOf(dot.group), dot.tone)
        return <circle key={index} cx={dot.x} cy={dot.y} r={dot.r} fill={`rgba(${r}, ${g}, ${b}, ${dot.alpha})`} />
      })}
    </svg>
  )
}

function Me({ layout, tokens, photo, label }: { layout: InviteImageLayout; tokens: Tokens; photo: string | null; label: string }) {
  const me = layout.me
  if (!me) return null
  const ring = 5
  // Sans photo, « Moi » est déjà dans le cercle : l'étiquette ne garde que ma sous-communauté, ou part.
  const prefix = `${label} · `
  const pill = photo ? me.pill.text : me.pill.text.startsWith(prefix) ? me.pill.text.slice(prefix.length) : null
  const pillWidth = photo ? me.pill.width : Math.round(me.pill.width - prefix.length * 9.2)
  const pillX = me.pill.x + (me.pill.width - pillWidth) / 2
  return (
    <>
      <div
        style={abs(me.x - me.r, me.y - me.r, {
          width: me.r * 2,
          height: me.r * 2,
          borderRadius: me.r * 2,
          border: `${ring}px solid ${tokens.brand}`,
          background: photo ? tokens.background : withAlpha(tokens.brand, 0.35),
          boxShadow: `0 0 ${me.r}px ${withAlpha(tokens.brand, 0.7)}`,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        })}
      >
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- Satori : une balise img, pas next/image.
          <img src={photo} width={(me.r - ring) * 2} height={(me.r - ring) * 2} style={{ borderRadius: me.r * 2 }} alt="" />
        ) : (
          <span style={{ fontSize: 24, fontWeight: 700, color: tokens.text }}>{label}</span>
        )}
      </div>
      {pill ? (
        <div style={abs(pillX, me.pill.y, { width: pillWidth, height: INVITE_PILL_HEIGHT, justifyContent: 'center', alignItems: 'center', borderRadius: 999, background: tokens.brand, fontSize: 16, fontWeight: 700, color: tokens.text })}>
          {pill}
        </div>
      ) : null}
    </>
  )
}

function Footer({ logo, tagline, tokens }: { logo: string; tagline: string; tokens: Tokens }) {
  return (
    <div style={abs(752, 558, { alignItems: 'center', gap: 22 })}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Satori : une balise img. */}
      <img src={logo} width={150} height={76} alt="" />
      <span style={{ width: 240, fontSize: 20, lineHeight: 1.3, color: tokens.muted }}>{tagline}</span>
    </div>
  )
}

/** La droite : le surtitre, le titre (ma communauté ou ma sous-communauté), « dans « C » », le chiffre. */
function Side({ layout, texts, hue, tokens }: { layout: InviteImageLayout; texts: InviteImageTexts; hue: string; tokens: Tokens }) {
  const titleSize = layout.title.length > 1 ? 46 : 56
  return (
    <div style={abs(760, layout.kind === 'outside' ? 150 : 112, { width: 410, flexDirection: 'column' })}>
      <span style={{ fontSize: 17, letterSpacing: 3, fontWeight: 600, color: 'rgba(255, 255, 255, 0.6)' }}>{texts.kicker}</span>
      {layout.title.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: 14 }}>
          {layout.title.map((line, index) => (
            <span key={index} style={{ fontSize: titleSize, fontWeight: 700, lineHeight: 1.06, color: tokens.text }}>
              {line}
            </span>
          ))}
        </div>
      ) : null}
      {texts.within ? (
        <div style={{ display: 'flex', alignItems: 'center', marginTop: 10, fontSize: 22, color: tokens.muted }}>
          <div style={{ width: 14, height: 14, borderRadius: 14, background: hue, marginRight: 10 }} />
          {texts.within}
        </div>
      ) : null}
      {texts.count ? (
        <div style={{ display: 'flex', flexDirection: 'column', marginTop: layout.title.length > 1 ? 30 : 42 }}>
          <span style={{ fontSize: 96, fontWeight: 700, color: tokens.brand, letterSpacing: -3, lineHeight: 1 }}>{texts.count}</span>
          <span style={{ fontSize: 24, marginTop: 10, lineHeight: 1.3, color: tokens.text }}>{texts.countLabel}</span>
        </div>
      ) : texts.noCount ? (
        <span style={{ marginTop: 22, fontSize: 30, lineHeight: 1.3, fontWeight: 600, color: tokens.text }}>{texts.noCount}</span>
      ) : null}
    </div>
  )
}

/** Le PNG 1200 × 675. */
export async function renderInviteImage(request: InviteImageRequest): Promise<ImageResponse> {
  const [{ fonts, logo, tokens }, photo] = await Promise.all([loadAssets(), request.photoData !== undefined ? request.photoData : photoDataUrl(request.photo)])
  const colorOf = (hue: number | null) => (hue === null ? tokens.neutral : tokens.hues.get(hue) ?? tokens.neutral)
  const layout = inviteImageLayout(request.layout, request.texts.me)
  const hue = colorOf(request.hue)
  const groupColor = (group: number) => (group < 0 ? hue : colorOf(request.groupHues[group] ?? null))
  const glow = layout.glow
  return new ImageResponse(
    (
      <div style={{ display: 'flex', position: 'relative', width: INVITE_IMAGE_WIDTH, height: INVITE_IMAGE_HEIGHT, background: night(tokens.background), fontFamily: 'General Sans', color: tokens.text }}>
        {glow ? (
          <div
            style={abs(glow.x - glow.r, glow.y - glow.r, {
              width: glow.r * 2,
              height: glow.r * 2,
              borderRadius: glow.r * 2,
              backgroundImage: `radial-gradient(circle, ${withAlpha(layout.kind === 'outside' ? '#5b3fb0' : hue, 0.3)} 0%, ${withAlpha(layout.kind === 'outside' ? '#5b3fb0' : hue, 0)} 70%)`,
            })}
          />
        ) : null}
        <Dots dots={layout.dots} colorOf={groupColor} />
        {layout.labels.map((label, index) => (
          <div
            key={index}
            style={abs(label.x, label.y, { width: label.width, justifyContent: 'center', fontSize: 15, fontWeight: 600, letterSpacing: 0.3, color: 'rgba(255, 255, 255, 0.9)', textShadow: '0 1px 6px rgba(0, 0, 0, 0.9)' })}
          >
            {label.text}
          </div>
        ))}
        {layout.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- Satori : une balise img.
          <img src={logo} width={layout.logo.width} height={Math.round(layout.logo.width * 0.503)} alt="" style={abs(layout.logo.x, layout.logo.y)} />
        ) : null}
        <Me layout={layout} tokens={tokens} photo={photo} label={request.texts.me} />
        <Side layout={layout} texts={request.texts} hue={hue} tokens={tokens} />
        {layout.logo ? (
          <div style={abs(760, 548, { width: 410, fontSize: 22, lineHeight: 1.3, color: tokens.muted })}>{request.texts.tagline}</div>
        ) : (
          <Footer logo={logo} tagline={request.texts.tagline} tokens={tokens} />
        )}
      </div>
    ),
    { width: INVITE_IMAGE_WIDTH, height: INVITE_IMAGE_HEIGHT, fonts },
  )
}

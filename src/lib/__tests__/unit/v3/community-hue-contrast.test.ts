import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HUE_COUNT, hueStyle } from '@/lib/v3/communities'

/**
 * Le texte posé sur la couleur d'une communauté (16/11) : « Voir le feed → » de la
 * fiche était en bleu nuit sur toutes les teintes, illisible sur les foncées. Le « détecteur »
 * (`--color-text-on-hue-N`, blanc ou bleu nuit selon la teinte) devient un test : chaque paire
 * teinte / texte passe 4,5:1 (WCAG AA, texte courant), en light et en dark.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')
const tokens = read('src/app/tokens.css')

/** Le bloc d'un sélecteur (`[data-theme="light"]`, `[data-theme="dark"]`) — le premier, celui des thèmes. */
function block(selector: string): string {
  const start = tokens.indexOf(`${selector} {`)
  if (start < 0) return ''
  return tokens.slice(start, tokens.indexOf('\n}', start))
}

function tokenIn(css: string, name: string): string | null {
  const match = new RegExp(`${name.replace(/[-]/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(css)
  return match ? match[1]!.toLowerCase() : null
}

/** La valeur d'un token dans un thème : celle du thème s'il la redéfinit, sinon celle de `:root, [data-theme="light"]`. */
function token(theme: 'light' | 'dark', name: string): string {
  const own = theme === 'dark' ? tokenIn(block('[data-theme="dark"]'), name) : null
  const value = own ?? tokenIn(block('[data-theme="light"]'), name)
  if (!value) throw new Error(`${name} absent de tokens.css`)
  return value
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** Le rapport de contraste WCAG 2 de deux couleurs opaques. */
function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

/** Les fichiers d'un dossier, récursivement. */
function filesUnder(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir)).flatMap((name) => {
    const path = `${dir}/${name}`
    return statSync(join(process.cwd(), path)).isDirectory() ? filesUnder(path) : [path]
  })
}

describe('Le texte posé sur la couleur d’une communauté (16/11)', () => {
  it('le calcul de contraste est celui du WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
  })

  for (const theme of ['light', 'dark'] as const) {
    it(`${theme} : chaque teinte et son texte (--color-text-on-hue-N) passent 4,5:1`, () => {
      const failures: string[] = []
      for (let hue = 0; hue < HUE_COUNT; hue += 1) {
        const background = token(theme, `--color-hue-${hue}`)
        const text = token(theme, `--color-text-on-hue-${hue}`)
        const ratio = contrastRatio(background, text)
        if (ratio < 4.5) failures.push(`teinte ${hue} ${background} / ${text} : ${ratio.toFixed(2)}:1`)
      }
      expect(failures).toEqual([])
    })
  }

  it('l’étiquette pleine d’une teinte pose le texte de CETTE teinte', () => {
    for (let hue = 0; hue < HUE_COUNT; hue += 1) {
      expect(hueStyle(hue).tag).toBe(`bg-hue-${hue} text-on-hue-${hue}`)
    }
  })

  it('aucun composant ne pose une couleur de texte en dur sur le fond plein d’une teinte (`dot` + `text-…`) : il prend `tag`', () => {
    const offenders = filesUnder('src/components/v3')
      .filter((path) => path.endsWith('.tsx'))
      .filter((path) => /clsx\(\s*(?:style|communities\.style\([^)]*\))\??\.dot\s*,\s*'text-/.test(read(path)))
    expect(offenders).toEqual([])
  })

  it('la fiche : « Voir le feed → », « Voir le feed de <nom> → », « Voir sur la carte » sur la teinte prennent son texte', () => {
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    expect(sheet.match(/style\?\.tag \?\? 'bg-brand text-on-brand'/g)?.length).toBe(5)
    expect(sheet).not.toContain("clsx(style.dot, 'text-title')")
  })

  it('la bande de L3 : le nom dans le texte de la fiche, pas à la couleur de la teinte (illisible en jaune sur blanc)', () => {
    const sheet = read('src/components/v3/community/CommunitySheet.tsx')
    expect(sheet).toContain('font-display text-body leading-[normal] text-tint">')
  })
})

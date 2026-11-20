import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { OTHER_VERSION_CACHE_CONTROL, versionedCacheControl } from '@/lib/services/graphVersionCache'

/**
 * Garde-fou du cache des routes `src/app/api/graph/v3/**` : nginx met en cache tout ce préfixe
 * (clé sans cookie). Une route qui dépend de la session n'y échappe que par son en-tête
 * `Cache-Control: private, no-store` (et par l'exclusion nginx, qui ne laisse en cache que les
 * routes publiques de PUBLIC_ROUTES : `docs/etat/ETAT_mise_en_prod.md`, dossier de travail).
 *
 * - Toute route est personnelle sauf si elle passe par `withPublicValidation`, ou exporte un
 *   `GET` nu sans session. Une route personnelle pose `private, no-store` sur chacune de ses
 *   réponses construites à la main (`NextResponse.json(…)`, `new NextResponse(…)`) ; ses
 *   erreurs passent par `apiError`, qui le pose toujours. Aucune n'annonce un cache public.
 * - Les routes publiques sont exactement PUBLIC_ROUTES : en ajouter une, c'est aussi l'ajouter à
 *   la liste des routes que nginx garde.
 */

const ROOT = path.resolve(__dirname, '../../../../app/api/graph/v3')

/** Les routes que nginx a le droit de garder (même liste que la `map` nginx). */
const PUBLIC_ROUTES = ['communities', 'map/base', 'map/clusters', 'map/tiles']

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return routeFiles(full)
    return entry.name === 'route.ts' ? [full] : []
  })
}

const routes = routeFiles(ROOT).map((file) => ({
  name: path.relative(ROOT, path.dirname(file)).split(path.sep).join('/'),
  src: readFileSync(file, 'utf8'),
}))

function isPublic(src: string): boolean {
  if (/withPublicValidation\s*\(/.test(src)) return true
  const readsSession = /withValidation\s*\(/.test(src) || /from ['"]@\/app\/auth['"]/.test(src) || /\bauth\s*\(\s*\)/.test(src)
  return !readsSession && /export\s+async\s+function\s+GET\b/.test(src)
}

/** Le texte de chaque appel `NextResponse.json(…)` / `new NextResponse(…)`, parenthèses équilibrées. */
function responseCalls(src: string): string[] {
  const calls: string[] = []
  const start = /NextResponse\.json\s*\(|new\s+NextResponse\s*\(/g
  let match: RegExpExecArray | null
  while ((match = start.exec(src)) !== null) {
    let depth = 0
    let end = match.index + match[0].length - 1
    for (; end < src.length; end++) {
      const ch = src[end]
      if (ch === '(') depth++
      else if (ch === ')' && --depth === 0) break
    }
    calls.push(src.slice(match.index, end + 1))
  }
  return calls
}

const personal = routes.filter((r) => !isPublic(r.src))

describe('routes /api/graph/v3 : ce que nginx peut garder', () => {
  it('le dossier est bien lu (sinon le garde-fou ne garderait rien)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(12)
    for (const name of ['map/me', 'map/names', 'map/screen', 'map/account', 'map/relations']) {
      expect(personal.map((r) => r.name)).toContain(name)
    }
  })

  it('les routes publiques sont exactement celles que nginx a le droit de garder', () => {
    expect(routes.filter((r) => isPublic(r.src)).map((r) => r.name).sort()).toEqual([...PUBLIC_ROUTES].sort())
  })

  it.each(personal.map((r) => [r.name, r.src] as const))(
    '%s (session) : private, no-store sur chaque réponse construite, jamais de cache public',
    (_name, src) => {
      const noStore = /const\s+NO_STORE\s*=\s*'private, no-store'/.test(src)
      const calls = responseCalls(src)
      expect(calls.length).toBeGreaterThan(0)
      for (const call of calls) {
        expect(call).toMatch(/'Cache-Control'/)
        expect(/'private, no-store'/.test(call) || (noStore && /\bNO_STORE\b/.test(call))).toBe(true)
      }
      expect(src).not.toMatch(/\bpublic\s*,|s-maxage/)
    },
  )
})

describe('versionedCacheControl : seule l’URL de la version servie se garde', () => {
  const PUBLIC = 'public, max-age=3600, s-maxage=604800'

  it('v égal à la version servie : l’en-tête de la route, inchangé', () => {
    expect(versionedCacheControl('7', 7, PUBLIC)).toBe(PUBLIC)
  })

  it('v d’une autre version, à venir ou absent : no-store', () => {
    expect(OTHER_VERSION_CACHE_CONTROL).toBe('no-store')
    for (const requested of ['6', '8', '999999999', null, '07']) {
      expect(versionedCacheControl(requested, 7, PUBLIC)).toBe('no-store')
    }
  })
})

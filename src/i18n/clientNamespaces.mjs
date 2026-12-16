// @ts-check
/**
 * Le dictionnaire par zone (charge, piste 12, 16/12/2026) : quels namespaces de `messages/*.json` les
 * composants CLIENT d'une zone de l'app lisent (`useTranslations('<namespace>…')`). Le layout de la zone
 * ne passe au navigateur que ceux-là (`src/i18n/ZoneIntl.tsx`) ; avant, chaque page complète
 * emportait tout le dictionnaire (≈ 114 ko en français), Landing comprise.
 *
 * Analyse statique, sans exécuter le code : depuis les fichiers d'entrée d'une zone (ses layouts, pages,
 * `not-found`…), on suit les `import` (chemins relatifs et `@/`) ; un fichier marqué `'use client'`, et
 * tout ce qu'il importe, est du code client ; ses `useTranslations(...)` donnent les namespaces, au chemin près
 * (`useTranslations('v3Settings.historyPage')` n'emporte que ce sous-arbre). Un
 * `useTranslations()` sans namespace, ou dont le namespace n'est pas une chaîne lisible, ou un
 * `useMessages()` : la zone reçoit tout le dictionnaire (`ALL`). On garde trop plutôt que pas assez.
 *
 * Le résultat est écrit dans `src/i18n/zoneNamespaces.generated.json` par `node src/i18n/clientNamespaces.mjs`
 * (lancé par `prebuild` : le build porte toujours la liste de son code) ; le test
 * `unit/v3/i18n-zone-namespaces.test.ts` refait l'analyse et échoue si le fichier n'est plus à jour.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ALL = '*'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(HERE, '../..')
const SRC = path.join(APP_ROOT, 'src')
const LOCALE_DIR = path.join(SRC, 'app', '[locale]')

/**
 * Les zones : un dossier (sous `[locale]`) dont le `layout.tsx` enveloppe tout ce qu'il rend dans
 * `<ZoneIntl zone="…">` (`src/i18n/ZoneIntl.tsx`), le dictionnaire de la zone seul. Un fichier est dans la
 * zone la plus profonde qui le contient. Un fournisseur imbriqué REMPLACE le dictionnaire, il ne s'y ajoute
 * pas — mais chaque fournisseur de la chaîne est envoyé au navigateur : la zone d'un dossier qui en
 * contient d'autres (l'onboarding, autour de la Landing et des pages du parcours) ne garde que ce que
 * son layout rend lui-même. `root` : le layout de `[locale]`, sa page (une redirection) et la 404
 * (`not-found.tsx`, `[...not_found]`) ; le
 * test `i18n-zone-namespaces` vérifie qu'aucune autre page n'y tombe (une page nouvelle hors de toute
 * zone n'aurait que ce petit dictionnaire : ses textes s'afficheraient en clés).
 */
export const ZONES = /** @type {const} */ ({
  app: '(app)/app',
  onboarding: '(onboarding-v3)',
  onboardingPages: '(onboarding-v3)/onboarding',
  entry: '(onboarding-v3)/(entry)',
  discover: '(discover)/discover',
  auth: 'auth',
  privacy: 'privacy_policy',
  howto: 'comment-ca-marche',
  legal: 'mentions-legales',
  donate: 'soutenir',
  dev: 'dev',
  admin: 'admin',
})

/**
 * Les zones qui reçoivent tout le dictionnaire, quoi qu'en dise l'analyse : `/admin` (l'éditeur des
 * textes montre et prévisualise n'importe quelle clé) et les vitrines de `/dev`.
 */
export const FULL_ZONES = ['admin', 'dev']

/** Les fichiers d'entrée de `root` : rien d'autre ne doit y tomber. */
// `[...not_found]` ne fait que lever `notFound()` : la 404 de `[locale]` s'affiche, sous le layout racine.
export const ROOT_ENTRIES = ['layout.tsx', 'page.tsx', 'not-found.tsx', '[...not_found]/page.tsx']

/** Les fichiers qu'une page de Next rend d'elle-même (le reste n'est atteint que par import). */
const ENTRY_FILES = new Set(['layout.tsx', 'page.tsx', 'not-found.tsx', 'error.tsx', 'loading.tsx', 'template.tsx', 'default.tsx'])
const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs']

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  /** @type {string[]} */
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

/** Les fichiers d'entrée d'un dossier de `[locale]` (récursif). @param {string} dir */
function entriesUnder(dir) {
  return walk(dir).filter(file => ENTRY_FILES.has(path.basename(file)) && !file.includes(`${path.sep}__tests__${path.sep}`))
}

/** @param {string} base @returns {string | null} */
function resolveFile(base) {
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base
  for (const ext of EXTENSIONS) if (fs.existsSync(base + ext)) return base + ext
  for (const ext of EXTENSIONS) {
    const index = path.join(base, `index${ext}`)
    if (fs.existsSync(index)) return index
  }
  return null
}

/** @param {string} from @param {string} spec @returns {string | null} */
function resolveImport(from, spec) {
  if (spec.startsWith('@/')) return resolveFile(path.join(SRC, spec.slice(2)))
  if (spec.startsWith('.')) return resolveFile(path.resolve(path.dirname(from), spec))
  return null
}

// `import … from '…'`, `export … from '…'`, `import '…'`, `import('…')`, `require('…')`. Les `import type`
// n'apportent pas de code : écartés.
const IMPORT_RE = /(?:^|[\s;])(?:import|export)\s+(?!type\s)(?:[^'"`;]*?\sfrom\s*)?['"]([^'"]+)['"]|(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g
const USE_CLIENT_RE = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*['"]use client['"]/
const TRANSLATIONS_RE = /useTranslations\(\s*([^)]*)\)/g
const MESSAGES_RE = /\buseMessages\(/

/** @type {Map<string, string>} */
const sources = new Map()
/** @param {string} file */
function read(file) {
  let text = sources.get(file)
  if (text === undefined) {
    text = fs.readFileSync(file, 'utf8')
    sources.set(file, text)
  }
  return text
}

/** Les namespaces lus par un fichier client ; `ALL` s'il en faut tous. @param {string} text */
function namespacesIn(text) {
  /** @type {Set<string>} */
  const found = new Set()
  if (MESSAGES_RE.test(text)) found.add(ALL)
  for (const match of text.matchAll(TRANSLATIONS_RE)) {
    const arg = match[1].trim()
    // Le chemin entier (`v3Settings.historyPage`) : seul ce sous-arbre part. Un gabarit
    // (`apiErrors.${code}`) : ce qui précède la première substitution.
    const literal = /^(['"`])([A-Za-z0-9_.]*?)\.?(?:\$\{|\1)/.exec(arg)
    if (literal && literal[2]) found.add(literal[2])
    else found.add(ALL)
  }
  return found
}

/**
 * Les namespaces lus par le code client atteint depuis ces fichiers d'entrée (triés ; `['*']` si tout).
 * @param {string[]} entries
 */
export function clientNamespacesOf(entries) {
  /** @type {Set<string>} */
  const namespaces = new Set()
  /** @type {Set<string>} */
  const seen = new Set()
  /** @type {Array<[string, boolean]>} */
  const stack = entries.map(file => [file, false])
  while (stack.length > 0) {
    const [file, inherited] = /** @type {[string, boolean]} */ (stack.pop())
    const text = read(file)
    const client = inherited || USE_CLIENT_RE.test(text)
    const key = `${client ? 'c' : 's'}:${file}`
    if (seen.has(key)) continue
    seen.add(key)
    if (client) for (const namespace of namespacesIn(text)) namespaces.add(namespace)
    for (const match of text.matchAll(IMPORT_RE)) {
      const target = resolveImport(file, match[1] ?? match[2])
      if (target && !target.endsWith('.json') && !target.endsWith('.css')) stack.push([target, client])
    }
  }
  if (namespaces.has(ALL)) return [ALL]
  // Un chemin couvert par un chemin plus court de la liste (`v3Settings` couvre `v3Settings.theme`) : retiré.
  const sorted = [...namespaces].sort()
  return sorted.filter(name => !sorted.some(other => other !== name && name.startsWith(`${other}.`)))
}

/** La zone d'un fichier d'entrée : la plus profonde qui le contient, sinon `root`. @param {string} file */
function zoneOf(file) {
  let best = 'root'
  let depth = -1
  for (const [zone, dir] of Object.entries(ZONES)) {
    const full = path.join(LOCALE_DIR, dir) + path.sep
    if (file.startsWith(full) && full.length > depth) {
      best = zone
      depth = full.length
    }
  }
  return best
}

/** Les fichiers d'entrée de chaque zone. @returns {Record<string, string[]>} */
export function zoneEntries() {
  /** @type {Record<string, string[]>} */
  const entries = { root: [] }
  for (const zone of Object.keys(ZONES)) entries[zone] = []
  for (const file of entriesUnder(LOCALE_DIR)) entries[zoneOf(file)].push(file)
  return entries
}

/** Le chemin d'un fichier relatif à `[locale]` (séparateur `/`). @param {string} file */
export function localeRelative(file) {
  return path.relative(LOCALE_DIR, file).split(path.sep).join('/')
}

export { LOCALE_DIR }

/** Les namespaces de chaque zone. @returns {Record<string, string[]>} */
export function zoneNamespaces() {
  const entries = zoneEntries()
  /** @type {Record<string, string[]>} */
  const result = {}
  for (const [zone, files] of Object.entries(entries)) result[zone] = FULL_ZONES.includes(zone) ? [ALL] : clientNamespacesOf(files)
  return result
}

export const GENERATED_FILE = path.join(HERE, 'zoneNamespaces.generated.json')

/** Le contenu du fichier généré, tel qu'il doit être. */
export function generatedContent() {
  return `${JSON.stringify(zoneNamespaces(), null, 2)}\n`
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const content = generatedContent()
  const before = fs.existsSync(GENERATED_FILE) ? fs.readFileSync(GENERATED_FILE, 'utf8') : null
  if (before !== content) fs.writeFileSync(GENERATED_FILE, content)
  const zones = JSON.parse(content)
  for (const [zone, list] of Object.entries(zones)) console.log(`[dictionnaire] ${zone} : ${list.join(', ')}`)
}

// @ts-check
/**
 * Les règles d'un texte retouché dans `/admin` (onglet « Textes », `docs/etat/ETAT_admin_textes.md`).
 * Une seule version, lue par les routes de l'onglet, par l'aperçu (`src/i18n/request.ts`) et par le
 * script de build (`buildTextOverrides.mjs`, en Node sans TypeScript : d'où ce fichier en JavaScript).
 *
 * Un texte passe si :
 *   - sa clé existe dans `messages/en.json` et y est une feuille (jamais de clé nouvelle) ;
 *   - il n'est pas vide (sauf si celui du fichier l'est) et fait au plus `MAX_TEXT_LENGTH` caractères ;
 *   - il se lit en ICU (`@formatjs/icu-messageformat-parser`, comme next-intl) : accolades, balises,
 *     pluriels et choix bien formés, cas « other » présent ;
 *   - il a les MÊMES variables (`{count}`, `{name}`…) et les MÊMES balises (`<link>`, `<h2>`…) que le
 *     texte du fichier dans la même langue (la langue absente du fichier : celui de `en.json`).
 * Sinon : la raison, en français, montrée telle quelle dans l'onglet.
 */
import { parse } from '@formatjs/icu-messageformat-parser'

/** Les langues retouchables (les autres fichiers de `messages/` ne sont pas touchés). */
export const TEXT_LOCALES = /** @type {const} */ (['fr', 'en'])

/** Assez large pour `privacy_policy.content` (3 799 caractères en fr le 19/11). */
export const MAX_TEXT_LENGTH = 20000

/** Une clé : segments `[A-Za-z0-9_-]` séparés par des points (toutes celles de `en.json` le 19/11). */
export const KEY_PATTERN = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/

const PLURAL_SELECTOR = /^(zero|one|two|few|many|other|=\d+)$/

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Le texte d'une clé pointée si c'est une feuille ; `undefined` si la clé manque ou est un groupe.
 * @param {unknown} messages
 * @param {string} key
 * @returns {string | undefined}
 */
export function leafOf(messages, key) {
  const node = groupOf(messages, key)
  return typeof node === 'string' ? node : undefined
}

/** @param {unknown} messages @param {string} key @returns {unknown} */
function groupOf(messages, key) {
  let node = messages
  for (const part of key.split('.')) {
    if (!isObject(node) || !Object.prototype.hasOwnProperty.call(node, part)) return undefined
    node = node[part]
  }
  return node
}

/**
 * Toutes les feuilles d'un fichier de messages, clé pointée → texte.
 * @param {unknown} messages
 * @returns {Record<string, string>}
 */
export function flattenMessages(messages) {
  /** @type {Record<string, string>} */
  const out = {}
  /** @param {unknown} node @param {string} prefix */
  const walk = (node, prefix) => {
    if (!isObject(node)) return
    for (const [key, value] of Object.entries(node)) {
      const path = prefix ? `${prefix}.${key}` : key
      if (typeof value === 'string') out[path] = value
      else walk(value, path)
    }
  }
  walk(messages, '')
  return out
}

/**
 * Le contraire : clés pointées → objets imbriqués (pour poser une surcharge sur un fichier).
 * @param {Record<string, string>} flat
 * @returns {Record<string, unknown>}
 */
export function nestMessages(flat) {
  /** @type {Record<string, unknown>} */
  const out = {}
  for (const [key, text] of Object.entries(flat)) {
    const parts = key.split('.')
    /** @type {Record<string, unknown>} */
    let node = out
    for (const part of parts.slice(0, -1)) {
      if (!isObject(node[part])) node[part] = {}
      node = /** @type {Record<string, unknown>} */ (node[part])
    }
    node[parts[parts.length - 1]] = text
  }
  return out
}

/**
 * `source` posé sur `target`, clé par clé (les groupes se fusionnent, les feuilles se remplacent).
 * @param {Record<string, unknown>} target
 * @param {Record<string, unknown>} source
 * @returns {Record<string, unknown>}
 */
export function deepMerge(target, source) {
  /** @type {Record<string, unknown>} */
  const output = { ...target }
  for (const [key, value] of Object.entries(source)) {
    const current = output[key]
    output[key] = isObject(value) && isObject(current) ? deepMerge(current, value) : value
  }
  return output
}

/** @type {Record<string, string>} */
const PARSE_ERRORS = {
  MISSING_OTHER_CLAUSE: 'il manque le cas « other » d’un pluriel ou d’un choix',
  UNCLOSED_TAG: 'une balise n’est pas refermée',
  UNMATCHED_CLOSING_TAG: 'une balise fermante ne correspond à aucune balise ouvrante',
  INVALID_TAG: 'une balise est mal écrite',
  INVALID_CLOSING_TAG: 'une balise fermante est mal écrite',
  EXPECT_ARGUMENT_CLOSING_BRACE: 'une accolade n’est pas refermée',
  EMPTY_ARGUMENT: 'une accolade est vide',
  MALFORMED_ARGUMENT: 'une variable entre accolades est mal écrite',
  EXPECT_ARGUMENT_TYPE: 'une variable entre accolades est mal écrite',
  INVALID_ARGUMENT_TYPE: 'une variable entre accolades est mal écrite',
  DUPLICATE_PLURAL_ARGUMENT_SELECTOR: 'un cas de pluriel est écrit deux fois',
  DUPLICATE_SELECT_ARGUMENT_SELECTOR: 'un cas de choix est écrit deux fois',
}

/**
 * Les variables et balises d'un texte ICU ; lève l'erreur du lecteur si le texte ne se lit pas.
 * @param {string} text
 */
function shapeOf(text) {
  const ast = parse(text, { requiresOtherClause: true })
  /** @type {Set<string>} */
  const variables = new Set()
  /** @type {Set<string>} */
  const tags = new Set()
  /** @type {string[]} */
  const badSelectors = []
  /** @param {any[]} elements */
  const walk = (elements) => {
    for (const el of elements) {
      // Types du lecteur : 1 argument, 2 nombre, 3 date, 4 heure, 5 choix, 6 pluriel, 8 balise.
      if (el.type >= 1 && el.type <= 6) variables.add(el.value)
      if (el.type === 8) {
        tags.add(el.value)
        walk(el.children)
      }
      if (el.type === 5 || el.type === 6) {
        for (const [selector, option] of Object.entries(el.options)) {
          if (el.type === 6 && !PLURAL_SELECTOR.test(selector)) badSelectors.push(selector)
          walk(/** @type {any} */ (option).value)
        }
      }
    }
  }
  walk(ast)
  return { variables, tags, badSelectors }
}

/** @param {unknown} error */
function parseReason(error) {
  const kind = error instanceof Error ? error.message : ''
  const offset = /** @type {any} */ (error)?.location?.start?.offset
  const what = PARSE_ERRORS[kind] ?? 'accolade, balise ou pluriel mal formé'
  return `Le texte ne se lit pas : ${what}${typeof offset === 'number' ? ` (vers le caractère ${offset + 1})` : ''}.`
}

/** @param {Iterable<string>} names @param {(n: string) => string} show */
const listOf = (names, show) => [...names].map(show).join(', ')

/**
 * Les adresses d'un texte : liens web (`https://…`, `http://…`, `www.…`) et adresses e-mail. Une
 * retouche ne peut ni en ajouter, ni en retirer, ni en changer une : un compte admin volé ne doit pas
 * pouvoir envoyer les membres vers un autre site ou une autre boîte (le lien de la politique de
 * confidentialité est le texte lui-même). Ponctuation finale retirée (« voir https://x.org. »).
 */
const ADDRESS_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"'{}]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi

/** @param {string} text @returns {Set<string>} */
export function addressesOf(text) {
  const found = new Set()
  for (const match of text.matchAll(ADDRESS_PATTERN)) found.add(match[0].replace(/[.,;:!?)\]]+$/, '').toLowerCase())
  return found
}

/**
 * Le texte retouché contre le texte du fichier (même langue). `null` = il passe ; sinon la raison.
 * @param {string} text
 * @param {string} reference
 * @returns {string | null}
 */
export function checkText(text, reference) {
  if (typeof text !== 'string') return 'Texte manquant.'
  if (text.length > MAX_TEXT_LENGTH) {
    return `Le texte fait ${text.length.toLocaleString('fr-FR')} caractères : ${MAX_TEXT_LENGTH.toLocaleString('fr-FR')} au plus.`
  }
  if (text.trim() === '' && reference.trim() !== '') return 'Le texte est vide : « Revenir au fichier » reprend celui du fichier.'

  let mine
  try {
    mine = shapeOf(text)
  } catch (error) {
    return parseReason(error)
  }
  if (mine.badSelectors.length > 0) {
    return `Le texte ne se lit pas : cas de pluriel inconnu (${mine.badSelectors.join(', ')}) ; seulement zero, one, two, few, many, other ou =N.`
  }

  let theirs
  try {
    theirs = shapeOf(reference)
  } catch {
    // Le fichier lui-même ne se lit pas : rien à quoi comparer, le texte se lit, on le laisse passer.
    return null
  }

  const missingVars = [...theirs.variables].filter((v) => !mine.variables.has(v))
  const extraVars = [...mine.variables].filter((v) => !theirs.variables.has(v))
  const missingTags = [...theirs.tags].filter((t) => !mine.tags.has(t))
  const extraTags = [...mine.tags].filter((t) => !theirs.tags.has(t))
  /** @type {string[]} */
  const reasons = []
  if (missingVars.length) reasons.push(`il manque ${listOf(missingVars, (v) => `{${v}}`)}`)
  if (extraVars.length) reasons.push(`${listOf(extraVars, (v) => `{${v}}`)} n’existe pas dans le texte du fichier`)
  if (missingTags.length) reasons.push(`il manque la balise ${listOf(missingTags, (t) => `<${t}>`)}`)
  if (extraTags.length) reasons.push(`la balise ${listOf(extraTags, (t) => `<${t}>`)} n’existe pas dans le texte du fichier`)
  const fileAddresses = addressesOf(reference)
  const textAddresses = addressesOf(text)
  const missingAddresses = [...fileAddresses].filter((a) => !textAddresses.has(a))
  const extraAddresses = [...textAddresses].filter((a) => !fileAddresses.has(a))
  if (missingAddresses.length) reasons.push(`il manque l’adresse ${listOf(missingAddresses, (a) => a)}`)
  if (extraAddresses.length) reasons.push(`l’adresse ${listOf(extraAddresses, (a) => a)} n’existe pas dans le texte du fichier`)
  if (reasons.length === 0) return null
  const all = reasons.join(' ; ')
  return `${all.charAt(0).toUpperCase()}${all.slice(1)}. Variables, balises et adresses (liens, e-mails) doivent rester celles du fichier.`
}

/**
 * Une retouche complète : langue, clé, texte, contre les fichiers. `null` = elle passe.
 * @param {{ locale: string, key: string, text: string }} override
 * @param {{ en: unknown, fr: unknown }} files les fichiers `messages/en.json` et `messages/fr.json`
 * @returns {string | null}
 */
export function checkOverride({ locale, key, text }, files) {
  if (!TEXT_LOCALES.includes(/** @type {any} */ (locale))) return 'Langue inconnue : seulement fr et en.'
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) return 'Clé mal formée.'
  const english = leafOf(files.en, key)
  if (english === undefined) {
    return isObject(groupOf(files.en, key))
      ? `La clé ${key} est un groupe de textes, pas un texte.`
      : `La clé ${key} n’existe pas (ou plus) dans messages/en.json.`
  }
  const reference = fileTextOf(locale, key, files) ?? english
  return checkText(text, reference)
}

/**
 * Le texte du fichier d'une langue pour une clé : son fichier, sinon l'anglais (comme l'app).
 * @param {string} locale
 * @param {string} key
 * @param {{ en: unknown, fr: unknown }} files
 * @returns {string | undefined}
 */
export function fileTextOf(locale, key, files) {
  const own = locale === 'fr' ? leafOf(files.fr, key) : leafOf(files.en, key)
  return own ?? leafOf(files.en, key)
}

/**
 * La dernière modification gagne (26/11), qu'elle vienne de `messages/*.json` ou de
 * `/admin/textes`. Une retouche garde le texte du fichier au moment où elle est enregistrée
 * (`file_text`, 157) : si le fichier dit autre chose aujourd'hui, il a changé après elle, il est plus
 * récent, il gagne. Une retouche enregistrée de nouveau reprend le dessus.
 * @param {{ locale: string, key: string, fileText: string }} override
 * @param {{ en: unknown, fr: unknown }} files
 * @returns {boolean}
 */
export function fileIsNewer({ locale, key, fileText }, files) {
  const current = fileTextOf(locale, key, files)
  return current !== undefined && current !== fileText
}

/** Ce que disent le build et l'onglet quand le fichier gagne. */
export const FILE_IS_NEWER_REASON = 'le fichier a changé après la retouche : son texte, plus récent, gagne'

/**
 * Les variables d'un texte, avec leur sorte, pour l'aperçu de `/admin/textes` (valeurs d'exemple).
 * `null` si le texte ne se lit pas.
 * @param {string} text
 * @returns {{ name: string, kind: 'text' | 'number' | 'plural' | 'select' | 'date' | 'time', options: string[] }[] | null}
 */
export function variablesOf(text) {
  /** @type {any[]} */
  let ast
  try {
    ast = parse(text, { requiresOtherClause: true })
  } catch {
    return null
  }
  /** @type {Map<string, { name: string, kind: 'text' | 'number' | 'plural' | 'select' | 'date' | 'time', options: string[] }>} */
  const found = new Map()
  /** @type {Record<number, 'text' | 'number' | 'date' | 'time' | 'select' | 'plural'>} */
  const KINDS = { 1: 'text', 2: 'number', 3: 'date', 4: 'time', 5: 'select', 6: 'plural' }
  /** @param {any[]} elements */
  const walk = (elements) => {
    for (const el of elements) {
      const kind = KINDS[el.type]
      if (kind) {
        const current = found.get(el.value)
        // Une même variable vue en texte et en pluriel : le pluriel l'emporte (elle est un nombre).
        const strongest = current && (current.kind === 'plural' || current.kind === 'select') ? current.kind : kind
        const options = el.type === 5 || el.type === 6 ? Object.keys(el.options) : current?.options ?? []
        found.set(el.value, { name: el.value, kind: strongest, options: current?.options.length ? current.options : options })
      }
      if (el.type === 8) walk(el.children)
      if (el.type === 5 || el.type === 6) for (const option of Object.values(el.options)) walk(/** @type {any} */ (option).value)
    }
  }
  walk(ast)
  return [...found.values()]
}

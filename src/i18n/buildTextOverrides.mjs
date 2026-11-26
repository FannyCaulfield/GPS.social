// @ts-check
/**
 * Avant `next build` (`prebuild` de package.json) : pose les textes retouchés dans `/admin/textes` —
 * tous ceux qui sont enregistrés, un seul bouton depuis le 19/11 (`app_texts.overrides`, migration 157,
 * dont la colonne `state` ne sert plus ; `docs/etat/ETAT_admin_textes.md`) — dans les fichiers
 * de surcharge `messages/overrides/<langue>.json`, hors Git (`.gitignore`), que `src/i18n/request.ts`
 * pose sur `messages/*.json`. Les membres ne lisent jamais un texte en base : seulement ce fichier,
 * embarqué par le build.
 *
 *   - une retouche dont la clé n'existe plus, ou qui ne passe plus les règles (`textRules.mjs`), est
 *     laissée de côté et dite ;
 *   - la dernière modification gagne (26/11) : une retouche dont le texte du fichier a changé
 *     depuis qu'elle a été enregistrée est laissée de côté, le fichier est plus récent (`fileIsNewer`) ;
 *   - base injoignable, migration absente, variables absentes (Mac, tests) ou `TEXT_OVERRIDES_SKIP=1` :
 *     la dernière surcharge est gardée si elle existe, sinon une surcharge vide ; c'est dit ;
 *   - ne fait JAMAIS échouer le build (sortie 0 dans tous les cas).
 *
 * Les variables de base sont celles de l'app (`PGBOUNCER_HOST` ou `POSTGRES_HOST`, `POSTGRES_*`), lues
 * dans l'environnement puis dans les `.env*` du dossier, comme `next build` (`@next/env`).
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { checkOverride, FILE_IS_NEWER_REASON, fileIsNewer, TEXT_LOCALES } from './textRules.mjs'

const require = createRequire(import.meta.url)
const say = (/** @type {string} */ line) => console.log(`[textes] ${line}`)

/** Le plus long qu'on attend la base avant de garder la dernière surcharge. */
const DB_BUDGET_MS = 15000

/**
 * @typedef {{ locale: string, key: string, text: string, file_text: string }} ReadyRow
 * @typedef {{ builtAt: string, source: 'base' | 'kept' | 'empty', note: string, texts: Record<string, string> }} OverrideFile
 */

/**
 * Les retouches, triées par langue ; celles qui ne passent plus sont mises de côté avec leur raison.
 * @param {ReadyRow[]} rows
 * @param {{ en: unknown, fr: unknown }} files
 */
export function selectReady(rows, files) {
  /** @type {Record<string, Record<string, string>>} */
  const texts = Object.fromEntries(TEXT_LOCALES.map((locale) => [locale, {}]))
  /** @type {{ locale: string, key: string, reason: string }[]} */
  const skipped = []
  for (const row of rows) {
    const reason = fileIsNewer({ locale: row.locale, key: row.key, fileText: row.file_text }, files)
      ? FILE_IS_NEWER_REASON
      : checkOverride(row, files)
    if (reason) skipped.push({ locale: row.locale, key: row.key, reason })
    else texts[row.locale][row.key] = row.text
  }
  return { texts, skipped }
}

/** @param {Record<string, string | undefined>} env */
export function dbConfigOf(env) {
  const host = env.PGBOUNCER_HOST || env.POSTGRES_HOST
  if (!host || !env.POSTGRES_PASSWORD) return null
  return {
    host,
    port: parseInt(env.PGBOUNCER_PORT || env.POSTGRES_PORT || '6432', 10),
    database: env.POSTGRES_DB || 'nexus',
    user: env.POSTGRES_USER || 'postgres',
    password: env.POSTGRES_PASSWORD,
    connectionTimeoutMillis: 5000,
    query_timeout: 10000,
  }
}

/**
 * Les retouches enregistrées lues en base (brouillons d'avant le 19/11 compris).
 * @param {NonNullable<ReturnType<typeof dbConfigOf>>} config
 * @returns {Promise<ReadyRow[]>}
 */
async function readReadyRows(config) {
  const { default: pg } = await import('pg')
  const client = new pg.Client(config)
  await client.connect()
  try {
    const result = await client.query(
      `SELECT o.locale, o.key, o.text, o.file_text FROM app_texts.overrides o ORDER BY o.locale, o.key`,
    )
    return result.rows
  } finally {
    await client.end().catch(() => {})
  }
}

/** @param {string} file @returns {OverrideFile | null} */
function readExisting(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && parsed.texts && typeof parsed.texts === 'object' ? parsed : null
  } catch {
    return null
  }
}

/** @param {string} file @param {OverrideFile} content */
function writeAtomic(file, content) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(content, null, 2)}\n`)
  fs.renameSync(tmp, file)
}

/**
 * @param {{
 *   root: string,
 *   env: Record<string, string | undefined>,
 *   readRows?: (config: NonNullable<ReturnType<typeof dbConfigOf>>) => Promise<ReadyRow[]>,
 *   now?: () => Date,
 *   log?: (line: string) => void,
 * }} options
 * @returns {Promise<{ source: 'base' | 'kept', written: Record<string, number>, skipped: { locale: string, key: string, reason: string }[] }>}
 */
export async function buildTextOverrides({ root, env, readRows = readReadyRows, now = () => new Date(), log = say }) {
  const outDir = path.join(root, 'messages', 'overrides')
  fs.mkdirSync(outDir, { recursive: true })
  const fileOf = (/** @type {string} */ locale) => path.join(outDir, `${locale}.json`)
  const builtAt = now().toISOString()

  /** Garde la dernière surcharge de chaque langue, ou en pose une vide ; dit pourquoi. */
  const keep = (/** @type {string} */ why) => {
    /** @type {Record<string, number>} */
    const written = {}
    for (const locale of TEXT_LOCALES) {
      const existing = readExisting(fileOf(locale))
      if (existing) {
        written[locale] = Object.keys(existing.texts).length
        log(`${locale} : ${why} — surcharge du ${existing.builtAt} gardée (${written[locale]} textes).`)
      } else {
        written[locale] = 0
        writeAtomic(fileOf(locale), { builtAt, source: 'empty', note: why, texts: {} })
        log(`${locale} : ${why} — aucune surcharge d'avant : surcharge vide (textes des fichiers seulement).`)
      }
    }
    return { source: /** @type {const} */ ('kept'), written, skipped: [] }
  }

  if (env.TEXT_OVERRIDES_SKIP === '1') return keep('TEXT_OVERRIDES_SKIP=1')
  const config = dbConfigOf(env)
  if (!config) return keep('variables de base absentes (PGBOUNCER_HOST ou POSTGRES_HOST, POSTGRES_PASSWORD)')

  /** @type {ReadyRow[]} */
  let rows
  try {
    /** @type {NodeJS.Timeout | undefined} */
    let timer
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`pas de réponse en ${DB_BUDGET_MS / 1000} s`)), DB_BUDGET_MS)
    })
    try {
      rows = /** @type {ReadyRow[]} */ (await Promise.race([readRows(config), late]))
    } finally {
      clearTimeout(timer)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return keep(`base illisible (${message.slice(0, 200)})`)
  }

  const files = {
    en: JSON.parse(fs.readFileSync(path.join(root, 'messages', 'en.json'), 'utf8')),
    fr: JSON.parse(fs.readFileSync(path.join(root, 'messages', 'fr.json'), 'utf8')),
  }
  const { texts, skipped } = selectReady(rows, files)
  /** @type {Record<string, number>} */
  const written = {}
  for (const locale of TEXT_LOCALES) {
    written[locale] = Object.keys(texts[locale]).length
    writeAtomic(fileOf(locale), { builtAt, source: 'base', note: '', texts: texts[locale] })
  }
  log(`textes retouchés posés : ${TEXT_LOCALES.map((l) => `${l} ${written[l]}`).join(', ')}.`)
  for (const s of skipped) log(`laissé de côté — ${s.locale} ${s.key} : ${s.reason}`)
  return { source: 'base', written, skipped }
}

/** Lancé par `npm run build` (prebuild). */
async function main() {
  const root = process.cwd()
  try {
    try {
      require('@next/env').loadEnvConfig(root, false, { info: () => {}, error: () => {} })
    } catch {
      // Sans @next/env : l'environnement seul.
    }
    await buildTextOverrides({ root, env: process.env })
  } catch (error) {
    say(`erreur imprévue, le build continue sans toucher aux surcharges : ${error instanceof Error ? error.message : String(error)}`)
  }
  process.exit(0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main()
}

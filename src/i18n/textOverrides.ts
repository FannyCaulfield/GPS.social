/**
 * Les textes retouchés dans `/admin` (`docs/etat/ETAT_admin_textes.md`), côté app :
 *   - la surcharge écrite au build (`messages/overrides/<langue>.json`, par `buildTextOverrides.mjs`
 *     avant `next build`, hors Git), lue une fois par processus — ce que voient les membres ;
 *   - l'ordre dans lequel les textes se posent (`composeMessages`).
 * L'aperçu des retouches se voit dans `/admin/textes` seulement (l'aperçu par cookie dans les pages de
 * l'app est retiré depuis le 19/11).
 * Serveur seulement.
 */
import fs from 'node:fs'
import path from 'node:path'
import { deepMerge, nestMessages, TEXT_LOCALES } from './textRules.mjs'

export type TextLocale = (typeof TEXT_LOCALES)[number]
export type Messages = Record<string, unknown>

/** Le fichier de surcharge d'une langue, tel que le build l'a écrit. */
export type BuiltOverrides = {
  /** Quand le script l'a écrit ; null : pas de fichier (next dev, clone neuf). */
  builtAt: string | null
  /** `base` : lu en base au build ; `kept` / `empty` : base illisible, dernière surcharge gardée ou vide. */
  source: 'base' | 'kept' | 'empty' | 'none'
  note: string
  texts: Record<string, string>
}

const NO_OVERRIDES: BuiltOverrides = { builtAt: null, source: 'none', note: '', texts: {} }

export const isTextLocale = (locale: string): locale is TextLocale => (TEXT_LOCALES as readonly string[]).includes(locale)

const builtCache = new Map<TextLocale, BuiltOverrides>()

/** Le dossier des surcharges : à côté de `messages/`, dans le dossier d'où l'app est lancée. */
export function overridesDir(): string {
  return path.join(process.cwd(), 'messages', 'overrides')
}

/**
 * La surcharge d'une langue (fr, en) écrite au build ; aucune pour les autres. Lue sur le disque une
 * fois par processus (l'app est relancée après chaque build) : jamais d'appel à la base ni à Redis.
 * Pas un `import()` : Turbopack refuse de construire quand le dossier n'existe pas ou est vide
 * (essayé le 19/11), ce qui casserait `next dev` et un build lancé sans le script. Fichier absent
 * ou illisible = aucune surcharge, jamais une erreur.
 */
export async function builtOverrides(locale: string): Promise<BuiltOverrides> {
  if (!isTextLocale(locale)) return NO_OVERRIDES
  const cached = builtCache.get(locale)
  if (cached) return cached
  let value = NO_OVERRIDES
  try {
    const file = JSON.parse(fs.readFileSync(path.join(overridesDir(), `${locale}.json`), 'utf8')) as Partial<BuiltOverrides>
    if (file && typeof file.texts === 'object' && file.texts !== null) {
      value = { builtAt: file.builtAt ?? null, source: file.source ?? 'base', note: file.note ?? '', texts: file.texts }
    }
  } catch {
    // Pas de surcharge (next dev, clone neuf) : les textes des fichiers.
  }
  builtCache.set(locale, value)
  return value
}

/**
 * Les textes d'une langue, dans l'ordre : `en.json`, surcharge en, puis (autre langue) son fichier
 * et sa surcharge. Une surcharge = clés pointées → texte.
 */
export function composeMessages(
  english: Messages,
  englishOverrides: Record<string, string>,
  own?: { messages: Messages; overrides: Record<string, string> },
): Messages {
  const base = deepMerge(english, nestMessages(englishOverrides))
  if (!own) return base
  return deepMerge(base, deepMerge(own.messages, nestMessages(own.overrides)))
}

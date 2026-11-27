/**
 * Les emojis de la rédaction (27/11) — règles pures, sans React : insérer au curseur, les derniers
 * utilisés. Le sélecteur : `src/components/v3/feed/EmojiPicker.tsx`.
 *
 * Décidé par Fanny le 27/11 : tous les emojis, par catégories, avec une recherche en français et en
 * anglais et les derniers utilisés. Les données (emojibase-data 18, MIT) sont servies par l'app,
 * `public/v3/emoji/<langue>/{data,messages}.json`, chargées à la première ouverture : aucun appel à
 * un CDN, la CSP ne change pas.
 */

/** Où le sélecteur lit ses données (`${EMOJI_DATA_URL}/fr/data.json`). */
export const EMOJI_DATA_URL = '/v3/emoji'

/** Les langues servies ; une autre retombe sur l'anglais. */
export function emojiLocale(locale: string): 'fr' | 'en' {
  return locale === 'fr' ? 'fr' : 'en'
}

/**
 * Le texte après l'insertion de `emoji` à la place de la sélection (ou au curseur), et où remettre
 * le curseur. Sans sélection connue (champ jamais touché) : à la fin.
 */
export function insertAtSelection(
  value: string,
  emoji: string,
  selection: { start: number | null; end: number | null } | null,
): { text: string; caret: number } {
  const start = clamp(selection?.start ?? value.length, value.length)
  const end = Math.max(start, clamp(selection?.end ?? start, value.length))
  const text = value.slice(0, start) + emoji + value.slice(end)
  return { text, caret: start + emoji.length }
}

function clamp(position: number, length: number): number {
  return Math.min(Math.max(0, position), length)
}

// ---------------------------------------------------------------------------------------------
// Les derniers utilisés : sur l'appareil (localStorage), jamais envoyés
// ---------------------------------------------------------------------------------------------

export const EMOJI_RECENT_KEY = 'op.v3.emojiRecent'
export const EMOJI_RECENT_MAX = 16

/** La liste après un emoji choisi : en tête, sans doublon, plafonnée. */
export function pushRecentEmoji(recent: readonly string[], emoji: string, max = EMOJI_RECENT_MAX): string[] {
  return [emoji, ...recent.filter((e) => e !== emoji)].slice(0, max)
}

/** Ce qui est gardé, relu sans confiance (une valeur abîmée = liste vide). */
export function parseRecentEmojis(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((e): e is string => typeof e === 'string' && e.length > 0 && e.length <= 32).slice(0, EMOJI_RECENT_MAX)
  } catch {
    return []
  }
}

export function readRecentEmojis(): string[] {
  try {
    return parseRecentEmojis(window.localStorage.getItem(EMOJI_RECENT_KEY))
  } catch {
    return []
  }
}

export function rememberEmoji(emoji: string): string[] {
  const next = pushRecentEmoji(readRecentEmojis(), emoji)
  try {
    window.localStorage.setItem(EMOJI_RECENT_KEY, JSON.stringify(next))
  } catch {
    // Stockage refusé (navigation privée) : la liste vit le temps de la page.
  }
  return next
}

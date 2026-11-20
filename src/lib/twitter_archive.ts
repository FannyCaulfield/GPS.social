/**
 * Contrôle, côté serveur, d'un fichier `follower.js` / `following.js` d'une archive X avant de
 * l'écrire pour le worker (`POST /api/upload/large-files`).
 *
 * Le worker copie chaque `accountId` dans un CSV passé à `COPY … FROM STDIN` : une valeur avec un
 * guillemet ou un saut de ligne y ajouterait des lignes au nom d'un autre membre. On n'écrit donc
 * que des fichiers dont CHAQUE élément a un `accountId` fait de chiffres et un `userLink` qui
 * pointe sur ce même compte. Le worker refait le même contrôle (openportability-worker,
 * src/import/twitterArchive.ts) : aucun des deux ne fait confiance à l'autre.
 *
 * L'archive n'est jamais exécutée : ce contrôle de structure remplace les filtres génériques
 * (XSS, SQL, motifs JS) qui lui étaient passés, lents sur un gros contenu et sans objet ici.
 */

export type TwitterArchiveType = 'follower' | 'following'

/** Un identifiant de compte X : des chiffres, au plus 20 (un entier 64 bits non signé). */
export const TWITTER_ACCOUNT_ID = /^\d{1,20}$/

/** Préfixe exact attendu par le worker ; les parties fusionnées dans le navigateur deviennent `part0`. */
export function twitterArchivePrefix(type: TwitterArchiveType): string {
  return `window.YTD.${type}.part0 = `
}

/** Les deux seuls noms envoyés par le navigateur (v3 et ancien front). */
export function twitterArchiveFileType(fileName: string): TwitterArchiveType | null {
  const name = fileName.toLowerCase()
  if (name === 'follower.js') return 'follower'
  if (name === 'following.js') return 'following'
  return null
}

function isCoherentUserLink(userLink: unknown, accountId: string): boolean {
  return (
    userLink === `https://twitter.com/intent/user?user_id=${accountId}` ||
    userLink === `https://x.com/intent/user?user_id=${accountId}`
  )
}

export type TwitterArchiveCheck = { ok: true; count: number } | { ok: false; reason: string }

export function checkTwitterArchive(content: string, type: TwitterArchiveType): TwitterArchiveCheck {
  const prefix = twitterArchivePrefix(type)
  if (!content.startsWith(prefix)) return { ok: false, reason: 'missing prefix' }

  let data: unknown
  try {
    data = JSON.parse(content.slice(prefix.length))
  } catch {
    return { ok: false, reason: 'invalid JSON' }
  }
  if (!Array.isArray(data)) return { ok: false, reason: 'not an array' }

  for (let index = 0; index < data.length; index += 1) {
    const entry = data[index]
    const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>)[type] : undefined
    if (!item || typeof item !== 'object') return { ok: false, reason: `entry ${index}: missing ${type}` }
    const { accountId, userLink } = item as { accountId?: unknown; userLink?: unknown }
    if (typeof accountId !== 'string' || !TWITTER_ACCOUNT_ID.test(accountId)) {
      return { ok: false, reason: `entry ${index}: invalid accountId` }
    }
    if (!isCoherentUserLink(userLink, accountId)) return { ok: false, reason: `entry ${index}: invalid userLink` }
  }
  return { ok: true, count: data.length }
}

/**
 * Le sous-ensemble du dictionnaire qu'une zone envoie au navigateur (charge, piste 12) : les chemins de
 * `zoneNamespaces.generated.json` (`v3Settings`, `landingUpload.error`…), recopiés tels quels ; `*` :
 * tout. Un chemin absent du dictionnaire est ignoré (le texte manquant se voit comme sans découpage).
 */
export type MessageTree = { [key: string]: string | MessageTree }

export const ALL_MESSAGES = '*'

export function pickMessages(messages: MessageTree, paths: readonly string[]): MessageTree {
  if (paths.includes(ALL_MESSAGES)) return messages
  const picked: MessageTree = {}
  for (const path of paths) {
    const keys = path.split('.')
    let source: string | MessageTree | undefined = messages
    for (const key of keys) source = typeof source === 'object' ? source[key] : undefined
    if (source === undefined) continue
    let target = picked
    for (const key of keys.slice(0, -1)) {
      const next = target[key]
      if (typeof next !== 'object') target[key] = {}
      target = target[key] as MessageTree
    }
    target[keys[keys.length - 1]] = source
  }
  return picked
}

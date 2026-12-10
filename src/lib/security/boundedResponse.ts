/**
 * Lire la réponse d'un serveur qu'on ne contrôle pas (l'instance tapée par un visiteur, celle d'un
 * membre) sans plafond, c'est laisser ce serveur remplir la mémoire du process : `fetch` décompresse
 * le gzip tout seul, quelques centaines de Ko reçus peuvent faire des centaines de Mo. Ici le corps
 * se lit morceau par morceau et la lecture s'arrête au plafond, compté APRÈS décompression.
 */

/** Plus qu'il n'en faut pour une réponse d'API Mastodon / Misskey / Pixelfed (nodeinfo, app, compte, statut, recherche). */
export const INSTANCE_RESPONSE_MAX_BYTES = 1_000_000

/** Un message d'erreur d'instance ne sert qu'au journal : quelques Ko suffisent. */
export const INSTANCE_ERROR_TEXT_MAX_BYTES = 2_000

export class ResponseTooLargeError extends Error {
  constructor(public readonly maxBytes: number) {
    super(`Response body exceeds ${maxBytes} bytes`)
    this.name = 'ResponseTooLargeError'
  }
}

/**
 * Lit au plus `maxBytes` octets. `truncate` : rend ce qui tient au lieu de lever (messages d'erreur).
 * Le reste du corps n'est jamais téléchargé : la lecture est annulée.
 */
async function readBytes(response: Response, maxBytes: number, truncate: boolean): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'))
  if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    throw new ResponseTooLargeError(maxBytes)
  }
  if (!response.body) return new Uint8Array(0)

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (total + value.byteLength > maxBytes) {
        if (!truncate) throw new ResponseTooLargeError(maxBytes)
        chunks.push(value.subarray(0, maxBytes - total))
        total = maxBytes
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }

  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/**
 * Un faux de test (`{ ok, json }`) n'a pas de `body` ; une réponse de `fetch` en a toujours un (un
 * flux, ou `null` pour un corps vide). Le faux est lu par ses propres méthodes.
 */
function isTestDouble(response: Response): boolean {
  return !('body' in response)
}

/** Comme `response.text()`, mais lève `ResponseTooLargeError` au-delà de `maxBytes`. */
export async function readResponseText(response: Response, maxBytes = INSTANCE_RESPONSE_MAX_BYTES): Promise<string> {
  if (isTestDouble(response)) return response.text()
  return new TextDecoder().decode(await readBytes(response, maxBytes, false))
}

/** Comme `response.json()` (lève sur un JSON invalide), mais lève `ResponseTooLargeError` au-delà de `maxBytes`. */
export async function readResponseJson<T = unknown>(response: Response, maxBytes = INSTANCE_RESPONSE_MAX_BYTES): Promise<T> {
  if (isTestDouble(response)) return (await response.json()) as T
  return JSON.parse(await readResponseText(response, maxBytes)) as T
}

/** Le début du corps, pour un message d'erreur : jamais plus de `maxBytes`, ne lève pas pour la taille. */
export async function readResponseTextPrefix(response: Response, maxBytes = INSTANCE_ERROR_TEXT_MAX_BYTES): Promise<string> {
  if (isTestDouble(response)) return (await response.text()).slice(0, maxBytes)
  return new TextDecoder().decode(await readBytes(response, maxBytes, true))
}

/** Les octets du corps (une image), et `ResponseTooLargeError` au-delà de `maxBytes`. */
export async function readResponseBytes(response: Response, maxBytes = INSTANCE_RESPONSE_MAX_BYTES): Promise<Uint8Array> {
  if (isTestDouble(response)) {
    const buffer = await (response as unknown as { arrayBuffer: () => Promise<ArrayBuffer> }).arrayBuffer()
    if (buffer.byteLength > maxBytes) throw new ResponseTooLargeError(maxBytes)
    return new Uint8Array(buffer)
  }
  return readBytes(response, maxBytes, false)
}

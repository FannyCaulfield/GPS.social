import { FEED_COMPOSE_IMAGE_MAX_BYTES } from '@/lib/v3/feedCompose'

/**
 * Une image jointe à un post (bouton + de Feeds, 04/11/2026), préparée DANS LE NAVIGATEUR avant
 * l'envoi : redessinée sur un canvas puis réencodée en JPEG, ce qui
 * - la ramène sous le plafond de Bluesky (1 000 000 octets) : côté plus long à 2 000 px au plus,
 *   qualité baissée par paliers, puis taille réduite si ça ne suffit pas ;
 * - retire ses métadonnées (EXIF : position GPS de la photo, appareil) ;
 * - remet une photo de téléphone dans le bon sens (`imageOrientation: 'from-image'`).
 * Le serveur ne garde rien : l'image passe par la route vers le réseau de la personne.
 */

/** Plus grand côté d'une image envoyée. */
export const COMPOSE_IMAGE_MAX_SIDE = 2000
/** Un fichier choisi au-delà n'est même pas lu (une photo de téléphone fait 3 à 12 Mo). */
export const COMPOSE_IMAGE_SOURCE_MAX_BYTES = 40 * 1024 * 1024
/** Marge sous le plafond de Bluesky. */
const TARGET_BYTES = FEED_COMPOSE_IMAGE_MAX_BYTES - 50_000
const QUALITIES = [0.86, 0.76, 0.66, 0.56, 0.46]

export type PreparedComposeImage = { blob: Blob; width: number; height: number }

/** Les dimensions qui tiennent dans `max` × `max`, proportions gardées, jamais agrandies. */
export function fitWithin(width: number, height: number, max = COMPOSE_IMAGE_MAX_SIDE): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 }
  const scale = Math.min(1, max / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export class ComposeImageError extends Error {
  constructor(public readonly reason: 'unreadable' | 'tooLarge') {
    super(reason)
    this.name = 'ComposeImageError'
  }
}

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new ComposeImageError('unreadable')
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
}

export async function prepareComposeImage(file: File): Promise<PreparedComposeImage> {
  if (file.size > COMPOSE_IMAGE_SOURCE_MAX_BYTES) throw new ComposeImageError('tooLarge')
  const bitmap = await decode(file)
  try {
    let side = COMPOSE_IMAGE_MAX_SIDE
    for (let round = 0; round < 4; round += 1) {
      const { width, height } = fitWithin(bitmap.width, bitmap.height, side)
      if (!width || !height) throw new ComposeImageError('unreadable')
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new ComposeImageError('unreadable')
      // Fond blanc : une image transparente (PNG) ne devient pas noire en JPEG.
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      context.drawImage(bitmap, 0, 0, width, height)
      for (const quality of QUALITIES) {
        const blob = await toJpeg(canvas, quality)
        if (blob && blob.size <= TARGET_BYTES) return { blob, width, height }
      }
      side = Math.round(side * 0.75)
    }
    throw new ComposeImageError('tooLarge')
  } finally {
    bitmap.close()
  }
}

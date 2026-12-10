/**
 * L'image d'aperçu de la landing (`og:image`, `twitter:image`, 10/12/2026 ; `docs/etat/ETAT_invitation.md`) :
 * ce que X, LinkedIn, Mastodon montrent sous un lien vers gps.social, l'invitation comprise. Une image FIXE,
 * la même pour tous (l'image personnalisée de l'invitation n'est jamais gardée) : la galaxie autour du
 * logo (hors de la carte), les textes `landing.ogImage.*`, recadrée en 1200 × 630.
 *
 * À relancer quand les textes ou le dessin changent, depuis la racine de l'app :
 *   npx tsx --tsconfig tsconfig.json src/scripts/og-landing-image.tsx
 * Écrit `public/v3/og/landing-fr.png` et `landing-en.png`.
 */
import { writeFile } from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import en from '../../messages/en.json'
import fr from '../../messages/fr.json'
import { renderInviteImage } from '@/lib/services/inviteImageService'
import { INVITE_IMAGE_HEIGHT } from '@/lib/v3/inviteImageLayout'

const OG_HEIGHT = 630
const GROUP_HUES = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10]

async function main() {
  for (const [lang, messages] of [['fr', fr], ['en', en]] as const) {
    const texts = messages.landing.ogImage
    const response = await renderInviteImage({
      layout: { kind: 'outside', groups: GROUP_HUES.length },
      texts: { kicker: texts.kicker, within: null, count: null, countLabel: '', noCount: texts.text, tagline: texts.tagline, me: '' },
      hue: null,
      groupHues: GROUP_HUES,
      photo: null,
      photoData: null,
    })
    const top = Math.round((INVITE_IMAGE_HEIGHT - OG_HEIGHT) / 2)
    const png = await sharp(Buffer.from(await response.arrayBuffer())).extract({ left: 0, top, width: 1200, height: OG_HEIGHT }).png({ compressionLevel: 9 }).toBuffer()
    const file = path.join(process.cwd(), `public/v3/og/landing-${lang}.png`)
    await writeFile(file, png)
    console.log(file, png.length)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})

import localFont from 'next/font/local'
import { Fragment_Mono } from 'next/font/google'

// Polices des design tokens (src/app/tokens.css : --font-display, --font-body).
// preload: false — elles ne sont téléchargées que là où un token de police est
// utilisé, l'ancien front ne paie rien. À repasser à true quand l'onboarding
// les utilisera sur son premier écran.

export const fragmentMono = Fragment_Mono({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-fragment-mono',
  display: 'swap',
  preload: false,
})

export const generalSans = localFont({
  src: '../../../public/fonts/GeneralSans_Complete/Fonts/WEB/fonts/GeneralSans-Variable.woff2',
  weight: '200 700',
  style: 'normal',
  variable: '--font-general-sans',
  display: 'swap',
  preload: false,
})

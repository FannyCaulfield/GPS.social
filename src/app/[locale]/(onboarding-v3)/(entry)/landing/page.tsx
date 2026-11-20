import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { LandingScreen } from './LandingScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landing');
  return { title: t('metaTitle') };
}

// Écran 1 — Landing. Figma kJkLML7HU3it5iJ2aT2yQP : 1:3400 (dark), 1:6911 (light).
export default function LandingPage() {
  return <LandingScreen />;
}

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { NetworkScreen } from './NetworkScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('networkSelect');
  return { title: t('metaTitle') };
}

// Écran 2 — choix du réseau. Figma kJkLML7HU3it5iJ2aT2yQP : 1:3720 (dark), 1:3866 / 1:10100 (sheet).
// Hors de `(entry)` : l'écran est aussi la cible de « Ajouter un autre réseau », session ouverte.
export default function NetworkPage() {
  return <NetworkScreen />;
}

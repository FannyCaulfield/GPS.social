import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { HistoryScreen } from './HistoryScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.historyPage');
  return { title: t('metaTitle') };
}

// Réglages › Votre historique (H1, 12/11 et 13/11 ; non dessiné). Garde de session dans le layout.
export default function SettingsHistoryPage() {
  return <HistoryScreen />;
}

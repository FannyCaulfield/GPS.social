import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { NewslettersScreen } from './NewslettersScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.newslettersPage');
  return { title: t('metaTitle') };
}

// Réglages › Newsletters (sous-page à part depuis le 22/09 ; cartes de Settings_Suivi 36:9607). Garde de session dans le layout.
export default function SettingsNewslettersPage() {
  return <NewslettersScreen />;
}

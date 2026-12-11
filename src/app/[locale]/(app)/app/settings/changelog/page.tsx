import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ChangelogScreen } from './ChangelogScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.changelogPage');
  return { title: t('metaTitle') };
}

/** Réglages › Historique des versions : `ChangelogScreen`. */
export default function SettingsChangelogPage() {
  return <ChangelogScreen />;
}

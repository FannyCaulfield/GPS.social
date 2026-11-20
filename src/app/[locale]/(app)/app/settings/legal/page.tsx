import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { LegalScreen } from './LegalScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.legalPage');
  return { title: t('metaTitle') };
}

/** Réglages › Mentions légales : `LegalScreen`. */
export default function SettingsLegalPage() {
  return <LegalScreen />;
}

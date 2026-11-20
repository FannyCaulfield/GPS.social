import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ConsentScreen } from './ConsentScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.consentPage');
  return { title: t('metaTitle') };
}

// Réglages › Consentement CNRS (Figma Settings_Consent 36:9589 / 36:12821). Garde de session dans le layout.
export default function SettingsConsentPage() {
  return <ConsentScreen />;
}

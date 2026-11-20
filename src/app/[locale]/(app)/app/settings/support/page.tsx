import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { auth } from '@/app/auth';
import { SupportScreen } from './SupportScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.supportPage');
  return { title: t('metaTitle') };
}

/**
 * Réglages › Accompagnement personnalisé (Figma Settings_Suivi 36:9607 / 36:12836). Garde de
 * session dans le layout. Les DM ne s'activent qu'avec un compte du réseau lié (comme l'ancienne
 * page) : on le lit ici, dans la session.
 */
export default async function SettingsSupportPage() {
  const accounts = (await auth())?.user?.social_accounts ?? [];
  return (
    <SupportScreen
      hasBluesky={accounts.some((account) => account.provider === 'bluesky')}
      hasMastodon={accounts.some((account) => account.provider === 'mastodon')}
    />
  );
}

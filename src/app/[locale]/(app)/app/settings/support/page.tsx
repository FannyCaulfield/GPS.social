import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { blueskyBotAccount, mastodonBotAccount } from '@/lib/v3/botAccounts';
import { SupportScreen } from './SupportScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.supportPage');
  return { title: t('metaTitle') };
}

/**
 * Réglages › Accompagnement personnalisé (Figma Settings_Suivi 36:9607 / 36:12836). Garde de
 * session dans le layout. Les DM ne s'activent qu'avec un compte du réseau lié (comme l'ancienne
 * page) : on le lit ici, dans la session. Les comptes du bot à suivre sont lus ici aussi (variables
 * du serveur, `src/lib/v3/botAccounts.ts`).
 */
export default async function SettingsSupportPage() {
  const accounts = (await getSession())?.user?.social_accounts ?? [];
  return (
    <SupportScreen
      hasBluesky={accounts.some((account) => account.provider === 'bluesky')}
      hasMastodon={accounts.some((account) => account.provider === 'mastodon')}
      blueskyBot={blueskyBotAccount()}
      mastodonBot={mastodonBotAccount()}
    />
  );
}

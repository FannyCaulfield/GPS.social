import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { feedAccounts } from '../../feed/feedAccounts';
import { BookmarksScreen } from './BookmarksScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.bookmarksPage');
  return { title: t('metaTitle') };
}

/**
 * Réglages › Mes signets (26/11/2026 ; esquisse « À voir avec David », page Feeds, cas 15 ; état :
 * docs/etat/ETAT_signets.md). Garde de session dans le layout. Côté serveur, comme le feed : les
 * réseaux liés et de quoi se reconnecter en un clic (le handle Bluesky, l'instance Mastodon), pour
 * envoyer au réseau les signets restés chez gps.social.
 */
export default async function SettingsBookmarksPage() {
  const { linked, reconnect } = await feedAccounts();
  return <BookmarksScreen linked={linked} reconnect={reconnect} />;
}

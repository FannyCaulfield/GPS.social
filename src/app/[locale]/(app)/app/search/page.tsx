import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { accountCardTargets } from '@/lib/onboarding/accountCardTargets';
import { SearchScreen } from './SearchScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3App.search');
  return { title: t('metaTitle') };
}

/**
 * /app/search — la recherche de l'app v3, ouverte par la loupe de l'en-tête (voir SearchScreen ;
 * Figma dark 93:11330 / 93:11354, light 93:14927 / 93:14951). Pas un onglet : l'onglet Communautés
 * de la NavTab y reste allumé. Garde de session dans le layout de l'app. L'en-tête est rendu par
 * l'écran : sa loupe remet le curseur dans le champ.
 *
 * Côté serveur, depuis la session : les réseaux liés (sur lesquels on peut suivre un résultat) et
 * de quoi reconnecter un compte en un clic, comme les pages Feeds et Relations.
 */
export default async function AppSearchPage() {
  const user = (await getSession())?.user;
  const { linked, reconnect } = await accountCardTargets(user?.social_accounts ?? []);
  return <SearchScreen linked={linked} reconnect={reconnect} />;
}

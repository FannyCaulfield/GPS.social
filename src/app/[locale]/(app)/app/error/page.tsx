import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AppHeader } from '@/components/v3/AppHeader';
import { parseAppConnectionError } from '@/lib/v3/appConnectionError';
import { AppConnectionErrorScreen } from './AppConnectionErrorScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3App.connectionError');
  return { title: t('metaTitle') };
}

/**
 * /app/error — l'échec d'une connexion partie de l'app (05/11) : lier un compte depuis les
 * Réglages, « Connecter … » / « Reconnecter … » de Relations, Feeds, la recherche, la carte. L'écran
 * d'erreur de l'onboarding y renvoie (ConnectionErrorGate) ; paramètres validés par
 * parseAppConnectionError (`from`, `error`, `network`). Garde de session dans le layout de l'app.
 */
export default async function AppErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const failure = parseAppConnectionError(await searchParams);
  return (
    <>
      <AppHeader />
      <AppConnectionErrorScreen {...failure} />
    </>
  );
}

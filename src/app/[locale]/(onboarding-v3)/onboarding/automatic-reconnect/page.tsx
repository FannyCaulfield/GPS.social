import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { getLinkedProviders } from '@/lib/onboarding/networks';
import { V3_LANDING_PATH } from '@/lib/v3/routes';
import { AutoReconnectScreen } from './AutoReconnectScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3AutoReconnect');
  return { title: t('metaTitle') };
}

/**
 * « Reconnexion automatique ? » — étape 8 du nominal, fin du 1er objectif et SORTIE de
 * l'onboarding v3. Figma kJkLML7HU3it5iJ2aT2yQP : 30:4159 (dark), 30:4359 (light).
 * Cible de « Continuez » sur l'écran Résultat. Hors de `(entry)` : on y arrive session ouverte.
 *
 * Côté serveur : la garde de session et « un compte Bluesky ou Mastodon est lié ». Le reste (réglage déjà posé,
 * contacts retrouvés, choix) est côté client, dans AutoReconnectScreen.
 */
export default async function AutoReconnectPage() {
  const locale = await getLocale();
  const session = await getSession();
  if (!session?.user) redirect(`/${locale}${V3_LANDING_PATH}`);

  // Sans compte Bluesky ni Mastodon (Fediverse compris, stocké en `mastodon`), on ne peut suivre
  // personne : l'écran sort aussitôt.
  const linked = getLinkedProviders(session.user);
  return <AutoReconnectScreen canFollow={linked.has('bluesky') || linked.has('mastodon')} />;
}

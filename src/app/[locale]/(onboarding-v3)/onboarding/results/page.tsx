import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { getLinkedProviders, getUnlinkedNetworks } from '@/lib/onboarding/networks';
import { getResultNetworkNames } from '@/lib/onboarding/resultNetworkNames';
import { V3_LANDING_PATH } from '@/lib/v3/routes';
import { ResultsScreen } from './ResultsScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('onboardingResults');
  return { title: t('metaTitle') };
}

/**
 * Écran Résultat — étape 7 du nominal. Figma kJkLML7HU3it5iJ2aT2yQP : 1:3868 (dark), 1:7446
 * (light), dessiné pour UNE archive X, généralisé à N sources avec le même layout.
 *
 * Atteint depuis la page d'import (ImportProgressScreen) quand tous les imports suivis sont finis.
 * HORS de `(entry)`, comme tout /onboarding/… : on y arrive session ouverte, la garde d'entrée
 * renverrait ailleurs.
 *
 * Côté serveur : la garde de session et ce qui se lit dans la session (noms des réseaux, avatar,
 * réseaux encore à lier). Les résultats eux-mêmes sont lus par ResultsScreen sur
 * GET /api/onboarding/results à chaque affichage : un rechargement relit la route, aucun état client
 * n'est gardé. Aucune source → retour au choix du réseau (côté client, après la réponse).
 */
export default async function ResultsPage() {
  const locale = await getLocale();
  const session = await getSession();
  if (!session?.user) redirect(`/${locale}${V3_LANDING_PATH}`);

  const t = await getTranslations('landingUpload.networks');
  const tAdd = await getTranslations('landingUpload.addNetwork');

  const unlinked = getUnlinkedNetworks(session.user).map((candidate) => t(candidate.id));
  const addNetworkDescription =
    unlinked.length > 0
      ? tAdd('description', { networks: new Intl.ListFormat(locale, { type: 'disjunction' }).format(unlinked) })
      : null;

  const networkNames = await getResultNetworkNames(session.user.social_accounts);

  const user = session.user;
  const image = user.twitter_image || user.bluesky_image || user.mastodon_image || user.image || null;

  return (
    <ResultsScreen
      networkNames={networkNames}
      accountName={user.name ?? user.twitter_username ?? user.bluesky_username ?? user.mastodon_username ?? ''}
      accountImage={image}
      addNetworkDescription={addNetworkDescription}
      // Plus de 3 réseaux liés : « Continuez » passe avant « Ajouter un autre réseau » (22/09).
      // Comptés par provider : Bluesky et Eurosky, Mastodon et Fediverse en font un chacun.
      continueFirst={getLinkedProviders(user).size > 3}
    />
  );
}

import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { isApiErrorCode } from '@/lib/client-errors';
import { ONBOARDING_NETWORK_PARAM } from '@/lib/onboarding/callback';
import { ONBOARDING_NETWORKS, getUnlinkedNetworks } from '@/lib/onboarding/networks';
import { V3_APP_PATH, V3_LANDING_PATH } from '@/lib/v3/routes';
import { linkedBeforeConnection, v3EntryTarget } from '@/lib/v3/entry';
import { pgSocialAccountRepository } from '@/lib/repositories/auth/pg-social-account-repository';
import type { SyncStatusProvider } from '@/hooks/useNetworkSyncProgress';
import { pgFediverseInstanceRepository } from '@/lib/repositories/instances/pg-fediverse-instance-repository';
import { resolveSyncNetworkIds } from '@/lib/onboarding/syncNetworkIds';
import { ImportProgressScreen } from './ImportProgressScreen';
import { ConnectionErrorGate } from './ConnectionErrorScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('landingUpload');
  return { title: t('metaTitle') };
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Page de retour d'une connexion lancée depuis l'onboarding v3 (ONBOARDING_CALLBACK_PATH) —
 * étape 5 du nominal, « Aboutissement ». Figma kJkLML7HU3it5iJ2aT2yQP : 1:3574 (dark), 1:7107 (light).
 * HORS de `(entry)`, comme tout /onboarding/… : on arrive ici session ouverte, et la garde
 * de `(entry)` renverrait vers l'écran d'attente ou vers l'app.
 *
 * Aiguillage, côté serveur (rien ne s'affiche avant la décision) :
 * - `?error=ERR_…` (posé par /auth/error ou /auth/signin, voir pendingConnection.ts) → écran
 *   d'erreur, AVANT le test de session : un refus pendant une inscription n'en ouvre aucune ; une
 *   connexion partie de l'app (marqueur appReturn) part sur `/app/error` (ConnectionErrorGate, 05/11) ;
 * - pas de session → Landing ;
 * - sinon → ImportProgressScreen, une page pour tous les réseaux (décidé le 21/09) : une barre par
 *   import suivi (syncs ET archive) ; après X ou LinkedIn, la sheet propose l'archive ; sans aucun
 *   import à suivre, l'écran « compte connecté » de la maquette.
 * Jamais de redirection vers /waiting (décidé le 21/09) : la page reste celle où l'on continue de
 * lier ses comptes. Sauf pour un membre qui revient (03/11 ; v3EntryTarget avec la
 * connexion) : has_onboarded, et le compte de cette connexion était déjà lié avant elle → l'écran
 * l'envoie sur /app, s'il vient vraiment de se connecter (marqueur de pendingConnection : pas sur un
 * rechargement en plein onboarding).
 * Le réseau vient de `?network=` (onboardingCallbackUrl) ; absent ou inconnu, l'écran est générique.
 * Aucune action n'est lancée par la page elle-même : un rafraîchissement ne relance ni OAuth ni envoi.
 */
export default async function LandingUploadPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const network = ONBOARDING_NETWORKS.find((candidate) => candidate.id === first(params[ONBOARDING_NETWORK_PARAM]));
  const rawError = first(params.error);

  if (rawError !== undefined) {
    return <ConnectionErrorGate code={isApiErrorCode(rawError) ? rawError : 'ERR_SRV_INTERNAL'} networkId={network?.id ?? null} />;
  }

  const locale = await getLocale();
  const session = await getSession();
  if (!session?.user) redirect(`/${locale}${V3_LANDING_PATH}`);

  const t = await getTranslations('landingUpload.networks');
  const tAdd = await getTranslations('landingUpload.addNetwork');

  // « Ajouter un autre réseau » nomme les réseaux pas encore liés (décidé le 21/09), d'après la
  // session — relue en base à chaque requête, elle compte déjà le compte qui vient d'être lié.
  // Plus rien à lier : pas de carte.
  const unlinked = getUnlinkedNetworks(session.user).map((candidate) => t(candidate.id));
  const addNetworkDescription =
    unlinked.length > 0
      ? tAdd('description', { networks: new Intl.ListFormat(locale, { type: 'disjunction' }).format(unlinked) })
      : null;

  // Nom de chaque ligne de sync (« Import des contacts Fediverse », pas « Mastodon ») : le provider
  // `mastodon` porte aussi Fediverse, `bluesky` aussi Eurosky — voir resolveSyncNetworkIds.
  const syncNetworkIds = await resolveSyncNetworkIds(
    session.user.social_accounts,
    network ? { id: network.id, provider: network.provider } : null,
    async (host) => (await pgFediverseInstanceRepository.getInstance(host))?.instance_type ?? null,
  );
  const syncNetworkNames = Object.fromEntries(
    Object.entries(syncNetworkIds).map(([provider, id]) => [provider, t(id)]),
  ) as Partial<Record<'bluesky' | 'mastodon' | 'youtube', string>>;

  const account = network
    ? session.user.social_accounts?.find((candidate) => candidate.provider === network.provider)
    : undefined;

  // Membre qui revient : le compte de ce réseau existait-il avant cette connexion ? La session ne
  // porte pas la date de liaison ; une lecture, seulement pour un membre (has_onboarded).
  let memberReturn = false;
  if (network && session.user.has_onboarded) {
    const linked = (await pgSocialAccountRepository.getSocialAccountsByUserId(session.user.id).catch(() => []))
      .find((candidate) => candidate.provider === network.provider);
    memberReturn = v3EntryTarget(session.user, { linkedBefore: linkedBeforeConnection(linked?.created_at) }) === V3_APP_PATH;
  }

  return (
    <ImportProgressScreen
      networkId={network?.id ?? null}
      outcome={network?.outcome ?? null}
      // outcome `sync` : mastodon, fediverse, bluesky (et Eurosky), youtube — les providers de la route de statut.
      syncProvider={network?.outcome === 'sync' ? (network.provider as SyncStatusProvider) : null}
      network={network ? t(network.id) : null}
      accountName={account?.username ?? session.user.name ?? null}
      addNetworkDescription={addNetworkDescription}
      syncNetworkNames={syncNetworkNames}
      memberReturn={memberReturn}
    />
  );
}

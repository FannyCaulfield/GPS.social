'use client';

import { Archive, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { AccountAvatar } from '@/components/v3/AccountAvatar';
import { BackToAppLink } from '@/components/v3/BackToAppLink';
import { ActionCard } from '@/components/v3/ActionCard';
import { TextLink } from '@/components/v3/ui/TextLink';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { Link } from '@/i18n/navigation';
import { ONBOARDING_NETWORK_PARAM } from '@/lib/onboarding/callback';
import type { OnboardingNetwork, OnboardingNetworkId } from '@/lib/onboarding/networks';
import { clearPendingConnection } from '@/lib/onboarding/pendingConnection';
import { trackUmami, type OnboardingActionsScreen, type UmamiEvent } from '@/lib/v3/umami';
import { V3_NETWORK_PATH, V3_UPLOAD_ARCHIVE_PATH } from '@/lib/v3/routes';
import { OnboardingShell, fluid } from '../../OnboardingShell';

/** « Ajouter un autre réseau », avec les réseaux pas encore liés en description. */
export function AddNetworkCard({
  description,
  event = 'onboarding_connected_add_network_click',
}: {
  description: string;
  /** Événement du clic : celui de l'écran qui porte la carte. */
  event?: UmamiEvent;
}) {
  const t = useTranslations('landingUpload.addNetwork');
  return (
    <ActionCard
      as={Link}
      href={V3_NETWORK_PATH}
      icon={<Plus />}
      title={t('title')}
      description={description}
      onClick={() => trackUmami(event)}
    />
  );
}

/**
 * Les cartes de l'écran « compte connecté » : importer l'archive, ajouter un réseau. Aussi dans la
 * sheet d'ImportProgressScreen, pendant les imports : l'archive du réseau qui vient d'être connecté
 * (X, LinkedIn), ou celle qui reste à importer après une connexion Bluesky, Mastodon, YouTube.
 */
export function ConnectedActions({
  networkId,
  ownArchiveNetwork,
  showImport,
  addNetworkDescription,
  continueHref = null,
  screen = 'connected',
}: {
  networkId: OnboardingNetworkId | null;
  /** Nom du réseau à archive qui vient d'être connecté (« X »), sinon null : titre générique. */
  ownArchiveNetwork: string | null;
  showImport: boolean;
  /** « Connectez LinkedIn, YouTube ou X » — null : tout est lié, pas de carte. */
  addNetworkDescription: string | null;
  /** « Continuer » vers l'écran Résultat (page d'import, 30/09) ; null : pas de lien. */
  continueHref?: string | null;
  /** L'écran qui porte les cartes, dans le nom des événements Umami (02/11). */
  screen?: OnboardingActionsScreen;
}) {
  const t = useTranslations('landingUpload');
  return (
    <div className="flex w-full flex-col gap-4">
      {showImport ? (
        <ActionCard
          as={Link}
          // `?network=` ne sert qu'au lien de retour d'/onboarding/upload-archive vers la page d'import.
          href={networkId ? `${V3_UPLOAD_ARCHIVE_PATH}?${ONBOARDING_NETWORK_PARAM}=${networkId}` : V3_UPLOAD_ARCHIVE_PATH}
          icon={<Archive />}
          title={ownArchiveNetwork ? t('import.title', { network: ownArchiveNetwork }) : t('import.titleGeneric')}
          description={t('import.description')}
          onClick={() => trackUmami(`onboarding_${screen}_import_click`)}
        />
      ) : null}
      {addNetworkDescription ? <AddNetworkCard description={addNetworkDescription} event={`onboarding_${screen}_add_network_click`} /> : null}
      {/* « Continuer » : même style que le lien de retour (TextLink), en dessous des cartes. */}
      {continueHref ? (
        <TextLink as={Link} href={continueHref} onClick={() => trackUmami(`onboarding_${screen}_continue_click`)} className="self-center">
          {t('continue')}
        </TextLink>
      ) : null}
      {/* Arrivé depuis l'app (Réglages, Relations) : le chemin du retour. */}
      <BackToAppLink className="self-center" />
    </div>
  );
}

// Même placement du header que l'écran 2 : 52px du haut sur la maquette, 8px sur un petit écran.
const HEADER_OFFSET = fluid(8, 52);

/**
 * « Votre compte {réseau} est connecté ✓ » — retour de connexion d'un réseau `archive` (X,
 * LinkedIn) quand AUCUN import n'est à suivre. Figma kJkLML7HU3it5iJ2aT2yQP : 1:3574 (dark),
 * 1:7107 (light). Rendu par ImportProgressScreen, qui passe aux barres dès qu'un import tourne.
 *
 * Cartes : importer l'archive de CE réseau (sauf `showImport` false), ajouter un réseau. Réseau
 * inconnu (`?network=` absent) : mêmes cartes, textes génériques.
 *
 * Écarts assumés avec la maquette :
 * - avatar : pas de photo (la session n'en a pas pour LinkedIn — décidé le 21/09 : sans
 *   importance pour l'instant). Initiale du compte, badge « connecté » de la maquette ;
 * - le ✕ rouge sur l'avatar (déliaison) n'est pas implémenté : voir CLAUDE.md du dossier de travail ;
 * - le lien « Tutoriel pour récupérer l'archive » est absent : aucune page de tutoriel n'existe
 *   (décidé le 21/09 : sans importance pour l'instant).
 */
export function ConnectedScreen({
  networkId,
  outcome,
  accountName,
  showImport = true,
  addNetworkDescription,
}: {
  networkId: OnboardingNetworkId | null;
  outcome: OnboardingNetwork['outcome'] | null;
  accountName: string | null;
  /** false : une archive de ce réseau est déjà importée (l'API refuserait la suivante). */
  showImport?: boolean;
  addNetworkDescription: string | null;
}) {
  const t = useTranslations('landingUpload');
  const network = networkId ? t(`networks.${networkId}`) : null;

  // La connexion est revenue : le marqueur de pendingConnection n'a plus d'objet.
  useEffect(() => clearPendingConnection(), []);

  const displayName = accountName ?? network ?? '';
  // Import de l'archive de CE réseau (X, LinkedIn) ; sinon, import générique : le format décidera.
  const ownArchiveNetwork = outcome === 'archive' ? network : null;

  return (
    <OnboardingShell
        decorKind="text"
      sheetLabel={t('sheetLabel')}
      decor={
        <div style={{ paddingTop: HEADER_OFFSET }}>
          <OnboardingHeader title={network ? t('title', { network }) : t('titleGeneric')} />
        </div>
      }
    >
      <div className="flex flex-col items-center gap-8 py-6">
        <div className="flex flex-col items-center gap-3">
          <AccountAvatar name={displayName} />
          <p className="font-display text-body leading-flat text-title">
            {network ? <span className="sr-only">{t('accountLabel', { network })} </span> : null}
            {displayName}
          </p>
        </div>

        <ConnectedActions
          networkId={networkId}
          ownArchiveNetwork={ownArchiveNetwork}
          showImport={showImport}
          addNetworkDescription={addNetworkDescription}
        />
      </div>
    </OnboardingShell>
  );
}

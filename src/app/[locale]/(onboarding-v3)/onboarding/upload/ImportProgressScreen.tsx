'use client';

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { SyncProgressLine } from '@/components/v3/SyncProgressLine';
import { useArchiveImportProgress, type ArchiveImportNetwork } from '@/hooks/useArchiveImportProgress';
import {
  toJobsProvider,
  useNetworkSyncProgresses,
  type NetworkSyncProgress,
  type SyncJobsProvider,
  type SyncStatusProvider,
} from '@/hooks/useNetworkSyncProgress';
import { hasBarStart } from '@/hooks/useSyncBar';
import { useRouter } from '@/i18n/navigation';
import type { OnboardingNetwork, OnboardingNetworkId } from '@/lib/onboarding/networks';
import { clearPendingConnection, readPendingConnection } from '@/lib/onboarding/pendingConnection';
import { useAppReturn } from '@/hooks/useAppReturn';
import { appReturnPath, clearAppReturn } from '@/lib/v3/appReturn';
import { markSyncWatch } from '@/lib/v3/appSyncSheet';
import { V3_RESULTS_PATH } from '@/lib/v3/routes';
import { callbackExit } from '@/lib/v3/entry';
import { trackUmami } from '@/lib/v3/umami';
import { OnboardingShell, fluid } from '../../OnboardingShell';
import { ConnectedActions, ConnectedScreen } from './ConnectedScreen';

// Même placement du header que les autres écrans : 52px du haut sur la maquette, 8px sur un petit écran.
const HEADER_OFFSET = fluid(8, 52);
/** Réseaux dont l'archive s'importe depuis /onboarding/upload-archive. */
const ARCHIVE_NETWORKS: readonly ArchiveImportNetwork[] = ['twitter', 'linkedin'];

type Line = { key: string; label: string; progress: NetworkSyncProgress; createdAt: string | null };

function jobKeyOf(progress: NetworkSyncProgress): string | null {
  return progress.state === 'running' || progress.state === 'done' || progress.state === 'error' ? (progress.jobKey ?? null) : null;
}

/** Une ligne s'affiche si son import tourne, ou si sa barre a déjà démarré dans cet onglet. */
function isFollowed(progress: NetworkSyncProgress): boolean {
  const jobKey = jobKeyOf(progress);
  return progress.state === 'running' || (jobKey !== null && hasBarStart(jobKey));
}

/**
 * La page de retour de connexion (/onboarding/upload), une seule pour tous les réseaux (décidé le
 * 21/09). En haut, une ligne « Import des contacts {réseau} : n/total » et sa barre PAR IMPORT
 * suivi : syncs API (Mastodon, Bluesky, YouTube) ET archives (la dernière de X ET la dernière de
 * LinkedIn, chacune sa ligne). Figma « Attente-reseau »
 * 1:6481 (dark) / 1:7284 (light), une ligne seulement dans la maquette.
 *
 * Lignes affichées : le réseau `sync` qui vient d'être connecté (`starting` tant que son job n'est
 * pas visible), les imports qui tournent, ceux déjà suivis dans cet onglet (barre démarrée) — pas
 * un vieux sync ni une vieille archive. Du plus ancien au plus récent.
 *
 * Sheet :
 * - X ou LinkedIn vient d'être connecté et son archive n'est pas encore importée → « Votre compte X
 *   est connecté ✓ », « Importer mon archive X », « Ajouter un autre réseau » ;
 * - sinon → le texte d'attente de la maquette, « Importer une archive » tant qu'une archive X ou
 *   LinkedIn reste à importer (décidé le 22/09 : sans cela, qui ne se connecte qu'avec Bluesky ne
 *   voyait jamais l'offre), et « Ajouter un autre réseau ».
 * Aucune ligne à suivre et X/LinkedIn (ou réseau inconnu) → l'écran « compte connecté » de la
 * maquette 1:3574 / 1:7107 (ConnectedScreen), sans barres.
 *
 * Titre « importés » quand toutes les lignes sont pleines (ou en erreur) ; 30 s plus tard, l'écran
 * Résultat (/onboarding/results), sauf si l'archive du réseau connecté est encore proposée (décidé le 22/09).
 * Non dessinés : plusieurs lignes, l'offre d'archive
 * dans la sheet, la fin, l'erreur, le démarrage.
 */
export function ImportProgressScreen({
  networkId,
  outcome,
  syncProvider,
  network,
  accountName,
  addNetworkDescription,
  syncNetworkNames,
  memberReturn = false,
}: {
  networkId: OnboardingNetworkId | null;
  outcome: OnboardingNetwork['outcome'] | null;
  /** Provider de la route de statut si le réseau connecté est `sync`, sinon null. */
  syncProvider: SyncStatusProvider | null;
  /** Nom affiché du réseau connecté (« Mastodon », « Eurosky », « X »), null s'il est inconnu. */
  network: string | null;
  accountName: string | null;
  /** « Connectez LinkedIn, YouTube ou X » (réseaux pas encore liés) — null : tout est lié, pas de carte. */
  addNetworkDescription: string | null;
  /**
   * Nom de chaque ligne de sync, par provider (« Fediverse » pour un compte `mastodon` Pixelfed,
   * « Eurosky » pour un `bluesky` en .eurosky.social) — calculé côté serveur, resolveSyncNetworkIds.
   */
  syncNetworkNames: Partial<Record<SyncJobsProvider, string>>;
  /**
   * Membre qui revient (v3EntryTarget avec la connexion, côté serveur) : has_onboarded, et le compte
   * de cette connexion était déjà lié avant elle. L'écran l'envoie sur /app s'il vient vraiment de
   * se connecter (03/11).
   */
  memberReturn?: boolean;
}) {
  const t = useTranslations('landingUpload.syncWaiting');
  const tLanding = useTranslations('landingUpload');
  const tNetworks = useTranslations('landingUpload.networks');
  const { entries, loaded, routeError } = useNetworkSyncProgresses(syncProvider);
  const { archives, loaded: archivesLoaded } = useArchiveImportProgress();
  const current = syncProvider ? toJobsProvider(syncProvider) : null;

  // La connexion est revenue : le marqueur de pendingConnection n'a plus d'objet. Lu d'abord : son
  // départ distingue le job de cette connexion d'un vieux job du même réseau, et sa présence dit
  // qu'une connexion vient de revenir (un rechargement de la page ne l'a plus).
  // `undefined` tant qu'il n'est pas lu ; `startedAt` null : pas de connexion qui revient.
  const [connection, setConnection] = useState<{ startedAt: number | null } | undefined>(undefined);
  useEffect(() => {
    setConnection({ startedAt: readPendingConnection()?.startedAt ?? null });
    clearPendingConnection();
  }, []);

  // Où partir sans rester ici (03/11) — `undefined` tant que les marqueurs ne sont pas lus :
  // - détour depuis l'app pour un réseau récupéré par API : on revient aussitôt dans l'app — sur la
  //   carte depuis les Réglages, sur leur page depuis Relations, les Feeds, la recherche ou la carte ;
  //   une archive (X, LinkedIn) garde ce chemin-ci, son dépôt est un écran de l'onboarding ;
  // - membre qui revient par la connexion : droit sur /app, sans `?from=onboarding` (pas d'overlay).
  // La sheet de l'app suit la récupération (AppSyncWatcher, marqueur posé ici).
  const router = useRouter();
  const returnTarget = useAppReturn();
  const leaveTo = callbackExit({
    returnTarget,
    justConnected: connection === undefined ? undefined : connection.startedAt !== null,
    sync: syncProvider !== null && networkId !== null,
    memberReturn,
  });
  const skipToApp = !!leaveTo;
  useEffect(() => {
    if (!leaveTo || !connection) return;
    if (syncProvider && networkId) {
      markSyncWatch({
        provider: toJobsProvider(syncProvider),
        network: networkId,
        // Sans marqueur de départ (stockage bloqué, connexion de plus de 15 min) : la borne du marqueur.
        since: connection.startedAt ?? Date.now() - 15 * 60 * 1000,
      });
    }
    if (returnTarget) clearAppReturn();
    else if (networkId) trackUmami('onboarding_skipped_member', { network: networkId });
    router.replace(leaveTo);
  }, [leaveTo, connection, returnTarget, syncProvider, networkId, router]);

  const lines: Line[] = [];
  for (const entry of entries) {
    if (entry.provider !== current && !isFollowed(entry.progress)) continue;
    lines.push({
      key: `sync:${entry.provider}`,
      // Le nom du réseau, pas celui du provider : Fediverse et Eurosky gardent le leur.
      label: syncNetworkNames[entry.provider] ?? tNetworks(entry.provider),
      progress: routeError ? { state: 'error', code: routeError } : entry.progress,
      createdAt: entry.createdAt,
    });
  }
  // Une ligne par archive suivie : la dernière de X et la dernière de LinkedIn, chacune la sienne.
  for (const archive of archives) {
    if (!isFollowed(archive.progress)) continue;
    lines.push({ key: `archive:${archive.network}`, label: tNetworks(archive.network), progress: archive.progress, createdAt: archive.createdAt });
  }
  lines.sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
  if (current && !lines.some((line) => line.key === `sync:${current}`)) {
    lines.push({
      key: `sync:${current}`,
      label: syncNetworkNames[current] ?? network ?? tNetworks(current),
      progress: routeError ? { state: 'error', code: routeError } : loaded ? { state: 'starting' } : { state: 'loading' },
      createdAt: null,
    });
  }

  // Archive du réseau qui vient d'être connecté : à proposer tant qu'elle n'est ni importée ni en
  // cours (un échec la repropose). L'API refuserait une seconde archive X déjà importée.
  const ownArchive = archives.find((candidate) => candidate.network === networkId) ?? null;
  const offerArchive = outcome === 'archive' && (!ownArchive || ownArchive.progress.state === 'error');

  // Archives encore à importer, quel que soit le réseau connecté : ni importée ni en cours (un
  // échec la repropose). Rien avant la réponse de la route : la carte n'apparaît pas pour
  // disparaître. Cette offre-là ne retient pas le passage au Résultat, contrairement à la précédente.
  const importableArchives = archivesLoaded
    ? ARCHIVE_NETWORKS.filter((candidate) => {
        const archive = archives.find((item) => item.network === candidate);
        return !archive || archive.progress.state === 'error';
      })
    : [];

  // Lignes pleines (ou en erreur) : le titre annonce la fin quand toutes le sont.
  const [settled, setSettled] = useState<Record<string, boolean>>({});
  const onSettled = useCallback(
    (key: string) => (value: boolean) =>
      setSettled((previous) => (previous[key] === value ? previous : { ...previous, [key]: value })),
    [],
  );

  // Tous les imports suivis sont finis (barres pleines ou en erreur) : l'écran Résultat, TOUT DE
  // SUITE (30/09 ; avant : 30 s pour laisser le temps de lier un autre réseau, décidé le 22/09 —
  // « Continuer » et « Ajouter un autre réseau » restent là pendant les imports). Jamais tant que
  // l'archive du réseau qui vient d'être connecté est proposée : elle est à importer d'abord.
  // Aucune ligne : rien à attendre, on reste sur « compte connecté ». Une archive en cours garde sa ligne pas pleine. La route de
  // statut en échec met les lignes en erreur sans rien dire des jobs : on ne part pas.
  const allSettled = lines.length > 0 && lines.every((line) => settled[line.key]);
  const readyForResults = allSettled && !offerArchive && !routeError;
  // Arrivé depuis l'app (« + » des Réglages, 22/09 ; connexion ou reconnexion depuis Relations,
  // 29/09, ou depuis un post du feed, 06/10) : on y retourne, pas à l'écran Résultat — tout de
  // suite pour un réseau récupéré par API (plus haut), à la fin des imports pour une archive.
  useEffect(() => {
    // Marqueur de retour pas encore lu : on attend, pour ne pas partir vers le mauvais écran.
    if (!readyForResults || leaveTo !== null) return;
    // Umami : le passage tout seul au Résultat (le retour à l'app n'en est pas un).
    if (!returnTarget) trackUmami('onboarding_upload_auto_results');
    router.replace(returnTarget ? appReturnPath(returnTarget) : V3_RESULTS_PATH);
  }, [readyForResults, router, returnTarget, leaveTo]);

  // « Continuer » (30/09) : passer à l'écran Résultat sans attendre les imports encore en cours.
  // Seulement quand il a déjà quelque chose à montrer — une ligne réglée (import fini ou en erreur ;
  // la route Résultat ne liste que les sources dont le dernier job est terminé, et renvoie au choix
  // du réseau sans aucune) — et pas quand la route de statut échoue. Arrivé depuis l'app : le lien
  // de retour (BackToAppLink) tient déjà ce rôle.
  const continueHref = returnTarget === null && !routeError && lines.some((line) => settled[line.key]) ? V3_RESULTS_PATH : null;

  // Rien à l'écran tant qu'on peut encore partir (marqueurs pas lus) ni pendant le renvoi dans
  // l'app — sinon la page d'import passait le temps d'une image avant l'app.
  if ((syncProvider !== null || memberReturn) && (leaveTo === undefined || skipToApp)) return null;

  if (lines.length === 0) {
    return <ConnectedScreen networkId={networkId} outcome={outcome} accountName={accountName} showImport={offerArchive || outcome === null}
        addNetworkDescription={addNetworkDescription}
      />;
  }

  return (
    <OnboardingShell
        decorKind="text"
      sheetLabel={t('sheetLabel')}
      decor={
        // pb : de l'air entre la dernière barre et la sheet quand l'écran est plein (decorKind="text" :
        // le décor prend alors exactement la hauteur de son contenu, la page défile).
        <div className="flex flex-col gap-6 pb-6" style={{ paddingTop: HEADER_OFFSET }}>
          <OnboardingHeader title={allSettled ? t('titleDone') : t('title')} />
          <div className="flex flex-col gap-6 px-8">
            {lines.map((line) => (
              <SyncProgressLine key={line.key} network={line.label} progress={line.progress} onFilled={onSettled(line.key)} />
            ))}
          </div>
        </div>
      }
    >
      {offerArchive && network ? (
        <div className="flex flex-col gap-7">
          <p className="font-body text-body font-bold leading-[normal] text-strong">{tLanding('title', { network })}</p>
          <ConnectedActions
            networkId={networkId}
            ownArchiveNetwork={network}
            showImport
            addNetworkDescription={addNetworkDescription}
            continueHref={continueHref}
            screen="upload"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-7">
          <div className="font-body text-body font-bold leading-[normal] text-strong">
            <p>{t('keepLinking')}</p>
            <p>{t('mayTakeMinutes')}</p>
          </div>
          <ConnectedActions
            // Lien de retour d'/onboarding/upload-archive : revenir ici, sur le réseau connecté.
            networkId={networkId}
            // Une seule archive possible : « Importer mon archive LinkedIn » ; deux : « X ou LinkedIn ».
            ownArchiveNetwork={importableArchives.length === 1 ? tNetworks(importableArchives[0]) : null}
            showImport={importableArchives.length > 0}
            addNetworkDescription={addNetworkDescription}
            continueHref={continueHref}
            screen="upload"
          />
        </div>
      )}
    </OnboardingShell>
  );
}

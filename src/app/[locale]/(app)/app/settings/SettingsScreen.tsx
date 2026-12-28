'use client';

import clsx from 'clsx';
import { ArrowCounterClockwise, ArrowsClockwise, BookmarkSimple, Check, ClockCounterClockwise, DownloadSimple, EnvelopeSimple, IdentificationCard, Pulse, Shield, Translate, Trash } from '@phosphor-icons/react';
import { signOut, useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { FeedConsentOffContent } from '@/components/v3/feed/FeedConsentContent';
import { DataExportRequestSheet } from '@/components/v3/settings/DataExportRequestSheet';
import { SettingsErrorMessage, SettingsErrorModal, canRetry, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { ProfilePreview } from '@/components/v3/settings/ProfilePreview';
import { SettingsNetworkIcon } from '@/components/v3/settings/SettingsNetworkIcon';
import { SettingsRow } from '@/components/v3/settings/SettingsRow';
import { SettingsAboutRows } from '@/components/v3/settings/SettingsAboutRows';
import { TutorialSettingsRow } from '@/components/v3/settings/TutorialSettingsRow';
import { MapExpertSettingsRow } from '@/components/v3/settings/MapExpertSettingsRow';
import { SurveySettingsRow } from '@/components/v3/survey/SurveyEntries';
import { SettingsSection } from '@/components/v3/settings/SettingsSection';
import { AppScreenTitle } from '@/components/v3/AppScreenTitle';
import { ThemeToggle } from '@/components/v3/settings/ThemeToggle';
import { useSettingsLogout } from '@/components/v3/settings/useSettingsLogout';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { useAppStatus } from '@/hooks/useAppStatus';
import { useArchiveImportProgress } from '@/hooks/useArchiveImportProgress';
import { useNewsletter } from '@/hooks/useNewsLetter';
import { forgetSearch } from '@/hooks/useSearch';
import { Link, locales, usePathname, useRouter } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import {
  deleteAccount,
  deleteArchive,
  fetchAutomaticReconnect,
  fetchGraphNameVisible,
  fetchLatestFollowJob,
  setAutomaticReconnect,
  setGraphNameVisible,
  unlinkAccount,
} from '@/lib/services/settingsService';
import { clearCacheOnAccountDelete } from '@/lib/utils/clearUserCache';
import { persistLanguage } from '@/lib/utils/languagePreference';
import { settingsConnectsDirectly, type SettingsNetworkRow } from '@/lib/v3/settingsNetworks';
import { startConnection } from '@/lib/onboarding/startConnection';
import { apiRequest } from '@/lib/v3/apiRequest';
import type { ArchiveNetwork } from '@/lib/v3/archive/prepareArchive';
import { ARCHIVE_NETWORKS, archiveCanImport, archivePagePath, archiveStatus } from '@/lib/v3/archiveImport';
import { clearAppReturn, markAppReturn } from '@/lib/v3/appReturn';
import { effectiveFeedConsent, feedConsentStep } from '@/lib/v3/feedConsent';
import { automaticJobToStop } from '@/lib/v3/followJobSheet';
import { profileCommunityPreview, type ProfileCommunityTags } from '@/lib/v3/memberIdentity';
import { settingsSectionAnchorId, type SettingsSectionKey } from '@/lib/v3/settingsDesktop';
import { writeTipsState, withTipsOn } from '@/lib/v3/tips';
import { trackSettingsToggle, trackSettingsToggleRetry, trackUmami } from '@/lib/v3/umami';
import {
  V3_APP_PATH,
  V3_FROM_ONBOARDING_PARAM,
  V3_FROM_ONBOARDING_VALUE,
  V3_LANDING_PATH,
  V3_NETWORK_PATH,
  V3_SETTINGS_CONSENT_PATH,
  V3_SETTINGS_IDENTITY_PATH,
  V3_SETTINGS_NEWSLETTERS_PATH,
  V3_SETTINGS_HISTORY_PATH,
  V3_SETTINGS_BOOKMARKS_PATH,
  V3_SETTINGS_SUPPORT_PATH,
} from '@/lib/v3/routes';

/**
 * Desktop (DK8) : l'entrée du menu de gauche à laquelle appartient une section, et sa carte. Mes
 * archives s'affiche avec Mes réseaux (« Réseaux et archives »), les Outils de dev (beta) avec Mon
 * compte.
 */
function sectionAnchor(section: SettingsSectionKey, { anchor = true }: { anchor?: boolean } = {}) {
  // L'ancre (`settingsSectionLink`, la prise de Relations vers « Mes données ») : sur la première carte de l'entrée.
  return { navKey: section, desktopCard: true, anchorId: anchor ? settingsSectionAnchorId(section) : undefined } as const;
}

/**
 * Réglages v3 — Figma kJkLML7HU3it5iJ2aT2yQP : Settings_Main dark 36:8558, light 36:11754.
 * Même logique que l'ancienne page /settings, interface refaite ; ce qui n'y existe pas n'est pas
 * rendu (Instagram, « Tutoriel d'utilisation », le ⓘ de « Mes données »).
 *
 * - En-tête : « Réglages » + sélecteur de thème (ThemeRoot, choix gardé sur l'appareil).
 * - Mes réseaux : settingsNetworkRows (Eurosky / Fediverse sous leur nom). ✕ → sheet de
 *   confirmation → POST /api/auth/unlink ; une erreur (ERR_AUTH_LAST_ACCOUNT compris) s'affiche
 *   dans la sheet, avec son code. + → choix du réseau de l'onboarding, retour ici après l'import
 *   (appReturn).
 * - Mes données : Consentement CNRS, Accompagnement personnalisé et Newsletters → sous-pages ;
 *   « Visibilité sur le graphe » = le nom sur le graphe (POST /api/graph/consent_labels,
 *   all_consent / no_consent) ; « Reconnexion automatique » (/api/users/automatic-reconnect,
 *   remontée ici depuis Accompagnement le 22/09) ; « Mes posts dans les feeds » = consentement
 *   `feed` (POST /api/newsletter/request, 02/10 ; non dessiné) : activer est direct, retirer passe
 *   par une sheet de confirmation. Toggles optimistes.
 *   « Demander mes données » (F15 C3, 09/10 ; non dessiné) : droit d'accès et portabilité, une
 *   demande au support avec un email obligatoire (DataExportRequestSheet).
 * - Mon compte : déconnexion (→ Landing), langue (POST /api/users/language), suppression (sheet de
 *   confirmation : l'action ne part qu'au clic sur son bouton).
 * - Umami (30/10) : `settings_*`, liste dans src/lib/v3/umami.ts.
 */

export type SettingsAccount = { userId: string; name: string; image: string | null };

/** Ligne « Mes réseaux » + le compte lié à afficher (`@pseudo`), calculé côté serveur. */
export type SettingsNetworkRowWithHandle = SettingsNetworkRow & { handle: string | null };

type UnlinkState = { row: SettingsNetworkRowWithHandle; pending: boolean; code: ErrorCode | null };

type ArchiveDeleteState = { network: ArchiveNetwork; pending: boolean; code: ErrorCode | null };

/** Les événements de la sheet « Supprimer mon archive » : le réseau dans le nom (Fanny, 08/12). */
function archiveDeleteEvent(network: ArchiveNetwork, step: 'open' | 'confirm' | 'retry' | 'error' | 'cancel') {
  return `settings_archive_${network}_delete_${step}` as const;
}

/** Une sheet ouverte d'emblée : seulement pour l'aperçu de `/admin/textes` (l'app ne la passe jamais). */
export type SettingsSheet =
  | 'unlink'
  | 'unlinkError'
  | 'archiveDelete'
  | 'archiveDeleteError'
  | 'delete'
  | 'deleteError'
  | 'language'
  | 'reconnectOff'
  | 'feedOff'
  | 'dataExport';

function languageName(code: string) {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code.toUpperCase();
  }
}

export function SettingsScreen({
  rows,
  account,
  devCacheReset = false,
  profileTags = null,
  supporter = false,
  initialSheet,
}: {
  rows: readonly SettingsNetworkRowWithHandle[];
  account: SettingsAccount;
  /**
   * Les étiquettes de ma carte de profil quand je suis visible sur le graphe (page serveur, 10/11) ;
   * null : pas de nœud X (ou lecture en échec), la carte sous « Visibilité sur le graphe » sans elles.
   */
  profileTags?: ProfileCommunityTags | null;
  /** Le badge « Soutien » de ma carte (133, page serveur). */
  supporter?: boolean;
  /** Outils de dev « Vider le cache de la carte » et « Rejouer l'arrivée sur la carte » (serveur en DEV_CACHE_RESET=on, la beta). */
  devCacheReset?: boolean;
  /** Une sheet ouverte d'emblée, pour l'aperçu de `/admin/textes` ; jamais dans l'app. */
  initialSheet?: SettingsSheet;
}) {
  const t = useTranslations('v3Settings');
  const tNetworks = useTranslations('landingUpload.networks');
  // Mes archives (04/11) : le dernier import de X et de LinkedIn, lu à l'ouverture.
  const { archives, loaded: archivesLoaded, refresh: refreshArchives } = useArchiveImportProgress();
  const appStatus = useAppStatus();
  const xArchiveImported = archivesLoaded && archiveStatus(archives, 'twitter') === 'imported';
  const tDelete = useTranslations('v3Settings.deleteConfirm');
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const { update } = useSession();

  // Les Réglages sont la fin du détour « + » : le marqueur n'a plus d'objet.
  useEffect(() => clearAppReturn(), []);

  /* ── Mes réseaux ─────────────────────────────────────────────── */
  const [unlink, setUnlink] = useState<UnlinkState | null>(() => {
    const row = rows.find((candidate) => candidate.linked);
    if (!row || (initialSheet !== 'unlink' && initialSheet !== 'unlinkError')) return null;
    return { row, pending: false, code: initialSheet === 'unlinkError' ? 'ERR_AUTH_LAST_ACCOUNT' : null };
  });

  const confirmUnlink = async () => {
    if (!unlink || unlink.pending) return;
    const network = unlink.row.provider;
    trackUmami(unlink.code ? 'settings_unlink_retry' : 'settings_unlink_confirm', { network });
    setUnlink({ ...unlink, pending: true, code: null });
    const result = await unlinkAccount(network);
    if (!result.ok) {
      trackUmami('settings_unlink_error', { network, code: result.code });
      setUnlink({ ...unlink, pending: false, code: result.code });
      return;
    }
    setUnlink(null);
    // La session relit les comptes liés ; la page serveur recalcule les lignes.
    await update().catch(() => null);
    router.refresh();
  };

  // « Annuler » ou fermeture avant tout envoi ; après une erreur (déjà mesurée), « Fermer » ne compte pas.
  const closeUnlink = () => {
    if (!unlink || unlink.pending) return;
    if (!unlink.code) trackUmami('settings_unlink_cancel', { network: unlink.row.provider });
    setUnlink(null);
  };

  /* ── Mes archives : supprimer une archive importée (08/12) ─────── */
  const [archiveDeletion, setArchiveDeletion] = useState<ArchiveDeleteState | null>(() =>
    initialSheet === 'archiveDelete' || initialSheet === 'archiveDeleteError'
      ? { network: 'twitter', pending: false, code: initialSheet === 'archiveDeleteError' ? 'ERR_UPLOAD_ARCHIVE_BUSY' : null }
      : null,
  );

  const confirmArchiveDelete = async () => {
    if (!archiveDeletion || archiveDeletion.pending) return;
    const { network } = archiveDeletion;
    trackUmami(archiveDeleteEvent(network, archiveDeletion.code ? 'retry' : 'confirm'));
    setArchiveDeletion({ network, pending: true, code: null });
    const result = await deleteArchive(network);
    if (!result.ok) {
      trackUmami(archiveDeleteEvent(network, 'error'), { code: result.code });
      setArchiveDeletion({ network, pending: false, code: result.code });
      return;
    }
    setArchiveDeletion(null);
    // La ligne revient à « à importer » ; les pages serveur (Relations, carte) relisent.
    await refreshArchives();
    router.refresh();
  };

  // « Annuler » ou fermeture avant tout envoi ; après une erreur (déjà mesurée), « Fermer » ne compte pas.
  const closeArchiveDelete = () => {
    if (!archiveDeletion || archiveDeletion.pending) return;
    if (!archiveDeletion.code) trackUmami(archiveDeleteEvent(archiveDeletion.network, 'cancel'));
    setArchiveDeletion(null);
  };

  // « + Connecter » : X, LinkedIn, YouTube partent directement chez le fournisseur (05/11) ;
  // Bluesky, Mastodon (et Eurosky, Fediverse) passent par le choix du réseau et sa sheet de saisie.
  // Retour aux Réglages par le marqueur ; un départ qui échoue retombe sur le choix du réseau.
  const connecting = useRef(false);
  const addNetwork = async (row: SettingsNetworkRow) => {
    markAppReturn('settings');
    if (settingsConnectsDirectly(row.id)) {
      if (connecting.current) return;
      connecting.current = true;
      const result = await startConnection(row.id, { locale });
      if (result.status === 'redirecting') return;
      connecting.current = false;
    }
    router.push(V3_NETWORK_PATH);
  };

  /* ── Visibilité sur le graphe ────────────────────────────────── */
  const [graphVisible, setGraphVisibleState] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<SettingsFailure | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchGraphNameVisible().then((result) => {
      if (cancelled) return;
      if (result.ok) setGraphVisibleState(result.data);
      else setFailure({ code: result.code });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const changeGraphVisible = useCallback(async (next: boolean) => {
    setGraphVisibleState(next);
    const result = await setGraphNameVisible(next);
    trackSettingsToggle('graph_name', next, result);
    if (!result.ok) {
      setGraphVisibleState(!next);
      setFailure({
        code: result.code,
        retry: () => {
          trackSettingsToggleRetry('graph_name');
          void changeGraphVisible(next);
        },
      });
      return;
    }
    // Ce réglage décide si la recherche me trouve : la recherche gardée par le navigateur est périmée.
    forgetSearch();
  }, []);

  /* ── Reconnexion automatique ─────────────────────────────────── */
  const [reconnect, setReconnect] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchAutomaticReconnect().then((result) => {
      if (cancelled) return;
      if (result.ok) setReconnect(result.data);
      else setFailure({ code: result.code });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const changeReconnect = useCallback(async (next: boolean) => {
    setReconnect(next);
    const result = await setAutomaticReconnect(next);
    trackSettingsToggle('automatic_reconnect', next, result);
    if (!result.ok) {
      setReconnect(!next);
      setFailure({
        code: result.code,
        retry: () => {
          trackSettingsToggleRetry('automatic_reconnect');
          void changeReconnect(next);
        },
      });
      return;
    }
    // Activer lance un job de suivi, désactiver l'arrête (côté serveur) : le dernier job connu du shell
    // est oublié, l'écran suivant relit son statut (lot 3 de la charge, 16/12).
    if (appStatus) appStatus.store.followJob = undefined;
    // Relations lit le réglage côté serveur (onglets, onglet d'arrivée) ; le navigateur garde une
    // page déjà vue 30 s (staleTimes.dynamic, next.config.*) : sans ceci, revenir sur Relations
    // montrait l'ancien réglage jusqu'à un rechargement (30/09). refresh() vide ce cache.
    router.refresh();
  }, [router, appStatus]);

  // Désactiver arrête le job de la reconnexion automatique (054, 30/09) : s'il tourne, on le dit
  // d'abord (« N comptes restent à suivre ») et rien ne part avant « Désactiver et arrêter ». Statut
  // illisible : on désactive sans confirmation (l'arrêt se fait quand même côté serveur).
  const [stopConfirm, setStopConfirm] = useState<{ remaining: number | null } | null>(initialSheet === 'reconnectOff' ? { remaining: 42 } : null);
  const keepReconnect = () => {
    trackUmami('settings_autoreconnect_stop_choice', { choice: 'keep' });
    setStopConfirm(null);
  };
  const toggleReconnect = useCallback(
    async (next: boolean) => {
      if (next) return changeReconnect(true);
      const latest = await fetchLatestFollowJob();
      const toStop = latest.ok ? automaticJobToStop(latest.data) : null;
      if (toStop) setStopConfirm(toStop);
      else await changeReconnect(false);
    },
    [changeReconnect],
  );

  /* ── Mes posts dans les feeds ────────────────────────────────── */
  // Consentement `feed` : il porte sur MES posts, pas sur ma lecture. L'interrupteur montre la valeur
  // effective — oui par défaut, sans ligne (partage par défaut, 10/11/2026). Le retirer
  // supprime mes posts côté service : rien ne part avant « Retirer mes posts ».
  const { email: knownEmail, consents, isLoaded: consentsLoaded, setConsent, loadError: consentsError, reload: reloadConsents } = useNewsletter();
  // Les consentements illisibles (27/11) : la modale d'erreur des Réglages, avec « Réessayer ».
  useEffect(() => {
    if (consentsError) setFailure({ code: consentsError, retry: canRetry(consentsError) ? reloadConsents : undefined });
  }, [consentsError, reloadConsents]);
  const [feedOffConfirm, setFeedOffConfirm] = useState(initialSheet === 'feedOff');
  const changeFeedConsent = async (next: boolean) => {
    const result = await setConsent('feed', next);
    trackSettingsToggle('feed', next, result);
    if (!result.ok) {
      setFailure({
        code: result.code,
        retry: () => {
          trackSettingsToggleRetry('feed');
          void changeFeedConsent(next);
        },
      });
    }
  };
  const toggleFeedConsent = (next: boolean) => {
    if (feedConsentStep(next) === 'confirm') {
      trackUmami('settings_feed_posts_remove_open');
      setFeedOffConfirm(true);
    } else void changeFeedConsent(next);
  };

  /* ── Demander mes données ────────────────────────────────────── */
  const [dataExportOpen, setDataExportOpen] = useState(initialSheet === 'dataExport');

  /* ── Mon compte ──────────────────────────────────────────────── */
  const landingUrl = `/${locale}${V3_LANDING_PATH}`;
  const { loggingOut, logout } = useSettingsLogout(account.userId);

  const [languageOpen, setLanguageOpen] = useState(initialSheet === 'language');
  const chooseLanguage = async (code: (typeof locales)[number]) => {
    setLanguageOpen(false);
    if (code === locale) return;
    trackUmami('settings_language_change', { locale: code });
    await persistLanguage(account.userId, code);
    router.replace(pathname, { locale: code });
  };

  const [deletion, setDeletion] = useState<{ pending: boolean; code: ErrorCode | null } | null>(
    initialSheet === 'delete' ? { pending: false, code: null } : initialSheet === 'deleteError' ? { pending: false, code: 'ERR_SRV_UNAVAILABLE' } : null,
  );

  // Outil de dev : vider les caches Redis de la carte (POST /api/dev/graph-cache-reset).
  const [cacheReset, setCacheReset] = useState<{ pending: boolean; deleted: number | null }>({ pending: false, deleted: null });
  const resetGraphCache = useCallback(async () => {
    setCacheReset({ pending: true, deleted: null });
    const result = await apiRequest<{ deleted: number }>('/api/dev/graph-cache-reset', { method: 'POST', body: '{}' });
    if (result.ok) {
      setCacheReset({ pending: false, deleted: result.data.deleted ?? 0 });
    } else {
      setCacheReset({ pending: false, deleted: null });
      setFailure({ code: result.code, retry: canRetry(result.code) ? () => void resetGraphCache() : undefined });
    }
  }, []);
  // Outil de dev (11/12) : rejouer l'arrivée sur la carte comme à la fin de l'onboarding — l'overlay de position
  // (`?from=onboarding`), le panneau desktop déplié, les astuces remises à zéro sur l'appareil. Une page rechargée :
  // l'état du panneau, gardé pour la visite, repart de l'arrivée. Ce qui vit en base (la sheet du partage des posts)
  // ne revient pas.
  const replayArrival = useCallback(() => {
    writeTipsState(withTipsOn());
    window.location.assign(`/${locale}${V3_APP_PATH}?${V3_FROM_ONBOARDING_PARAM}=${V3_FROM_ONBOARDING_VALUE}`);
  }, [locale]);
  const confirmDelete = async () => {
    if (!deletion || deletion.pending) return;
    trackUmami(deletion.code ? 'settings_delete_retry' : 'settings_delete_confirm');
    setDeletion({ pending: true, code: null });
    const result = await deleteAccount();
    if (!result.ok) {
      trackUmami('settings_delete_error', { code: result.code });
      setDeletion({ pending: false, code: result.code });
      return;
    }
    await clearCacheOnAccountDelete(account.userId);
    await signOut({ callbackUrl: landingUrl });
  };

  const closeDeletion = () => {
    if (!deletion || deletion.pending) return;
    if (!deletion.code) trackUmami('settings_delete_cancel');
    setDeletion(null);
  };

  const cancelFeedOff = () => {
    trackUmami('settings_feed_posts_remove_cancel');
    setFeedOffConfirm(false);
  };

  const initial = account.name.replace(/^@/, '').charAt(0).toUpperCase();

  return (
    <div className="flex flex-col pb-8">
      {/* Desktop (DK8) : le titre et le thème sont dans le cadre (SettingsDesktopFrame). */}
      <header className="flex items-center justify-between gap-4 px-6 py-4 desktop:hidden">
        <AppScreenTitle>{t('title')}</AppScreenTitle>
        <ThemeToggle />
      </header>

      {/* Desktop (DK8) : seule la section choisie dans le menu de gauche s'affiche, en carte
          (SettingsDesktopFrame) ; sous le seuil, toutes, l'une sous l'autre. */}
      <div className="flex flex-col gap-6">
        {/* L'avis des beta testeurs (13/11), sur la beta seulement : en haut, mobile et desktop. */}
        <SurveySettingsRow />
        <SettingsSection title={t('networks.title')} {...sectionAnchor('networks')}>
          {rows.map((row) => {
            const network = tNetworks(row.id);
            return row.linked ? (
              <SettingsRow
                key={row.id}
                kind="remove"
                icon={<SettingsNetworkIcon id={row.id} />}
                label={network}
                description={row.handle ?? undefined}
                actionText={t('networks.unlinkShort')}
                actionLabel={t('networks.unlink', { network })}
                onAction={() => {
                  trackUmami('settings_unlink_open', { network: row.provider });
                  setUnlink({ row, pending: false, code: null });
                }}
              />
            ) : (
              <SettingsRow
                key={row.id}
                kind="add"
                icon={<SettingsNetworkIcon id={row.id} />}
                label={network}
                actionText={t('networks.linkShort')}
                actionLabel={t('networks.link', { network })}
                onAction={() => void addNetwork(row)}
              />
            );
          })}
          <p className="px-6 pt-3 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('networks.linkedNote')}</p>
        </SettingsSection>

        {/* Mes archives (04/11 ; non dessiné) : une ligne par archive, son état en sous-texte ;
            elle mène à l'écran de dépôt tant qu'on peut importer (X : une seule archive). */}
        <SettingsSection title={t('archives.title')} {...sectionAnchor('networks', { anchor: false })}>
          {ARCHIVE_NETWORKS.map((network) => {
            const status = archiveStatus(archives, network);
            const name = tNetworks(network);
            const description = !archivesLoaded
              ? undefined
              : status === 'imported'
                ? t(network === 'linkedin' ? 'archives.state.importedAgain' : 'archives.state.imported')
                : t(`archives.state.${status}`, { network: name });
            const row =
              archivesLoaded && !archiveCanImport(network, status) ? (
                <SettingsRow kind="static" icon={<SettingsNetworkIcon id={network} />} label={t(`archives.${network}`)} description={description} />
              ) : (
                <SettingsRow
                  kind="link"
                  href={archivePagePath(network, 'settings')}
                  icon={<SettingsNetworkIcon id={network} />}
                  label={t(`archives.${network}`)}
                  description={description}
                  onClick={() => trackUmami(network === 'twitter' ? 'settings_archive_twitter_open' : 'settings_archive_linkedin_open')}
                />
              );
            return (
              <Fragment key={network}>
                {row}
                {/* Une archive importée se supprime sur demande (08/12 ; non dessiné) : une ligne rouge
                    sous la sienne, comme « Supprimer mon compte ». */}
                {archivesLoaded && status === 'imported' ? (
                  <SettingsRow
                    kind="button"
                    tone="danger"
                    icon={<Trash size={24} />}
                    label={t('archives.delete.row', { network: name })}
                    onClick={() => {
                      trackUmami(archiveDeleteEvent(network, 'open'));
                      setArchiveDeletion({ network, pending: false, code: null });
                    }}
                  />
                ) : null}
              </Fragment>
            );
          })}
        </SettingsSection>

        <SettingsSection title={t('data.title')} {...sectionAnchor('data')}>
          <SettingsRow
            kind="link"
            href={V3_SETTINGS_CONSENT_PATH}
            icon={<Shield size={24} />}
            label={t('data.consent')}
            onClick={() => trackUmami('settings_consent_open')}
          />
          <SettingsRow
            kind="link"
            href={V3_SETTINGS_SUPPORT_PATH}
            icon={<Pulse size={24} />}
            label={t('data.support')}
            onClick={() => trackUmami('settings_personalized_support_open')}
          />
          <SettingsRow
            kind="link"
            href={V3_SETTINGS_NEWSLETTERS_PATH}
            icon={<EnvelopeSimple size={24} />}
            label={t('data.newsletters')}
            onClick={() => trackUmami('settings_newsletters_open')}
          />
          <SettingsRow
            kind="link"
            href={V3_SETTINGS_HISTORY_PATH}
            icon={<ClockCounterClockwise size={24} />}
            label={t('data.history')}
            description={t('data.historyDescription')}
            onClick={() => trackUmami('settings_history_open')}
          />
          <SettingsRow
            kind="link"
            href={V3_SETTINGS_BOOKMARKS_PATH}
            icon={<BookmarkSimple size={24} />}
            label={t('data.bookmarks')}
            description={t('data.bookmarksDescription')}
            onClick={() => trackUmami('settings_bookmarks_open')}
          />
          <SettingsRow
            kind="button"
            icon={<DownloadSimple size={24} />}
            label={t('dataExport.row')}
            description={t('dataExport.rowDescription')}
            chevron
            onClick={() => {
              trackUmami('settings_data_export_open');
              setDataExportOpen(true);
            }}
          />
          <SettingsRow
            kind="switch"
            label={t('data.graphVisibility')}
            description={t('data.graphVisibilityDescription')}
            wrapDescription
            checked={graphVisible === true}
            disabled={graphVisible === null}
            onCheckedChange={(next) => void changeGraphVisible(next)}
          />
          {/* 10/11 : sous l'interrupteur, ma carte de profil telle que les autres la voient — les
              étiquettes de communauté suivent l'interrupteur tout de suite — et un renvoi vers Mon nom et
              ma photo pour changer le nom. Non dessiné. */}
          <div className="px-6">
            <div className="border-b border-nav pb-4">
              <div className="flex flex-col gap-3 rounded-tile border border-nav p-4">
                <ProfilePreview name={account.name} avatarUrl={account.image} community={profileCommunityPreview(profileTags, graphVisible)} supporter={supporter} size="md" />
                <Link
                  href={V3_SETTINGS_IDENTITY_PATH}
                  onClick={() => trackUmami('settings_identity_open')}
                  className="self-start rounded-tag font-body text-caption leading-copy font-medium text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
                >
                  {t('data.identityLink')} →
                </Link>
              </div>
            </div>
          </div>
          {/* Le tutoriel (10/12) : à la place prévue par la maquette, sous « Visibilité sur le graphe ». */}
          <TutorialSettingsRow />
          {/* Le mode expert de la carte (Fanny, 18/12) : juste sous le tutoriel, gardé sur l'appareil lui aussi. */}
          <MapExpertSettingsRow />
          <SettingsRow
            kind="switch"
            label={t('data.automaticReconnect')}
            description={t('data.automaticReconnectDescription')}
            checked={reconnect === true}
            disabled={reconnect === null}
            onCheckedChange={(next) => void toggleReconnect(next)}
          />
          <SettingsRow
            kind="switch"
            label={t('data.feedPosts')}
            description={t('data.feedPostsDescription')}
            checked={effectiveFeedConsent({ value: consents.feed })}
            disabled={!consentsLoaded}
            onCheckedChange={toggleFeedConsent}
          />
        </SettingsSection>

        <SettingsSection title={t('account.title')} {...sectionAnchor('account')}>
          <SettingsRow
            kind="button"
            tone="account"
            icon={
              <span className="flex size-10 items-center justify-center overflow-hidden rounded-pill bg-avatar font-display text-avatar font-bold text-on-brand">
                {account.image ? (
                  // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, comme AccountAvatar.
                  <img src={account.image} alt="" referrerPolicy="no-referrer" className="size-full object-cover" />
                ) : (
                  initial
                )}
              </span>
            }
            label={t('account.logout')}
            description={account.name}
            disabled={loggingOut}
            onClick={() => void logout()}
          />
          <SettingsRow
            kind="link"
            href={V3_SETTINGS_IDENTITY_PATH}
            onClick={() => trackUmami('settings_identity_open')}
            icon={<IdentificationCard size={24} />}
            label={t('account.identity')}
          />
          <SettingsRow
            kind="button"
            icon={<Translate size={24} />}
            label={t('account.language')}
            value={languageName(locale)}
            chevron
            onClick={() => setLanguageOpen(true)}
          />
          <SettingsRow
            kind="button"
            tone="danger"
            icon={<Trash size={24} />}
            label={t('account.delete')}
            onClick={() => {
              trackUmami('settings_delete_open');
              setDeletion({ pending: false, code: null });
            }}
          />
        </SettingsSection>

        {devCacheReset ? (
          <SettingsSection title={t('dev.title')} {...sectionAnchor('account', { anchor: false })}>
            <SettingsRow
              kind="button"
              icon={<ArrowsClockwise size={24} />}
              label={cacheReset.pending ? t('dev.cacheResetting') : t('dev.cacheReset')}
              description={t('dev.cacheResetHint')}
              disabled={cacheReset.pending}
              onClick={() => void resetGraphCache()}
            />
            <p role="status" aria-live="polite" className="px-4 font-body text-field leading-copy text-subtle">
              {cacheReset.deleted !== null ? t('dev.cacheResetDone', { count: cacheReset.deleted }) : null}
            </p>
            <SettingsRow
              kind="button"
              icon={<ArrowCounterClockwise size={24} />}
              label={t('dev.replayArrival')}
              description={t('dev.replayArrivalHint')}
              onClick={replayArrival}
            />
          </SettingsSection>
        ) : null}

        {/* « À propos » en dernier (10/11 ; esquisse M1) : les mêmes liens que la carte de la barre desktop. */}
        <SettingsSection title={t('about.title')} {...sectionAnchor('about')}>
          <SettingsAboutRows />
        </SettingsSection>
      </div>

      {/* Désactiver la reconnexion automatique pendant son suivi : confirmation (même modèle que la déliaison). */}
      <BottomSheet
        open={stopConfirm !== null}
        onOpenChange={(open) => {
          if (!open) keepReconnect();
        }}
        label={t('reconnectOff.title')}
      >
        {stopConfirm ? (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-3">
              <p className="font-display text-heading leading-[normal] text-title">{t('reconnectOff.title')}</p>
              <p className="font-body text-body leading-copy text-default">
                {stopConfirm.remaining === null ? t('reconnectOff.bodyPreparing') : t('reconnectOff.body', { remaining: stopConfirm.remaining })}
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <PrimaryButton
                fullWidth
                onClick={() => {
                  trackUmami('settings_autoreconnect_stop_choice', { choice: 'stop' });
                  setStopConfirm(null);
                  void changeReconnect(false);
                }}
              >
                {t('reconnectOff.confirm')}
              </PrimaryButton>
              <SecondaryButton fullWidth onClick={keepReconnect}>
                {t('reconnectOff.cancel')}
              </SecondaryButton>
            </div>
          </div>
        ) : null}
      </BottomSheet>

      {/* Retirer le consentement `feed` : confirmation (même modèle). L'erreur éventuelle : SettingsErrorModal. */}
      <BottomSheet
        open={feedOffConfirm}
        onOpenChange={(open) => {
          if (!open) cancelFeedOff();
        }}
        label={t('feedOff.title')}
      >
        <FeedConsentOffContent
          onConfirm={() => {
            trackUmami('settings_feed_posts_remove_confirm');
            setFeedOffConfirm(false);
            void changeFeedConsent(false);
          }}
          onCancel={cancelFeedOff}
        />
      </BottomSheet>

      {/* Déliaison : confirmation, puis erreur éventuelle dans la même sheet. */}
      <BottomSheet
        open={unlink !== null}
        onOpenChange={(open) => {
          if (!open) closeUnlink();
        }}
        label={unlink ? t('unlink.title', { network: tNetworks(unlink.row.id) }) : ''}
      >
        {unlink ? (
          <div className="flex flex-col gap-6">
            {unlink.code ? (
              <SettingsErrorMessage code={unlink.code} />
            ) : (
              <div className="flex flex-col gap-3">
                <p className="font-display text-heading leading-[normal] text-title">
                  {t('unlink.title', { network: tNetworks(unlink.row.id) })}
                </p>
                {unlink.row.handle ? (
                  <p className="font-body text-body leading-copy font-bold text-strong">
                    {t('unlink.account', { handle: unlink.row.handle })}
                  </p>
                ) : null}
                <p className="font-body text-body leading-copy text-default">{t('unlink.body')}</p>
                {/* L'archive reste quand on délie X (Fanny, 08/12) ; elle se supprime dans Mes archives. */}
                {unlink.row.provider === 'twitter' && xArchiveImported ? (
                  <p className="font-body text-body leading-copy text-default">{t('unlink.archiveStays')}</p>
                ) : null}
              </div>
            )}
            <div className="flex flex-col gap-3">
              {!unlink.code || canRetry(unlink.code) ? (
                <PrimaryButton fullWidth loading={unlink.pending} loadingLabel={t('unlink.pending')} onClick={() => void confirmUnlink()}>
                  {unlink.code ? t('retry') : t('unlink.confirm')}
                </PrimaryButton>
              ) : null}
              <SecondaryButton fullWidth disabled={unlink.pending} onClick={closeUnlink}>
                {unlink.code ? t('close') : t('cancel')}
              </SecondaryButton>
            </div>
          </div>
        ) : null}
      </BottomSheet>

      {/* Supprimer mon archive : ce qui part, ce qui reste ; rien ne part avant « Supprimer ». */}
      <BottomSheet
        open={archiveDeletion !== null}
        onOpenChange={(open) => {
          if (!open) closeArchiveDelete();
        }}
        label={archiveDeletion ? t('archives.delete.title', { network: tNetworks(archiveDeletion.network) }) : ''}
      >
        {archiveDeletion ? (
          <div className="flex flex-col gap-6">
            {archiveDeletion.code ? (
              <SettingsErrorMessage code={archiveDeletion.code} />
            ) : (
              <div className="flex flex-col gap-3">
                <p className="font-display text-heading leading-[normal] text-title">
                  {t('archives.delete.title', { network: tNetworks(archiveDeletion.network) })}
                </p>
                <p className="font-body text-body leading-copy font-bold text-default">{t(`archives.delete.gone.${archiveDeletion.network}`)}</p>
                <p className="font-body text-body leading-copy text-default">{t('archives.delete.stays')}</p>
                <p className="font-body text-caption leading-copy text-subtle">
                  {t('archives.delete.again', { network: tNetworks(archiveDeletion.network) })}
                </p>
              </div>
            )}
            <div className="flex flex-col gap-3">
              {!archiveDeletion.code || canRetry(archiveDeletion.code) ? (
                <PrimaryButton
                  fullWidth
                  loading={archiveDeletion.pending}
                  loadingLabel={t('archives.delete.pending')}
                  onClick={() => void confirmArchiveDelete()}
                >
                  {archiveDeletion.code ? t('retry') : t('archives.delete.confirm')}
                </PrimaryButton>
              ) : null}
              <SecondaryButton fullWidth disabled={archiveDeletion.pending} onClick={closeArchiveDelete}>
                {archiveDeletion.code ? t('close') : t('cancel')}
              </SecondaryButton>
            </div>
          </div>
        ) : null}
      </BottomSheet>

      {/* Suppression : l'action ne part qu'au clic sur « Oui, supprimer mon compte ». */}
      <BottomSheet
        open={deletion !== null}
        onOpenChange={(open) => {
          if (!open) closeDeletion();
        }}
        label={tDelete('title')}
      >
        {deletion ? (
          <div className="flex flex-col gap-6">
            {deletion.code ? (
              <SettingsErrorMessage code={deletion.code} />
            ) : (
              <div className="flex flex-col gap-3">
                <p className="font-display text-heading leading-[normal] text-title">{tDelete('title')}</p>
                <p className="font-body text-body leading-copy font-bold text-default">{tDelete('message')}</p>
                <p className="font-body text-caption leading-copy text-subtle">{tDelete('gdprNotice')}</p>
              </div>
            )}
            <div className="flex flex-col gap-3">
              {!deletion.code || canRetry(deletion.code) ? (
                <PrimaryButton fullWidth loading={deletion.pending} loadingLabel={t('deleting')} onClick={() => void confirmDelete()}>
                  {deletion.code ? t('retry') : tDelete('confirm')}
                </PrimaryButton>
              ) : null}
              <SecondaryButton fullWidth disabled={deletion.pending} onClick={closeDeletion}>
                {deletion.code ? t('close') : tDelete('cancel')}
              </SecondaryButton>
            </div>
          </div>
        ) : null}
      </BottomSheet>

      {/* Demander mes données : l'email est obligatoire, rien ne part avant « Envoyer ma demande ». */}
      <DataExportRequestSheet open={dataExportOpen} onOpenChange={setDataExportOpen} defaultEmail={knownEmail ?? null} />

      {/* Langue : les locales de l'app, chacune dans sa langue. */}
      <BottomSheet open={languageOpen} onOpenChange={setLanguageOpen} label={t('account.language')}>
        <div className="flex flex-col gap-4">
          <p className="font-display text-heading leading-[normal] text-title">{t('account.language')}</p>
          <ul className="flex flex-col">
            {locales.map((code) => {
              const current = code === locale;
              return (
                <li key={code}>
                  <button
                    type="button"
                    lang={code}
                    aria-current={current ? 'true' : undefined}
                    onClick={() => void chooseLanguage(code)}
                    className={clsx(
                      'flex w-full items-center justify-between gap-4 rounded-field px-4 py-3 text-left font-display text-body leading-[normal] text-title',
                      'hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
                    )}
                  >
                    {languageName(code)}
                    {current ? <Check aria-hidden="true" focusable="false" size={20} className="text-interactive" /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </BottomSheet>

      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}

'use client';

import { ArrowRight, Check, CheckCircle, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { OctagonAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SupportAction } from '@/components/v3/SupportAction';
import { SyncProgressLine } from '@/components/v3/SyncProgressLine';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { TOAST_BOX_SHAPE } from '@/components/v3/feed/FeedToast';
import { Badge, Panel } from '@/components/v3/relations/FollowJobSheet';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useAppStatus } from '@/hooks/useAppStatus';
import { useArchiveImportProgress, type ArchiveImport } from '@/hooks/useArchiveImportProgress';
import { useNetworkSyncProgresses, type NetworkSyncProgress, type ProviderSyncProgress } from '@/hooks/useNetworkSyncProgress';
import { useOnboardingResults } from '@/hooks/useOnboardingResults';
import { usePathname, useRouter } from '@/i18n/navigation';
import type { OnboardingNetworkId } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { OnboardingResultSource } from '@/lib/types/onboarding';
import type { SyncChanges, SyncChangesResponse } from '@/lib/types/syncChanges';
import { apiRequest } from '@/lib/v3/apiRequest';
import { appReturnTargetForPath, markAppReturn } from '@/lib/v3/appReturn';
import { archivePagePath } from '@/lib/v3/archiveImport';
import { startAutomaticFollow } from '@/lib/v3/automaticFollow';
import {
  CLOCK_SLACK_MS,
  DONE_BANNER_MS,
  appSyncSheetState,
  awaitedProvider,
  changesTab,
  finishedBannerSilent,
  isArchiveProvider,
  relationsTabPath,
  returningChanges,
  runningBarsWanted,
  syncChangesEmpty,
  syncChangesJobIds,
  syncDoneBringsContacts,
  markJobsSeen,
  nextTrackedIds,
  readSeenJobs,
  readSyncWatch,
  readTrackedJobs,
  saveSyncWatch,
  saveTrackedJobs,
  syncUmamiNetwork,
  syncUmamiNetworks,
  watchGraceLeft,
  type AppSyncJob,
  type AppSyncProvider,
  type SyncWatch,
} from '@/lib/v3/appSyncSheet';
import { V3_APP_NETWORK_PATH, V3_NETWORK_PATH } from '@/lib/v3/routes';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Le bandeau de fin de récupération de l'app (03/11 puis 04/11 : un bandeau en haut, comme
 * « 12 nouveaux posts » du feed, plutôt qu'une sheet en bas — moins bloquant). Non dessiné : la
 * boîte du ToastFeed (75:7431 : rayon 12, contour fin, liseré gauche épais, fond de la page), posée
 * en haut de l'app, par-dessus l'en-tête, sur tous les onglets. Trois états :
 * - `running` : « Récupération de vos contacts en cours », une barre par réseau (SyncProgressLine
 *   de la page d'import, au moins 30 s), la croix ; seulement au retour d'un détour ou d'un membre
 *   qui revient. Un réseau Bluesky ou Mastodon déjà importé (05/11) : pas de barre, le seul
 *   « Récupération de vos contacts en cours… » (`compact`, aussi tant qu'on ne sait pas encore si
 *   c'est un premier import). Ne part pas tout seul : ce n'est pas fini ;
 * - `done` : « Vos contacts Bluesky sont récupérés », « 412 contacts récupérés, dont 38 déjà sur
 *   GPS.social », « Voir les personnes à suivre → » (tout le bandeau mène à Relations ; sans
 *   personne à suivre, il ne mène nulle part). **Part tout seul au bout de 10 s** (04/11),
 *   ou au tap, ou par la croix. Un réseau Bluesky ou Mastodon DÉJÀ importé (05/11) : pas de
 *   total, la différence avec la connexion d'avant (28/12), abonnements et abonnés à part — « Du nouveau
 *   sur Bluesky depuis votre dernière connexion », « Bluesky : 2 abonnements et 1 abonné en plus,
 *   1 abonné en moins », « Voir qui vous suit → » ou « Voir qui vous suivez → » : Relations sur
 *   l'onglet de ce qui a changé, « Vous suit » si les deux (05/11) ; rien de changé : pas de
 *   bandeau de fin (celui « en cours » part) ;
 * - un réseau en échec : liseré rouge, « La récupération de vos contacts Bluesky n'a pas abouti »,
 *   « Touchez pour voir le code et reconnecter » ; le tap ouvre la sheet d'erreur (le code,
 *   « Reconnecter … », le support). Ne part pas tout seul : il porte une erreur (choix de la session,
 *   04/11). Un 429 n'arrive jamais ici : le job est alors `retrying`, pas fini.
 */

export type AppSyncSheetLine = { key: string; network: string; progress: NetworkSyncProgress };
/**
 * `changes` : la différence d'un réseau déjà importé (le total n'est alors pas montré) ; null : le
 * total de la route Résultat (`source`), comme pour un premier import.
 */
export type AppSyncSheetResult = {
  key: string;
  network: string;
  source: Pick<OnboardingResultSource, 'contacts' | 'matched'> | null;
  changes?: SyncChanges | null;
};
/** `archive` : une archive X ou LinkedIn, qui se redépose (pas un compte à reconnecter). */
export type AppSyncSheetFailure = { key: string; network: string; code: 'ERR_JOB_FAILED' | 'ERR_AUTH_REAUTH_REQUIRED'; archive?: boolean };

/** `loading` : la route Résultat n'a pas encore répondu ; `failedResults` : elle a échoué. */
export type AppSyncFinished = { succeeded: AppSyncSheetResult[]; failed: AppSyncSheetFailure[]; loading: boolean; failedResults?: boolean };

/** `compact` : « Récupération de vos contacts en cours… » sans barre (réseau déjà importé, ou pas encore su). */
export type AppSyncBannerView = { kind: 'running'; lines: AppSyncSheetLine[]; compact?: boolean } | ({ kind: 'finished' } & AppSyncFinished);

function matchedTotal(finished: AppSyncFinished): number {
  return finished.succeeded.reduce((total, row) => total + (row.source?.matched ?? 0), 0);
}

/** Un réseau déjà importé a changé (une ligne de différence est montrée). */
function anyChange(finished: AppSyncFinished): boolean {
  return finished.succeeded.some((row) => !!row.changes && !syncChangesEmpty(row.changes));
}

/**
 * Où mène le bandeau de fin : des personnes à suivre (premier import) → l'onglet d'arrivée de
 * Relations ; sinon l'onglet de ce qui a changé (05/11).
 */
export function bannerRelationsPath(finished: AppSyncFinished): string {
  if (matchedTotal(finished) > 0 || finished.failedResults) return relationsTabPath(null);
  return relationsTabPath(changesTab(finished.succeeded.map((row) => row.changes)));
}

/** Tous les réseaux récupérés sont des réseaux déjà importés : le bandeau dit la différence. */
function onlyChanges(finished: AppSyncFinished): boolean {
  return finished.succeeded.length > 0 && finished.succeeded.every((row) => !!row.changes);
}

/**
 * Des personnes à suivre, des relations qui ont changé (ou on ne sait pas : résultats illisibles) :
 * le bandeau mène à Relations.
 */
export function bannerLeadsToRelations(finished: AppSyncFinished): boolean {
  return finished.succeeded.length > 0 && !finished.loading && (!!finished.failedResults || matchedTotal(finished) > 0 || anyChange(finished));
}

/** « 2 abonnements et 1 abonné en plus, 1 abonné en moins » ; un sens sans changement est tu. */
function useChangesText() {
  const t = useTranslations('v3App.syncSheet.changes');
  return (changes: SyncChanges): string => {
    const added = [
      changes.followings.added > 0 ? t('followingsAdded', { count: changes.followings.added }) : null,
      changes.followers.added > 0 ? t('followersAdded', { count: changes.followers.added }) : null,
    ].filter((part): part is string => part !== null);
    const removed = [
      changes.followings.removed ? t('followingsRemoved', { count: changes.followings.removed }) : null,
      changes.followers.removed ? t('followersRemoved', { count: changes.followers.removed }) : null,
    ].filter((part): part is string => part !== null);
    return [
      added.length > 0 ? t('added', { items: added.join(t('and')) }) : null,
      removed.length > 0 ? t('removed', { items: removed.join(t('and')) }) : null,
    ]
      .filter((part): part is string => part !== null)
      .join(t('separator'));
  };
}

function ResultLines({ finished }: { finished: AppSyncFinished }) {
  const t = useTranslations('v3App.syncSheet');
  const changesText = useChangesText();
  if (finished.loading) return <span>{t('done.loading')}</span>;
  return (
    <>
      {finished.succeeded.map((row) =>
        row.changes ? (
          syncChangesEmpty(row.changes) ? null : (
            <span key={row.key} className="block">
              {t('changes.line', { network: row.network, changes: changesText(row.changes) })}
            </span>
          )
        ) : row.source ? (
          <span key={row.key} className="block">
            {t('done.contacts', { network: row.network, contacts: row.source.contacts })}
            {row.source.contacts > 0 && row.source.matched > 0 ? <> {t('done.matched', { matched: row.source.matched })}</> : null}
          </span>
        ) : null,
      )}
    </>
  );
}

export function AppSyncBannerContent({
  view,
  onLineFilled,
  onOpen,
  onClose,
}: {
  view: AppSyncBannerView;
  onLineFilled?: (key: string, filled: boolean) => void;
  /** Tap sur le bandeau : Relations (fini), la sheet d'erreur (échec). */
  onOpen: () => void;
  onClose: () => void;
}) {
  const t = useTranslations('v3App.syncSheet');
  const onFilled = useCallback((key: string) => (filled: boolean) => onLineFilled?.(key, filled), [onLineFilled]);

  let tone: string;
  let icon: ReactNode;
  let title: string;
  let body: ReactNode;
  let clickable = false;
  if (view.kind === 'running' && view.compact) {
    tone = 'border-brand';
    icon = <Spinner />;
    title = t('running.compact');
    body = null;
  } else if (view.kind === 'running') {
    tone = 'border-brand';
    icon = <Spinner />;
    title = t('running.title');
    body = (
      <span className="mt-2 flex flex-col gap-3">
        {view.lines.map((line) => (
          <SyncProgressLine key={line.key} network={line.network} progress={line.progress} onFilled={onFilled(line.key)} />
        ))}
      </span>
    );
  } else if (view.failed.length > 0) {
    tone = 'border-error';
    icon = <OctagonAlert aria-hidden="true" focusable="false" className="size-8 shrink-0 text-error" />;
    title =
      view.succeeded.length === 0 && view.failed.length === 1
        ? t('error.line', { network: view.failed[0].network })
        : view.succeeded.length === 0
          ? t('error.titleAll')
          : t('banner.partial', { count: view.failed.length });
    body = (
      <>
        {view.succeeded.length > 0 ? <ResultLines finished={view} /> : null}
        <span className="block">{t('banner.errorHint')}</span>
      </>
    );
    clickable = true;
  } else {
    tone = 'border-brand';
    icon = <CheckCircle aria-hidden="true" focusable="false" size={32} weight="fill" className="shrink-0 text-success" />;
    const changesOnly = onlyChanges(view);
    title = changesOnly
      ? view.succeeded.length === 1
        ? t('changes.title', { network: view.succeeded[0].network })
        : t('changes.titleMany')
      : view.succeeded.length === 1
        ? t('done.title', { network: view.succeeded[0].network })
        : t('done.titleMany');
    clickable = bannerLeadsToRelations(view);
    body = (
      <>
        <ResultLines finished={view} />
        {clickable ? (
          <span className="mt-1 inline-flex items-center gap-1 font-semibold text-on-bg">
            {matchedTotal(view) > 0 || view.failedResults
              ? t('done.toFollow')
              : changesTab(view.succeeded.map((row) => row.changes)) === 'following'
                ? t('changes.toFollowing')
                : t('changes.toFollowers')}
            <ArrowRight aria-hidden="true" focusable="false" size={14} />
          </span>
        ) : null}
      </>
    );
  }

  const content = (
    <>
      {icon}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-body text-body leading-[normal] font-semibold">{title}</span>
        <span className="font-body text-caption leading-copy text-on-bg-muted">{body}</span>
      </span>
    </>
  );

  return (
    <div role="status" className={clsx(TOAST_BOX_SHAPE, 'w-full items-start bg-page shadow-sheet transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none', tone)}>
      {clickable ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-start gap-3 text-left hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        >
          {content}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-start gap-3">{content}</div>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label={t('banner.close')}
        className="-m-2 flex size-10 shrink-0 items-center justify-center rounded-pill text-on-bg-muted hover:text-on-bg focus-visible:outline-2 focus-visible:outline-interactive"
      >
        <X aria-hidden="true" focusable="false" size={20} />
      </button>
    </div>
  );
}

/**
 * La sheet d'erreur, ouverte par un tap sur le bandeau en échec — dérivée du modèle succès
 * `modale-success` (Panel / Badge de la sheet du job de follow) : les réseaux récupérés, puis
 * chaque réseau en échec avec son texte, son code (`ErrorReference`), « Reconnecter … » (comme
 * Relations) et le support quand le code y renvoie ; pastille d'erreur sans aucun réseau récupéré.
 */
export function AppSyncErrorSheetContent({
  finished,
  onClose,
  onReconnect,
}: {
  finished: AppSyncFinished;
  onClose: () => void;
  onReconnect: (key: string) => void;
}) {
  const t = useTranslations('v3App.syncSheet');
  const tError = useTranslations('landingUpload.error');
  const tApi = useTranslations('apiErrors');
  const { succeeded, failed } = finished;
  const anySuccess = succeeded.length > 0;
  const title = anySuccess
    ? succeeded.length === 1
      ? t('done.title', { network: succeeded[0].network })
      : t('done.titleMany')
    : failed.length === 1
      ? t('error.line', { network: failed[0].network })
      : t('error.titleAll');

  return (
    <Panel
      badge={
        anySuccess ? (
          <Badge tone="success">
            <Check focusable="false" size={24} weight="bold" />
          </Badge>
        ) : (
          <div aria-hidden="true" className="flex size-13 shrink-0 items-center justify-center rounded-pill bg-error-soft">
            <OctagonAlert focusable="false" className="size-[26px] text-error" />
          </div>
        )
      }
      title={title}
      actions={
        <SecondaryButton fullWidth onClick={onClose}>
          {t('done.close')}
        </SecondaryButton>
      }
    >
      {anySuccess ? (
        <p className="w-full">
          <ResultLines finished={finished} />
        </p>
      ) : null}
      {failed.map((row) => (
        <div key={row.key} role="alert" className="flex w-full flex-col items-center gap-3 border-l-4 border-error pl-4 text-left">
          {anySuccess || failed.length > 1 ? <p className="w-full font-medium text-title">{t('error.line', { network: row.network })}</p> : null}
          <p className="w-full text-subtle">{row.archive ? tApi('ERR_JOB_FAILED.body') : t(`error.${row.code}`)}</p>
          <ErrorReference code={row.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
          <SecondaryButton fullWidth onClick={() => onReconnect(row.key)}>
            {row.archive ? t('error.archiveRetry', { network: row.network }) : t('error.reconnect', { network: row.network })}
          </SecondaryButton>
          {offersSupport(row.code) ? <SupportAction context={{ code: row.code, network: row.network }} /> : null}
        </div>
      ))}
    </Panel>
  );
}

/** L'overlay de position recouvre l'app : le bandeau attend qu'il se ferme (il serait vu derrière). */
const BLOCKING_LAYER = '[data-v3-blocking-overlay]';
const LAYER_CHECK_MS = 1000;

/** Vrai quand rien ne recouvre l'écran ; ne regarde (une fois par seconde) que si `wanted`. */
function useLayerFree(wanted: boolean): boolean {
  const [free, setFree] = useState(false);
  useEffect(() => {
    setFree(false);
    if (!wanted) return;
    const isFree = () => !document.querySelector(BLOCKING_LAYER);
    if (isFree()) {
      setFree(true);
      return;
    }
    const interval = window.setInterval(() => {
      if (!isFree()) return;
      setFree(true);
      window.clearInterval(interval);
    }, LAYER_CHECK_MS);
    return () => window.clearInterval(interval);
  }, [wanted]);
  return free;
}

/** `ms` de temps visible (onglet affiché), puis `onElapsed` — le bandeau de fin part tout seul. */
function useVisibleTimeout(active: boolean, ms: number, onElapsed: () => void) {
  const callback = useRef(onElapsed);
  useEffect(() => {
    callback.current = onElapsed;
  });
  useEffect(() => {
    if (!active) return;
    let left = ms;
    let startedAt = 0;
    let timeout: number | undefined;
    const start = () => {
      startedAt = Date.now();
      timeout = window.setTimeout(() => callback.current(), left);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (timeout === undefined) start();
      } else if (timeout !== undefined) {
        window.clearTimeout(timeout);
        timeout = undefined;
        left = Math.max(0, left - (Date.now() - startedAt));
      }
    };
    if (document.visibilityState === 'visible') start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, ms]);
}

function toAppJob(entry: ProviderSyncProgress): AppSyncJob | null {
  const { progress } = entry;
  if (progress.state !== 'running' && progress.state !== 'done' && progress.state !== 'error') return null;
  if (!progress.jobKey) return null;
  const code = progress.state === 'error' && (progress.code === 'ERR_AUTH_REAUTH_REQUIRED' || progress.code === 'ERR_JOB_FAILED') ? progress.code : null;
  return {
    id: progress.jobKey,
    provider: entry.provider,
    createdAt: entry.createdAt,
    done: progress.state !== 'running',
    failed: progress.state === 'error',
    code: progress.state === 'error' ? (code ?? 'ERR_JOB_FAILED') : null,
  };
}

function archiveJob(archive: ArchiveImport): AppSyncJob | null {
  const { progress } = archive;
  if (progress.state !== 'running' && progress.state !== 'done' && progress.state !== 'error') return null;
  return {
    id: progress.jobKey ?? `import:${archive.jobId}`,
    provider: archive.network,
    createdAt: archive.createdAt,
    done: progress.state !== 'running',
    failed: progress.state === 'error',
    code: progress.state === 'error' ? 'ERR_JOB_FAILED' : null,
  };
}

/** Le dernier job d'un provider est celui de la route Résultat : `mastodon` y devient `fediverse` pour un compte Pixelfed… */
function resultFor(sources: readonly OnboardingResultSource[], provider: AppSyncProvider): OnboardingResultSource | null {
  return sources.find((source) => source.provider === provider || (provider === 'mastodon' && source.provider === 'fediverse')) ?? null;
}

type Stage = 'idle' | 'running' | 'finished' | 'closed';

/**
 * GET /api/network-sync/changes pour ces jobs (Bluesky, Mastodon), relu quand `key` change ; null
 * tant que ce n'est pas lu (ou `key` null), 'error' si la route échoue (le bandeau fait alors comme
 * avant). Aucun job à lire : une liste vide, tout de suite.
 */
function useSyncChanges(ids: readonly string[], key: string | null): SyncChanges[] | 'error' | null {
  const [read, setRead] = useState<{ key: string; value: SyncChanges[] | 'error' } | null>(null);
  const query = ids.join(',');
  useEffect(() => {
    if (!key || !query) return;
    let cancelled = false;
    void apiRequest<SyncChangesResponse>(`/api/network-sync/changes?jobs=${query}`, { cache: 'no-store' }).then((result) => {
      if (!cancelled) setRead({ key, value: result.ok ? result.data.changes : 'error' });
    });
    return () => {
      cancelled = true;
    };
  }, [key, query]);
  if (!key) return null;
  if (!query) return [];
  return read?.key === key ? read.value : null;
}

/**
 * Le suivi des syncs pour toute l'app, posé une fois par le layout de `/app` (un layout n'est pas
 * remonté entre deux onglets : un seul abonnement). Lit les marqueurs après le montage, puis suit.
 */
export function AppSyncWatcher() {
  const [initial, setInitial] = useState<{ watch: SyncWatch | null; tracked: string[]; seen: string[] } | null>(null);
  useEffect(() => {
    setInitial({ watch: readSyncWatch(), tracked: readTrackedJobs(), seen: readSeenJobs() });
  }, []);
  return initial ? <AppSyncTracker {...initial} /> : null;
}

function AppSyncTracker({ watch: initialWatch, tracked: initialTracked, seen: initialSeen }: { watch: SyncWatch | null; tracked: string[]; seen: string[] }) {
  const tNetworks = useTranslations('landingUpload.networks');
  const t = useTranslations('v3App.syncSheet');
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const { reconnect } = useViewerAccounts();

  const [watch, setWatch] = useState(initialWatch);
  const [graceOver, setGraceOver] = useState(() => watchGraceLeft(initialWatch) === 0);
  useEffect(() => {
    if (graceOver) return;
    const timeout = window.setTimeout(() => setGraceOver(true), watchGraceLeft(watch));
    return () => window.clearTimeout(timeout);
  }, [graceOver, watch]);

  // Une seule lecture du statut pour toute l'app : la même que la page d'import. Arrêtée (SSE
  // compris) dès que plus rien ne tourne ; rien de gardé ouvert si rien ne tournait à l'arrivée.
  const watchedSync = watch && !isArchiveProvider(watch.provider) ? watch.provider : null;
  const { entries, loaded, routeError } = useNetworkSyncProgresses(watchedSync && !graceOver ? watchedSync : null, {
    awaitingSince: watch ? watch.since - CLOCK_SLACK_MS : undefined,
  });
  // Les archives X et LinkedIn (04/11) : lues une fois à l'arrivée, suivies tant qu'un import tourne.
  const { archives } = useArchiveImportProgress();
  // Chaque job suivi et son avancement (la ligne de la page d'import) : syncs puis archives.
  const tracks = useMemo(() => {
    const list: { job: AppSyncJob; progress: NetworkSyncProgress }[] = [];
    for (const entry of entries) {
      const job = toAppJob(entry);
      if (job) list.push({ job, progress: entry.progress });
    }
    for (const archive of archives) {
      const job = archiveJob(archive);
      if (job) list.push({ job, progress: archive.progress });
    }
    return list;
  }, [entries, archives]);
  const jobs = useMemo(() => tracks.map((track) => track.job), [tracks]);

  const [tracked, setTracked] = useState(initialTracked);
  const [seen, setSeen] = useState(initialSeen);
  useEffect(() => {
    if (!loaded) return;
    const next = nextTrackedIds(jobs, { tracked, seen, watch });
    if (next.join() === tracked.join()) return;
    setTracked(next);
    saveTrackedJobs(next);
  }, [loaded, jobs, tracked, seen, watch]);

  const awaiting = awaitedProvider(jobs, watch, graceOver);
  // Route de statut en échec : on s'arrête sans rien dire, les jobs suivis restent pour la prochaine visite.
  const state = !loaded || routeError ? ({ kind: 'none' } as const) : appSyncSheetState(jobs, tracked, awaiting);

  const networkId = useCallback(
    (provider: AppSyncProvider): OnboardingNetworkId =>
      watch?.provider === provider
        ? watch.network
        : provider === 'youtube' || isArchiveProvider(provider)
          ? provider
          : (reconnect[provider]?.networkId ?? provider),
    [watch, reconnect],
  );

  const [stage, setStage] = useState<Stage>('idle');
  // Les réseaux du bandeau de fin, figés à son passage : vu dès qu'il s'affiche, ses jobs sortent
  // aussitôt des jobs suivis (il ne se viderait pas sous les yeux).
  const [ended, setEnded] = useState<{ succeeded: AppSyncJob[]; failed: AppSyncJob[] }>({ succeeded: [], failed: [] });
  const [filled, setFilled] = useState<Record<string, boolean>>({});
  const lines: AppSyncSheetLine[] = [];
  if (state.kind === 'running' || state.kind === 'finished') {
    const trackedJobs = state.kind === 'running' ? state.jobs : [...state.succeeded, ...state.failed];
    for (const job of trackedJobs) {
      const track = tracks.find((candidate) => candidate.job.id === job.id);
      if (track) lines.push({ key: job.id, network: tNetworks(networkId(job.provider)), progress: track.progress });
    }
    if (state.kind === 'running' && state.awaiting) {
      lines.push({ key: `awaiting:${state.awaiting}`, network: tNetworks(networkId(state.awaiting)), progress: { state: 'starting' } });
    }
  }
  const allFilled = lines.length > 0 && lines.every((line) => filled[line.key]);

  // Membre qui revient (05/11) : un réseau Bluesky ou Mastodon déjà importé n'a pas de barre,
  // le seul « Récupération de vos contacts en cours… » (aussi tant qu'on ne sait pas). Lu une fois les
  // jobs du détour visibles (`firstImport` est juste dès le départ).
  const runningJobs = state.kind === 'running' ? state.jobs : [];
  const runningIds = syncChangesJobIds(runningJobs);
  const runningRead = state.kind === 'running' && !!watch && !watch.dismissed;
  const runningChanges = useSyncChanges(runningIds, runningRead ? `running:${runningIds.join(',')}` : null);
  const compact = !runningBarsWanted(runningJobs, runningChanges);

  useEffect(() => {
    if (stage === 'closed') return;
    if (state.kind === 'none') {
      // Route de statut en échec pendant le bandeau « en cours » : il part, sans rien dire.
      if (stage === 'running') setStage('idle');
      // Plus rien à attendre pour le détour (mise en file ratée, job déjà vu) : on l'oublie.
      if (loaded && watch && graceOver) {
        saveSyncWatch(null);
        setWatch(null);
      }
      return;
    }
    if (stage === 'idle' && state.kind === 'running' && watch && !watch.dismissed) setStage('running');
    // Sans barre (`compact`), rien à laisser se remplir : la fin passe tout de suite.
    if (state.kind === 'finished' && (stage === 'idle' || (stage === 'running' && (allFilled || compact)))) {
      setEnded({ succeeded: state.succeeded, failed: state.failed });
      setStage('finished');
    }
    // `state` est relu à chaque passage : seuls son genre et les barres pleines décident.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, state.kind, watch, loaded, graceOver, allFilled, compact]);

  const shown = useLayerFree(stage === 'running' || stage === 'finished');

  const { succeeded, failed } = ended;
  const name = (provider: AppSyncProvider) => tNetworks(networkId(provider));

  // La différence des réseaux déjà importés (05/11), lue à la fin ; le bandeau attend
  // qu'elle soit lue pour s'afficher (il pourrait n'avoir rien à dire). Route illisible : les totaux.
  const finishedIds = syncChangesJobIds(succeeded);
  const finishedChanges = useSyncChanges(finishedIds, stage === 'finished' ? `finished:${finishedIds.join(',')}` : null);
  const changesReady = finishedChanges !== null;
  const changesList = Array.isArray(finishedChanges) ? finishedChanges : null;
  const rowChanges = (provider: AppSyncProvider) => returningChanges(changesList, provider);
  const needsTotals = succeeded.some((job) => rowChanges(job.provider) === null);
  const silent = stage === 'finished' && changesReady && finishedBannerSilent(succeeded, failed, changesList);
  const visible = shown && (stage === 'running' || (stage === 'finished' && changesReady && !silent));

  // Reconnexion automatique (A1, Fanny, 17/12) : une récupération finie qui apporte des contacts → « tout
  // suivre », une fois par fin de récupération (vue ou non). Le serveur relit le réglage (false : rien) ; le
  // job part sans sheet, son bandeau est celui de Relations. Pas de deuxième suivi du statut ici.
  const store = useAppStatus()?.store ?? null;
  const autoFollowedFor = useRef<string | null>(null);
  useEffect(() => {
    if (stage !== 'finished' || !changesReady) return;
    const key = succeeded.map((job) => job.id).join(',');
    if (!key || autoFollowedFor.current === key) return;
    autoFollowedFor.current = key;
    if (syncDoneBringsContacts(succeeded, changesList)) void startAutomaticFollow('sync_done', store);
  }, [stage, changesReady, succeeded, changesList, store]);

  // Les chiffres de l'écran Résultat, lus quand le bandeau de fin s'affiche avec un réseau récupéré
  // dont on montre le total (premier import, YouTube, archive).
  const [results, setResults] = useState<OnboardingResultSource[] | 'error' | null>(null);
  const readResults = stage === 'finished' && shown && changesReady && needsTotals;
  const finished: AppSyncFinished = {
    loading: succeeded.length > 0 && (!changesReady || (needsTotals && results === null)),
    failedResults: needsTotals && results === 'error',
    succeeded: succeeded.map((job) => ({
      key: job.id,
      network: name(job.provider),
      source: Array.isArray(results) ? resultFor(results, job.provider) : null,
      changes: rowChanges(job.provider),
    })),
    failed: failed.map((job) => ({ key: job.id, network: name(job.provider), code: job.code ?? 'ERR_JOB_FAILED', archive: isArchiveProvider(job.provider) })),
  };

  /** Le bandeau de fin est vu : ses jobs ne le redonneront plus, ni ici ni après un rechargement. */
  const markSeen = useCallback(() => {
    markJobsSeen(tracked);
    setSeen((previous) => [...previous, ...tracked]);
    saveTrackedJobs([]);
    saveSyncWatch(null);
  }, [tracked]);

  // Rien à dire (réseaux déjà importés, rien de changé) : pas de bandeau, ses jobs sont vus quand même.
  useEffect(() => {
    if (!silent) return;
    markSeen();
    setWatch(null);
    setStage('closed');
  }, [silent, markSeen]);

  // Umami : une vue par bandeau montré ; le bandeau de fin compte comme vu dès qu'il s'affiche.
  const viewed = useRef<{ running: boolean; finished: boolean }>({ running: false, finished: false });
  useEffect(() => {
    if (!visible) return;
    if (stage === 'running' && !viewed.current.running) {
      viewed.current.running = true;
      trackUmami('app_sync_progress_view', { networks: syncUmamiNetworks(lines.map((line) => networkFromKey(line.key))) });
    }
    if (stage === 'finished' && !viewed.current.finished) {
      viewed.current.finished = true;
      markSeen();
      if (succeeded.length > 0) trackUmami('app_sync_done_view', { networks: syncUmamiNetworks(succeeded.map((job) => networkId(job.provider))) });
      for (const job of failed) trackUmami('app_sync_error_view', { network: syncUmamiNetwork(networkId(job.provider)), code: job.code ?? 'ERR_JOB_FAILED' });
    }
    // Les lignes et les jobs sont relus au moment de la vue seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, stage]);

  function networkFromKey(key: string): OnboardingNetworkId {
    if (key.startsWith('awaiting:')) return networkId(key.slice('awaiting:'.length) as AppSyncProvider);
    const job = jobs.find((candidate) => candidate.id === key);
    return job ? networkId(job.provider) : 'bluesky';
  }

  const [errorSheetOpen, setErrorSheetOpen] = useState(false);
  const hide = () => {
    setErrorSheetOpen(false);
    setWatch(null);
    setStage('closed');
  };

  // Bandeau de fin sans échec : il part tout seul, 10 s de temps visible après ses chiffres.
  const autoHide = stage === 'finished' && visible && failed.length === 0 && !finished.loading;
  useVisibleTimeout(autoHide, DONE_BANNER_MS, hide);

  const close = () => {
    if (stage === 'running') {
      trackUmami('app_sync_progress_close');
      if (watch) {
        const dismissed = { ...watch, dismissed: true };
        saveSyncWatch(dismissed);
        setWatch(dismissed);
      }
      setStage('idle');
      return;
    }
    trackUmami(succeeded.length > 0 && failed.length === 0 ? 'app_sync_done_close' : 'app_sync_error_close');
    hide();
  };

  const open = () => {
    if (failed.length > 0) {
      setErrorSheetOpen(true);
      return;
    }
    trackUmami('app_sync_done_relations_click');
    hide();
    // Relations, sur l'onglet de ce qui a changé pour un membre qui revient (05/11). Déjà sur
    // Relations : ses listes sont lues au montage, seule une relecture de la page montre les nouveaux
    // contacts (une archive importée depuis Relations y revient).
    const target = bannerRelationsPath(finished);
    if (pathname === V3_APP_NETWORK_PATH) window.location.assign(window.location.pathname + target.slice(V3_APP_NETWORK_PATH.length));
    else router.push(target);
  };

  const reconnectJob = async (key: string) => {
    const job = failed.find((candidate) => candidate.id === key);
    if (!job) return;
    trackUmami('app_sync_error_reconnect_click', { network: syncUmamiNetwork(networkId(job.provider)) });
    hide();
    const provider = job.provider;
    // Une archive en échec se redépose : l'écran de dépôt des Réglages (retour sur Relations si l'on y est).
    if (isArchiveProvider(provider)) {
      router.push(archivePagePath(provider, pathname.startsWith(V3_APP_NETWORK_PATH) ? 'relations' : 'settings'));
      return;
    }
    // Même chemin que « Reconnecter … » de Relations : retour sur cet écran, le bandeau suit le nouveau job.
    markAppReturn(appReturnTargetForPath(pathname));
    const target = provider === 'youtube' ? { networkId: 'youtube' as const, input: '' } : reconnect[provider];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const onLineFilled = useCallback(
    (key: string, value: boolean) => setFilled((previous) => (previous[key] === value ? previous : { ...previous, [key]: value })),
    [],
  );

  if (!visible || (stage !== 'running' && stage !== 'finished')) return null;
  return (
    <>
      {readResults ? <ResultsReader onResults={setResults} /> : null}
      {/* Dans la colonne des bandeaux du haut (layout de `/app`), le premier ; `data-v3-top-banner` : la bulle
          d'une astuce se pose sous lui. */}
      <div data-v3-top-banner="" className="pointer-events-auto w-full max-w-[380px]">
        <AppSyncBannerContent
          view={stage === 'running' ? { kind: 'running', lines, compact } : { kind: 'finished', ...finished }}
          onLineFilled={onLineFilled}
          onOpen={open}
          onClose={close}
        />
      </div>
      <BottomSheet open={errorSheetOpen} onOpenChange={(next) => (next ? undefined : close())} label={t('label')}>
        <AppSyncErrorSheetContent finished={finished} onClose={close} onReconnect={reconnectJob} />
      </BottomSheet>
    </>
  );
}

/** GET /api/onboarding/results, lu au montage (useOnboardingResults) : monté quand le bandeau de fin s'affiche. */
function ResultsReader({ onResults }: { onResults: (results: OnboardingResultSource[] | 'error' | null) => void }) {
  const { state } = useOnboardingResults();
  const value = state.status === 'ready' ? state.sources : state.status === 'error' ? 'error' : null;
  useEffect(() => onResults(value), [value, onResults]);
  return null;
}

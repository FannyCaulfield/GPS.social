'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import { nextCommunityFilter } from '@/lib/v3/relations';
import { AppHeader } from '@/components/v3/AppHeader';
import { ConnectNetworkBlock } from '@/components/v3/relations/ConnectNetworkBlock';
import { ContactRow } from '@/components/v3/relations/ContactRow';
import { ContactRowSkeleton } from '@/components/v3/relations/ContactRowSkeleton';
import { FollowersCommunities } from '@/components/v3/relations/FollowersCommunities';
import { FollowJobSheet, FollowJobSheetContent, type FollowJobSheetContentProps } from '@/components/v3/relations/FollowJobSheet';
import { ProfilePanelFrame, ProfileSheet, ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import { RelationsMapModal } from '@/components/v3/map/RelationsMapModal';
import { ViewerAccountsProvider } from '@/components/v3/ViewerAccountsProvider';
import { AutoFollowConfirm, AutoFollowNote, FollowJobBanner, ReauthBanner } from '@/components/v3/relations/RelationsBanners';
import { RelationsEmptyState } from '@/components/v3/relations/RelationsEmptyState';
import { RelationsSubHeader } from '@/components/v3/relations/RelationsSubHeader';
import { RelationsTitle } from '@/components/v3/relations/RelationsTitle';
import { RelationTabs } from '@/components/v3/relations/RelationTabs';
import { RelationsSectionTitle, RelationsShowMore } from '@/components/v3/relations/RelationsSections';
import { UnfollowConfirmContent, UnfollowJobSheetContent, type UnfollowJobSheetContentProps } from '@/components/v3/relations/UnfollowSheets';
import { UnreachableSheet, UnreachableSheetContent, type UnreachableSheetContentProps } from '@/components/v3/relations/UnreachableSheet';
import { FollowSelectionBar, SelectionToolbar } from '@/components/v3/relations/Selection';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import type { FollowJobView } from '@/lib/types/followJob';
import type { MyNetworkFollowTarget, MyNetworkItem, MyNetworkTab } from '@/lib/types/myNetwork';
import type { UnfollowJobView } from '@/lib/types/unfollowJob';

/*
 * Relations v3 (/app/network) : tous les états des composants de src/components/v3/relations,
 * dessinés et inventés. Données fictives.
 */

const noop = () => undefined;

export function item(overrides: Partial<MyNetworkItem> & Pick<MyNetworkItem, 'id'>): MyNetworkItem {
  return {
    name: 'Prof. Martin',
    avatarUrl: null,
    community: 7,
    relation: 'follows_you',
    accounts: [
      { network: 'mastodon', accountId: '1', handle: 'martin', instance: 'piaille.fr', followedViaGps: false },
      { network: 'bluesky', accountId: 'did:plc:x', handle: 'martin.bsky.social', instance: null, followedViaGps: false },
      { network: 'twitter', accountId: '42', handle: 'martin', instance: null, followedViaGps: false },
    ],
    follow: null,
    becameFollowableAt: null,
    commonRelations: null,
    ...overrides,
  };
}

function toFollow(id: string, status: MyNetworkFollowTarget['status'], overrides: Partial<MyNetworkItem> = {}): MyNetworkItem {
  return item({
    id,
    relation: 'following',
    follow: { identityId: id, nodeId: null, targets: [{ network: 'bluesky', accountId: 'did:plc:x', handle: 'martin.bsky.social', instance: null, status }] },
    ...overrides,
  });
}

/** Contact dont l'instance Mastodon ne répond plus (051). */
function instanceDown(id: string, name: string, host: string): MyNetworkItem {
  return item({
    id,
    name,
    relation: 'following',
    follow: { identityId: id, nodeId: null, targets: [{ network: 'mastodon', accountId: '1', handle: 'mangeon4', instance: host, status: 'instance_down' }] },
  });
}

const PREVIEW = [
  toFollow('p1', 'available', { name: 'Lise Dubois', community: 2 }),
  toFollow('p2', 'available', { name: 'Sophie_Green', community: 1 }),
  toFollow('p3', 'available', { name: 'Marc_Journalist', community: 3 }),
];

function job(overrides: Partial<FollowJobView>): FollowJobView {
  return {
    triggeredBy: null,
    finishedAt: null,
    jobId: 'demo',
    state: 'running',
    total: 40,
    done: 12,
    resolving: false,
    counts: {},
    resumeAt: null,
    reauthProvider: null,
    errorCode: null,
    ...overrides,
  };
}

const JOBS: { label: string; props: Pick<FollowJobSheetContentProps, 'job' | 'launchError' | 'retrying'> }[] = [
  { label: 'la demande part — dès le clic sur « Suivre », avant la réponse (28/12)', props: { job: null, retrying: true } },
  { label: 'running — 12 / 40', props: { job: job({ state: 'running' }) } },
  { label: 'running — gros job Mastodon : temps restant et limite de 400 / jour (30/09)', props: { job: job({ state: 'running', total: 426, done: 150, counts: { mastodon: { followed: 140, pending: 279 }, bluesky: { followed: 7 } } }) } },
  { label: 'running — gros job Bluesky : temps restant en heures et plafond de 400 / jour (18/12)', props: { job: job({ state: 'running', total: 650, done: 50, counts: { bluesky: { followed: 50, pending: 600 } } }) } },
  { label: 'running — resolving (« tout suivre » en préparation)', props: { job: job({ state: 'running', resolving: true, done: 0 }) } },
  { label: 'done — maquette modale-success, 3 abonnements', props: { job: job({ state: 'done', total: 3, done: 3, counts: { bluesky: { followed: 2 }, mastodon: { followed: 1 } } }) } },
  {
    label: 'partial — échecs passagers (Réessayer) et un compte introuvable',
    props: { job: job({ state: 'partial', total: 40, done: 40, counts: { bluesky: { followed: 30, failed_retry: 2 }, mastodon: { followed: 7, unavailable: 1 } } }) },
  },
  { label: 'partial — seulement des comptes introuvables', props: { job: job({ state: 'partial', total: 5, done: 5, counts: { bluesky: { followed: 4, unavailable: 1 } } }) } },
  {
    label: 'partial — introuvables, injoignables depuis piaille.fr, instances qui ne répondent pas (050, 051, inventé)',
    props: { job: job({ state: 'partial', total: 33, done: 33, counts: { bluesky: { followed: 12 }, mastodon: { followed: 10, unavailable: 2, unreachable: 6, instance_down: 3 } } }) },
  },
  {
    label: 'partial — introuvables et injoignables depuis piaille.fr (050, inventé)',
    props: { job: job({ state: 'partial', total: 30, done: 30, counts: { bluesky: { followed: 12 }, mastodon: { followed: 10, unavailable: 2, unreachable: 6 } } }) },
  },
  { label: 'paused — reprise à une heure donnée', props: { job: job({ state: 'paused', resumeAt: '2026-09-29T14:00:00Z', counts: { bluesky: { followed: 12, pending: 28 } } }) } },
  { label: 'paused — plafond Bluesky par jour : reprise un autre jour (18/12)', props: { job: job({ state: 'paused', resumeAt: '2099-01-02T09:30:00Z', counts: { bluesky: { followed: 400, pending: 250 } } }) } },
  { label: 'failed — ERR_JOB_FAILED', props: { job: job({ state: 'failed', done: 40, errorCode: 'ERR_JOB_FAILED' }) } },
  {
    label: 'failed — pas notre faute : seulement des instances qui ne répondent pas, injoignables, introuvables (30/09, inventé)',
    props: { job: job({ state: 'failed', total: 6, done: 6, counts: { mastodon: { instance_down: 3, unreachable: 2 }, bluesky: { unavailable: 1 } } }) },
  },
  {
    label: 'failed — échecs passagers ET instances qui ne répondent pas : carte d\'erreur + détail',
    props: { job: job({ state: 'failed', total: 5, done: 5, errorCode: 'ERR_JOB_FAILED', counts: { mastodon: { failed_retry: 2, instance_down: 3 } } }) },
  },
  {
    label: 'needs_reauth — Bluesky, 22 restent',
    props: { job: job({ state: 'needs_reauth', reauthProvider: 'bluesky', errorCode: 'ERR_AUTH_REAUTH_REQUIRED', counts: { bluesky: { followed: 18, pending: 22 } } }) },
  },
  {
    label: 'cancelled — reconnexion automatique désactivée (054), 18 faits, le reste sauté',
    props: { job: job({ state: 'cancelled', triggeredBy: 'automatic_reconnect', total: 40, done: 40, counts: { bluesky: { followed: 18, skipped: 22 } } }) },
  },
  { label: 'échec au lancement — 503 (file fermée, FOLLOW_JOBS_ENABLED)', props: { job: null, launchError: 'ERR_SRV_UNAVAILABLE' } },
  { label: 'échec au lancement — hors ligne', props: { job: null, launchError: 'ERR_NET_OFFLINE' } },
];

function unfollowJob(overrides: Partial<UnfollowJobView>): UnfollowJobView {
  return {
    jobId: 'u1',
    identityId: 'i1',
    state: 'running',
    total: 2,
    done: 0,
    counts: { bluesky: { pending: 1 }, mastodon: { pending: 1 } },
    resumeAt: null,
    reauthProvider: null,
    errorCode: null,
    finishedAt: null,
    ...overrides,
  };
}

/** « Ne plus suivre » (U3) : les états de la sheet du retrait. Non dessinés, dérivés de FollowJobSheet. */
const UNFOLLOW_JOBS: { label: string; props: Pick<UnfollowJobSheetContentProps, 'job' | 'launchError'> }[] = [
  { label: 'running — Bluesky et Mastodon ; la même dès la confirmation, avant la réponse (28/12)', props: { job: unfollowJob({}) } },
  { label: 'done — retiré sur Bluesky et Mastodon (« déjà plus suivi » compte comme retiré)', props: { job: unfollowJob({ state: 'done', done: 2, counts: { bluesky: { unfollowed: 1 }, mastodon: { not_following: 1 } } }) } },
  { label: 'done — un seul réseau', props: { job: unfollowJob({ state: 'done', total: 1, done: 1, counts: { bluesky: { unfollowed: 1 } } }) } },
  { label: 'done — suivie par l’archive X seule (aucun réseau visé, la marque suffit)', props: { job: unfollowJob({ state: 'done', total: 0, done: 0, counts: {} }) } },
  { label: 'partial — retiré sur Bluesky, échec passager sur Mastodon (Réessayer)', props: { job: unfollowJob({ state: 'partial', done: 2, counts: { bluesky: { unfollowed: 1 }, mastodon: { failed_retry: 1 } } }) } },
  { label: 'paused — rate limit, reprise à une heure donnée', props: { job: unfollowJob({ state: 'paused', resumeAt: '2026-10-21T14:00:00Z' }) } },
  { label: 'failed — ERR_JOB_FAILED', props: { job: unfollowJob({ state: 'failed', done: 2, errorCode: 'ERR_JOB_FAILED', counts: { bluesky: { failed_retry: 1 }, mastodon: { failed_retry: 1 } } }) } },
  {
    label: 'needs_reauth — Mastodon',
    props: { job: unfollowJob({ state: 'needs_reauth', reauthProvider: 'mastodon', errorCode: 'ERR_AUTH_REAUTH_REQUIRED', done: 2, counts: { bluesky: { unfollowed: 1 }, mastodon: { skipped: 1 } } }) },
  },
  { label: 'échec au lancement — 503 (file fermée, UNFOLLOW_ENABLED)', props: { job: null, launchError: 'ERR_SRV_UNAVAILABLE' } },
  { label: 'échec au lancement — hors ligne', props: { job: null, launchError: 'ERR_NET_OFFLINE' } },
];

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

/** Colonne de la largeur de la maquette, sur le fond de page. */
function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page', className)}>{children}</div>;
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet">{children}</div>;
}

const COMMUNITY_STATS = [
  { community: 7, percentage: 34 },
  { community: 1, percentage: 22 },
  { community: 0, percentage: 18 },
  { community: 2, percentage: 14 },
  { community: 9, percentage: 12 },
  { community: 3, percentage: 9 },
  { community: 4, percentage: 6 },
  { community: 5, percentage: 4 },
  { community: 6, percentage: 3 },
  { community: 8, percentage: 1 },
]

function LiveCommunityFilter() {
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <Screen className="py-3">
      <FollowersCommunities
        stats={COMMUNITY_STATS}
        selected={selected}
        onSelect={(community) => setSelected((current) => nextCommunityFilter(current, community))}
        onClear={() => setSelected(null)}
      />
    </Screen>
  );
}

function LiveTabs() {
  const [active, setActive] = useState<MyNetworkTab>('to_follow');
  return (
    <RelationTabs
      tabs={[{ id: 'to_follow', dot: true }, { id: 'mutual' }, { id: 'following' }, { id: 'followers' }]}
      active={active}
      onChange={setActive}
      panelId="demo-relations-panel"
    />
  );
}

function LiveSelection() {
  const rows = [toFollow('s1', 'available'), toFollow('s2', 'available', { name: 'Lise Dubois', community: 2 }), toFollow('s3', 'unavailable', { name: 'Old_account' })];
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const selectable = rows.filter((row) => row.follow?.targets.some((target) => target.status !== 'unavailable'));
  return (
    <Screen className="flex flex-col gap-3 pt-3">
      <SelectionToolbar
        selecting={selecting}
        onStart={() => setSelecting(true)}
        onSelectAll={() => setSelected(selectable.map((row) => row.id))}
        onCancel={() => {
          setSelecting(false);
          setSelected([]);
        }}
      />
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            {selecting ? (
              <ContactRow
                mode="select"
                item={row}
                selected={selected.includes(row.id)}
                selectable={selectable.includes(row)}
                onToggle={() => setSelected((ids) => (ids.includes(row.id) ? ids.filter((id) => id !== row.id) : [...ids, row.id]))}
              />
            ) : (
              <ContactRow mode="add" item={row} followState={row.id === 's3' ? 'unavailable' : 'available'} onFollow={noop} onOpen={noop} />
            )}
          </li>
        ))}
      </ul>
      {selecting ? <FollowSelectionBar count={selected.length} onFollow={noop} /> : null}
    </Screen>
  );
}

function LiveSheets() {
  const [profile, setProfile] = useState<MyNetworkItem | null>(null);
  const [jobOpen, setJobOpen] = useState(false);
  // Le clic sur « Suivre », avec la réponse du serveur 1,5 s plus tard : la sheet est là dès le clic (28/12).
  const [launching, setLaunching] = useState(false);
  const launch = () => {
    setProfile(null);
    setLaunching(true);
    window.setTimeout(() => {
      setLaunching(false);
      setJobOpen(true);
    }, 1500);
  };
  return (
    <div className="flex flex-wrap gap-4">
      <SecondaryButton backdrop="page" onClick={() => setProfile(item({ id: 'live', relation: 'mutual' }))}>
        Ouvrir une carte de profil
      </SecondaryButton>
      <SecondaryButton backdrop="page" onClick={() => setJobOpen(true)}>
        Ouvrir la sheet du job (en cours)
      </SecondaryButton>
      <ProfileSheet item={profile} onOpenChange={(open) => !open && setProfile(null)} action={{ label: 'Suivre', onClick: launch }} />
      <FollowJobSheet
        open={jobOpen}
        retrying={launching}
        onOpenChange={setJobOpen}
        job={job({ state: 'running' })}
        onContinue={() => setJobOpen(false)}
        onClose={() => setJobOpen(false)}
        onRetry={noop}
        onReconnect={noop}
      />
    </div>
  );
}

/** À suivre avec intertitres (052, proposition) : nouveaux depuis la dernière visite, puis le reste. */
function ToFollowSections() {
  const t = useTranslations('v3Relations.sections');
  const fresh = [
    toFollow('n1', 'available', { name: 'Lise Dubois', community: 2 }),
    toFollow('n2', 'available', { name: 'Sophie_Green', community: 1 }),
    toFollow('n3', 'available', { name: 'Marc_Journalist', community: 3 }),
  ];
  const older = [toFollow('o1', 'available'), toFollow('o2', 'failed_retry', { name: 'Paul Boulet', community: 4 })];
  return (
    <Screen>
      <RelationsSectionTitle tone="new">{t('newSinceVisit', { count: 12 })}</RelationsSectionTitle>
      {fresh.map((row) => (
        <ContactRow key={row.id} mode="add" item={row} followState="available" onFollow={noop} onOpen={noop} />
      ))}
      <RelationsSectionTitle>{t('alreadyListed')}</RelationsSectionTitle>
      {older.map((row) => (
        <ContactRow key={row.id} mode="add" item={row} followState={row.id === 'o2' ? 'failed_retry' : 'available'} onFollow={noop} onOpen={noop} />
      ))}
    </Screen>
  );
}

/**
 * « À suivre » en reconnexion automatique (17/12) : l'onglet à gauche, la ligne en tête ; un suivi en cours,
 * son bandeau dessous ; le bloc « Connectez-vous » d'un réseau non lié ; la sélection et « Suivre » restent.
 */
function ToFollowAuto({
  running = false,
  connect = false,
  confirm = null,
  panelId,
}: {
  running?: boolean;
  connect?: boolean;
  /** La question « on continue ? » (18/12) à la place de la ligne : `idle` (cliquable : envoi simulé), `sending`. */
  confirm?: 'idle' | 'sending' | null;
  panelId: string;
}) {
  const [busy, setBusy] = useState<'yes' | 'no' | null>(confirm === 'sending' ? 'yes' : null);
  const [answered, setAnswered] = useState(false);
  const answer = (value: 'yes' | 'no') => {
    setBusy(value);
    window.setTimeout(() => {
      setBusy(null);
      setAnswered(true);
    }, 1200);
  };
  return (
    <Screen className="pt-3">
      <RelationTabs
        tabs={[{ id: 'to_follow', tip: 'relations_to_follow', tipVariant: 'auto' }, { id: 'mutual' }, { id: 'following' }, { id: 'followers' }]}
        active="to_follow"
        onChange={noop}
        panelId={panelId}
      />
      <div className="pt-4">
        {confirm && !answered ? (
          <AutoFollowConfirm busy={busy} onYes={() => answer('yes')} onNo={() => answer('no')} className="mb-3" />
        ) : (
          <AutoFollowNote running={running} className="mb-3" />
        )}
        {running ? <FollowJobBanner job={job({ state: 'running', total: 12, done: 4, counts: { mastodon: { followed: 4, pending: 8 } } })} onOpen={noop} className="mb-3" /> : null}
        {connect ? <ConnectNetworkBlock block={{ network: 'bluesky', count: 26, preview: PREVIEW }} onConnect={noop} className="mx-1.5 mb-4" /> : null}
        <ContactRow mode="add" item={toFollow('auto1', 'available', { name: 'Lise Dubois', community: 2 })} followState={running ? 'pending' : 'available'} onFollow={noop} onOpen={noop} />
        <ContactRow mode="add" item={toFollow('auto2', 'failed_retry', { name: 'Paul Boulet', community: 4 })} followState="failed_retry" onFollow={noop} onOpen={noop} />
      </div>
    </Screen>
  );
}

/** Suivi avec « Suivis ces 7 derniers jours » (052, proposition) : 20 lignes puis « Voir les N autres ». */
function FollowingSections() {
  const t = useTranslations('v3Relations.sections');
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const recent = ['r1', 'r2', 'r3'].map((id, index) =>
    item({ id, name: ['Lise Dubois', 'Sophie_Green', 'Marc_Journalist'][index], community: index + 1, relation: 'following' }),
  );
  const more = ['r4', 'r5'].map((id) => item({ id, name: `Suivi récent ${id}`, relation: 'following' }));
  return (
    <Screen>
      <RelationsSectionTitle tone="new">{t('recentFollows', { count: 400 })}</RelationsSectionTitle>
      <div id={listId}>
        {[...recent, ...(expanded ? more : [])].map((row) => (
          <ContactRow key={row.id} mode="added" item={row} onOpen={noop} />
        ))}
      </div>
      {!expanded ? <RelationsShowMore controls={listId} onClick={() => setExpanded(true)}>{t('showMore', { count: 380 })}</RelationsShowMore> : null}
      <RelationsSectionTitle>{t('allFollows')}</RelationsSectionTitle>
      <ContactRow mode="added" item={item({ id: 'f1', relation: 'mutual' })} onOpen={noop} />
      <ContactRow mode="added" item={item({ id: 'f2', name: 'Carnet Academia', community: 4 })} onOpen={noop} />
    </Screen>
  );
}

/** Ligne injoignable dont le texte ouvre l'explication, en vrai (portail, voile). */
function LiveUnreachable() {
  const [target, setTarget] = useState<Omit<UnreachableSheetContentProps, 'onClose'> | null>(null);
  return (
    <Screen>
      <ContactRow
        mode="add"
        item={toFollow('u1', 'unreachable', { name: 'Pierre Boulet', community: 7 })}
        followState="unreachable"
        instance="piaille.fr"
        onFollow={noop}
        onOpen={noop}
        onExplain={() => setTarget({ name: 'Pierre Boulet', instance: 'piaille.fr', targetInstance: 'social.sciences.re' })}
      />
      <ContactRow
        mode="add"
        item={toFollow('u2', 'unreachable', { name: 'Carnet Academia', community: 7 })}
        followState="unreachable"
        instance="mastodon.iriseden.eu"
        onFollow={noop}
        onOpen={noop}
        onExplain={() => setTarget({ name: 'Carnet Academia', instance: 'mastodon.iriseden.eu', targetInstance: 'social.sciences.re' })}
      />
      <ContactRow
        mode="add"
        item={instanceDown('u3', 'Marie Angeon', 'mastouille.fr')}
        followState="instance_down"
        instance="piaille.fr"
        onFollow={noop}
        onOpen={noop}
        onExplain={() => setTarget({ kind: 'instance_down', name: 'Marie Angeon', instance: 'piaille.fr', targetInstance: 'mastouille.fr' })}
      />
      <UnreachableSheet target={target} onOpenChange={(open) => !open && setTarget(null)} />
    </Screen>
  );
}

export function RelationsParts() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo label="AppHeader" note="Figma Header+status bar (1:4104). Loupe : lien vers /app/search (états dans la section Recherche).">
        <Screen>
          <AppHeader />
        </Screen>
      </Demo>

      <Demo label="RelationsSubHeader — auto (prise branchée), + N connu">
        <Screen>
          <RelationsSubHeader accounts={57_700_000} newLast24h={24005} autoReconnect settingsHref="/app/settings" />
        </Screen>
      </Demo>
      <Demo label="RelationsSubHeader — Off (prise débranchée), + N affiché quand même" note="Décidé le 29/09 : « + N » dans les deux variantes.">
        <Screen>
          <RelationsSubHeader accounts={57_700_000} newLast24h={24005} autoReconnect={false} settingsHref="/app/settings" />
        </Screen>
      </Demo>
      <Demo
        label="RelationsSubHeader — l’infobulle de la prise (desktop, au survol ou au focus du clavier), activée puis désactivée"
        note="16/11 ; non dessinée : l’apparence de l’infobulle d’une bulle de la carte (SubTooltip). La prise mène à « Mes données » des Réglages. Sous 1024 px : pas d’infobulle, l’aria-label reste. Survoler la prise (fenêtre de 1024 px et plus)."
      >
        <Screen>
          <div className="flex flex-col gap-24 pb-24">
            <RelationsSubHeader accounts={57_700_000} newLast24h={24005} autoReconnect settingsHref="/app/settings?section=data#settings-data" />
            <RelationsSubHeader accounts={57_700_000} newLast24h={24005} autoReconnect={false} settingsHref="/app/settings?section=data#settings-data" />
          </div>
        </Screen>
      </Demo>
      <Demo label="RelationsSubHeader — newLast24h omis par la route">
        <Screen>
          <RelationsSubHeader accounts={57_700_000} autoReconnect settingsHref="/app/settings" />
        </Screen>
      </Demo>
      <Demo label="RelationsSubHeader — /api/stats/total en échec (cas 10)" note="Toute la bande disparaît, prise comprise (01/10) : rien ne s'affiche ici.">
        <Screen>
          <RelationsSubHeader accounts={null} autoReconnect={false} settingsHref="/app/settings" />
        </Screen>
      </Demo>

      <Demo label="RelationsTitle — sans chiffres / « (133/332) » / job de follow en cours (cercle)" note="Rien de reconnectable (0/0) : pas de chiffres.">
        <Screen className="flex flex-col gap-3 py-3">
          <RelationsTitle />
          <RelationsTitle counts={{ reconnected: 133, reconnectable: 332 }} />
          <RelationsTitle counts={{ reconnected: 1250, reconnectable: 4317 }} jobRunning onOpenJob={noop} />
        </Screen>
      </Demo>

      <Demo label="RelationTabs — reconnexion auto désactivée (4 onglets, point sur À suivre)" note="Flèches, Début, Fin au clavier.">
        <Screen className="py-3">
          <LiveTabs />
        </Screen>
      </Demo>
      <Demo label="RelationTabs — reconnexion auto activée, À suivre vide (3 onglets, arrivée sur Suivi)">
        <Screen className="py-3">
          <RelationTabs tabs={[{ id: 'mutual' }, { id: 'following' }, { id: 'followers' }]} active="following" onChange={noop} panelId="demo-relations-panel-2" />
        </Screen>
      </Demo>
      <Demo
        label="À suivre en reconnexion automatique — la ligne en tête (17/12)"
        note="Non dessinée. L'onglet paraît s'il n'est pas vide ; l'arrivée reste Suivi. « Suivre » et la sélection restent."
      >
        <ToFollowAuto panelId="demo-relations-panel-auto-1" />
      </Demo>
      <Demo label="À suivre en reconnexion automatique — avec le bloc « Connectez-vous »">
        <ToFollowAuto connect panelId="demo-relations-panel-auto-2" />
      </Demo>
      <Demo
        label="À suivre — la question « on continue ? » (18/12)"
        note="Non dessinée. Réglage allumé avant la livraison : une fois, après les astuces ; l'écran est celui du mode manuel tant qu'elle attend. Les boutons simulent l'envoi puis la ligne d'après « Oui »."
      >
        <ToFollowAuto confirm="idle" panelId="demo-relations-panel-auto-4" />
      </Demo>
      <Demo label="À suivre — la question « on continue ? », réponse en cours d'envoi">
        <ToFollowAuto confirm="sending" panelId="demo-relations-panel-auto-5" />
      </Demo>
      <Demo label="À suivre en reconnexion automatique — un suivi en cours" note="La ligne le dit ; l'avancement est dans le bandeau du suivi, dessous (rien de dupliqué).">
        <ToFollowAuto running panelId="demo-relations-panel-auto-3" />
      </Demo>

      <Demo label="FollowersCommunities — les 10 communautés, 5 puis « Voir plus »" note="Noms et teintes : le catalogue de la version (C6, graph.communities) ; ici celui des pages de travail.">
        <Screen className="py-3">
          <FollowersCommunities
            stats={COMMUNITY_STATS}
          />
        </Screen>
      </Demo>

      <Demo
        label="FollowersCommunities — pastilles cliquables (090) : sans filtre, puis filtre posé"
        note="Non dessiné. Un clic coche la pastille (fond plein de sa communauté) et réduit Vous suit ; un second clic, ou « ✕ Toutes », l'enlève. Une seule à la fois ; la pastille cochée reste visible repliée (cocher une pastille après « Voir plus », puis « Voir moins »)."
      >
        <LiveCommunityFilter />
      </Demo>

      <Demo label="FollowersCommunities — filtre posé sur une communauté repliée" note="La pastille cochée (9 %, la 6ᵉ) reste affichée après les cinq premières.">
        <Screen className="py-3">
          <FollowersCommunities stats={COMMUNITY_STATS} selected={3} onSelect={() => undefined} onClear={() => undefined} />
        </Screen>
      </Demo>

      <Demo
        label="À suivre — intertitres « Nouveaux depuis votre dernière visite » / « Déjà dans votre liste » (052)"
        note="Point de l'onglet À suivre devant « Nouveaux ». À la toute première visite, ou sans nouveau : aucun intertitre."
      >
        <ToFollowSections />
      </Demo>
      <Demo
        label="Suivi — « Suivis ces 7 derniers jours » : 20 lignes puis « Voir les N autres », puis « Tous vos suivis » (052)"
        note="Démo réduite à 3 lignes au lieu de 20. « Voir les 380 autres » déplie la suite dans le bloc (ici 2 lignes). « Tous vos suivis » = la liste complète : un suivi récent y figure aussi. Sans suivi récent : pas de bloc, pas d'intertitre."
      >
        <FollowingSections />
      </Demo>

      <Demo label="ContactRow — add (À suivre) : suivable, échec passager, en cours, déjà suivi, introuvable, injoignable" note="Seul le + est dessiné (ToAdd) ; les 5 autres sont inventés. Injoignable : instance courte, longue, inconnue.">
        <Screen>
          <ContactRow mode="add" item={toFollow('a1', 'available')} followState="available" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a2', 'failed_retry', { name: 'Lise Dubois', community: 2 })} followState="failed_retry" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a3', 'available', { name: 'Sophie_Green', community: 1 })} followState="pending" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a4', 'followed', { name: 'Marc_Journalist', community: 3 })} followState="followed" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a5', 'unavailable', { name: 'Old_account', community: 6 })} followState="unavailable" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a6', 'unreachable', { name: 'Paul Boulet', community: 4 })} followState="unreachable" instance="piaille.fr" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a7', 'unreachable', { name: 'Carnet Academia', community: 4 })} followState="unreachable" instance="mastodon.iriseden.eu" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={toFollow('a8', 'unreachable', { name: 'Grégoire Dumas' })} followState="unreachable" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={instanceDown('a9', 'Marie Angeon', 'mastouille.fr')} followState="instance_down" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={instanceDown('a10', 'Maurice', 'mastodon.iriseden.eu')} followState="instance_down" onFollow={noop} onOpen={noop} />
          <ContactRow mode="add" item={instanceDown('a11', 'Instance inconnue', '')} followState="instance_down" onFollow={noop} onOpen={noop} />
        </Screen>
      </Demo>
      <Demo label="ContactRow — added (Vous suit, Suivi, Lien mutuel)" note="Badge « via GPS.social » inventé ; sans communauté : anneau neutre, sans nom : handle, nom très long : tronqué.">
        <Screen>
          <ContactRow mode="added" item={item({ id: 'b1' })} onOpen={noop} />
          <ContactRow
            mode="added"
            item={item({
              id: 'b2',
              name: 'Sophie_Green',
              community: 1,
              relation: 'following',
              accounts: [{ network: 'mastodon', accountId: '2', handle: 'sophie', instance: 'mamot.fr', followedViaGps: true }],
            })}
            onOpen={noop}
          />
          <ContactRow mode="added" item={item({ id: 'b3', name: 'Lise Dubois', community: 2, relation: 'mutual' })} onOpen={noop} />
          <ContactRow
            mode="added"
            item={item({ id: 'b4', name: null, community: null, accounts: [{ network: 'bluesky', accountId: 'did:plc:y', handle: 'anon.bsky.social', instance: null, followedViaGps: false }] })}
            onOpen={noop}
          />
          <ContactRow mode="added" item={item({ id: 'b5', name: 'Un nom vraiment très long qui ne tient pas sur une ligne', community: 4, relation: 'mutual' })} onOpen={noop} />
        </Screen>
      </Demo>
      <Demo label="ContactRow — added, pseudo long (30/09)" note="Aucune étiquette de relation (l'onglet le dit) ; « via GPS.social » = badge boussole sur l'avatar (proposition A retenue) ; chevron 20px atténué.">
        <Screen>
          <ContactRow
            mode="added"
            item={item({
              id: 'f1',
              name: 'un_pseudo_vraiment_tres_long_2026',
              community: 1,
              relation: 'following',
              accounts: [{ network: 'mastodon', accountId: '3', handle: 'long', instance: 'mamot.fr', followedViaGps: true }],
            })}
            onOpen={noop}
          />
          <ContactRow mode="added" item={item({ id: 'f2', name: 'Lise Dubois', community: 2, relation: 'mutual' })} onOpen={noop} />
        </Screen>
      </Demo>
      <Demo label="Sélection — interactive" note="Sélectionner manuellement → cases ; Tout sélectionner = lignes chargées ; ↩ annule. Une ligne introuvable ne se coche pas.">
        <LiveSelection />
      </Demo>
      <Demo label="ContactRowSkeleton — chargement (cas 12)">
        <Screen>
          {[0, 1, 2, 3].map((index) => (
            <ContactRowSkeleton key={index} index={index} />
          ))}
        </Screen>
      </Demo>

      <Demo label="ConnectNetworkBlock — Mastodon non lié, 26 contacts">
        <Screen className="p-1.5">
          <ConnectNetworkBlock block={{ network: 'mastodon', count: 26, preview: PREVIEW }} onConnect={noop} />
        </Screen>
      </Demo>
      <Demo label="ConnectNetworkBlock — Bluesky, 2 contacts (pas de « et N autres »)">
        <Screen className="p-1.5">
          <ConnectNetworkBlock block={{ network: 'bluesky', count: 2, preview: PREVIEW.slice(0, 2) }} onConnect={noop} />
        </Screen>
      </Demo>

      <Demo label="ReauthBanner — Bluesky en needs_reauth (cas 9)" note="Inventé, dérivé du bandeau du bloc « Connectez-vous ».">
        <Screen>
          <ReauthBanner network="bluesky" onReconnect={noop} />
        </Screen>
      </Demo>
      <Demo label="FollowJobBanner — en cours / préparation / en pause (cas 4, option A)" note="Inventé ; rouvre la sheet.">
        <Screen className="flex flex-col gap-2 py-2">
          <FollowJobBanner job={job({})} onOpen={noop} />
          <FollowJobBanner job={job({ state: 'running', total: 426, done: 150, counts: { mastodon: { followed: 140, pending: 279 }, bluesky: { followed: 7 } } })} onOpen={noop} />
          <FollowJobBanner job={job({ resolving: true, done: 0 })} onOpen={noop} />
          <FollowJobBanner job={job({ state: 'paused', resumeAt: '2026-09-29T14:00:00Z' })} onOpen={noop} />
        </Screen>
      </Demo>

      <Demo label="RelationsEmptyState — Vous suit, Suivi, Lien mutuel (cas 6)" note="Inventé ; À suivre vide = l'onglet disparaît.">
        <Screen>
          <RelationsEmptyState tab="followers" />
          <RelationsEmptyState tab="following" />
          <RelationsEmptyState tab="mutual" />
        </Screen>
      </Demo>

      <Demo
        label="RelationsEmptyState — Vous suit filtré par une communauté, vide (090)"
        note="Non dessiné. Le pourcentage du bloc compte tous les followers de la communauté, la liste seulement ceux que GPS.social sait nommer : le texte le dit ; le lien enlève le filtre."
      >
        <Screen>
          <RelationsEmptyState tab="followers" community={{ name: 'Recherche', onClear: () => undefined }} />
        </Screen>
      </Demo>

      {JOBS.map(({ label, props }) => (
        <Demo key={label} label={`FollowJobSheet — ${label}`}>
          <Sheet>
            <FollowJobSheetContent {...props} onContinue={noop} onClose={noop} onRetry={noop} onReconnect={noop} mastodonInstance="piaille.fr" />
          </Sheet>
        </Demo>
      ))}

      <Demo
        label="Injoignable, instance qui ne répond pas — le texte de droite ouvre l'explication (en vrai)"
        note="Validée par Flora le 30/09, branchée sur /app/network. ⓘ à côté du texte ; le reste de la ligne ouvre toujours la carte de profil."
      >
        <LiveUnreachable />
      </Demo>
      <Demo label="UnreachableSheet — instance connue" note="Dérivée de BottomCardError : pas de code, ni « Réessayer » ni support, un seul bouton qui ferme.">
        <Sheet>
          <UnreachableSheetContent name="Pierre Boulet" instance="piaille.fr" targetInstance="social.sciences.re" onClose={noop} />
        </Sheet>
      </Demo>
      <Demo label="UnreachableSheet — L'instance ne répond pas (051)" note="Même sheet, nuage barré : l'instance du contact ne sert plus (domaine disparu, certificat d'un autre site).">
        <Sheet>
          <UnreachableSheetContent kind="instance_down" name="Marie Angeon" instance="piaille.fr" targetInstance="mastouille.fr" onClose={noop} />
        </Sheet>
      </Demo>
      <Demo label="UnreachableSheet — instances inconnues (« votre instance », « son instance »)">
        <Sheet>
          <UnreachableSheetContent name="Pierre Boulet" instance={null} targetInstance={null} onClose={noop} />
        </Sheet>
      </Demo>
      <Demo label="UnreachableSheet — noms longs">
        <Sheet>
          <UnreachableSheetContent
            name="Association nationale des vélos cargo de Besançon"
            instance="mastodon.iriseden.eu"
            targetInstance="social.sciences-humaines.example.org"
            onClose={noop}
          />
        </Sheet>
      </Demo>

      <Demo
        label="ProfilePanelFrame — desktop, la carte de profil dans le panneau de l’accueil et de Relations (DK3, esquisse D6 139:9149 ; DK5 : « ← Mes relations »)"
        note="À partir de 1024px, sur l’accueil seulement : la carte remplace ce qui était dans le panneau, sans « Voir sur la carte » (sa balise est déjà sur la carte). Son retour dit où il ramène, au même endroit du défilement : le feed lu, le feed de la communauté choisie, la fiche (compte influent), la liste du « @ »."
      >
        <div className="flex flex-wrap gap-6">
          {([{ kind: 'personal' }, { kind: 'global' }, { kind: 'community', community: 1 }, { kind: 'fiche' }, { kind: 'list' }, { kind: 'relations' }] as const).map((back) => (
            <div key={back.kind} data-v3-panel className="w-[440px] max-w-full rounded-panel border border-panel bg-panel p-4 shadow-panel backdrop-blur-panel">
              <ProfilePanelFrame label={back.kind} back={back} onBack={noop}>
                <ProfileSheetContent item={item({ id: `panel-${back.kind}`, relation: 'mutual', community: 1, commonRelations: 23 })} />
              </ProfilePanelFrame>
            </div>
          ))}
        </div>
      </Demo>

      <Demo
        label="RelationsMapModal — desktop, « Vos relations dans <nom> » sur la carte de l’écran Relations (DK5, esquisse D8 146:8573)"
        note="À partir de 1024px : un clic sur une bulle (ou une pastille de « Communautés de vos followers ») l’ouvre près de la bulle, avec la part de vos relations dans la bulle (elle ne s’écrit plus sous les bulles, 09/11) ; ses points s’allument sur la carte (pleins = retrouvées, anneau gris = à retrouver). Les lignes sont celles de Vous suit filtré (ContactRow) ; « Voir les N dans le panneau → » pose le filtre. États : chiffres lus, en lecture, illisibles (code), une sous-communauté, aucune ligne."
      >
        <div className="flex flex-wrap gap-6">
          {(
            [
              { key: 'ready', sub: null, counts: { total: 48, found: 31 }, rows: [item({ id: 'm1', community: 1 }), item({ id: 'm2', name: 'Carnet Academia', community: 1 }), item({ id: 'm3', name: 'Lise Dubois', community: 1, relation: 'mutual' }), item({ id: 'm4', name: 'Hugo Lefèvre', community: 1 })] },
              { key: 'loading', sub: null, counts: null, rows: [item({ id: 'm5', community: 1 })] },
              { key: 'error', sub: null, counts: { code: 'ERR_SRV_UNAVAILABLE' as const }, rows: [item({ id: 'm6', community: 1 })] },
              { key: 'sub', sub: '1.0', counts: { total: 1, found: 0 }, rows: [item({ id: 'm7', community: 1 })] },
              { key: 'empty', sub: null, counts: { total: 3, found: 3 }, rows: [] },
              // 10/11 : la modale suit l'onglet ouvert ; hors Vous suit, pas de « Voir les N ».
              { key: 'following', sub: null, counts: { total: 12, found: 9 }, rows: [item({ id: 'm8', community: 1 })] },
            ] as const
          ).map((demo) => (
            <div key={demo.key} className="relative h-[420px] w-[340px] overflow-hidden rounded-card bg-[linear-gradient(135deg,var(--color-hue-1),var(--color-hue-6))]">
              <RelationsMapModal
                community={1}
                sub={demo.sub}
                tab={demo.key === 'following' ? 'following' : 'followers'}
                versionId={null}
                anchor={[330, 60]}
                counts={demo.counts}
                onClose={noop}
                onSeeAll={noop}
                onOpenRow={noop}
                onRetryCounts={noop}
                previewRows={[...demo.rows]}
                share={demo.key === 'ready' ? '16 % de vos relations' : null}
              />
            </div>
          ))}
        </div>
      </Demo>

      <Demo
        label="« Ne plus suivre » — desktop, le panneau de l’accueil : un lien discret (06/11 : B, choisi parmi quatre) ; mobile : le bouton pleine largeur"
        note="La même carte, suivie sur un réseau et suivable sur l’autre, puis le retrait en cours (inactif)."
      >
        <div className="flex flex-wrap gap-6">
          {([['desktop — lien', 'link'], ['mobile — bouton', 'button']] as const).map(([title, look]) => (
            <div key={look} className="flex flex-col gap-2">
              <p className="font-display text-label text-on-bg">{title}</p>
              <div data-v3-panel className="w-[440px] max-w-full rounded-panel border border-panel bg-panel p-4 shadow-panel backdrop-blur-panel">
                <ProfilePanelFrame label={look} back={{ kind: 'personal' }} onBack={noop}>
                  <ProfileSheetContent
                    item={item({ id: `unfollow-${look}`, relation: 'mutual', community: 1, commonRelations: 23 })}
                    action={{ label: 'Suivre sur Mastodon', onClick: noop }}
                    unfollow={{ label: 'Ne plus suivre', onClick: noop }}
                    showRelation
                    unfollowLook={look}
                  />
                </ProfilePanelFrame>
              </div>
            </div>
          ))}
          <div className="flex flex-col gap-2">
            <p className="font-display text-label text-on-bg">desktop — retrait en cours, sans autre bouton</p>
            <div data-v3-panel className="w-[440px] max-w-full rounded-panel border border-panel bg-panel p-4 shadow-panel backdrop-blur-panel">
              <ProfilePanelFrame label="pending" back={{ kind: 'personal' }} onBack={noop}>
                <ProfileSheetContent
                  item={item({ id: 'unfollow-pending', relation: 'mutual', community: 1 })}
                  unfollow={{ label: 'Retrait en cours…', onClick: noop, disabled: true }}
                  showRelation
                  unfollowLook="link"
                />
              </ProfilePanelFrame>
            </div>
          </div>
        </div>
      </Demo>

      <Demo label="ProfileSheet — Vous suit (v1 : pas de compteurs, pas de dernier post)">
        <Sheet>
          <ProfileSheetContent item={item({ id: 'c1', relation: 'mutual' })} />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — avec « Communs » (relations en commun, 062)"
        note="La maquette range la case en troisième d’une rangée Abonnés / Abonnements / Communs ; les deux autres n’ont pas de données : la case est seule. Masquée quand le chiffre est inconnu (carte du dessus), affichée à 0."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'c1b', relation: 'mutual', commonRelations: 23 })} />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — avec la sous-communauté (C5, 19/10)"
        note="À côté de l’étiquette de communauté : la sous-communauté (fond pâle et liseré à la couleur de la communauté, texte de la couleur du texte). Lue à l’ouverture de la carte (GET /api/search/sub-community, 086) ; rien sans sous-communauté, sans nom, ou pour une personne que l’app ne montre pas avec sa communauté. Non dessinée par la maquette."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'c1c', relation: 'mutual', community: 1 })} subCommunity="1.1" />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — avec la chaîne YouTube et le LinkedIn d’un membre (28/10 et 03/11)"
        note="YouTube : le @pseudo de sa chaîne (sinon son titre), un lien vers elle ; seulement une chaîne qui a des vidéos, jamais l’e-mail du compte Google (Hélène). LinkedIn : le prénom et le nom de sa connexion (jamais l’e-mail), un lien vers sa page quand ce nom ne désigne qu’une relation importée des archives (Hélène), sinon le nom seul (Zoé : des homonymes). Icônes : Mastodon, Bluesky, X, YouTube, LinkedIn. Non dessiné par la maquette."
      >
        <Sheet>
          <ProfileSheetContent
            item={item({
              id: 'c1d',
              name: 'Hélène Dupont',
              relation: 'mutual',
              accounts: [
                { network: 'bluesky', accountId: 'did:plc:h', handle: 'helene.bsky.social', instance: null, followedViaGps: false },
                { network: 'youtube', accountId: 'UCcvIHgbfm5QDjdvGgE6Tjcw', handle: '@helenedupont', instance: null, followedViaGps: false },
                { network: 'linkedin', accountId: 'helene-dupont-1a2b3c', handle: 'Hélène Dupont', instance: null, followedViaGps: false },
              ],
            })}
          />
        </Sheet>
        <Sheet>
          <ProfileSheetContent
            item={item({
              id: 'c1e',
              name: 'Zoé Martin',
              relation: 'following',
              community: 4,
              accounts: [
                { network: 'mastodon', accountId: '7', handle: 'zoe', instance: 'piaille.fr', followedViaGps: false },
                { network: 'linkedin', accountId: null, handle: 'Zoé Martin', instance: null, followedViaGps: false },
              ],
            })}
          />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — comptes et communautés cliquables (03/11)"
        note="Les pseudos sont des liens (nouvel onglet) : X → x.com ; Bluesky → le profil sur l'app de la personne qui regarde (bsky.app, ou mu.social si son pseudo Bluesky est en .eurosky.social) ; Mastodon → sur son instance à elle quand elle a un compte Mastodon (mastodon.social/@martin@piaille.fr), sinon sur l'instance de la personne (piaille.fr/@martin). Survolez les liens pour voir l'adresse. La communauté et la sous-communauté sont des boutons : dans l'app, leur fiche s'ouvre par-dessus la carte (ici, rien ; la carte « ouvrable » plus haut ouvre la vraie fiche). Non dessiné."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'c1f', relation: 'mutual', community: 1 })} subCommunity="1.1" onOpenCommunity={noop} onOpenSubCommunity={noop} />
        </Sheet>
        <ViewerAccountsProvider
          linked={{ bluesky: true, mastodon: true }}
          reconnect={{ bluesky: { networkId: 'eurosky', input: 'moi.eurosky.social' }, mastodon: { networkId: 'mastodon', input: 'mastodon.social' } }}
        >
          <Sheet>
            <ProfileSheetContent item={item({ id: 'c1g', relation: 'mutual', community: 1 })} subCommunity="1.1" onOpenCommunity={noop} onOpenSubCommunity={noop} />
          </Sheet>
        </ViewerAccountsProvider>
      </Demo>
      <Demo label="ProfileSheet — À suivre (« Suivre »)">
        <Sheet>
          <ProfileSheetContent item={toFollow('c2', 'available', { name: 'Lise Dubois', community: 2 })} onFollow={noop} />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — avec le dernier post du contact (F8 ; la carte du feed depuis le 27/11)"
        note="GET /api/contents/author-post : seulement pour un contact inscrit qui partage ses posts ; sinon la carte reste comme au-dessus. Depuis le 27/11 (décidé par Fanny, non dessiné) : la carte du feed avec ses gestes — ♡ ↻ réels, 💬 qui déplie les réponses dessous, signet, « Signaler » — à la place du bloc compact de la maquette. Ici, sans réseau lié : un ♡ ouvre la sheet « Connecter … »."
      >
        <Sheet>
          <ProfileSheetContent
            item={item({ id: 'c3', relation: 'following' })}
            now={Date.parse('2026-10-07T12:00:00Z')}
            lastPost={{
              platform: 'mastodon',
              uri: 'https://piaille.fr/@demo/1',
              url: 'https://piaille.fr/@demo/1',
              handle: 'demo@piaille.fr',
              displayName: null,
              avatarUrl: null,
              text: 'Un post plus ancien que 48 h : la carte de Relations le montre quand même, sans limite d’âge.',
              createdAt: '2026-10-02T09:00:00Z',
              likes: 12,
              reposts: 3,
              replies: 0,
              media: [],
              actions: { liked: false, reposted: false },
              twin: null,
            }}
          />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — le dernier post est une vidéo YouTube du membre (28/10, non dessiné)"
        note="Son contenu le plus récent est une vidéo de sa chaîne : la carte vidéo du feed (27/11) — titre, vignette (absente ici : la page de dev n’appelle pas YouTube), vues, signet et « Signaler ». Le tap ouvre la vidéo sur YouTube."
      >
        <Sheet>
          <ProfileSheetContent
            item={item({ id: 'c3v', relation: 'following' })}
            now={Date.parse('2026-10-28T12:00:00Z')}
            lastPost={{
              platform: 'youtube',
              uri: 'https://www.youtube.com/watch?v=demo0000009',
              url: 'https://www.youtube.com/watch?v=demo0000009',
              handle: 'flora.bsky.social',
              displayName: 'Flora',
              avatarUrl: null,
              text: 'OpenPortability : retrouver ses abonnements en trois minutes',
              createdAt: '2026-10-28T09:00:00Z',
              likes: 0,
              reposts: 0,
              replies: 0,
              media: [],
              actions: { liked: false, reposted: false },
              twin: null,
              author: { platform: 'bluesky', id: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa' },
              authorKey: null,
              views: 38,
              channelHandle: 'florafougeard1408',
            }}
          />
        </Sheet>
      </Demo>
      <Demo
        label="ProfileSheet — suivi : « Ne plus suivre » (U3)"
        note="Non dessiné : bouton secondaire pleine largeur en bas de la carte, sur toute carte d’une personne suivie (Relations, Feeds, recherche, communauté, « @ » de la carte). Pas sur une carte qui propose déjà « Suivre » au seul titre de l’archive X (À suivre)."
      >
        <Sheet>
          <ProfileSheetContent item={item({ id: 'u1', relation: 'following', community: 3 })} unfollow={{ label: 'Ne plus suivre', onClick: noop }} />
        </Sheet>
      </Demo>
      <Demo label="ProfileSheet — suivie sur Bluesky, suivable sur Mastodon : « Suivre » et « Ne plus suivre »">
        <Sheet>
          <ProfileSheetContent item={item({ id: 'u2', relation: 'following' })} action={{ label: 'Suivre', onClick: noop }} showRelation unfollow={{ label: 'Ne plus suivre', onClick: noop }} />
        </Sheet>
      </Demo>
      <Demo label="ProfileSheet — retrait en cours (bouton inactif)">
        <Sheet>
          <ProfileSheetContent item={item({ id: 'u3', relation: 'mutual' })} unfollow={{ label: 'Retrait en cours…', onClick: noop, disabled: true }} />
        </Sheet>
      </Demo>
      <Demo
        label="Ne plus suivre — confirmation, Bluesky et Mastodon"
        note="Non dessinée : le modèle des confirmations des Réglages (déliaison, reconnexion automatique). Le tap sur « Ne plus suivre » de la carte ferme la carte et ouvre celle-ci."
      >
        <Sheet>
          <UnfollowConfirmContent name="Lise Dubois" networks={['bluesky', 'mastodon']} onConfirm={noop} onCancel={noop} />
        </Sheet>
      </Demo>
      <Demo label="Ne plus suivre — confirmation, un seul réseau">
        <Sheet>
          <UnfollowConfirmContent name="Lise Dubois" networks={['mastodon']} onConfirm={noop} onCancel={noop} />
        </Sheet>
      </Demo>
      <Demo label="Ne plus suivre — confirmation, suivie par l’archive X seule (aucun réseau nommé)" note="21/10 : le bouton est là ; elle sort de Suivi et du feed, rien ne part vers X (API fermée).">
        <Sheet>
          <UnfollowConfirmContent name="@lisedubois" networks={[]} onConfirm={noop} onCancel={noop} />
        </Sheet>
      </Demo>
      <Demo label="Ne plus suivre — confirmation, nom très long">
        <Sheet>
          <UnfollowConfirmContent name="Association nationale des vélos cargo de Besançon" networks={['bluesky']} onConfirm={noop} onCancel={noop} />
        </Sheet>
      </Demo>
      {UNFOLLOW_JOBS.map(({ label, props }) => (
        <Demo key={label} label={`UnfollowJobSheet — ${label}`}>
          <Sheet>
            <UnfollowJobSheetContent {...props} name="Lise Dubois" onClose={noop} onRetry={noop} onReconnect={noop} />
          </Sheet>
        </Demo>
      ))}
      <Demo label="Sheets en vrai (portail, voile)">
        <LiveSheets />
      </Demo>
    </div>
  );
}


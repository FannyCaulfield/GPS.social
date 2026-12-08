'use client';

import clsx from 'clsx';
import { CaretDown, CaretUp, CheckSquare, Square, X } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { BottomCardError } from '@/components/v3/BottomCardError';
import { BottomSheet, BottomSheetPanel } from '@/components/v3/BottomSheet';
import { SupportAction } from '@/components/v3/SupportAction';
import { FollowSelectionBar } from '@/components/v3/relations/Selection';
import { SearchAccountRow } from '@/components/v3/search/SearchAccountRow';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { errorMessagesNamespace, getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import type { GraphMapScreenAccount } from '@/lib/types/graphMap';
import type { SearchAccount } from '@/lib/types/search';
import { offersSupport } from '@/lib/v3/supportMessage';

/**
 * La sheet du « @ » de la carte (C3, 15/10) : les comptes suivables de l'écran, tous cochés,
 * « Suivre (n) ». NON DESSINÉE.
 *
 * La liste est celle de la recherche (15/10, après l'avoir vue sur la beta), sur fond blanc dans
 * les deux thèmes, comme la maquette `Cluster_Sheet` (dark 93:11255 = light 93:14529 ; 16/10).
 * Les lignes sont faites
 * pour le fond de page (`SearchAccountRow`, partagée avec la recherche, écrit en `text-on-bg`, blanc
 * en dark) : le panneau redéfinit, pour lui seul, le fond de page et ses textes avec les jetons des
 * surfaces (PANEL_ON_WHITE) ; ni la ligne ni les jetons globaux ne changent :
 * - un panneau à la hauteur de sa liste, au plus 80 % de l'écran (16/10 : avec un seul compte,
 *   la sheet restait à 80 %, presque vide ; la carte reste visible au-dessus) : en-tête
 *   (« N COMPTES À SUIVRE » au style des sections de la recherche, la phrase sur le tirage, ✕ pour
 *   fermer), « Tout sélectionner » de Relations, la liste qui défile seule, et en pied la barre
 *   « Suivre (n) » de Relations (`FollowSelectionBar`), toujours visible ;
 * - la ligne : `SearchAccountRow` telle quelle (pseudo, communauté en texte, icône du réseau ; toute
 *   la ligne ouvre la carte de profil, 15/10), plus une case à droite (non dessinée) ;
 * - lecture, personne à suivre, aucun réseau lié, erreur : la sheet ordinaire (fond des sheets,
 *   marges de 32 px), comme les sheets d'état de FollowJobSheet ; l'erreur avec son code
 *   (BottomCardError), quota du jour compris.
 * Les personnes morales sans identité (181, Fanny, 08/12) : dans la liste, avec l'étiquette « Organisation »
 * de la ligne, SANS case (elles ne se suivent pas depuis l'app, règle du 12/10) ; jamais dans « Suivre »
 * ni dans « Tout sélectionner » ; l'en-tête les compte à part (« N comptes, dont M organisations »).
 * Pas de voile : la carte reste visible au-dessus, avec les comptes de la liste entourés ; un tap
 * dessus ferme la sheet, comme ✕ et Échap. ⌄ à côté de ✕ (05/11 : baisser la sheet en
 * gardant la sélection, pour regarder la carte) : la sheet se baisse, les comptes restent
 * entourés, la barre `MapSelectionBar` la rouvre ou efface tout. NON DESSINÉ.
 */
export type MapSelectionState =
  | { status: 'loading' }
  | { status: 'ready'; accounts: GraphMapScreenAccount[]; total: number }
  | { status: 'error'; code: ErrorCode }
  | { status: 'noNetwork' };

export type MapSelectionContentProps = {
  state: MapSelectionState;
  /** Identités cochées. */
  selected: ReadonlySet<string>;
  onToggle: (identityId: string) => void;
  onToggleAll: () => void;
  /** Toucher une ligne : la carte de profil. */
  onOpen: (account: GraphMapScreenAccount) => void;
  onFollow: () => void;
  onRetry: () => void;
  onConnect: () => void;
  onClose: () => void;
  /** ⌄ : baisser la sheet en gardant la sélection (la liste seulement). */
  onCollapse?: () => void;
  /** Le POST du suivi est en cours. */
  following?: boolean;
  /** Desktop (DK2) : dans le panneau de l'accueil — la liste prend la hauteur du panneau, pas 80 % de l'écran. */
  inPanel?: boolean;
};

/** Les identités suivables de la liste (une personne morale sans identité n'en est pas : 181). */
export function mapScreenFollowableIds(accounts: readonly GraphMapScreenAccount[]): string[] {
  return accounts.flatMap((account) => (account.identityId ? [account.identityId] : []));
}

/** La liste a des comptes : le panneau de Relations, sinon la sheet ordinaire. */
export function mapSelectionIsList(state: MapSelectionState): boolean {
  return state.status === 'ready' && state.accounts.length > 0;
}

const ROW_INTERACTIVE = clsx(
  'transition-colors duration-150 motion-reduce:transition-none',
  'hover:bg-interactive/8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
);
// Le panneau de la liste se pose en blanc dans les deux thèmes (maquette Cluster_Sheet) : ce qui y est
// écrit pour le fond de page prend les couleurs des surfaces. En light, seul le fond change (#f5f5f7
// → blanc) : les textes du fond de page et des surfaces y ont les mêmes valeurs.
const PANEL_ON_WHITE = clsx(
  '[--color-bg:var(--color-surface-raised)]',
  '[--color-text-on-bg:var(--color-text-title)]',
  '[--color-text-on-bg-muted:var(--color-text-subtle)]',
  '[--color-text-on-bg-accent:var(--color-interactive)]',
);
const ICON_BUTTON =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none';
const LINK_CLASSES =
  'rounded-tile transition-opacity duration-150 hover:opacity-70 active:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none';

/** La ligne de la recherche (la carte de profil au tap), plus la case à droite. */
export function mapScreenSearchAccount(account: GraphMapScreenAccount): SearchAccount {
  return {
    id: account.key,
    identityId: account.identityId,
    handle: account.handle,
    handleNetwork: account.handleNetwork,
    // L'initiale de l'avatar vient du nom de la carte ; le texte de la ligne est le pseudo (searchAccountLabel).
    name: account.name,
    avatarUrl: account.avatarUrl,
    community: account.community,
    relation: null,
    // `legal` : l'étiquette « Organisation » de la ligne, et la carte d'une personne morale (08/12).
    level: account.level,
    networks: [account.handleNetwork],
  };
}

export function MapSelectionRow({
  account,
  selected,
  onToggle,
  onOpen,
}: {
  account: GraphMapScreenAccount;
  selected: boolean;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const t = useTranslations('v3Map.screen');
  const Box = selected ? CheckSquare : Square;
  // Une personne morale sans identité (181) : pas de case ; la ligne prend sa place (l'étiquette « Organisation »
  // de la deuxième ligne n'y tenait pas à côté d'un long nom de communauté, vitrine du 08/12).
  if (!account.identityId) {
    return (
      <li className="flex items-stretch">
        <SearchAccountRow account={mapScreenSearchAccount(account)} onOpen={onOpen} className="min-w-0 flex-1" />
      </li>
    );
  }
  return (
    <li className="flex items-stretch">
      <SearchAccountRow account={mapScreenSearchAccount(account)} onOpen={onOpen} className="min-w-0 flex-1 pr-2" />
      <button
        type="button"
        role="checkbox"
        aria-checked={selected}
        aria-label={t('select', { name: account.name })}
        onClick={onToggle}
        className={clsx('inline-flex min-w-16 shrink-0 items-center justify-center pr-6 pl-2 text-on-bg', ROW_INTERACTIVE)}
      >
        <Box aria-hidden="true" focusable="false" size={24} weight={selected ? 'fill' : 'regular'} />
      </button>
    </li>
  );
}

/**
 * Le panneau de la liste (blanc, PANEL_ON_WHITE) : en-tête fixe, liste qui défile, pied fixe.
 *
 * Hauteur en CSS seul (v3-responsive) : le panneau n'a qu'un plafond (`max-h-[80svh]`), il prend la
 * hauteur de son contenu en dessous. En-tête, « Tout sélectionner » et pied sont `shrink-0` ; la
 * liste est `flex-initial` (base = sa hauteur, pas de croissance) + `min-h-0` : c'est elle seule qui
 * rétrécit sous le plafond, et elle défile. Pas `flex-1` : sa base de 0 % dans une colonne sans
 * hauteur fixe peut écraser la liste à 0 selon le navigateur.
 */
function SelectionList({
  accounts,
  total,
  selected,
  onToggle,
  onToggleAll,
  onOpen,
  onFollow,
  onClose,
  onCollapse,
  following,
  inPanel = false,
}: Omit<MapSelectionContentProps, 'state' | 'onRetry' | 'onConnect'> & { accounts: GraphMapScreenAccount[]; total: number }) {
  const t = useTranslations('v3Map.screen');
  const followable = mapScreenFollowableIds(accounts);
  const allSelected = followable.every((id) => selected.has(id));
  const count = followable.filter((id) => selected.has(id)).length;
  const organisations = accounts.filter((account) => account.level === 'legal' && !account.identityId).length;
  return (
    <div className={clsx('flex min-h-0 flex-col bg-page text-on-bg', !inPanel && 'max-h-[80svh]', PANEL_ON_WHITE)}>
      <div className="flex shrink-0 items-start gap-2 pt-5 pr-3 pl-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1 pt-2">
          <h2 className="font-display text-label leading-flat text-on-bg-muted uppercase">
            {organisations > 0 ? t('titleWithOrganisations', { count: accounts.length, organisations }) : t('title', { count: accounts.length })}
          </h2>
          <p role="status" className="m-0 font-body text-caption leading-copy text-on-bg-muted">
            {total > accounts.length ? t('sample', { total }) : organisations > 0 ? t('subtitleWithOrganisations') : t('subtitle')}
          </p>
        </div>
        {onCollapse ? (
          <button type="button" onClick={onCollapse} aria-label={t('collapse')} className={ICON_BUTTON}>
            <CaretDown aria-hidden="true" focusable="false" size={24} />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className={ICON_BUTTON}
        >
          <X aria-hidden="true" focusable="false" size={24} />
        </button>
      </div>
      {followable.length > 0 ? (
        <div className="flex shrink-0 px-6 py-3">
          <button
            type="button"
            onClick={onToggleAll}
            className={clsx(LINK_CLASSES, 'font-display text-label leading-[normal] text-brand underline underline-offset-4')}
          >
            {allSelected ? t('selectNone') : t('selectAll')}
          </button>
        </div>
      ) : null}
      <ul className="scrollbar-fine m-0 min-h-0 flex-initial list-none overflow-y-auto overscroll-contain p-0">
        {accounts.map((account) => (
          <MapSelectionRow
            key={account.key}
            account={account}
            selected={account.identityId !== null && selected.has(account.identityId)}
            onToggle={() => {
              if (account.identityId) onToggle(account.identityId);
            }}
            onOpen={() => onOpen(account)}
          />
        ))}
      </ul>
      {/* Seulement des organisations (181) : rien à suivre, pas de barre « Suivre (0) ». */}
      {followable.length > 0 ? (
        <FollowSelectionBar count={count} loading={following} onFollow={onFollow} className="shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]" />
      ) : (
        <div aria-hidden="true" className="shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]" />
      )}
    </div>
  );
}

function Message({ title, body, actions }: { title: string; body: string; actions: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div role="status" className="flex flex-col items-center gap-3 text-center">
        <h2 className="font-display text-heading leading-flat text-title">{title}</h2>
        <p className="m-0 font-body text-body leading-copy text-strong">{body}</p>
      </div>
      <div className="flex flex-col items-center gap-4">{actions}</div>
    </div>
  );
}

export function MapSelectionContent({
  state,
  selected,
  onToggle,
  onToggleAll,
  onOpen,
  onFollow,
  onRetry,
  onConnect,
  onClose,
  onCollapse,
  following = false,
  inPanel = false,
}: MapSelectionContentProps) {
  const t = useTranslations('v3Map.screen');
  const tApi = useTranslations('apiErrors');
  const tClient = useTranslations('clientErrors');
  const tError = useTranslations('landingUpload.error');
  const closeButton = (
    <SecondaryButton fullWidth onClick={onClose}>
      {t('close')}
    </SecondaryButton>
  );

  if (state.status === 'loading') {
    return (
      <div aria-busy="true" className="flex flex-col items-center gap-4 py-6 text-center">
        <Spinner />
        <p role="status" className="m-0 font-body text-body leading-copy text-strong">
          {t('loading')}
        </p>
      </div>
    );
  }

  if (state.status === 'noNetwork') {
    return (
      <Message
        title={t('noNetworkTitle')}
        body={t('noNetworkBody')}
        actions={
          <>
            <PrimaryButton fullWidth onClick={onConnect}>
              {t('connect')}
            </PrimaryButton>
            {closeButton}
          </>
        }
      />
    );
  }

  if (state.status === 'error') {
    const { code } = state;
    const messages = errorMessagesNamespace(code) === 'clientErrors' ? tClient : tApi;
    const retry = getErrorRecovery(code) === 'retry';
    return (
      <BottomCardError
        code={code}
        title={code === 'ERR_MAP_SCREEN_QUOTA' ? tApi('ERR_MAP_SCREEN_QUOTA.title') : t('errorTitle')}
        actionLabel={retry ? t('retry') : t('close')}
        onRetry={onRetry}
        onBack={onClose}
        actions={offersSupport(code) ? <SupportAction context={{ code }} /> : undefined}
        codeLabel={tError('codeLabel')}
        copyLabel={tError('copy')}
        copiedLabel={tError('copied')}
        backLabel={t('close')}
      >
        {messages(`${code}.body`)}
      </BottomCardError>
    );
  }

  if (state.accounts.length === 0) {
    return <Message title={t('emptyTitle')} body={t('emptyBody')} actions={closeButton} />;
  }

  return (
    <SelectionList
      accounts={state.accounts}
      total={state.total}
      selected={selected}
      onToggle={onToggle}
      onToggleAll={onToggleAll}
      onOpen={onOpen}
      onFollow={onFollow}
      onClose={onClose}
      onCollapse={onCollapse}
      following={following}
      inPanel={inPanel}
    />
  );
}

export function MapSelectionSheet({ open, onOpenChange, ...content }: MapSelectionContentProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslations('v3Map.screen');
  const isError = content.state.status === 'error';
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      label={t('sheetLabel')}
      scrim={false}
      bare={mapSelectionIsList(content.state)}
      className={isError ? 'border-t border-l-4 border-error' : undefined}
    >
      <MapSelectionContent {...content} />
    </BottomSheet>
  );
}

/**
 * Desktop (DK2, 05/11 : la sheet du @ va dans le panneau de droite) : le contenu de la
 * sheet, posé en haut du panneau de l'accueil à la place du feed (`HomePanel`, par un portail) — la
 * liste blanche telle quelle, à la hauteur du panneau au plus ; chargement, message et erreur sur la
 * surface d'une sheet. Non dessiné.
 */
export function MapSelectionPanel(content: MapSelectionContentProps) {
  const t = useTranslations('v3Map.screen');
  const isError = content.state.status === 'error';
  if (mapSelectionIsList(content.state)) {
    return (
      <section aria-label={t('sheetLabel')} className="flex min-h-0 flex-col overflow-hidden rounded-panel shadow-sheet">
        <MapSelectionContent {...content} inPanel />
      </section>
    );
  }
  return (
    <BottomSheetPanel label={t('sheetLabel')} className={clsx('scrollbar-fine min-h-0 overflow-y-auto rounded-panel', isError && 'border-l-4 border-error')}>
      <MapSelectionContent {...content} />
    </BottomSheetPanel>
  );
}

/**
 * La sheet du « @ » baissée (⌄, 05/11) : une barre en bas de la carte, au-dessus de la
 * NavTab, blanche comme le panneau de la liste — « N comptes sélectionnés » et ⌃ rouvrent la
 * liste (toute la barre sauf ✕), ✕ efface la sélection. Les comptes restent entourés sur la carte,
 * qu'on peut déplacer et zoomer. Dérivée du panneau de la liste ; NON DESSINÉE.
 */
export function MapSelectionBar({ count, onExpand, onClose, className }: { count: number; onExpand: () => void; onClose: () => void; className?: string }) {
  const t = useTranslations('v3Map.screen');
  return (
    <section
      aria-label={t('sheetLabel')}
      className={clsx('flex items-center gap-1 rounded-card bg-page py-1 pr-1 pl-2 text-on-bg shadow-sheet', PANEL_ON_WHITE, className)}
    >
      <button
        type="button"
        onClick={onExpand}
        className={clsx('flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 rounded-pill px-3 text-left', ROW_INTERACTIVE)}
      >
        <span className="min-w-0 truncate font-body text-body leading-[normal] font-semibold">
          {t('collapsed', { count })}
          <span className="sr-only"> · {t('expand')}</span>
        </span>
        <CaretUp aria-hidden="true" focusable="false" size={24} className="shrink-0" />
      </button>
      <button type="button" onClick={onClose} aria-label={t('close')} className={ICON_BUTTON}>
        <X aria-hidden="true" focusable="false" size={24} />
      </button>
    </section>
  );
}

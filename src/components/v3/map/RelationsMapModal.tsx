'use client';

import clsx from 'clsx';
import { ArrowRight, X } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { ContactRow } from '@/components/v3/relations/ContactRow';
import { ContactRowSkeleton } from '@/components/v3/relations/ContactRowSkeleton';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import type { ErrorCode } from '@/lib/client-errors';
import type { GraphMapRelationRowsResponse } from '@/lib/types/graphMap';
import type { MyNetworkItem } from '@/lib/types/myNetwork';
import { apiRequest } from '@/lib/v3/apiRequest';
import { hasDisplayName } from '@/lib/v3/relations';
import { relationsModalRowsUrl, relationsModalSeesAll, RELATIONS_MODAL_ROWS, type RelationsMapTab } from '@/lib/v3/relationsMap';

/** Les chiffres de la modale : lus avec les points (122) ; null : en cours ; `code` : illisibles. */
export type RelationsModalCounts = { total: number; found: number } | { code: ErrorCode } | null;

/** La modale fait 300px (D8 `146:8573`) ; elle se pose à 24px du clic, dans la partie visible. */
const MODAL_WIDTH = 300;
const MODAL_GAP = 24;

/**
 * Où poser la modale, en CSS seulement (règle `v3-responsive` : pas de mesure) — dans la partie
 * visible de la carte (son conteneur), à gauche du clic s'il y a la place, sinon à droite, bornée par
 * les bords ; sans clic (une pastille, la carte glisse vers la bulle) : à gauche du centre.
 */
export function relationsModalPlacement(anchor: [number, number] | null): CSSProperties {
  if (!anchor) {
    return { left: `max(16px, calc(50% - ${MODAL_WIDTH + 2 * MODAL_GAP}px))`, top: 'max(72px, calc(50% - 186px))' };
  }
  const [x, y] = anchor;
  const left = x - MODAL_WIDTH - MODAL_GAP >= 16 ? x - MODAL_WIDTH - MODAL_GAP : x + MODAL_GAP;
  return {
    left: `clamp(16px, ${Math.round(left)}px, calc(100% - ${MODAL_WIDTH + 16}px))`,
    top: `clamp(72px, ${Math.round(y - 40)}px, calc(100% - 388px))`,
  };
}

/**
 * Desktop, DK5 (esquisse D8 `146:8573`) : « Vos relations dans <nom> », près de la bulle cliquée sur
 * l'écran Relations — « N relations · M retrouvées » (les points de la carte, 122), la part de mes
 * relations dans la bulle (046, 084 ; 09/11 : au clic, plus écrite sous les bulles), les premières
 * lignes de « Vous suit » filtré sur la communauté ou la sous-communauté (`ContactRow`, les lignes de
 * l'écran, telles quelles), et « Voir les N dans le panneau → », qui pose ce filtre sur la liste du
 * panneau. Une ligne ouvre sa carte de profil dans le panneau. ✕, Échap ou un clic ailleurs la
 * ferment. En verre, comme l'infobulle de la carte et le panneau (non dessiné en light). Posée une fois à l'ouverture, elle ne suit pas les gestes (rien de placé en HTML ne bouge
 * avec la carte).
 */
export function RelationsMapModal({
  community,
  sub,
  tab = 'followers',
  versionId,
  anchor,
  counts,
  onClose,
  onSeeAll,
  onOpenRow,
  onRetryCounts,
  previewRows,
  share = null,
}: {
  community: number;
  sub: string | null;
  /**
   * L'onglet ouvert de Relations (10/11) : la modale en montre les personnes — part, points,
   * chiffres, lignes ; « Voir les N dans le panneau → » seulement sur Vous suit (« A »).
   */
  tab?: RelationsMapTab;
  /** La version de la carte (la route des lignes la porte dans l'URL) ; null : rien n'est lu. */
  versionId: number | null;
  anchor: [number, number] | null;
  counts: RelationsModalCounts;
  onClose: () => void;
  onSeeAll: () => void;
  onOpenRow: (item: MyNetworkItem) => void;
  onRetryCounts: () => void;
  /** Vitrine (`/dev/components`) : des lignes données, rien n'est lu. */
  previewRows?: MyNetworkItem[];
  /**
   * La part de mes relations dans la bulle, déjà écrite (« 16 % de vos relations ») — 09/11 :
   * elle ne s'écrit plus sous les bulles, elle se lit ici, au clic ; null : inconnue, rien.
   */
  share?: string | null;
}) {
  const t = useTranslations('v3Map.relationsModal');
  const format = useFormatter();
  const catalog = useCommunities();
  const titleId = useId();
  const name = (sub ? catalog.subName(sub) : null) ?? catalog.name(community) ?? '';
  const communityName = catalog.name(community) ?? '';

  // Les premières lignes : les personnes de l'onglet dans la bulle qui ont consenti ou qui sont
  // mutuelles, les plus influentes d'abord (129) — une relation seule non consentante reste un point
  // anonyme (10/11).
  const [rows, setRows] = useState<{ status: 'loading' } | { status: 'ready'; items: MyNetworkItem[] } | { status: 'error'; code: ErrorCode }>({ status: 'loading' });
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (previewRows) {
      setRows({ status: 'ready', items: previewRows.slice(0, RELATIONS_MODAL_ROWS) });
      return;
    }
    if (versionId === null) {
      setRows({ status: 'loading' });
      return;
    }
    const controller = new AbortController();
    setRows({ status: 'loading' });
    void apiRequest<GraphMapRelationRowsResponse>(relationsModalRowsUrl(versionId, community, sub, tab), { cache: 'no-store', signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setRows(result.ok ? { status: 'ready', items: result.data.items.filter(hasDisplayName).slice(0, RELATIONS_MODAL_ROWS) } : { status: 'error', code: result.code });
    });
    return () => controller.abort();
  }, [community, sub, tab, versionId, reads, previewRows]);

  // Le focus va dans la modale à l'ouverture (le lecteur d'écran lit son titre) ; aucun piège.
  const closeRef = useRef<HTMLButtonElement>(null);
  const key = `${community}:${sub ?? ''}`;
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, [key]);

  const total = counts && 'total' in counts ? counts.total : null;
  const found = counts && 'total' in counts ? counts.found : null;

  return (
    <section
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      data-relations-modal=""
      style={relationsModalPlacement(anchor)}
      className="pointer-events-auto absolute z-30 flex w-[300px] flex-col overflow-hidden rounded-panel border border-panel bg-panel text-on-bg shadow-panel backdrop-blur-panel"
    >
      <header className="flex items-start gap-2 px-4 pt-3.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h2 id={titleId} className="truncate font-display text-label leading-flat text-on-bg">
            {t('title', { name })}
          </h2>
          <p aria-live="polite" className="font-body text-caption leading-flat text-on-bg-muted">
            {total !== null && found !== null
              ? t('counts', { total: format.number(total), totalCount: total, found: format.number(found), foundCount: found })
              : counts && 'code' in counts
                ? null
                : t('countsLoading')}
          </p>
          {share ? <p className="font-body text-caption leading-flat font-medium text-on-bg">{share}</p> : null}
          {sub ? <p className="truncate font-body text-micro leading-flat text-on-bg-muted">{t('inCommunity', { name: communityName })}</p> : null}
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="-mt-1 -mr-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <X aria-hidden="true" focusable="false" size={16} weight="bold" />
        </button>
      </header>
      {counts && 'code' in counts ? (
        <div className="flex flex-col gap-2 px-4 pt-2">
          <SettingsErrorMessage code={counts.code} />
          <button type="button" onClick={onRetryCounts} className="self-start rounded-pill px-2 py-1 text-label text-on-bg underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-interactive">
            {t('retry')}
          </button>
        </div>
      ) : null}
      {/* Sans « Voir les N » (Suivi, Lien mutuel, À suivre), la marge du bas passe sous les lignes. */}
      <div className={clsx('mt-2 flex flex-col', !relationsModalSeesAll(tab) && 'pb-3')}>
        {rows.status === 'loading' ? (
          <div aria-busy="true">
            {Array.from({ length: RELATIONS_MODAL_ROWS }, (_, index) => (
              <ContactRowSkeleton key={index} index={index} />
            ))}
          </div>
        ) : rows.status === 'error' ? (
          <div className="flex flex-col gap-2 px-4 py-2">
            <SettingsErrorMessage code={rows.code} />
            <button type="button" onClick={() => setReads((value) => value + 1)} className="self-start rounded-pill px-2 py-1 text-label text-on-bg underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-interactive">
              {t('retry')}
            </button>
          </div>
        ) : rows.items.length === 0 ? (
          <p className="px-4 py-3 font-body text-caption leading-copy text-on-bg-muted">{t('empty')}</p>
        ) : (
          <ul>
            {rows.items.map((item) => (
              <li key={item.id}>
                <ContactRow mode="added" item={item} onOpen={() => onOpenRow(item)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {relationsModalSeesAll(tab) ? (
        <button
          type="button"
          onClick={onSeeAll}
          className={clsx(
            'flex items-center gap-1.5 self-start px-4 pt-1 pb-4 font-body text-label leading-flat text-brand',
            'underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
          )}
        >
          {total !== null ? t('seeAll', { total: format.number(total), count: total }) : t('seeAllNoCount')}
          <ArrowRight aria-hidden="true" focusable="false" size={14} className="shrink-0" />
        </button>
      ) : null}
    </section>
  );
}

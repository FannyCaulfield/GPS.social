'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadMoreSentinel } from '@/components/v3/relations/LoadMoreSentinel';
import { HistoryEntryRow } from '@/components/v3/settings/history/HistoryEntryRow';
import { HistoryFilters, historyFilterTabId } from '@/components/v3/settings/history/HistoryFilters';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import type { ErrorCode } from '@/lib/client-errors';
import { apiRequest } from '@/lib/v3/apiRequest';
import {
  HISTORY_FILTER_EVENTS,
  appendHistoryPage,
  groupHistoryByDay,
  relativeDay,
  type HistoryEntry,
  type HistoryFilter,
  type HistoryPage,
} from '@/lib/v3/history';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Réglages › Votre historique (H1 ; 12/11 et 13/11/2026 ; non dessiné, dérivé des sous-pages
 * des Réglages) : filtres en haut, entrées groupées par jour, la suite au défilement. Les phrases
 * « gardé depuis le … » disent où commencent les historiques récents (pas d'amorçage). État :
 * docs/etat/ETAT_historique.md.
 */

type ListState = {
  filter: HistoryFilter;
  entries: HistoryEntry[];
  cursor: string | null;
  status: 'loading' | 'ready' | 'error';
  more: 'idle' | 'loading' | 'error';
  code: ErrorCode | null;
  since: HistoryPage['since'] | null;
};

const PANEL_ID = 'history-panel';

function historyUrl(filter: HistoryFilter, cursor: string | null) {
  const params = new URLSearchParams();
  if (filter !== 'all') params.set('filter', filter);
  if (cursor) params.set('cursor', cursor);
  const query = params.toString();
  return `/api/users/history${query ? `?${query}` : ''}`;
}

export function HistoryScreen({ initialFilter = 'all' }: { initialFilter?: HistoryFilter }) {
  const t = useTranslations('v3Settings.historyPage');
  const locale = useLocale();
  const [list, setList] = useState<ListState>({ filter: initialFilter, entries: [], cursor: null, status: 'loading', more: 'idle', code: null, since: null });
  // Une réponse arrivée après un changement de filtre ne s'écrit pas.
  const requestRef = useRef(0);

  const loadFirst = useCallback(async (filter: HistoryFilter) => {
    const request = ++requestRef.current;
    setList((current) => ({ ...current, filter, entries: [], cursor: null, status: 'loading', more: 'idle', code: null }));
    const result = await apiRequest<HistoryPage>(historyUrl(filter, null));
    if (request !== requestRef.current) return;
    setList((current) =>
      result.ok
        ? { ...current, entries: result.data.entries, cursor: result.data.nextCursor, status: 'ready', since: result.data.since }
        : { ...current, status: 'error', code: result.code },
    );
  }, []);

  const loadMore = useCallback(async () => {
    if (list.status !== 'ready' || list.more === 'loading' || !list.cursor) return;
    const request = requestRef.current;
    setList((current) => ({ ...current, more: 'loading' }));
    const result = await apiRequest<HistoryPage>(historyUrl(list.filter, list.cursor));
    if (request !== requestRef.current) return;
    setList((current) =>
      result.ok
        ? { ...current, entries: appendHistoryPage(current.entries, result.data.entries), cursor: result.data.nextCursor, more: 'idle' }
        : { ...current, more: 'error', code: result.code },
    );
  }, [list.status, list.more, list.cursor, list.filter]);

  useEffect(() => {
    void loadFirst(initialFilter);
  }, [initialFilter, loadFirst]);

  const changeFilter = (filter: HistoryFilter) => {
    if (filter === list.filter) return;
    trackUmami(HISTORY_FILTER_EVENTS[filter]);
    void loadFirst(filter);
  };

  const dayTitle = (day: string) => {
    const relative = relativeDay(day);
    if (relative) return t(relative);
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${day}T12:00:00`));
  };
  const longDate = (iso: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso));

  const sinceNotes: string[] = [];
  if (list.since?.journal && ['all', 'posts', 'accounts'].includes(list.filter)) sinceNotes.push(t('since.journal', { date: longDate(list.since.journal) }));
  if (list.since?.automaticReconnect && ['all', 'consents'].includes(list.filter)) sinceNotes.push(t('since.automaticReconnect', { date: longDate(list.since.automaticReconnect) }));
  if (list.since?.signIns && ['all', 'accounts'].includes(list.filter)) sinceNotes.push(t('since.signIns', { date: longDate(list.since.signIns) }));

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <p className="px-6 pb-4 font-body text-caption leading-copy font-medium text-on-bg-muted">{t('intro')}</p>
      <HistoryFilters active={list.filter} onChange={changeFilter} panelId={PANEL_ID} />

      <div id={PANEL_ID} role="tabpanel" aria-labelledby={historyFilterTabId(list.filter)} aria-busy={list.status === 'loading'} className="flex flex-col pb-8">
        {sinceNotes.length > 0 ? (
          <div className="flex flex-col gap-1 px-6 pt-4">
            {sinceNotes.map((note) => (
              <p key={note} className="font-body text-caption leading-copy text-on-bg-muted">
                {note}
              </p>
            ))}
          </div>
        ) : null}

        {list.status === 'loading' ? (
          <div className="flex justify-center px-6 py-10">
            <Spinner aria-label={t('loading')} />
          </div>
        ) : list.status === 'error' && list.code ? (
          <div className="flex flex-col items-center gap-4 px-6 py-8">
            <SettingsErrorMessage code={list.code} />
            <PrimaryButton
              fullWidth
              onClick={() => {
                trackUmami('history_load_retry');
                void loadFirst(list.filter);
              }}
            >
              {t('retry')}
            </PrimaryButton>
          </div>
        ) : list.entries.length === 0 ? (
          <p role="status" className="px-6 py-10 text-center font-body text-body text-on-bg-muted">
            {t('empty')}
          </p>
        ) : (
          <>
            {groupHistoryByDay(list.entries).map((group) => (
              <section key={group.day} aria-label={dayTitle(group.day)} className="flex flex-col">
                <h2 className="px-6 pt-6 pb-1 font-body text-label leading-[normal] font-bold text-on-bg first-letter:uppercase">{dayTitle(group.day)}</h2>
                <ul className="flex flex-col">
                  {group.entries.map((entry) => (
                    <HistoryEntryRow key={entry.key} entry={entry} />
                  ))}
                </ul>
              </section>
            ))}
            {list.more === 'loading' ? (
              <div className="flex justify-center py-6">
                <Spinner size="sm" aria-label={t('loading')} />
              </div>
            ) : null}
            {list.more === 'error' && list.code ? (
              <div className="flex flex-col items-center gap-4 px-6 py-6">
                <SettingsErrorMessage code={list.code} />
                <PrimaryButton
                  fullWidth
                  onClick={() => {
                    trackUmami('history_load_retry');
                    setList((current) => ({ ...current, more: 'idle' }));
                    void loadMore();
                  }}
                >
                  {t('retry')}
                </PrimaryButton>
              </div>
            ) : null}
            {list.cursor && list.more === 'idle' ? <LoadMoreSentinel onVisible={() => void loadMore()} /> : null}
          </>
        )}
      </div>
    </div>
  );
}

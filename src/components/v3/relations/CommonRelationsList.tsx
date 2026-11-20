'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import { canRetry, SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { CommonRelationsState } from '@/hooks/useCommonRelations';
import type { ProfileItem } from '@/lib/types/feedAuthor';
import type { SearchProfile } from '@/lib/types/search';
import { trackErrorShown, trackUmami, type ProfileSource } from '@/lib/v3/umami';
import { ContactAvatar } from './ContactAvatar';
import { contactDisplayName, NAME_SIZE } from './ContactRow';
import { ContactRowSkeleton } from './ContactRowSkeleton';
import { LoadMoreSentinel } from './LoadMoreSentinel';
import { NetworkBadges } from './NetworkBadges';

/**
 * La liste des relations en commun (16/11/2026), ouverte par la case « Communs » de la carte
 * de profil, À LA PLACE du contenu de la carte (mobile : dans la même BottomSheet ; desktop : dans
 * le panneau). NON DESSINÉ — dérivé de la liste de Relations :
 * - en tête, le nombre et la personne (« 179 relations en commun avec Marie ») ;
 * - une ligne = la ligne `added` de Relations (avatar à l'anneau de la communauté, nom), avec le
 *   pseudo et les icônes des réseaux dessous ; toute la ligne ouvre sa carte de profil ;
 * - au bout, « et N autres » : les relations en commun qui ne sont pas nommées ici (pas visibles
 *   sur GPS.social), avec une phrase qui le dit ; seule si personne n'est nommé ;
 * - chargement : les squelettes de Relations ; erreur : le message et son code (`ErrorReference`),
 *   « Réessayer » seulement pour un code de la famille `retry` ; suite au défilement en échec : le
 *   texte et « Réessayer » de Relations.
 * La flèche de retour vers la carte est posée par `ProfileSheet` (dans la sheet, ou en haut du
 * panneau).
 */
export function CommonRelationsList({
  person,
  state,
  source,
  onRetry,
  onLoadMore,
  onOpen,
  onBack,
}: {
  /** La personne de la carte. */
  person: ProfileItem;
  state: CommonRelationsState;
  /** L'écran d'où vient la carte (Umami) ; absent (vitrines) : rien n'est mesuré. */
  source?: ProfileSource;
  onRetry: () => void;
  onLoadMore: () => void;
  onOpen: (item: SearchProfile) => void;
  /** Une erreur sans « Réessayer » (quota, liste indisponible) : « Retour » ramène à la carte. */
  onBack: () => void;
}) {
  const t = useTranslations('v3Relations');
  const titleId = useId();
  const name = contactDisplayName(person, t('row.unnamed'));
  const total = state.status === 'ready' ? state.shownTotal + state.hiddenTotal : (person.commonRelations ?? 0);

  // Une liste illisible, ou sa suite : une fois par erreur affichée. Le quota a son nom à lui.
  const listError = state.status === 'error' ? state.code : null;
  const quotaTracked = useRef(false);
  useEffect(() => {
    if (!listError || !source) return;
    trackUmami('profile_common_load_error', { code: listError, source });
    if (listError === 'ERR_SEARCH_PROFILE_QUOTA' && !quotaTracked.current) {
      quotaTracked.current = true;
      trackUmami('profile_common_quota_reached', { source });
    }
  }, [listError, source]);
  const moreError = state.status === 'ready' ? state.moreCode : null;
  useEffect(() => {
    if (!moreError) return;
    if (source) trackUmami('profile_common_load_more_error', { code: moreError, source });
    // Affichée sans ErrorReference (un texte et « Réessayer ») : comptée ici.
    trackErrorShown(moreError);
  }, [moreError, source]);

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-4">
      <h2 id={titleId} className="font-display text-card-title leading-[normal] break-words text-title">
        {t('profile.commonList.title', { count: total, name })}
      </h2>

      {state.status === 'loading' ? (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            {t('profile.commonList.loading')}
          </p>
          {[0, 1, 2, 3].map((index) => (
            <ContactRowSkeleton key={index} index={index} backdrop="surface" />
          ))}
        </div>
      ) : state.status === 'error' ? (
        <div className="flex flex-col items-center gap-4 border-t border-nav pt-4">
          <SettingsErrorMessage code={state.code} />
          {canRetry(state.code) ? (
            <PrimaryButton
              fullWidth
              onClick={() => {
                if (source) trackUmami('profile_common_load_retry', { source });
                onRetry();
              }}
            >
              {t('profile.commonList.retry')}
            </PrimaryButton>
          ) : (
            <SecondaryButton fullWidth onClick={onBack}>
              {t('profile.commonList.back')}
            </SecondaryButton>
          )}
        </div>
      ) : (
        <>
          {state.items.length > 0 ? (
            <ul className="flex flex-col">
              {state.items.map((item) => (
                <li key={item.id}>
                  <CommonRelationRow
                    item={item}
                    onOpen={() => {
                      if (source) trackUmami('profile_common_account_open', { source });
                      onOpen(item);
                    }}
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {state.nextCursor && !state.moreCode && !state.loadingMore ? <LoadMoreSentinel onVisible={onLoadMore} /> : null}
          {state.loadingMore ? (
            <div aria-busy="true">
              <ContactRowSkeleton backdrop="surface" />
            </div>
          ) : null}
          {state.moreCode ? (
            <p className="flex flex-wrap items-center justify-center gap-2 py-2 font-body text-caption text-subtle">
              {t('loadMoreError')}
              <TextLink
                onClick={() => {
                  if (source) trackUmami('profile_common_load_more_retry', { source });
                  onLoadMore();
                }}
              >
                {t('retry')}
              </TextLink>
            </p>
          ) : null}
          {!state.nextCursor && state.hiddenTotal > 0 ? (
            <div className={clsx('flex flex-col gap-1 font-body text-caption leading-copy', state.items.length > 0 && 'border-t border-nav pt-4')}>
              <p className="font-medium text-strong">
                {state.items.length > 0
                  ? t('profile.commonList.others', { count: state.hiddenTotal })
                  : t('profile.commonList.onlyOthers', { count: state.hiddenTotal })}
              </p>
              <p className="text-subtle">{t('profile.commonList.othersWhy')}</p>
            </div>
          ) : null}
          {state.items.length === 0 && state.hiddenTotal === 0 ? (
            <p className="font-body text-caption leading-copy text-subtle">{t('profile.commonList.empty')}</p>
          ) : null}
        </>
      )}
    </section>
  );
}

/**
 * Une ligne de la liste : la ligne `added` de Relations (avatar à l'anneau de la communauté, nom en
 * General Sans semibold, chevron discret), le pseudo et les icônes des réseaux dessous.
 */
export function CommonRelationRow({ item, onOpen }: { item: SearchProfile; onOpen: () => void }) {
  const t = useTranslations('v3Relations');
  const name = contactDisplayName(item, t('row.unnamed'));
  const handle = item.handle ? `@${item.handle.replace(/^@/, '')}` : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={clsx(
        'flex min-h-16 w-full items-center gap-3 rounded-[12px] px-2 py-2 text-left',
        // Les couleurs de la carte de profil (text-title, text-subtle) : la ligne est sur sa surface.
        'transition-colors duration-150 motion-reduce:transition-none',
        'hover:bg-interactive/8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
      )}
    >
      <ContactAvatar name={name} avatarUrl={item.avatarUrl} community={item.community} backdrop="surface" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span style={{ fontSize: NAME_SIZE }} className="min-w-0 truncate font-body leading-[normal] font-semibold text-title">
          {name}
        </span>
        <span className="flex min-w-0 items-center gap-2 overflow-hidden">
          {handle && handle !== `@${name}` ? (
            <span className="min-w-0 truncate font-body text-caption leading-[normal] text-subtle">{handle}</span>
          ) : null}
          <NetworkBadges networks={[...new Set(item.accounts.map((account) => account.network))]} />
        </span>
      </span>
      <CaretRight aria-hidden="true" focusable="false" size={20} className="shrink-0 text-subtle" />
      <span className="sr-only">{t('row.open', { name })}</span>
    </button>
  );
}

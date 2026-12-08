'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CommunitySheetContent, type CommunitySubCommunity } from '@/components/v3/community/CommunitySheet';
import { MapErrorPanel } from '@/components/v3/map/MapErrorPanel';
import type { ErrorCode } from '@/lib/client-errors';
import type { DiscoverCardResponse } from '@/lib/types/discover';
import { apiRequest } from '@/lib/v3/apiRequest';
import { DISCOVER_API, discoverInfluencerRow } from '@/lib/v3/discover';
import { trackUmami } from '@/lib/v3/umami';
import type { CommunityInfluencer } from '@/lib/types/community';

export type DiscoverFicheTarget = { community: number; sub: string | null };

type CardState =
  | { status: 'loading' }
  | { status: 'ready'; card: DiscoverCardResponse }
  | { status: 'error'; code: ErrorCode };

/**
 * La fiche publique d'une communauté ou d'une sous-communauté (`/discover`, 16/11) : la fiche de la
 * carte connectée (`CommunitySheetContent`, le composant du designer `CardCategorySheet` 93:6859) **sans
 * « part de votre réseau »**, sans post, et « Voir le feed → » remplacé par « Calculer ma position → »
 * (`onComputePosition`, vers l'onboarding) ; un compte influent (`GET /api/discover/card`, 142) ouvre la
 * carte de profil sans compte (`onOpenInfluencer`, 16/11). Le nom (catalogue) et la taille (route des communautés ou des sous-communautés, déjà lue) tout de
 * suite ; les comptes influents ensuite. Une lecture en échec : l'erreur DANS la fiche, avec son code
 * (`discover_sheet_error`), « Réessayer » (`discover_sheet_retry`) sauf pour un 429 par adresse.
 * Choix de la session, 16/11 : la fiche d'une sous-communauté a aussi « Calculer ma position → » (pas de
 * feed à remplacer, mais la même invitation).
 */
export function DiscoverFiche({
  target,
  size,
  subCommunities,
  onOpen,
  onClose,
  onComputePosition,
  onOpenInfluencer,
  panel = false,
}: {
  target: DiscoverFicheTarget;
  /** La taille connue de la page (communautés ou sous-communautés), avant la lecture. */
  size: number | null;
  /** Les sous-communautés de la communauté, les plus grosses d'abord (la route de la carte, publique). */
  subCommunities: readonly CommunitySubCommunity[];
  /** Passer à une sous-communauté (`key`) ou revenir à la communauté (null) : la page change de fiche. */
  onOpen: (key: string | null) => void;
  onClose?: () => void;
  onComputePosition: () => void;
  onOpenInfluencer: (influencer: CommunityInfluencer) => void;
  /**
   * Desktop : la fiche du panneau de l'app (`CommunitySheetContent panel frameless`, posée sur le verre, à
   * ses couleurs, comme l'accueil connecté) au lieu de la fiche blanche de la sheet (16/11 :
   * « respecter la charte générale de l'appli »).
   */
  panel?: boolean;
}) {
  const t = useTranslations('v3Discover');
  const { community, sub } = target;
  const [state, setState] = useState<CardState>({ status: 'loading' });
  const [reads, setReads] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    void apiRequest<DiscoverCardResponse>(DISCOVER_API.card(community, sub)).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        trackUmami('discover_sheet_error', { code: result.code });
        setState({ status: 'error', code: result.code });
        return;
      }
      setState({ status: 'ready', card: result.data });
    });
    return () => {
      cancelled = true;
    };
  }, [community, sub, reads]);

  const card = state.status === 'ready' ? state.card : null;
  return (
    <>
      {state.status === 'error' ? (
        <div className="pt-4">
          <MapErrorPanel
            inline
            publicPage
            code={state.code}
            onRetry={() => {
              trackUmami('discover_sheet_retry');
              setReads((value) => value + 1);
            }}
          />
        </div>
      ) : null}
      <CommunitySheetContent
        panel={panel}
        frameless={panel}
        community={community}
        sub={sub}
        subCommunities={sub ? [] : subCommunities}
        size={card?.size ?? size}
        influencers={(card?.influencers ?? []).map((influencer) => discoverInfluencerRow(influencer, community))}
        onOpenSub={(key) => {
          trackUmami('discover_sub_open', { community, sub: key });
          onOpen(key);
        }}
        onOpenCommunity={() => {
          trackUmami('discover_parent_open', { community });
          onOpen(null);
        }}
        onOpenInfluencer={onOpenInfluencer}
        badgeSource="discover"
        onSeeFeed={onComputePosition}
        ctaLabel={t('computePositionCta')}
        onClose={onClose}
      />
    </>
  );
}

'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { NetworkFilterButton, NetworkFilterSheet } from '@/components/v3/NetworkFilter';
import { EndFeedNoNetworks } from '@/components/v3/feed/EndFeed';
import { FeedSubHeader } from '@/components/v3/feed/FeedHeader';
import { FeedTabs } from '@/components/v3/feed/FeedTabs';
import { RelationsEmptyState } from '@/components/v3/relations/RelationsEmptyState';
import { RelationsTitle } from '@/components/v3/relations/RelationsTitle';
import { PERSONAL_PILL, feedPills, type FeedPill } from '@/lib/v3/feedScreen';
import {
  FEED_FILTER_NETWORKS,
  RELATIONS_FILTER_NETWORKS,
  TO_FOLLOW_FILTER_NETWORKS,
  restrictNetworks,
  toggleNetwork,
  toggleNetworkInSubset,
  type NetworkSelection,
  type FeedFilterNetwork,
  type RelationsFilterNetwork,
} from '@/lib/v3/networkFilter';

/**
 * Filtrer par plateforme (18/12) — vitrine : le rond « Plateformes » éteint et allumé, à côté de
 * « Vérifiés » dans le feed et du titre dans Relations ; la sheet à cases (vraie, elle s'ouvre) ; le compteur
 * du feed filtré ; les listes filtrées vides. Non dessiné : esquisse « À voir avec David », page Feeds, cas 18.
 */
const noop = () => undefined;
const PILLS = feedPills({ mine: 3, communities: [{ id: 3, mine: true }, { id: 0, mine: false }, { id: 1, mine: false }] });

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page', className)}>{children}</div>;
}

/** Les pastilles du feed, « Vérifiés » et le rond, qui répondent au tap (sans appel). */
function LiveFeedTabs({ initial }: { initial: NetworkSelection<FeedFilterNetwork> }) {
  const [active, setActive] = useState<FeedPill>(PERSONAL_PILL);
  const [verified, setVerified] = useState(false);
  const [networks, setNetworks] = useState(initial);
  const [open, setOpen] = useState(false);
  const t = useTranslations('v3Feed');
  return (
    <>
      <FeedTabs
        pills={PILLS}
        active={active}
        onChange={setActive}
        panelId="demo-networks-panel"
        verified={{ on: verified, onToggle: () => setVerified((on) => !on) }}
        networks={{ selection: networks, onOpen: () => setOpen(true) }}
      />
      <NetworkFilterSheet
        open={open}
        onOpenChange={setOpen}
        networks={FEED_FILTER_NETWORKS}
        selection={networks}
        onToggle={(network) => setNetworks((current) => toggleNetwork(current, network, FEED_FILTER_NETWORKS))}
        intro={t('networksIntro')}
      />
    </>
  );
}

/** Le titre de Relations et son rond ; `toFollow` : la sheet d'« À suivre » (Bluesky et Mastodon, X gardé). */
function LiveRelationsTitle({ initial, toFollow = false }: { initial: NetworkSelection<RelationsFilterNetwork>; toFollow?: boolean }) {
  const [networks, setNetworks] = useState(initial);
  const [open, setOpen] = useState(false);
  const t = useTranslations('v3Relations');
  const shown = toFollow ? restrictNetworks(networks, TO_FOLLOW_FILTER_NETWORKS) : networks;
  return (
    <>
      <RelationsTitle counts={{ reconnected: 133, reconnectable: 332 }} action={<NetworkFilterButton selection={shown} onOpen={() => setOpen(true)} />} />
      {toFollow ? (
        <NetworkFilterSheet
          open={open}
          onOpenChange={setOpen}
          networks={TO_FOLLOW_FILTER_NETWORKS}
          selection={restrictNetworks(networks, TO_FOLLOW_FILTER_NETWORKS)}
          onToggle={(network) => setNetworks((current) => toggleNetworkInSubset(current, network, TO_FOLLOW_FILTER_NETWORKS, RELATIONS_FILTER_NETWORKS))}
          intro={t('networksIntro')}
          note={t('networksToFollowNote')}
        />
      ) : (
        <NetworkFilterSheet
          open={open}
          onOpenChange={setOpen}
          networks={RELATIONS_FILTER_NETWORKS}
          selection={networks}
          onToggle={(network) => setNetworks((current) => toggleNetwork(current, network, RELATIONS_FILTER_NETWORKS))}
          intro={t('networksIntro')}
        />
      )}
    </>
  );
}

export function NetworkFilterParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo
        label="Le rond « Plateformes » — éteint (toutes), allumé (une plateforme au moins décochée)"
        note="Phosphor FunnelSimple, 36 px, de la famille de « Vérifiés » ; allumé, le fond de la marque. Le lecteur d’écran lit « Plateformes : Mastodon et YouTube ». Desktop : une bulle au survol. Il ouvre la sheet."
      >
        <Screen className="flex items-center gap-4 p-5">
          <NetworkFilterButton selection={null} onOpen={noop} />
          <NetworkFilterButton selection={['mastodon', 'youtube']} onOpen={noop} />
        </Screen>
      </Demo>

      <Demo
        label="Feed — le rond à droite de « Vérifiés », hors de la rangée qui défile (éteint, allumé)"
        note="Touchez le rond : la vraie sheet s’ouvre (par le bas sur mobile, au centre sur desktop). Les cases s’appliquent tout de suite ; la dernière cochée ne se décoche pas (grisée)."
      >
        <Screen className="flex flex-col gap-2 py-2">
          <LiveFeedTabs initial={null} />
          <LiveFeedTabs initial={['mastodon']} />
        </Screen>
      </Demo>

      <Demo label="Feed — le compteur sous les pastilles, filtré (seul, et avec « Vérifiés »)">
        <Screen className="flex flex-col">
          <FeedSubHeader windowPosts={310} networks={['mastodon', 'youtube']} />
          <FeedSubHeader windowPosts={1} verified networks={['bluesky']} />
        </Screen>
      </Demo>

      <Demo
        label="Feed — liste filtrée vide (seul, et avec « Vérifiés »)"
        note="Modèle de « Vérifiés » : jamais le feed entier à la place. « Voir tous les posts » remet tout (les plateformes et l’interrupteur)."
      >
        <Screen>
          <EndFeedNoNetworks verified={false} onShowAll={noop} />
        </Screen>
        <Screen>
          <EndFeedNoNetworks verified onShowAll={noop} />
        </Screen>
      </Demo>

      <Demo
        label="Relations — le même rond, à droite du titre (Vous suit : X, Bluesky, Mastodon ; À suivre : Bluesky, Mastodon)"
        note="Le même choix dans les quatre onglets, retenu sur l’appareil ; dans « À suivre », X n’est pas proposé et garde son état. Se cumule avec le filtre par communauté de Vous suit."
      >
        <Screen className="flex flex-col gap-2 py-3">
          <LiveRelationsTitle initial={null} />
          <LiveRelationsTitle initial={['twitter', 'mastodon']} />
          <LiveRelationsTitle initial={['twitter', 'mastodon']} toFollow />
        </Screen>
      </Demo>

      <Demo
        label="Relations — liste filtrée vide (Vous suit, À suivre)"
        note="« Voir tout le monde » enlève le filtre des plateformes. Filtré, « À suivre » ne disparaît pas quand il est vide."
      >
        <Screen>
          <RelationsEmptyState tab="followers" networks={{ names: 'Mastodon', onClear: noop }} />
        </Screen>
        <Screen>
          <RelationsEmptyState tab="to_follow" networks={{ names: 'Bluesky', onClear: noop }} />
        </Screen>
      </Demo>
    </div>
  );
}

'use client';

import type { ReactNode } from 'react';
import { CommonRelationsList } from '@/components/v3/relations/CommonRelationsList';
import { ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import type { CommonRelationsState } from '@/hooks/useCommonRelations';
import type { ProfileItem } from '@/lib/types/feedAuthor';
import type { SearchProfile } from '@/lib/types/search';

/*
 * Relations en commun (16/11) : la case « Communs » devenue bouton, et la liste qu'elle ouvre
 * à la place du contenu de la carte — NON DESSINÉ, dérivé de la liste de Relations.
 * Données fictives. Sans `source` : rien n'est mesuré.
 */

const noop = () => undefined;

const PERSON: ProfileItem = {
  id: 'i:22222222-2222-2222-2222-222222222222',
  name: 'Marie Durand',
  avatarUrl: null,
  community: 2,
  relation: 'follows_you',
  accounts: [{ network: 'bluesky', accountId: 'did:plc:marie', handle: 'marie.bsky.social', instance: null, followedViaGps: false }],
  follow: null,
  becameFollowableAt: null,
  commonRelations: 179,
};

const NAMES: Array<[string, number | null, 'bluesky' | 'mastodon']> = [
  ['Prof. Martin', 1, 'mastodon'],
  ['CNRS', 7, 'bluesky'],
  ['Le Monde', 6, 'bluesky'],
  ['Camille Leroy', 3, 'mastodon'],
  ['Une personne sans communauté', null, 'bluesky'],
];

function row([name, community, network]: (typeof NAMES)[number], index: number): SearchProfile {
  const identityId = `${String(index + 1).padStart(8, '0')}-3333-3333-3333-333333333333`;
  const handle = network === 'mastodon' ? `${name.toLowerCase().replace(/[^a-z]/g, '')}@piaille.fr` : `${name.toLowerCase().replace(/[^a-z]/g, '')}.bsky.social`;
  return {
    id: `i:${identityId}`,
    identityId,
    name,
    avatarUrl: null,
    community,
    relation: index % 2 === 0 ? 'following' : 'mutual',
    accounts: [{ network, accountId: null, handle, instance: network === 'mastodon' ? 'piaille.fr' : null, followedViaGps: false }],
    follow: { identityId, nodeId: null, targets: [] },
    becameFollowableAt: null,
    commonRelations: 12 + index,
    handle,
    handleNetwork: network,
    level: community === null ? 'feed' : 'graph',
  };
}

const ROWS = NAMES.map(row);

const ready = (over: Partial<Extract<CommonRelationsState, { status: 'ready' }>> = {}): CommonRelationsState => ({
  status: 'ready',
  items: ROWS,
  shownTotal: ROWS.length,
  hiddenTotal: 174,
  nextCursor: null,
  loadingMore: false,
  moreCode: null,
  ...over,
});

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet">{children}</div>;
}

function List({ state, person = PERSON }: { state: CommonRelationsState; person?: ProfileItem }) {
  return <CommonRelationsList person={person} state={state} onRetry={noop} onLoadMore={noop} onOpen={noop} onBack={noop} />;
}

export function CommonRelationsParts() {
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
      <Demo label="Carte de profil — la case « Communs » en bouton" note="À partir de 1 : « 179 relations en commun → » ouvre la liste. 0 s’affiche sans bouton ; inconnu (null) : pas de case.">
        <Sheet>
          <ProfileSheetContent item={PERSON} showRelation onOpenCommon={noop} />
        </Sheet>
      </Demo>
      <Demo label="Carte de profil — 0 relation en commun (pas de bouton)">
        <Sheet>
          <ProfileSheetContent item={{ ...PERSON, commonRelations: 0 }} showRelation />
        </Sheet>
      </Demo>
      <Demo label="Liste — la fin, avec « et N autres »" note="Dans la sheet, la flèche « ← Marie Durand » est au-dessus (ProfileSheet) ; dans le panneau desktop, à la place de « ← Mes relations ».">
        <Sheet>
          <List state={ready()} />
        </Sheet>
      </Demo>
      <Demo label="Liste — chargement">
        <Sheet>
          <List state={{ status: 'loading' }} />
        </Sheet>
      </Demo>
      <Demo label="Liste — la suite en cours de chargement">
        <Sheet>
          <List state={ready({ nextCursor: 'abc', loadingMore: true })} />
        </Sheet>
      </Demo>
      <Demo label="Liste — la suite en échec">
        <Sheet>
          <List state={ready({ nextCursor: 'abc', moreCode: 'ERR_SRV_UNAVAILABLE' })} />
        </Sheet>
      </Demo>
      <Demo label="Liste — personne de nommé : « et N autres » seul" note="Aucune des relations en commun n’est visible sur GPS.social.">
        <Sheet>
          <List state={ready({ items: [], shownTotal: 0, hiddenTotal: 3 })} person={{ ...PERSON, commonRelations: 3 }} />
        </Sheet>
      </Demo>
      <Demo label="Liste — illisible (famille retry) : « Réessayer »">
        <Sheet>
          <List state={{ status: 'error', code: 'ERR_SRV_UNAVAILABLE' }} />
        </Sheet>
      </Demo>
      <Demo label="Liste — quota du jour atteint : « Retour »">
        <Sheet>
          <List state={{ status: 'error', code: 'ERR_SEARCH_PROFILE_QUOTA' }} />
        </Sheet>
      </Demo>
      <Demo label="Liste — indisponible (404) : « Retour »">
        <Sheet>
          <List state={{ status: 'error', code: 'ERR_PROFILE_COMMON_NOT_FOUND' }} />
        </Sheet>
      </Demo>
    </div>
  );
}

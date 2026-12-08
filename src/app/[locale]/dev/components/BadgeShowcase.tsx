'use client';

import type { ReactNode } from 'react';
import { MemberBadge, MemberBadgeSheetContent } from '@/components/v3/MemberBadge';
import { FeedPostCard } from '@/components/v3/feed/FeedPostCard';
import { FeedVideoCard } from '@/components/v3/feed/FeedVideoCard';
import { ContactRow } from '@/components/v3/relations/ContactRow';
import { ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import { SearchAccountRow } from '@/components/v3/search/SearchAccountRow';
import type { FeedNetworkPost, FeedVideoPost } from '@/lib/types/feed';
import type { MyNetworkItem } from '@/lib/types/myNetwork';
import type { MemberBadge as MemberBadgeData } from '@/lib/v3/memberBadge';
import { ROWS } from './SearchShowcase';

/*
 * Le badge « Certifié » / « Vérifié » à côté du nom d'un membre (07/12) et d'une personne morale (08/12) ;
 * les deux icônes quand il y a les deux preuves (08/12). État : docs/etat/ETAT_identite.md ; esquisse :
 * fichier « À voir avec David », page 271:268 (cas 5 : 288:107). Données fictives ; aucun événement
 * envoyé (pas de `source` sur les badges seuls).
 */

const noop = () => undefined;
const NOW = Date.parse('2026-12-07T12:00:00Z');

const CERTIFIED: MemberBadgeData = {
  level: 'certified',
  certifications: [{ name: 'Bluesky', handle: 'bsky.app', at: '2026-03-12T10:00:00Z' }],
  domains: [{ domain: 'observatoire-climat.fr', path: '', via: 'bluesky_handle', verifier: null, at: null }],
};
const VERIFIED: MemberBadgeData = {
  level: 'verified',
  certifications: [],
  domains: [{ domain: 'camillemartin.fr', path: '', via: 'mastodon_link', verifier: 'piaille.fr', at: '2026-11-03T08:00:00Z' }],
};
const BOTH: MemberBadgeData = {
  level: 'certified',
  certifications: [{ name: 'Bluesky', handle: 'bsky.app', at: '2026-03-12T10:00:00Z' }],
  domains: [
    { domain: 'observatoire-climat.fr', path: '', via: 'bluesky_handle', verifier: null, at: null },
    { domain: 'blog.observatoire-climat.fr', path: '', via: 'mastodon_link', verifier: 'mastodon.social', at: '2026-10-02T10:00:00Z' },
  ],
};
/** Une personne morale certifiée, au pseudo Bluesky en nom de domaine : les deux icônes. */
const ORG_BOTH: MemberBadgeData = { ...BOTH, organisation: true };
const ORG_VERIFIED: MemberBadgeData = { ...VERIFIED, organisation: true, domains: [{ domain: 'climat-info.fr', path: '', via: 'mastodon_link', verifier: 'mastodon.social', at: '2026-12-08T03:00:00Z' }] };
const UNNAMED_ISSUER: MemberBadgeData = { level: 'certified', certifications: [{ name: null, handle: null, at: null }], domains: [] };

function post(over: Partial<FeedNetworkPost>): FeedNetworkPost {
  return {
    platform: 'bluesky',
    uri: 'at://did:plc:demo/app.bsky.feed.post/badge',
    url: 'https://bsky.app/profile/observatoire-climat.fr/post/1',
    handle: 'observatoire-climat.fr',
    displayName: 'Observatoire du climat',
    avatarUrl: null,
    text: 'Les relevés de novembre sont en ligne : +1,4 °C sur la moyenne 1991-2020.',
    createdAt: '2026-12-07T09:00:00Z',
    likes: 24,
    reposts: 5,
    replies: 3,
    media: [],
    actions: { liked: false, reposted: false },
    twin: null,
    ...over,
  };
}

const person = (over: Partial<MyNetworkItem>): MyNetworkItem => ({
  id: 'i:00000000-0000-4000-8000-000000000101',
  name: 'Observatoire du climat',
  avatarUrl: null,
  community: 1,
  relation: 'following',
  accounts: [{ network: 'bluesky', accountId: 'did:plc:x', handle: 'observatoire-climat.fr', instance: null, followedViaGps: false }],
  follow: null,
  becameFollowableAt: null,
  commonRelations: 4,
  ...over,
});

const video: FeedVideoPost = {
  ...post({}),
  platform: 'youtube',
  uri: 'https://www.youtube.com/watch?v=badge',
  url: 'https://www.youtube.com/watch?v=badge',
  handle: 'climatinfo',
  displayName: 'Climat Info',
  text: 'La saison des ouragans 2026 en 4 minutes',
  twin: null,
  author: null,
  authorKey: 'x:123456',
  views: 12400,
  channelHandle: 'climatinfo',
  badge: ORG_VERIFIED,
};

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

export function BadgeParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo label="MemberBadge — Certifié, Vérifié, les deux, et l’icône seule (ligne à cocher)" note="Touché : la sheet. 16 px (sm), 20 px (md, carte de profil) ; zone de tap de 32 px de haut. Les deux preuves : deux icônes, un seul bouton (08/12).">
        <div className="flex items-center gap-6 rounded-tile bg-surface-raised p-4 text-title">
          <span className="flex items-center gap-1">Certifié <MemberBadge badge={CERTIFIED} name="Observatoire du climat" /></span>
          <span className="flex items-center gap-1">Vérifié <MemberBadge badge={VERIFIED} name="Camille Martin" /></span>
          <span className="flex items-center gap-1">Les deux <MemberBadge badge={BOTH} name="Observatoire du climat" /></span>
          <span className="flex items-center gap-1">md <MemberBadge badge={BOTH} name="Observatoire du climat" size="md" /></span>
          <span className="flex items-center gap-1">inert <MemberBadge badge={BOTH} name="Observatoire du climat" inert /></span>
        </div>
      </Demo>

      <Demo label="FeedPostCard — l’auteur certifié, vérifié, sans badge" note="Le tap sur l’en-tête ouvre la carte de l’auteur ; sur le badge, sa sheet.">
        <div className="flex w-full max-w-[412px] flex-col gap-3 bg-page p-3">
          <FeedPostCard post={post({ badge: CERTIFIED })} now={NOW} onAction={noop} onOpenAuthor={noop} />
          <FeedPostCard
            post={post({ platform: 'mastodon', uri: 'https://piaille.fr/@camille/1', url: 'https://piaille.fr/@camille/1', handle: 'camille@piaille.fr', displayName: 'Camille Martin', text: 'Mon article sur les tiers-lieux est enfin publié.', badge: VERIFIED })}
            now={NOW}
            onAction={noop}
            onOpenAuthor={noop}
          />
          <FeedPostCard post={post({ handle: 'samdurand.bsky.social', displayName: 'Sam Durand', text: 'Sans badge : rien ne change.' })} now={NOW} onAction={noop} onOpenAuthor={noop} />
        </div>
      </Demo>

      <Demo label="Personne morale (08/12) — post Bluesky certifié avec adresse, vidéo YouTube vérifiée" note="Les mêmes badges ; la sheet dit « relue chaque nuit ».">
        <div className="flex w-full max-w-[412px] flex-col gap-3 bg-page p-3">
          <FeedPostCard post={post({ authorKey: 'x:654321', badge: ORG_BOTH })} now={NOW} onAction={noop} onOpenAuthor={noop} />
          <FeedVideoCard post={video} now={NOW} onOpenAuthor={noop} />
        </div>
      </Demo>

      <Demo label="ContactRow — Relations : ajouté, à suivre, à cocher">
        <div className="flex w-full max-w-[412px] flex-col bg-page">
          <ContactRow mode="added" item={person({ badge: CERTIFIED })} onOpen={noop} />
          <ContactRow mode="add" followState="available" item={person({ id: 'i:2', name: 'Camille Martin', badge: VERIFIED, relation: 'follows_you' })} onFollow={noop} onOpen={noop} />
          <ContactRow mode="select" selected selectable item={person({ id: 'i:3', badge: CERTIFIED })} onToggle={noop} />
        </div>
      </Demo>

      <Demo label="SearchAccountRow — un résultat certifié">
        <div className="flex w-full max-w-[412px] flex-col bg-page">
          <SearchAccountRow account={{ ...ROWS[0].item, badge: CERTIFIED }} onOpen={noop} />
          <SearchAccountRow account={{ ...ROWS[0].item, id: 'x:654321', name: 'Observatoire du climat', level: 'legal', badge: ORG_BOTH }} onOpen={noop} />
        </div>
      </Demo>

      <Demo label="ProfileSheetContent — la carte de profil, badge de 20 px dans le flux du titre">
        <div className="w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet">
          <ProfileSheetContent item={person({ badge: CERTIFIED })} subCommunity={null} />
        </div>
      </Demo>

      <Demo label="MemberBadgeSheetContent — « Compte certifié »">
        <div className="w-full max-w-[412px] v3-sheet rounded-t-sheet bg-surface p-6 text-title shadow-sheet">
          <MemberBadgeSheetContent badge={CERTIFIED} name="Observatoire du climat" onClose={noop} />
        </div>
      </Demo>
      <Demo label="MemberBadgeSheetContent — « Domaine vérifié » (Mastodon)">
        <div className="w-full max-w-[412px] v3-sheet rounded-t-sheet bg-surface p-6 text-title shadow-sheet">
          <MemberBadgeSheetContent badge={VERIFIED} name="Camille Martin" onClose={noop} />
        </div>
      </Demo>
      <Demo label="MemberBadgeSheetContent — certifié, et deux domaines vérifiés">
        <div className="w-full max-w-[412px] v3-sheet rounded-t-sheet bg-surface p-6 text-title shadow-sheet">
          <MemberBadgeSheetContent badge={BOTH} name="Observatoire du climat" onClose={noop} />
        </div>
      </Demo>
      <Demo label="MemberBadgeSheetContent — une personne morale vérifiée (08/12)" note="« relue chaque nuit » à la place de « à chaque connexion ».">
        <div className="w-full max-w-[412px] v3-sheet rounded-t-sheet bg-surface p-6 text-title shadow-sheet">
          <MemberBadgeSheetContent badge={ORG_VERIFIED} name="Climat Info" onClose={noop} />
        </div>
      </Demo>
      <Demo label="MemberBadgeSheetContent — certificateur sans nom lisible" note="Son profil public n’a pas pu être lu à la connexion.">
        <div className="w-full max-w-[412px] v3-sheet rounded-t-sheet bg-surface p-6 text-title shadow-sheet">
          <MemberBadgeSheetContent badge={UNNAMED_ISSUER} name="Labo Climat" onClose={noop} />
        </div>
      </Demo>
    </div>
  );
}

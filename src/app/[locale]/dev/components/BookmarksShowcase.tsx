'use client';

import type { ReactNode } from 'react';
import { BookmarkCard, BookmarksEmpty, BookmarksPendingBanner } from '@/app/[locale]/(app)/app/settings/bookmarks/BookmarksScreen';
import type { FeedBookmarkEntry } from '@/lib/types/feedBookmarks';

/**
 * Réglages › Mes signets (26/11) — vitrine : les cartes de la liste dans chaque état, les bandeaux
 * des signets en attente, l'état vide. Non dessiné : esquisse « À voir avec David », page Feeds, cas 15.
 */
const noop = () => undefined;

function entry(over: Partial<FeedBookmarkEntry>): FeedBookmarkEntry {
  return {
    platform: 'bluesky',
    uri: 'at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.post/3lpost',
    url: 'https://bsky.app/profile/ldh.bsky.social/post/3lpost',
    author: 'ldh.bsky.social',
    bookmarkedAt: '2026-11-26T09:00:00Z',
    network: 'sent',
    code: null,
    post: { displayName: 'LDH', handle: 'ldh.bsky.social', avatarUrl: null, text: 'Le rapport annuel est en ligne : ce qui a changé cette année pour les libertés publiques, chiffres à l’appui.', createdAt: '2026-11-25T18:00:00Z', media: null },
    unavailable: null,
    ...over,
  };
}

const CARDS: { label: string; entry: FeedBookmarkEntry }[] = [
  { label: 'Bluesky — aussi en signet sur Bluesky (sent)', entry: entry({}) },
  {
    label: 'Mastodon — gardé chez nous, pas encore sur Mastodon (scope_missing)',
    entry: entry({
      platform: 'mastodon',
      uri: 'https://mamot.fr/@mediapart/113000000000000042',
      url: 'https://mamot.fr/@mediapart/113000000000000042',
      author: 'mediapart@mamot.fr',
      network: 'scope_missing',
      code: 'ERR_FEED_SCOPE_MISSING',
      post: { displayName: 'Mediapart', handle: 'mediapart@mamot.fr', avatarUrl: null, text: 'Notre enquête sur les data centers et l’eau.', createdAt: null, media: null },
    }),
  },
  {
    label: 'YouTube — gardé sur GPS.social seulement (local_only)',
    entry: entry({
      platform: 'youtube',
      uri: 'https://www.youtube.com/watch?v=abcdefghijk',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      author: 'CNRS',
      network: 'local_only',
      post: { displayName: 'CNRS', handle: null, avatarUrl: null, text: 'Les trous noirs en 5 minutes', createdAt: null, media: { url: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg', alt: null, type: 'video/youtube' } },
    }),
  },
  {
    label: 'YouTube — YouTube ne décrit pas la vidéo : vignette et chaîne, sans titre (27/11)',
    entry: entry({
      platform: 'youtube',
      uri: 'https://www.youtube.com/watch?v=abcdefghijk',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
      author: 'CNRS',
      network: 'local_only',
      post: { displayName: 'CNRS', handle: null, avatarUrl: null, text: '', createdAt: null, media: { url: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg', alt: null, type: 'video/youtube' } },
    }),
  },
  {
    label: 'Bluesky — avec une image',
    entry: entry({ post: { displayName: 'LDH', handle: 'ldh.bsky.social', avatarUrl: null, text: 'La couverture du rapport.', createdAt: null, media: { url: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg', alt: 'Couverture', type: null } } }),
  },
  {
    label: 'YouTube — vidéo supprimée ou rendue privée (removed, 27/11)',
    entry: entry({ platform: 'youtube', uri: 'https://www.youtube.com/watch?v=abcdefghijk', url: 'https://www.youtube.com/watch?v=abcdefghijk', author: 'CNRS', network: 'local_only', post: null, unavailable: 'removed' }),
  },
  { label: 'Bluesky — post supprimé (removed, 27/11)', entry: entry({ post: null, unavailable: 'removed' }) },
  { label: 'Aperçu indisponible (le réseau ne répond pas), auteur connu', entry: entry({ post: null, unavailable: 'unknown' }) },
  { label: 'Aperçu indisponible, auteur inconnu', entry: entry({ post: null, author: null, platform: 'mastodon', unavailable: 'unknown' }) },
];

function Demo({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      <div className="w-full max-w-[412px] rounded-card border border-dashed border-strong bg-page p-4">{children}</div>
    </div>
  );
}

export function BookmarksParts() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      {CARDS.map(({ label, entry: e }) => (
        <Demo key={label} label={`BookmarkCard — ${label}`}>
          <BookmarkCard entry={e} date="26 novembre 2026" removing={false} onRemove={noop} />
        </Demo>
      ))}
      <Demo label="BookmarkCard — en cours de retrait">
        <BookmarkCard entry={entry({})} date="26 novembre 2026" removing onRemove={noop} />
      </Demo>
      <Demo label="BookmarksPendingBanner — la session a le droit : « Envoyer sur … »">
        <BookmarksPendingBanner network="mastodon" count={2} right="ok" onSend={noop} onReconnect={noop} />
      </Demo>
      <Demo label="BookmarksPendingBanner — connexion d’avant les signets : « Reconnecter … »">
        <BookmarksPendingBanner network="bluesky" count={1} right="scope_missing" onSend={noop} onReconnect={noop} />
      </Demo>
      <Demo label="BookmarksPendingBanner — réseau délié depuis">
        <BookmarksPendingBanner network="mastodon" count={3} right="not_linked" onSend={noop} onReconnect={noop} />
      </Demo>
      <Demo label="BookmarksEmpty — aucun signet">
        <BookmarksEmpty />
      </Demo>
    </div>
  );
}

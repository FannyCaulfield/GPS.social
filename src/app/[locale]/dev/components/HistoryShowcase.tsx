'use client';

import type { ReactNode } from 'react';
import { HistoryEntryRow } from '@/components/v3/settings/history/HistoryEntryRow';
import { HistoryFilters } from '@/components/v3/settings/history/HistoryFilters';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import type { HistoryEntry } from '@/lib/v3/history';

/*
 * « Votre historique » (H1 ; état : docs/etat/ETAT_historique.md) : non dessiné, dérivé des lignes
 * des Réglages. Une ligne par sorte d'entrée, données fictives ; « Voir les comptes » interroge la
 * vraie route (rien hors session : l'erreur s'affiche avec son code).
 */

const at = (hour: number) => new Date(2026, 10, 13, hour, 12).toISOString();
const firefoxMac = { browser: 'Firefox', device: 'Mac' };

const ENTRIES: HistoryEntry[] = [
  { key: 'c:1', at: at(18), type: 'consent', consent: 'feed', value: false, device: firefoxMac },
  { key: 'n:1', at: at(17), type: 'graph_visibility', visible: true, device: { browser: 'Safari', device: 'iPhone' } },
  {
    key: 'f:1', at: at(16), type: 'follow_job', groupId: 'job:00000000-0000-4000-8000-000000000001', by: 'app', trigger: 'automatic_reconnect', status: 'partial',
    counts: [{ network: 'bluesky', followed: 340, failed: 5, pending: 0 }, { network: 'mastodon', followed: 12, failed: 0, pending: 0 }],
  },
  { key: 'f:2', at: at(15), type: 'follow_job', groupId: 'job:00000000-0000-4000-8000-000000000002', by: 'you', trigger: 'relations', status: 'running', counts: [{ network: 'bluesky', followed: 3, failed: 0, pending: 9 }] },
  { key: 'l:1', at: at(14), type: 'legacy_follow', groupId: 'legacy:bluesky:2026-06-03', network: 'bluesky', count: 128 },
  { key: 'u:1', at: at(13), type: 'unfollow_job', status: 'partial', accounts: [{ network: 'bluesky', handle: 'camille.bsky.social', state: 'done' }, { network: 'mastodon', handle: 'camille@piaille.fr', state: 'failed' }] },
  { key: 'h:1', at: at(12), type: 'feed_action', action: 'like', network: 'bluesky', url: 'https://bsky.app/profile/bsky.app', author: 'auteur.bsky.social' },
  { key: 'h:2', at: at(11), type: 'feed_action', action: 'unrepost', network: 'mastodon', url: null, author: null },
  { key: 'p:1', at: at(10), type: 'published', images: 2, root: null, links: [{ network: 'bluesky', url: 'https://bsky.app', uri: 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lpost' }, { network: 'mastodon', url: 'https://piaille.fr', uri: null }] },
  { key: 'p:2', at: at(11), type: 'published', images: 0, root: 'at://did:plc:zyxwvutsrqponmlkjihgfedc/app.bsky.feed.post/3lroot', links: [{ network: 'bluesky', url: 'https://bsky.app', uri: 'at://did:plc:abcdefghijklmnopqrstuvwx/app.bsky.feed.post/3lreply' }] },
  { key: 'h:3', at: at(9), type: 'account', action: 'link', network: 'mastodon', account: 'camille@piaille.fr' },
  { key: 'h:4', at: at(8), type: 'account', action: 'unlink', network: 'youtube', account: null },
  { key: 'h:5', at: at(7), type: 'identity', change: 'name', network: 'mastodon', account: 'camille@piaille.fr', separate: null },
  { key: 'h:6', at: at(6), type: 'identity', change: 'separate', network: null, account: null, separate: true },
  { key: 'r:1', at: at(5), type: 'report', network: 'mastodon', url: 'https://piaille.fr', author: 'x@mamot.fr', reason: 'spam', handled: false },
  { key: 'i:1', at: at(4), type: 'import', network: 'twitter', status: 'done', followers: 1203, following: 842 },
  { key: 'i:2', at: at(3), type: 'import', network: 'linkedin', status: 'failed', followers: null, following: null },
  { key: 'h:7', at: at(2), type: 'sign_in', network: 'bluesky', device: { browser: 'Safari', device: 'iPhone' } },
  { key: 's:1', at: at(1), type: 'network_sync', network: 'mastodon', status: 'done' },
  { key: 's:2', at: at(0), type: 'network_sync', network: 'bluesky', status: 'reauth' },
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

export function HistoryParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo label="HistoryFilters — « Suivis » choisi">
        <div className="w-full max-w-[412px] rounded-tile border border-nav bg-page py-2">
          <HistoryFilters active="follows" onChange={() => undefined} panelId="history-demo" />
        </div>
      </Demo>
      <Demo label="HistoryEntryRow — chaque sorte d’entrée" note="« Fait pour vous par l’app » : reconnexion automatique et contacts arrivés plus tard.">
        <ul className="w-full max-w-[412px] rounded-tile border border-nav bg-page">
          {ENTRIES.map((entry) => (
            <HistoryEntryRow key={entry.key} entry={entry} />
          ))}
        </ul>
      </Demo>
      <Demo label="Erreur de chargement (le code, « Réessayer »)">
        <div className="w-full max-w-[412px] rounded-tile border border-nav bg-page p-6">
          <SettingsErrorMessage code="ERR_SRV_UNAVAILABLE" />
        </div>
      </Demo>
    </div>
  );
}

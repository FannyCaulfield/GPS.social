'use client';

import { ArrowRight } from '@phosphor-icons/react';
import { FeedPostCard } from '@/components/v3/feed/FeedPostCard';
import { FEED_MAP_READING_ATTRIBUTE } from '@/components/v3/feed/useFeedMapLink';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import type { FeedNetworkPost } from '@/lib/types/feed';
import { useState } from 'react';
import { FeedFollowButton } from '@/components/v3/map/MapControls';
import { FEED_READING_STYLE } from '@/lib/v3/map/feedLink';
import { hueColorCss } from '@/lib/v3/map/colors';

/**
 * Vitrine du lien feed → carte (desktop, DK4 ; esquisse D3 v2 `134:9213`) : la carte le dessine en
 * deck.gl (`MapCanvas`, couches `v3-map-feed-*`) ; ici, le même dessin en SVG aux mêmes mesures
 * (`FEED_*_STYLE`), à côté du panneau et de son post lu (halo rose, `[data-map-reading]`). Sans la
 * courbe de l'esquisse (retirée, 06/11) ; « Suivre la lecture » sur la carte.
 */

const NOW = Date.parse('2026-11-06T12:00:00Z');
const noop = () => undefined;

const POST: FeedNetworkPost = {
  platform: 'bluesky',
  uri: 'at://did:plc:demo/app.bsky.feed.post/dk4',
  url: 'https://bsky.app/profile/sport.fr/post/dk4',
  handle: 'Sport_fr',
  displayName: 'Sport FR',
  avatarUrl: null,
  text: 'Le cluster Sport s’étend vers de nouvelles interactions transfrontalières.',
  createdAt: new Date(NOW - 6 * 3_600_000).toISOString(),
  likes: 24_000,
  reposts: 1234,
  replies: 9,
  media: [],
  actions: { liked: false, reposted: false },
  twin: null,
};

function Scene({ offScreen = false }: { offScreen?: boolean }) {
  const communities = useCommunities();
  const ids = communities.ids;
  const colorOf = (index: number) => hueColorCss(communities.hue(ids[index % Math.max(ids.length, 1)] ?? 0));
  const reading = colorOf(1);
  const r = FEED_READING_STYLE;
  const width = 420;
  const height = 300;
  const point = { x: 210, y: 170 };
  const label = '@Sport_fr';
  const labelWidth = label.length * 7.8 + r.labelPadding[0] * 2;
  const labelHeight = r.labelPx + r.labelPadding[1] * 2;
  return (
    <svg aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="max-w-full">
      {offScreen ? (
        // L'auteur du post lu hors de la partie visible : la flèche au bord, dans sa direction (DK3).
        <g>
          <circle cx={40} cy={height / 2} r={16} fill={reading} stroke="var(--color-bg)" strokeWidth={2} />
          <foreignObject x={40 - 9} y={height / 2 - 9} width={18} height={18}>
            <ArrowRight size={18} weight="bold" color="var(--color-bg)" style={{ transform: 'rotate(180deg)' }} />
          </foreignObject>
        </g>
      ) : (
        <g>
          <circle cx={point.x} cy={point.y} r={r.haloPx} fill="var(--color-brand)" fillOpacity={r.haloAlpha} />
          <circle cx={point.x} cy={point.y} r={r.ringPx} fill="none" stroke="var(--color-brand)" strokeOpacity={r.ringAlpha} strokeWidth={r.ringStrokePx} />
          <circle cx={point.x} cy={point.y} r={r.pointPx} fill={reading} stroke="var(--color-text-on-inverse)" strokeWidth={r.pointOutlinePx} />
          <rect
            x={point.x - labelWidth / 2}
            y={point.y + r.labelOffsetPx}
            width={labelWidth}
            height={labelHeight}
            rx={r.labelRadius}
            fill="var(--color-surface-inverse)"
            fillOpacity={r.labelBackgroundAlpha}
            stroke="var(--color-brand)"
            strokeOpacity={r.labelBorderAlpha}
            strokeWidth={r.labelBorderPx}
          />
          <text x={point.x} y={point.y + r.labelOffsetPx + labelHeight / 2 + r.labelPx * 0.35} textAnchor="middle" fontSize={r.labelPx} fontFamily="var(--font-display)" fill="var(--color-text-on-inverse)">
            {label}
          </text>
        </g>
      )}
    </svg>
  );
}

export function FeedLinkScene({ offScreen = false }: { offScreen?: boolean }) {
  return (
    <div className="flex w-full max-w-[880px] items-center overflow-hidden rounded-card border border-dashed border-strong bg-page">
      <Scene offScreen={offScreen} />
      <div data-v3-panel className="flex w-[440px] shrink-0 flex-col gap-3 rounded-panel border border-panel bg-panel p-[14px] shadow-panel backdrop-blur-panel">
        <ul className="flex flex-col gap-3">
          <li data-index={0} {...{ [FEED_MAP_READING_ATTRIBUTE]: '' }}>
            <FeedPostCard post={POST} now={NOW} onAction={noop} onOpenAuthor={noop} />
          </li>
          <li data-index={1}>
            <FeedPostCard post={{ ...POST, uri: `${POST.uri}-2`, handle: 'mediacenter' }} now={NOW} onAction={noop} onOpenAuthor={noop} />
          </li>
        </ul>
      </div>
    </div>
  );
}

/** « Suivre la lecture » (DK4), allumé puis éteint ; le premier se manie. */
export function FeedFollowToggleDemo() {
  const [checked, setChecked] = useState(true);
  return (
    <div className="flex flex-wrap items-center gap-6 rounded-card border border-dashed border-strong bg-page p-4">
      <FeedFollowButton checked={checked} onCheckedChange={setChecked} />
      <FeedFollowButton checked={false} onCheckedChange={() => undefined} />
    </div>
  );
}

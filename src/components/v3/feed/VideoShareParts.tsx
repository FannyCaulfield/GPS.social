'use client';

import { Butterfly, Export, MastodonLogo, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import type { ComposeSlots } from '@/components/v3/feed/FeedComposeSheet';
import { NetworkBadges } from '@/components/v3/relations/NetworkBadges';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import type { FeedPlatform } from '@/lib/types/feedActions';

/**
 * Les morceaux de la sheet « Partager la vidéo » (10/12, réunion du 08/12) — NON DESSINÉS, posés dans
 * `FeedComposeSheet` par `VideoShareProvider` (`slots`) ; la vitrine les montre aussi.
 *
 * - « Partira comme » sous le champ (comme Mentionner) : ce que reçoit chaque réseau coché — Bluesky, le
 *   texte et la carte de la vidéo ; Mastodon, le texte suivi de l'adresse.
 * - L'aperçu de la vidéo jointe : la vignette (16:9, chargée par le navigateur depuis i.ytimg.com, sans
 *   référent, comme la carte), le titre sur deux lignes, la chaîne ; décoratif pour le lecteur d'écran,
 *   qui lit une phrase.
 * - Sans Bluesky ni Mastodon lié : « Connecter Bluesky », « Connecter Mastodon ».
 */
export type VideoSharePreviewData = { title: string; name: string; handle: string; thumbnail: string | null };

export function VideoShareSendsAs({ networks }: { networks: readonly FeedPlatform[] }) {
  const t = useTranslations('v3Feed.share');
  if (networks.length === 0) return null;
  return (
    <p className="px-1 font-body text-caption leading-copy text-subtle">
      <span className="font-medium">{t('sendsAs')}</span>{' '}
      {networks.map((network, index) => (
        <span key={network}>
          {index > 0 ? ' · ' : null}
          {t(`sendsAsNetwork.${network}`)}
        </span>
      ))}
    </p>
  );
}

export function VideoSharePreview({ video }: { video: VideoSharePreviewData }) {
  const t = useTranslations('v3Feed.share');
  const label = video.title ? t('preview', { title: video.title, name: video.name }) : t('previewUntitled', { name: video.name });
  return (
    <figure aria-label={label} className="m-0 flex items-stretch gap-3 rounded-card border-control border-default bg-surface-raised p-2">
      <div aria-hidden="true" className="aspect-video w-28 shrink-0 overflow-hidden rounded-tile bg-surface-sunken desktop:w-36">
        {video.thumbnail ? (
          // eslint-disable-next-line @next/next/no-img-element -- vignette d'i.ytimg.com, comme la carte.
          <img src={video.thumbnail} alt="" referrerPolicy="no-referrer" loading="lazy" className="size-full object-cover" />
        ) : null}
      </div>
      <figcaption aria-hidden="true" className="flex min-w-0 flex-1 flex-col justify-center gap-1">
        {video.title ? <span className="line-clamp-2 font-body text-caption leading-[1.3] font-medium break-words text-strong">{video.title}</span> : null}
        <span className="flex min-w-0 items-center gap-2">
          <NetworkBadges networks={['youtube']} />
          <span className="min-w-0 truncate font-body text-micro leading-[normal] font-medium text-subtle">
            {[video.name, video.handle].filter(Boolean).join(' · ')}
          </span>
        </span>
      </figcaption>
    </figure>
  );
}

const GLYPHS: Record<FeedPlatform, Icon> = { bluesky: Butterfly, mastodon: MastodonLogo };

export function VideoShareConnect({ onConnect }: { onConnect: (network: FeedPlatform) => void }) {
  const t = useTranslations('v3Feed');
  return (
    <div className="flex flex-col gap-3 desktop:flex-row">
      {(['bluesky', 'mastodon'] as const).map((network) => {
        const Glyph = GLYPHS[network];
        return (
          <SecondaryButton key={network} fullWidth onClick={() => onConnect(network)} className={clsx('gap-2')}>
            <Glyph size={18} weight="bold" aria-hidden />
            {t('share.connect', { network: t(`networks.${network}`) })}
          </SecondaryButton>
        );
      })}
    </div>
  );
}

/**
 * Les `slots` de la sheet Publier pour une vidéo : le titre « Partager la vidéo » et sa tuile (`Export`),
 * sans image à joindre ; « Partira comme », l'aperçu ; sans réseau lié, une phrase, l'aperçu et
 * « Connecter … » à la place du champ et de « Publier ». Publié : « Fermer » ramène à la carte.
 */
export function useVideoShareSlots({
  noNetwork,
  pending,
  preview,
  onConnect,
}: {
  noNetwork: boolean;
  pending: readonly FeedPlatform[];
  preview: VideoSharePreviewData | null;
  onConnect: (network: FeedPlatform) => void;
}): ComposeSlots {
  const t = useTranslations('v3Feed');
  return {
    title: t('share.title'),
    icon: Export,
    intro: noNetwork ? t('share.noNetwork') : undefined,
    hidePublish: noNetwork,
    hideText: noNetwork,
    noImages: true,
    doneLabel: t('compose.close'),
    reconnectNote: t('share.reconnectNote'),
    aboveImages: (
      <div className="flex flex-col gap-3">
        {noNetwork ? null : <VideoShareSendsAs networks={pending} />}
        {preview ? <VideoSharePreview video={preview} /> : null}
        {noNetwork ? <VideoShareConnect onConnect={onConnect} /> : null}
      </div>
    ),
  };
}

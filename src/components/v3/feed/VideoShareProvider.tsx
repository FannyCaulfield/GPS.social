'use client';

import { useLocale, useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { FeedComposeSheet } from '@/components/v3/feed/FeedComposeSheet';
import { useVideoShareSlots, type VideoSharePreviewData } from '@/components/v3/feed/VideoShareParts';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { useFeedCompose, type ComposeEvents } from '@/hooks/useFeedCompose';
import { usePathname, useRouter } from '@/i18n/navigation';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { FeedVideoPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { appReturnTargetForPath, markAppReturn } from '@/lib/v3/appReturn';
import { safeHttpUrl, videoAuthorName, videoThumbnail } from '@/lib/v3/feedScreen';
import { VIDEO_SHARE_DESCRIPTION_MAX, VIDEO_SHARE_TITLE_MAX, shareLine, videoShareUrl, type VideoShareLink } from '@/lib/v3/feedVideoShare';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { trackUmami, type VideoShareSource } from '@/lib/v3/umami';

/**
 * Partager une vidéo YouTube du feed sur Bluesky et / ou Mastodon (réunion du 08/12 ; codé le
 * 10/12 sur `github-main` ; état : `docs/etat/ETAT_feeds_actions.md`). Une sheet Publier, UNE pour toute
 * l'app, posée par le layout de `/app` et ouverte par `openShare(video, source)` — le bouton « Partager »
 * de la carte d'une vidéo, partout où elle a ses gestes (Feeds, dernier post d'une carte de profil, fiche
 * d'un post). Un nouveau post à soi, pas un ↻ (une vidéo n'a toujours ni ♡ ni ↻).
 *
 * Décidé le 10/12 : le champ pré-rempli avec le titre, modifiable ; l'adresse HORS du champ
 * (Bluesky : la carte de lien seule ; Mastodon : en fin de texte), « Partira comme » sous le champ ; les
 * réseaux liés cochés, décochables ; pas d'image (Bluesky : un seul embed par post) ; YouTube seulement.
 * Choix de la session : pas de brouillon gardé (celui du + reste le sien) ; publié, « Fermer » ramène à la
 * carte ; sans Bluesky ni Mastodon lié, la sheet s'ouvre sur l'aperçu et « Connecter … » (détour par le
 * choix du réseau, retour à l'écran de la carte).
 *
 * Sur `github-main`, comme l'invitation, la sheet a son instance de `useFeedCompose` ; à la fusion dans
 * `semantics`, `openShare` se range dans `ComposeProvider` (`openPrepared` avec `link`).
 *
 * Umami (liste validée le 10/12), à la place de `feed_compose_*` — jamais l'adresse ni le texte :
 * `feed_video_share_open` `{source}`, `_publish` `{network}`, `_error` `{network, code}`, `_retry`
 * `{network}`, `_cancel`, `_post_open` `{network}`, `_connect_click` `{network}`.
 */
export type VideoShareApi = {
  openShare: (video: FeedVideoPost, source: VideoShareSource) => void;
};

const VideoShareContext = createContext<VideoShareApi | null>(null);

/** null hors du layout de `/app` (admin, vitrines) : la carte n'a pas de bouton « Partager ». */
export function useVideoShare(): VideoShareApi | null {
  return useContext(VideoShareContext);
}

export const VIDEO_SHARE_COMPOSE_EVENTS: ComposeEvents = {
  publish: (network) => trackUmami('feed_video_share_publish', { network }),
  error: (network, code) => trackUmami('feed_video_share_error', { network, code }),
  retry: (network) => trackUmami('feed_video_share_retry', { network }),
  cancel: () => trackUmami('feed_video_share_cancel'),
  postOpen: (network) => trackUmami('feed_video_share_post_open', { network }),
};

/** Ce que l'aperçu montre, et la carte de lien envoyée (titre, chaîne) ; null si la vidéo n'a pas d'adresse YouTube. */
export function videoShareOf(video: FeedVideoPost, fallbackName: string): { preview: VideoSharePreviewData; link: VideoShareLink } | null {
  const url = videoShareUrl(video.url);
  if (!url) return null;
  const name = videoAuthorName(video) || fallbackName;
  const handle = video.channelHandle ? `@${video.channelHandle}` : '';
  const title = shareLine(video.text, VIDEO_SHARE_TITLE_MAX);
  const thumbnail = videoThumbnail(video);
  return {
    preview: { title, name, handle: handle.slice(1) === name ? '' : handle, thumbnail: thumbnail ? safeHttpUrl(thumbnail.url) : null },
    link: { url, title, description: shareLine([name, handle.slice(1) === name ? '' : handle].filter(Boolean).join(' · '), VIDEO_SHARE_DESCRIPTION_MAX) },
  };
}

export function VideoShareProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('v3Feed');
  const locale = useLocale();
  const { linked, reconnect } = useViewerAccounts();
  const compose = useFeedCompose({ linked });
  const router = useRouter();
  const pathname = usePathname();
  const [preview, setPreview] = useState<VideoSharePreviewData | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const { openPrepared } = compose;

  const openShare = useCallback(
    (video: FeedVideoPost, source: VideoShareSource) => {
      const shared = videoShareOf(video, t('networks.youtube'));
      if (!shared) return;
      trackUmami('feed_video_share_open', { source });
      setPreview(shared.preview);
      openPrepared({ text: shared.link.title, events: VIDEO_SHARE_COMPOSE_EVENTS, link: shared.link });
    },
    [openPrepared, t],
  );

  // « Connecter … » (aucun réseau lié) : le choix du réseau, puis retour à l'écran de la carte.
  const connectNetwork = (network: FeedPlatform) => {
    trackUmami('feed_video_share_connect_click', { network });
    markAppReturn(appReturnTargetForPath(pathname));
    compose.close({ discard: true });
    router.push(V3_NETWORK_PATH);
  };

  // « Reconnecter … » d'une publication en échec : le détour par l'onboarding, retour à l'écran d'où l'on vient.
  const reconnectNetwork = async (network: FeedPlatform) => {
    markAppReturn(appReturnTargetForPath(pathname));
    setReconnecting(true);
    const target = reconnect[network];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const value = useMemo<VideoShareApi>(() => ({ openShare }), [openShare]);
  const available = (['bluesky', 'mastodon'] as const).filter((network) => linked[network]);
  const noNetwork = available.length === 0;
  const pending = compose.networks.filter((network) => !compose.published[network]);

  const slots = useVideoShareSlots({ noNetwork, pending, preview, onConnect: connectNetwork });

  return (
    <VideoShareContext.Provider value={value}>
      {children}
      <FeedComposeSheet
        open={compose.open}
        onDismiss={() => compose.close({ discard: false })}
        available={[...available]}
        limits={compose.limits}
        text={compose.text}
        texts={compose.texts}
        networks={compose.networks}
        published={compose.published}
        images={compose.images}
        imageError={compose.imageError}
        blocker={compose.blocker}
        status={compose.status}
        reconnecting={reconnecting}
        onTextChange={compose.setText}
        onToggleNetwork={compose.toggleNetwork}
        onAddFiles={compose.addFiles}
        onRemoveImage={compose.removeImage}
        onAltChange={compose.setAlt}
        onPublish={compose.publish}
        onCancel={() => compose.close({ discard: true })}
        onRetry={compose.retry}
        onReconnect={(network) => void reconnectNetwork(network)}
        onOpenPost={compose.openPost}
        onResultClose={() => (compose.status.kind === 'done' ? compose.close({ discard: true }) : compose.backToForm())}
        slots={slots}
      />
    </VideoShareContext.Provider>
  );
}

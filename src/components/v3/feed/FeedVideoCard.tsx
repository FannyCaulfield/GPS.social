'use client';

import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { BookmarkButton, MediaTile, PostAge, ReportButton, ShareButton } from '@/components/v3/feed/FeedPostCard';
import { FeedYoutubePlayer, useFeedVideo } from '@/components/v3/feed/FeedVideoPlayer';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { OrganisationTag } from '@/components/v3/OrganisationTag';
import { feedPostIsOrganisation } from '@/lib/v3/feed';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { NetworkBadges } from '@/components/v3/relations/NetworkBadges';
import type { FeedVideoPost } from '@/lib/types/feed';
import { safeHttpUrl, videoAuthorName, videoThumbnail } from '@/lib/v3/feedScreen';
import { youtubeEmbedUrl } from '@/lib/v3/feedVideo';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Une vidéo YouTube d'une personne morale (Y3) ou d'un membre (28/10, `post.author`) — NON DESSINÉE : la
 * carte de FeedPostCard (carte blanche, rayon 16, marge de 16, avatar de 48px, nom en Fragment
 * Mono, âge, icônes de réseau), sans ♡ ↻.
 *
 * - **Tap sur la carte → la vidéo sur YouTube, nouvel onglet** : un lien étiré sur toute la carte,
 *   comme un post ; le contenu laisse passer le tap (`pointer-events-none`), seuls l'en-tête et
 *   « Signaler » passent au-dessus. Le tap émet `feed_video_open`, sans donnée (27/10).
 * - **Tap sur l'initiale ou le nom → la carte de la personne morale** (27/10 ; `onOpenAuthor`,
 *   la carte de la recherche), ou celle du membre (la carte d'auteur d'un post, 28/10) :
 *   l'en-tête est alors un bouton. Sans `onOpenAuthor` (personne
 *   morale pas retrouvée), il laisse passer le tap vers la vidéo. Avant un tap, aucune `<iframe>`,
 *   aucun script : rien ne part vers YouTube ; seule la vignette est chargée, depuis i.ytimg.com, sans référent.
 * - **Dernière rangée** : le nombre de vues à la place de ♡ ↻ (28/10 ; en texte, aucune
 *   icône « vues » dans la maquette), et « Signaler » à droite (27/10 : une vidéo se signale
 *   comme un post ; `onReport`), et le signet avant lui (26/11, `onBookmark` ; chez gps.social
 *   seulement), et « Partager » entre les deux (10/12, `onShare` : la sheet Publier, la vidéo jointe ; un
 *   nouveau post à soi, ni ♡ ni ↻). Vues inconnues, ni `onReport`, ni `onBookmark`, ni `onShare` : pas de rangée.
 * - En-tête : l'initiale de la personne morale (le service n'a pas d'avatar ; un membre : la photo
 *   de son compte quand le service l'a), son nom, l'âge,
 *   l'icône YouTube et le `@pseudo` de la chaîne dessous, comme un post (28/10 ; relevé par le
 *   service, migration 021). Pas encore relevé : pas de pseudo — jamais celui du compte X.
 * - Titre : trois lignes au plus, puis coupé. Vignette au format 16:9 (celle de YouTube, 4:3, a
 *   des bandes noires : recadrée), avec le repère vidéo de MediaTile ; décorative, le lien dit
 *   tout. Vignette en échec : elle se retire, la carte garde titre et nom.
 * - **Lire la vidéo ici** (17/11 ; `playVideos`, Feeds et `ProfilePostCard`, 30/11) : le tap sur la
 *   vignette crée le lecteur intégré de YouTube à sa place (FeedYoutubePlayer : youtube-nocookie.com,
 *   rien n'est chargé de YouTube avant ce tap) ; Umami `feed_video_play_youtube`. Le reste de la
 *   carte ouvre toujours YouTube (`feed_video_open`). Sans `playVideos` (admin, vitrines),
 *   aucun lecteur, aucune `<iframe>`.
 */
export function FeedVideoCard({
  post,
  now,
  onOpenAuthor,
  onReport,
  onBookmark,
  bookmarkPending = false,
  onShare,
  playVideos = false,
  onOpenPost,
  className,
}: {
  post: FeedVideoPost;
  now: number;
  onOpenAuthor?: () => void;
  onReport?: () => void;
  /** Le signet (26/11) : gardé chez gps.social seulement pour une vidéo. Sans lui, pas de bouton. */
  onBookmark?: () => void;
  bookmarkPending?: boolean;
  /** « Partager » (10/12) : ouvre la sheet Publier avec la vidéo. Sans lui, pas de bouton. */
  onShare?: () => void;
  /** Lire la vidéo à la place de sa vignette, au tap (17/11) : Feeds et `ProfilePostCard` (30/11). */
  playVideos?: boolean;
  /** La mesure du tap qui ouvre YouTube, à la place de `feed_video_open` (carte de profil, 27/11). */
  onOpenPost?: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Feed');
  const format = useFormatter();
  const name = videoAuthorName(post) || t('networks.youtube');
  const handle = post.channelHandle ? `@${post.channelHandle}` : '';
  const title = post.text.trim();
  const href = safeHttpUrl(post.url);
  const thumbnail = videoThumbnail(post);
  const embed = playVideos ? youtubeEmbedUrl(post.url) : null;
  const slot = useFeedVideo(post.uri, 'youtube', embed);

  const authorBlock = (
    <>
      <ContactAvatar name={name} avatarUrl={post.avatarUrl} community={null} backdrop="surface" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 truncate font-display text-body leading-[normal] text-title">{name}</span>
            {post.badge ? <MemberBadge badge={post.badge} name={name} source="feed" className="pointer-events-auto" /> : null}
          </span>
          <PostAge createdAt={post.createdAt} now={now} />
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <NetworkBadges networks={['youtube']} />
          {/* La vidéo d'une personne morale (08/12) : « Organisation ». */}
          {feedPostIsOrganisation(post) ? <OrganisationTag compact backdrop="surface" /> : null}
          {handle && handle !== name && handle.slice(1) !== name ? <span className="min-w-0 truncate font-body text-micro leading-[normal] font-medium text-subtle">{handle}</span> : null}
        </div>
      </div>
    </>
  );

  return (
    <article className={clsx('relative flex flex-col gap-2 rounded-card bg-surface-raised p-4', className)}>
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => (onOpenPost ? onOpenPost() : trackUmami('feed_video_open'))}
          aria-label={title ? t('video.open', { title, name }) : t('video.openUntitled', { name })}
          className="absolute inset-0 rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        />
      ) : null}

      <header className={clsx('flex', onOpenAuthor ? 'relative z-10' : 'pointer-events-none')}>
        {onOpenAuthor ? (
          // Comme la carte de post : le bouton de l'auteur s'étire sous l'en-tête, le badge reste un bouton à part (07/12).
          <>
            <button
              type="button"
              onClick={onOpenAuthor}
              aria-label={t('post.openAuthor', { name })}
              className="peer absolute -inset-1 rounded-tile focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
            />
            <div className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-3 transition-opacity duration-150 peer-hover:opacity-80 motion-reduce:transition-none">
              {authorBlock}
            </div>
          </>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3">{authorBlock}</div>
        )}
      </header>

      <div className="pointer-events-none flex flex-col gap-2">
        {title ? <p className="line-clamp-3 font-body text-label leading-[1.3] font-medium break-words text-strong">{title}</p> : null}
        {slot?.active && embed ? (
          <FeedYoutubePlayer src={embed} title={title ? t('video.player', { title, name }) : t('video.playerUntitled', { name })} slot={slot} className="aspect-video w-full" />
        ) : thumbnail ? (
          <MediaTile media={thumbnail} className="aspect-video w-full" decorative onPlay={slot?.play} />
        ) : null}
      </div>

      {post.views !== null || onReport || onBookmark || onShare ? (
        <footer className="flex items-center gap-6 pt-1">
          {post.views !== null ? (
            <span className="pointer-events-none font-body text-label leading-flat font-medium text-title">
              {t('video.views', { count: post.views, views: format.number(post.views, { notation: 'compact', maximumFractionDigits: 1 }) })}
            </span>
          ) : null}
          {onBookmark ? <BookmarkButton active={post.bookmarked === true} busy={bookmarkPending} onClick={onBookmark} /> : null}
          {onShare ? <ShareButton onClick={onShare} /> : null}
          {onReport ? <ReportButton onClick={onReport} label={t('report.video.open')} /> : null}
        </footer>
      ) : null}
    </article>
  );
}

'use client';

import { BookmarkSimple, ChatCircleText, Compass, DeviceRotate, Export, Heart, PlayCircle, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { OrganisationTag } from '@/components/v3/OrganisationTag';
import { feedPostIsOrganisation } from '@/lib/v3/feed';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { NetworkBadges } from '@/components/v3/relations/NetworkBadges';
import type { FeedMedia, FeedNetworkPost, FeedReplyPreview } from '@/lib/types/feed';
import type { FeedAction } from '@/lib/types/feedActions';
import { authorHandle, authorName, isActionActive, postAge, postPlatforms, safeHttpUrl, textSegments } from '@/lib/v3/feedScreen';
import { isBookmarked } from '@/lib/v3/feedBookmarkScreen';
import { mediaPlayUrl } from '@/lib/v3/feedVideo';
import { FeedVideoPlayer, useFeedVideo } from '@/components/v3/feed/FeedVideoPlayer';
import { Link } from '@/i18n/navigation';
import { feedPostPagePath } from '@/lib/v3/postView';
import { trackUmami } from '@/lib/v3/umami';
import { tipAnchor } from '@/lib/v3/tips';

/**
 * Un post du fil — Figma « FeedPost » (75:7498) dans « Cardpost » : carte blanche (dans les deux
 * thèmes, comme la maquette), rayon 16, marge de 16 ; avatar de 48px, auteur en Fragment Mono 16
 * (--color-text-title), âge en 12 atténué, icônes de réseau (« RS relations »), texte General
 * Sans Medium 14/16 (feed-post-content), média arrondi, « PostActions ».
 *
 * - **Tap sur le post → sa fiche** (`/app/post/…`, même onglet ; 30/11 : partout dans l'app,
 *   `openInApp`), **sinon son réseau d'origine, nouvel onglet** (l'admin, les vitrines, la fiche
 *   elle-même) : un lien étiré sur toute la carte (pas d'ancres imbriquées) ; ce qui est interactif
 *   passe au-dessus (`relative z-10`). Umami `feed_post_open` `{network}` (27/10) ; un lien du texte
 *   n'émet rien.
 * - **Tap sur l'auteur → sa carte de profil** (F8, `onOpenAuthor`) : l'en-tête est un bouton posé
 *   au-dessus du lien étiré. Sans `onOpenAuthor`, il reste inerte.
 * - Auteur : le nom affiché (rogné) et le `@pseudo` dessous ; la maquette n'écrit que le pseudo.
 *   Sans nom : le pseudo seul, comme la maquette.
 * - Texte : toujours brut (la route nettoie le HTML). Liens http(s) complets cliquables, affichés
 *   raccourcis ; mentions et mots-dièse en texte simple.
 * - Médias : le navigateur charge les images depuis leur réseau (rien ne passe par l'app). Pas de
 *   dimensions dans `media` → boîte au format fixe (340 × 245 de la maquette), image recadrée : la
 *   liste ne saute pas. 2 à 4 médias : grille (non dessinée). Une image qui ne charge pas
 *   disparaît. Repère « vidéo » si le service le dit (`type` en `video/…`) : vidéos Bluesky et
 *   Mastodon (leur image fixe), vignette d'une vidéo YouTube (`video/youtube`, FeedVideoCard).
 * - **Lire la vidéo ici** (17/11 ; `playVideos`, Feeds et `ProfilePostCard`, 30/11) : le tap sur
 *   l'image d'une vidéo qui a son adresse (`play`) la lance à sa place (FeedVideoPlayer) ; le reste
 *   de la carte ouvre toujours le post. Sans `playVideos` (admin, vitrines), rien ne change.
 * - Icônes : celles de la maquette, des Phosphor de 20px — Heart, DeviceRotate (↻), ChatCircleText
 *   (💬) ; Star (☆) n'est pas rendue.
 * - Boutons (F10) : ♡ et ↻ avec leurs compteurs, pleins (--color-brand) si le post OU son jumeau
 *   est liké / partagé depuis l'app ; 💬 = compteur seul, ou le bouton qui déplie les réponses
 *   sous le post (`onReplies`, `repliesOpen`, `replies`, 26/11) ; ☆ n'est pas rendu.
 * - Signet (26/11, `onBookmark`) : NON DESSINÉ — BookmarkSimple de Phosphor (choisi le 26/11 ;
 *   la ☆ de la maquette n'est pas reprise), à droite de 💬, plein (--color-brand) si le post
 *   OU son jumeau est en signet depuis l'app ; sans nombre. Sans `onBookmark`, rien.
 * - Signaler (F15 C2a, `onReport`) : NON DESSINÉ. Le mot « Signaler »,
 *   sans icône, atténué et souligné, à droite de la rangée d'actions (choisi le 09/10
 *   parmi trois emplacements : aucune icône absente de la maquette). Sans `onReport`, rien.
 */

export type FeedPostCardProps = {
  /** Un post Bluesky ou Mastodon ; une vidéo YouTube a sa carte, FeedVideoCard. */
  post: FeedNetworkPost;
  /** Horloge de l'écran (ms) : les âges se recalculent avec elle. */
  now: number;
  onAction: (action: FeedAction) => void;
  /** Tap sur l'avatar ou le nom : la carte de profil de l'auteur (F8). */
  onOpenAuthor?: () => void;
  /** Action en cours d'envoi : le bouton ne répond pas une seconde fois. */
  pending?: Partial<Record<FeedAction, boolean>>;
  /** Ouvre la sheet « Signaler ce post » (F15 C2a). */
  onReport?: () => void;
  /**
   * Déplie ou replie les réponses sous le post (26/11) : le 💬 devient un bouton, avec son nombre,
   * même à 0. Sans lui (admin, carte de profil), le 💬 reste un compteur.
   */
  onReplies?: () => void;
  /** Les réponses sont dépliées : le 💬 est plein, et `replies` s'affiche sous la rangée d'actions. */
  repliesOpen?: boolean;
  /** Le bloc des réponses (FeedPostReplies), rendu dans la carte, sous la rangée d'actions. */
  replies?: ReactNode;
  /**
   * La ligne d'avant-goût sous le post replié (26/11 ; `post.replyPreview`) : un tap déplie les
   * réponses. Sans lui, pas de ligne.
   */
  onTeaser?: () => void;
  /** Met le post en signet, ou l'en retire (26/11). Sans lui, pas de bouton. */
  onBookmark?: () => void;
  /** Signet en cours d'envoi : le bouton ne répond pas une seconde fois. */
  bookmarkPending?: boolean;
  /**
   * Le post cité, sous le texte et les images du membre (FeedQuoteCard, proposition C).
   */
  quote?: ReactNode;
  /**
   * Lire les vidéos du post à leur place, au tap (17/11). Feeds et `ProfilePostCard` (30/11) le passent, sous
   * `FeedVideoPlaybackProvider` ; jamais l'admin (17/11).
   */
  playVideos?: boolean;
  /** La mesure du tap qui ouvre le post, à la place de `feed_post_open` (carte de profil, 27/11). */
  onOpenPost?: () => void;
  /**
   * Le tap ouvre la fiche du post (`/app/post/…`, 30/11) au lieu de son réseau. Les écrans de
   * l'app le passent ; jamais l'admin, ni la fiche elle-même.
   */
  openInApp?: boolean;
  /** Le tutoriel (10/12) : la rangée d'actions est l'élément montré par l'astuce « Vos gestes partent sur vos réseaux » (le premier post du feed). */
  tipActions?: boolean;
  className?: string;
};

const ABOVE_LINK = 'relative z-10';

export function PostAge({ createdAt, now, className }: { createdAt: string; now: number; className?: string }) {
  const t = useTranslations('v3Feed.post.age');
  const format = useFormatter();
  const age = postAge(createdAt, now);
  const label =
    age.kind === 'now' || age.kind === 'yesterday'
      ? t(age.kind)
      : age.kind === 'date'
        ? t('date', { date: format.dateTime(new Date(age.time), { day: '2-digit', month: '2-digit' }) })
        : t(age.kind, { count: age.count });
  return (
    <time dateTime={createdAt} className={className ?? 'shrink-0 font-body text-micro leading-[16px] font-medium whitespace-nowrap text-subtle'}>
      {label}
    </time>
  );
}

export function PostText({ text }: { text: string }) {
  const t = useTranslations('v3Feed.post');
  const segments = textSegments(text);
  if (segments.length === 0) return null;
  return (
    <p className="font-body text-label leading-[1.3] font-medium break-words whitespace-pre-line text-strong">
      {segments.map((segment, index) =>
        segment.type === 'text' ? (
          segment.value
        ) : (
          <a
            key={index}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            aria-label={t('linkNewTab', { label: segment.label })}
            className={clsx(ABOVE_LINK, 'text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive')}
          >
            {segment.label}
          </a>
        ),
      )}
    </p>
  );
}

/**
 * `decorative` : l'image ne dit rien de plus que le lien qui la porte (vignette d'une vidéo).
 * `onPlay` : la vidéo peut se lire ici (Feeds, `ProfilePostCard` ; `useFeedVideo`) — le rond Play
 * devient un bouton posé au-dessus du lien étiré de la carte ; sans lui, le tap passe au lien.
 */
export function MediaTile({
  media,
  className,
  decorative = false,
  onPlay,
  playIconSize = 48,
}: {
  media: FeedMedia;
  className?: string;
  decorative?: boolean;
  onPlay?: () => void;
  /** Le rond Play d'une vidéo : 48 px, moins sur une vignette (post cité, `FeedQuoteCard`). */
  playIconSize?: number;
}) {
  const t = useTranslations('v3Feed.post');
  const [failed, setFailed] = useState(false);
  const src = safeHttpUrl(media.url);
  if (!src || failed) return null;
  const video = media.type?.toLowerCase().startsWith('video') ?? false;
  return (
    // `pointer-events-none` : la tuile est peinte au-dessus du lien étiré de la carte ; sans lui, un
    // tap sur l’image n’ouvrait rien (vu sur mobile le 28/10). Le tap passe au lien — sauf pour une
    // vidéo lisible ici (`onPlay`), dont le bouton passe devant.
    <span
      aria-hidden={(decorative && !onPlay) || undefined}
      className={clsx('relative block overflow-hidden rounded-tile bg-surface-sunken', onPlay ? 'pointer-events-auto z-10' : 'pointer-events-none', className)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- adresse du CDN Bluesky, d'une instance quelconque ou de i.ytimg.com. */}
      <img src={src} alt={decorative ? '' : (media.alt ?? '')} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="absolute inset-0 size-full object-cover" />
      {video && onPlay ? (
        <button
          type="button"
          onClick={onPlay}
          aria-label={t('playVideo')}
          className="absolute inset-0 flex items-center justify-center bg-overlay text-on-brand transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <PlayCircle aria-hidden="true" focusable="false" size={playIconSize} weight="fill" />
        </button>
      ) : video ? (
        <span className="absolute inset-0 flex items-center justify-center bg-overlay text-on-brand">
          <PlayCircle aria-hidden="true" focusable="false" size={playIconSize} weight="fill" />
          {decorative ? null : <span className="sr-only">{t('video')}</span>}
        </span>
      ) : null}
    </span>
  );
}

/** Ce qu'il faut pour lire les vidéos d'un post ici (écran Feeds) : la clé du post, son réseau, le nom de l'auteur. */
export type PostMediaPlay = { key: string; network: FeedNetworkPost['platform']; author: string };

function PostMediaItem({ media, className, play, index }: { media: FeedMedia; className: string; play?: PostMediaPlay; index: number }) {
  const t = useTranslations('v3Feed.post');
  const source = play ? mediaPlayUrl(media) : null;
  const slot = useFeedVideo(`${play?.key ?? ''}#${index}`, play?.network ?? 'bluesky', source);
  if (slot?.active && source) return <FeedVideoPlayer src={source} label={t('videoOf', { name: play?.author ?? '' })} slot={slot} className={className} />;
  return <MediaTile media={media} className={className} onPlay={slot?.play} />;
}

/** Les médias qu'un post affiche : adresse en http(s), quatre au plus. */
export function shownMedia(media: readonly FeedMedia[]): FeedMedia[] {
  return media.filter((item) => safeHttpUrl(item.url)).slice(0, 4);
}

/**
 * 1 média : le format de la maquette ; 2 : côte à côte ; 3 : un large puis deux ; 4 : deux par deux.
 * `play` (Feeds, `ProfilePostCard`) : une vidéo qui a son adresse se lit à sa place, au tap.
 */
export function PostMedia({ media, play }: { media: readonly FeedMedia[]; play?: PostMediaPlay }) {
  const items = shownMedia(media);
  if (items.length === 0) return null;
  if (items.length === 1) return <PostMediaItem media={items[0]} className="aspect-[340/245] w-full" play={play} index={0} />;
  return (
    <span className="grid grid-cols-2 gap-1">
      {items.map((item, index) => (
        <PostMediaItem key={item.url} media={item} className={items.length === 3 && index === 0 ? 'col-span-2 aspect-[2/1]' : 'aspect-square'} play={play} index={index} />
      ))}
    </span>
  );
}

function ActionButton({
  Glyph,
  count,
  active,
  busy,
  label,
  countLabel,
  onClick,
  pressable = true,
  expanded,
}: {
  Glyph: Icon;
  count: string;
  active: boolean;
  busy: boolean;
  label: string;
  countLabel: string;
  onClick: () => void;
  /** false : un bouton qui déplie quelque chose (💬), pas un état à basculer (♡ ↻). */
  pressable?: boolean;
  /** Ce qu'il déplie est ouvert (aria-expanded). */
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressable ? active : undefined}
      aria-expanded={expanded}
      aria-busy={busy || undefined}
      aria-label={`${label} — ${countLabel}`}
      onClick={() => {
        if (!busy) onClick();
      }}
      className={clsx(
        ABOVE_LINK,
        '-my-3 inline-flex min-h-11 min-w-11 items-center gap-1.5 rounded-pill font-body text-label leading-flat font-medium',
        'transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
        active ? 'text-brand' : 'text-title',
      )}
    >
      <Glyph aria-hidden="true" focusable="false" size={20} weight={active ? 'fill' : 'regular'} />
      <span aria-hidden="true">{count}</span>
    </button>
  );
}

/**
 * Le signet (26/11) : BookmarkSimple, plein quand le post (ou son jumeau, ou la vidéo) est en
 * signet depuis l'app ; aucun nombre. Aussi sous une vidéo YouTube (FeedVideoCard).
 */
export function BookmarkButton({ active, busy, onClick }: { active: boolean; busy: boolean; onClick: () => void }) {
  const t = useTranslations('v3Feed.bookmark');
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-busy={busy || undefined}
      aria-label={active ? t('remove') : t('add')}
      onClick={() => {
        if (!busy) onClick();
      }}
      className={clsx(
        ABOVE_LINK,
        '-my-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill',
        'transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
        active ? 'text-brand' : 'text-title',
      )}
    >
      <BookmarkSimple aria-hidden="true" focusable="false" size={20} weight={active ? 'fill' : 'regular'} />
    </button>
  );
}

/**
 * « Partager » une vidéo YouTube (10/12, réunion du 08/12) : l'icône seule (Phosphor `Export`, celle de
 * « Partager ma position » ; la carte vidéo n'est pas dessinée), entre le signet et « Signaler », qui
 * ouvre la sheet Publier, la vidéo jointe. Un nouveau post à soi, pas un ↻.
 */
export function ShareButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations('v3Feed.share');
  return (
    <button
      type="button"
      aria-label={t('open')}
      onClick={onClick}
      className={clsx(
        ABOVE_LINK,
        '-my-3 inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill text-title',
        'transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
      )}
    >
      <Export aria-hidden="true" focusable="false" size={20} />
    </button>
  );
}

/**
 * « Signaler » (F15 C2a) : le mot, sans icône, atténué et souligné, poussé à droite de sa rangée,
 * au-dessus du lien étiré. Aussi sous une vidéo YouTube (FeedVideoCard, 27/10).
 */
export function ReportButton({ onClick, label }: { onClick: () => void; label: string }) {
  const t = useTranslations('v3Feed.report');
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={clsx(
        ABOVE_LINK,
        '-my-3 ml-auto inline-flex min-h-11 items-center rounded-pill font-body text-micro leading-flat font-medium text-subtle underline underline-offset-2',
        'transition-opacity duration-150 hover:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
      )}
    >
      {t('openShort')}
    </button>
  );
}

export function FeedPostCard({ post, now, onAction, onOpenAuthor, pending, onReport, onReplies, repliesOpen = false, replies, onTeaser, onBookmark, bookmarkPending = false, quote, playVideos = false, onOpenPost, tipActions = false, openInApp = false, className }: FeedPostCardProps) {
  const t = useTranslations('v3Feed');
  const format = useFormatter();
  const name = authorName(post);
  const handle = authorHandle(post);
  const platforms = postPlatforms(post);
  const href = safeHttpUrl(post.url);
  const page = openInApp ? feedPostPagePath(post) : null;
  const trackOpen = () => (onOpenPost ? onOpenPost() : trackUmami('feed_post_open', { network: post.platform }));
  const stretched = 'absolute inset-0 rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';
  const compact = (value: number) => format.number(value, { notation: 'compact', maximumFractionDigits: 1 });
  const liked = isActionActive(post, 'like');
  const reposted = isActionActive(post, 'repost');

  const authorBlock = (
    <>
      <ContactAvatar name={name} avatarUrl={safeHttpUrl(post.avatarUrl)} community={null} backdrop="surface" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 truncate font-display text-body leading-[normal] text-title">{name}</span>
            {post.badge ? <MemberBadge badge={post.badge} name={name} source="feed" className="pointer-events-auto" /> : null}
          </span>
          <PostAge createdAt={post.createdAt} now={now} />
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <NetworkBadges networks={platforms} />
          {/* Une personne morale (08/12) : l'étiquette « Organisation », entre les réseaux et le pseudo. */}
          {feedPostIsOrganisation(post) ? <OrganisationTag compact backdrop="surface" /> : null}
          {handle && handle !== name ? <span className="min-w-0 truncate font-body text-micro leading-[normal] font-medium text-subtle">{handle}</span> : null}
        </div>
      </div>
    </>
  );

  return (
    <article className={clsx('relative flex flex-col gap-2 rounded-card bg-surface-raised p-4', className)}>
      {page ? (
        // prefetch coupé : une fiche relit le post au réseau, un feed en montre des dizaines.
        <Link href={page} prefetch={false} onClick={trackOpen} aria-label={t('post.openPage', { name })} className={stretched} />
      ) : href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={trackOpen}
          aria-label={t('post.open', { name, network: t(`networks.${post.platform}`) })}
          className={stretched}
        />
      ) : null}

      <header className={clsx(ABOVE_LINK, 'flex')}>
        {onOpenAuthor ? (
          // Le bouton de l'auteur s'étire sous l'en-tête (le badge, un bouton à lui, ne peut pas être dedans) ;
          // l'en-tête laisse passer le tap jusqu'à lui, sauf sur le badge (07/12).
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

      <PostText text={post.text} />
      <PostMedia media={post.media} play={playVideos ? { key: post.uri, network: post.platform, author: name } : undefined} />
      {quote}

      <footer {...tipAnchor(tipActions ? 'feed_actions' : null)} className="flex items-center gap-6 pt-1">
        <ActionButton
          Glyph={Heart}
          count={compact(post.likes)}
          active={liked}
          busy={pending?.like === true}
          label={liked ? t('post.unlike') : t('post.like')}
          countLabel={t('post.likes', { count: post.likes })}
          onClick={() => onAction('like')}
        />
        <ActionButton
          Glyph={DeviceRotate}
          count={compact(post.reposts)}
          active={reposted}
          busy={pending?.repost === true}
          label={reposted ? t('post.unrepost') : t('post.repost')}
          countLabel={t('post.reposts', { count: post.reposts })}
          onClick={() => onAction('repost')}
        />
        {onReplies ? (
          <ActionButton
            Glyph={ChatCircleText}
            count={compact(post.replies)}
            active={repliesOpen}
            busy={false}
            pressable={false}
            expanded={repliesOpen}
            label={repliesOpen ? t('post.closeReplies') : t('post.openReplies', { count: post.replies })}
            countLabel={t('post.replies', { count: post.replies })}
            onClick={onReplies}
          />
        ) : post.replies > 0 ? (
          <span className="inline-flex items-center gap-1.5 font-body text-label leading-flat font-medium text-title">
            <ChatCircleText aria-hidden="true" focusable="false" size={20} />
            <span aria-hidden="true">{compact(post.replies)}</span>
            <span className="sr-only">{t('post.replies', { count: post.replies })}</span>
          </span>
        ) : null}
        {onBookmark ? <BookmarkButton active={isBookmarked(post)} busy={bookmarkPending} onClick={onBookmark} /> : null}
        {onReport ? <ReportButton onClick={onReport} label={t('report.open')} /> : null}
      </footer>
      {!repliesOpen && onTeaser && post.replyPreview ? <ReplyTeaser preview={post.replyPreview} onClick={onTeaser} /> : null}
      {repliesOpen && replies ? <div className={ABOVE_LINK}>{replies}</div> : null}
    </article>
  );
}

/**
 * L'avant-goût des réponses sous un post replié (26/11) — NON DESSINÉ (esquisse « À voir avec David »,
 * cas 17) : une ligne discrète, l'avatar (badge membre) et « Alice a répondu : … » sur deux lignes au
 * plus ; un tap déplie les réponses.
 */
function ReplyTeaser({ preview, onClick }: { preview: FeedReplyPreview; onClick: () => void }) {
  const t = useTranslations('v3Feed');
  const name = preview.displayName?.trim() || `@${preview.handle.replace(/^@/, '')}`;
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase() || '?';
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        ABOVE_LINK,
        '-mt-1 flex w-full items-start gap-2 rounded-tile bg-surface-soft px-3 py-2 text-left transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
      )}
    >
      <span className="relative mt-0.5 shrink-0" aria-hidden="true">
        {preview.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- avatar d'un réseau tiers, chargé par le navigateur.
          <img src={preview.avatarUrl} alt="" loading="lazy" referrerPolicy="no-referrer" className="size-5 rounded-full bg-surface-sunken object-cover" />
        ) : (
          <span className="flex size-5 items-center justify-center rounded-full bg-interactive-faint font-display text-micro text-title">{initial}</span>
        )}
        {preview.member ? (
          <span style={{ boxShadow: '0 0 0 1.5px var(--color-surface-soft)' }} className="absolute -right-1 -bottom-1 flex size-3 items-center justify-center rounded-pill bg-brand text-on-brand">
            <Compass size={8} weight="bold" focusable="false" />
          </span>
        ) : null}
      </span>
      <span className="line-clamp-2 min-w-0 font-body text-caption leading-copy text-subtle">
        {t(preview.followed ? 'replies.teaserFollowed' : 'replies.teaser', { name })} <span className="text-default">{preview.text}</span>
      </span>
    </button>
  );
}

/**
 * Carte de chargement — NON DESSINÉE. Mêmes marges que FeedPostCard,
 * sur le modèle de ContactRowSkeleton ; décorative (l'annonce est portée par la liste).
 */
export function FeedPostSkeleton({ withMedia = false, className }: { withMedia?: boolean; className?: string }) {
  const bar = 'animate-pulse rounded-tag bg-current opacity-20 motion-reduce:animate-none';
  return (
    <div aria-hidden="true" className={clsx('flex flex-col gap-3 rounded-card bg-surface-raised p-4 text-title', className)}>
      <div className="flex items-center gap-3">
        <span className="size-12 shrink-0 animate-pulse rounded-pill bg-current opacity-20 motion-reduce:animate-none" />
        <span className="flex flex-1 flex-col gap-2">
          <span className={clsx(bar, 'h-4 w-32')} />
          <span className={clsx(bar, 'h-3 w-20')} />
        </span>
      </div>
      <span className={clsx(bar, 'h-3 w-full')} />
      <span className={clsx(bar, 'h-3 w-3/4')} />
      {withMedia ? <span className={clsx(bar, 'aspect-[340/245] w-full rounded-tile')} /> : null}
    </div>
  );
}

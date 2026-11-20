'use client';

import { DeviceRotate, Heart } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { PostAge } from '@/components/v3/feed/FeedPostCard';
import type { FeedPost } from '@/lib/types/feed';
import { safeHttpUrl } from '@/lib/v3/feedScreen';

/**
 * « Dernier post : » de la carte de profil — Figma « BottomSheetContentRelation » (dark 75:11201,
 * light 75:13907) : entre deux filets, l'âge, deux lignes de texte, les compteurs ♡ et ↻ (inertes,
 * comme la maquette : on like depuis le fil) et la vignette du premier média à droite.
 * Tout le bloc ouvre le post sur son réseau, dans un nouvel onglet. Une image qui ne charge pas
 * disparaît ; sans média, le texte prend la largeur.
 *
 * Une vidéo YouTube du membre (28/10 ; NON DESSINÉ) : le même bloc, son titre, sa vignette
 * à droite, le nombre de vues en texte à la place de ♡ ↻ (comme la carte vidéo du fil ; rien si
 * les vues ne sont pas connues) ; le bloc ouvre la vidéo sur YouTube.
 */
export function ProfileLastPost({ post, authorName, now, onOpen }: { post: FeedPost; authorName: string; now: number; /** Mesure du tap (ProfileSheet). */ onOpen?: () => void }) {
  const t = useTranslations('v3Relations.profile');
  const tFeed = useTranslations('v3Feed');
  const format = useFormatter();
  const isVideo = post.platform === 'youtube';
  const [imageFailed, setImageFailed] = useState(false);
  const href = safeHttpUrl(post.url);
  const picture = post.media.map((media) => ({ src: safeHttpUrl(media.url), alt: media.alt })).find((media) => media.src);
  const compact = (value: number) => format.number(value, { notation: 'compact', maximumFractionDigits: 1 });

  const content = (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="font-body text-body leading-[normal] font-bold text-title">{t('lastPost')}</span>
        <PostAge createdAt={post.createdAt} now={now} />
        {post.text ? <p className="line-clamp-2 font-body text-label leading-[1.3] font-medium break-words text-strong">{post.text}</p> : null}
        {isVideo ? (
          post.views !== null ? (
            <span className="font-body text-label leading-flat font-medium text-subtle">
              {tFeed('video.views', { count: post.views, views: compact(post.views) })}
            </span>
          ) : null
        ) : (
          <div className="flex items-center gap-6 font-body text-label leading-flat font-medium text-subtle">
            <span className="inline-flex items-center gap-1.5">
              <Heart aria-hidden="true" focusable="false" size={20} />
              <span aria-hidden="true">{compact(post.likes)}</span>
              <span className="sr-only">{t('likes', { count: post.likes })}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <DeviceRotate aria-hidden="true" focusable="false" size={20} />
              <span aria-hidden="true">{compact(post.reposts)}</span>
              <span className="sr-only">{t('reposts', { count: post.reposts })}</span>
            </span>
          </div>
        )}
      </div>
      {picture?.src && !imageFailed ? (
        <span className="relative block aspect-[148/124] w-2/5 shrink-0 overflow-hidden rounded-tile bg-surface-sunken">
          {/* eslint-disable-next-line @next/next/no-img-element -- adresse du CDN Bluesky ou d'une instance quelconque. */}
          <img src={picture.src} alt={picture.alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} className="absolute inset-0 size-full object-cover" />
        </span>
      ) : null}
    </>
  );

  const frame = 'flex items-center gap-4 border-y border-nav py-4';
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onOpen}
      aria-label={
        isVideo
          ? post.text.trim()
            ? tFeed('video.open', { title: post.text.trim(), name: authorName })
            : tFeed('video.openUntitled', { name: authorName })
          : t('openPost', { name: authorName })
      }
      className={`${frame} transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none`}
    >
      {content}
    </a>
  ) : (
    <div className={frame}>{content}</div>
  );
}

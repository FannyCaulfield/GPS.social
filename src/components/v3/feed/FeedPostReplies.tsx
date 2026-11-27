'use client';

import { ArrowRight, Butterfly, Check, Compass, Heart, ImageSquare, MastodonLogo, X, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useId, useRef, type FormEvent, type ReactNode } from 'react';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { PostAge, PostText } from '@/components/v3/feed/FeedPostCard';
import { SettingsErrorMessage, canRetry } from '@/components/v3/settings/SettingsErrorModal';
import { Spinner } from '@/components/v3/ui/Spinner';
import { TextLink } from '@/components/v3/ui/TextLink';
import { postThreadUris, useFeedPostReplies, type FeedPostRepliesState, type ReplyDeleteFailure, type ReplyLikeFailure } from '@/hooks/useFeedReplies';
import type { FeedNetworkPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { FEED_COMPOSE_ALT_MAX, FEED_COMPOSE_MAX_IMAGES, FEED_COMPOSE_TEXT_HARD_MAX } from '@/lib/v3/feedCompose';
import { hasMoreOnNetwork, REPLIES_SORT_MIN, repliesPending, repliesTotal, visibleReplies, type FeedReply, type RepliesSort } from '@/lib/v3/feedReplies';
import { authorName, safeHttpUrl } from '@/lib/v3/feedScreen';
import { EmojiPanelSlot, EmojiToggle, useEmojiPicker } from './EmojiPicker';

/**
 * Les réponses d'un post, SOUS LE POST, dans sa carte du feed (26/11/2026) — NON DESSINÉ : esquisse
 * « sous le post » de la session, validée le 26/11 (« À voir avec David », page Feeds, cas 16, rangée
 * `223:33` ; la version en sheet est remplacée). Le 💬 de la carte déplie et replie ce bloc.
 *
 * - Sous un filet, dans la même carte : les 3 premières réponses (`REPLIES_PREVIEW`), du plus ancien au
 *   plus récent, les réponses d'une réponse en retrait derrière un filet ; « Voir les N autres
 *   réponses » déplie le reste ; « Voir la suite sur … » quand le réseau en compte plus ; « Masquer les
 *   réponses » (comme re-taper 💬). Un point de la couleur du réseau, seulement quand le post a un
 *   jumeau. « Réponse non disponible » pour un membre qui ne partage pas ses posts.
 * - Badge « membre de GPS.social » (26/11) sur l'avatar d'une réponse dont l'auteur est un membre qui
 *   partage ses posts (`member`, dit par le service) : la boussole de « via GPS.social ».
 * - Sous chaque réponse : « Répondre », « Signaler » (la sheet de signalement de l'écran ; pas sous
 *   les siennes). L'âge ouvre la réponse sur son réseau.
 * - En bas du bloc : « En réponse à … ✕ » pour une réponse à une réponse, le champ, les réseaux en
 *   pastilles (cochés par défaut ; un seul, fixe, pour une réponse à une réponse), « Envoyer ».
 *   Aucun réseau lié pour ce fil : le seul bouton « Connecter … pour répondre », sans phrase
 *   d'explication (demandé le 26/11 : elle se répétait sous chaque post).
 * - États : lignes grises au chargement ; aucune réponse : le champ seul ; pas encore relues : « elles
 *   arrivent » ; service muet : l'erreur compacte avec son code ; envoi en échec : l'erreur au-dessus
 *   du champ, texte gardé, « Réessayer sur … » ou « Reconnecter … ».
 */

export type FeedPostRepliesHandlers = {
  linked: Record<FeedPlatform, boolean>;
  /** Pendant une reconnexion partie d'ici (le bouton attend). */
  reconnecting?: boolean;
  onConnect: (network: FeedPlatform) => void;
  onReconnect: (network: FeedPlatform) => void;
  /** « Signaler » sous une réponse : la sheet de signalement de l'écran. */
  onReport: (reply: FeedReply) => void;
  /** « Masquer les réponses ». */
  onCollapse: () => void;
  /** Les réponses que la personne vient de signaler (cachées pour elle, leurs réponses avec elles). */
  hidden?: ReadonlySet<string>;
  /** Horloge de l'écran (ms). */
  now: number;
  /** Le 💬 de la carte tenu à jour (27/11) : `useFeedPostReplies`. */
  onCountChange?: (update: (count: number) => number) => void;
};

const GLYPHS: Record<FeedPlatform, { Glyph: Icon; bg: string }> = {
  bluesky: { Glyph: Butterfly, bg: 'bg-platform-bluesky' },
  mastodon: { Glyph: MastodonLogo, bg: 'bg-platform-mastodon' },
};

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';
const FIELD = clsx(
  'w-full resize-none rounded-field border-control border-default bg-field px-3 py-2.5 font-body text-label leading-copy text-title',
  'placeholder:text-subtle focus:border-interactive focus:outline-none disabled:opacity-60',
);
const SMALL_ACTION_BASE = clsx('-my-2 min-h-9 rounded-pill px-1 font-body text-micro leading-flat font-semibold', FOCUS);
const SMALL_ACTION = clsx(SMALL_ACTION_BASE, 'text-subtle hover:text-title');

/** Les boutons du bloc : des pilules compactes (une carte du feed, pas une sheet). */
function PillButton({ tone = 'primary', loading = false, disabled = false, onClick, children }: { tone?: 'primary' | 'secondary'; loading?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        'flex min-h-9 items-center justify-center gap-2 rounded-pill px-4 py-2 font-body text-caption leading-flat font-semibold',
        'transition-opacity duration-150 disabled:opacity-40 motion-reduce:transition-none',
        tone === 'primary' ? 'bg-brand text-on-brand' : 'border-control border-default text-title',
        FOCUS,
      )}
    >
      {loading ? <Spinner size="sm" /> : null}
      {children}
    </button>
  );
}

function NetworkDot({ network, size = 'sm' }: { network: FeedPlatform; size?: 'sm' | 'md' }) {
  const { Glyph, bg } = GLYPHS[network];
  return (
    <span aria-hidden="true" className={clsx('flex shrink-0 items-center justify-center rounded-full text-on-brand', bg, size === 'sm' ? 'size-4' : 'size-6')}>
      <Glyph size={size === 'sm' ? 9 : 13} weight="bold" focusable="false" />
    </span>
  );
}

/**
 * L'avatar d'une réponse : la photo (lien du réseau), sinon une initiale ; décoratif. `memberLabel` :
 * le badge « membre de GPS.social » (26/11) — la boussole sur fond rose de « via GPS.social » de
 * Relations (ContactAvatar), réduite à l'avatar d'une réponse ; NON DESSINÉ.
 */
function ReplyAvatar({ name, url, small, memberLabel }: { name: string; url: string | null; small: boolean; memberLabel?: string }) {
  const size = small ? 'size-6' : 'size-7';
  const initial = name.replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
  const avatar = url ? (
    // eslint-disable-next-line @next/next/no-img-element -- avatar d'un réseau tiers, chargé par le navigateur (comme le feed).
    <img src={url} alt="" aria-hidden="true" loading="lazy" className={clsx(size, 'shrink-0 rounded-full bg-surface-sunken object-cover')} />
  ) : (
    <span aria-hidden="true" className={clsx(size, 'flex shrink-0 items-center justify-center rounded-full bg-interactive-faint font-display text-micro text-title')}>
      {initial}
    </span>
  );
  if (!memberLabel) return avatar;
  return (
    <span className="relative shrink-0" title={memberLabel}>
      {avatar}
      <span style={{ boxShadow: '0 0 0 1.5px var(--color-surface-raised)' }} className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-pill bg-brand text-on-brand">
        <Compass aria-hidden="true" focusable="false" size={9} weight="bold" />
        <span className="sr-only">{memberLabel}</span>
      </span>
    </span>
  );
}

/** Les images d'une réponse : la première en grand (4:3), « +N » pour les autres ; un tap ouvre la réponse. */
function ReplyMedia({ reply }: { reply: FeedReply }) {
  const t = useTranslations('v3Feed');
  const images = reply.media.filter((media) => safeHttpUrl(media.url));
  if (images.length === 0) return null;
  const first = images[0];
  return (
    <a
      href={reply.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t('replies.openReply', { network: t(`networks.${reply.platform}`) })}
      className={clsx('relative block aspect-[4/3] w-full max-w-72 overflow-hidden rounded-tile bg-surface-sunken', FOCUS)}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- image d'un réseau tiers, chargée par le navigateur (comme le feed). */}
      <img src={safeHttpUrl(first.url)!} alt={first.alt ?? ''} loading="lazy" referrerPolicy="no-referrer" className="size-full object-cover" />
      {images.length > 1 ? (
        <span className="absolute right-2 bottom-2 rounded-pill bg-overlay px-2 py-0.5 font-body text-micro font-semibold text-on-brand">+{images.length - 1}</span>
      ) : null}
    </a>
  );
}

/** Le ♡ qui n'est pas parti, sous la réponse : son code, et quoi faire (comme la sheet d'un ♡ du feed, en compact). */
function LikeFailure({ failure, message = 'likeFailed', onRetry, onReconnect, onConnect, onClose }: { failure: Pick<ReplyLikeFailure, 'network' | 'code' | 'kind'>; message?: 'likeFailed' | 'deleteFailed'; onRetry: () => void; onReconnect: () => void; onConnect: () => void; onClose: () => void }) {
  const t = useTranslations('v3Feed');
  const tError = useTranslations('landingUpload.error');
  const network = t(`networks.${failure.network}`);
  return (
    <div role="alert" className="flex flex-col gap-1.5 rounded-tile border border-l-4 border-error bg-surface-raised px-3 py-2">
      <p className="font-body text-micro leading-copy text-title">{t(`replies.${message}`, { network })}</p>
      <ErrorReference code={failure.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
      <div className="flex flex-wrap items-center gap-3">
        {failure.kind === 'retry' ? <button type="button" onClick={onRetry} className={clsx(SMALL_ACTION_BASE, 'text-brand')}>{t('action.retry')}</button> : null}
        {failure.kind === 'reconnect' ? <button type="button" onClick={onReconnect} className={clsx(SMALL_ACTION_BASE, 'text-brand')}>{t('action.reconnect.action', { network })}</button> : null}
        {failure.kind === 'connect' ? <button type="button" onClick={onConnect} className={clsx(SMALL_ACTION_BASE, 'text-brand')}>{t('action.connect.action', { network })}</button> : null}
        <button type="button" onClick={onClose} className={SMALL_ACTION}>{t('action.close')}</button>
      </div>
    </div>
  );
}

function ReplyItem({
  reply,
  now,
  showNetwork,
  likeBusy,
  likeFailure,
  onReply,
  onReport,
  onLike,
  failureActions,
  deletion,
}: {
  reply: FeedReply;
  now: number;
  showNetwork: boolean;
  likeBusy: boolean;
  likeFailure: ReplyLikeFailure | null;
  onReply: () => void;
  onReport: () => void;
  onLike: () => void;
  failureActions: { onRetry: () => void; onReconnect: () => void; onConnect: () => void; onClose: () => void };
  /** Une réponse de la personne (27/11) : « Supprimer », sa confirmation, son échec. */
  deletion?: {
    asking: boolean;
    busy: boolean;
    failure: ReplyDeleteFailure | null;
    onAsk: () => void;
    onConfirm: () => void;
    onCancel: () => void;
    failureActions: { onRetry: () => void; onReconnect: () => void; onConnect: () => void; onClose: () => void };
  };
}) {
  const t = useTranslations('v3Feed');
  const nested = reply.depth === 2;
  const handle = reply.handle ? `@${reply.handle.replace(/^@/, '')}` : null;
  const name = reply.mine ? t('replies.you') : reply.displayName?.trim() || handle || '';
  return (
    <li className={clsx('flex flex-col gap-1', nested && 'ml-3 border-l-2 border-rule pl-3')}>
      {reply.available ? (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <ReplyAvatar name={name} url={reply.avatarUrl} small={nested} memberLabel={reply.member ? t('replies.member') : undefined} />
            <span className="min-w-0 shrink-0 truncate font-display text-caption leading-[normal] text-title">{name}</span>
            {handle && !reply.mine ? <span className="min-w-0 truncate font-body text-micro text-subtle">{handle}</span> : null}
            <a href={reply.url} target="_blank" rel="noopener noreferrer" aria-label={t('replies.openReply', { network: t(`networks.${reply.platform}`) })} className={clsx('shrink-0 rounded-tag', FOCUS)}>
              <PostAge createdAt={reply.createdAt} now={now} />
            </a>
            {showNetwork ? <NetworkDot network={reply.platform} /> : null}
            {showNetwork ? <span className="sr-only">{t(`networks.${reply.platform}`)}</span> : null}
            {reply.followed ? (
              <span className="shrink-0 rounded-tag bg-interactive-faint px-1.5 py-0.5 font-body text-micro leading-flat font-semibold text-interactive">{t('replies.followed')}</span>
            ) : null}
          </div>
          <div className={clsx('flex flex-col gap-2', nested ? 'pl-8' : 'pl-9')}>
            <PostText text={reply.text} />
            <ReplyMedia reply={reply} />
          </div>
          <div className={clsx('flex items-center gap-4', nested ? 'pl-7' : 'pl-8')}>
            <button
              type="button"
              aria-pressed={reply.liked}
              aria-busy={likeBusy || undefined}
              aria-label={`${reply.liked ? t('post.unlike') : t('post.like')}${reply.likes !== null ? ` — ${t('post.likes', { count: reply.likes })}` : ''}`}
              onClick={() => {
                if (!likeBusy) onLike();
              }}
              className={clsx(SMALL_ACTION_BASE, 'inline-flex items-center gap-1 font-medium', reply.liked ? 'text-brand' : 'text-subtle hover:text-title')}
            >
              <Heart aria-hidden="true" focusable="false" size={14} weight={reply.liked ? 'fill' : 'regular'} />
              {reply.likes !== null && reply.likes > 0 ? <span aria-hidden="true">{reply.likes}</span> : null}
            </button>
            <button type="button" onClick={onReply} className={SMALL_ACTION} aria-label={t('replies.replyToLabel', { name })}>
              {t('replies.reply')}
            </button>
            {!reply.mine ? (
              <button type="button" onClick={onReport} className={clsx(SMALL_ACTION, 'font-medium underline underline-offset-2')}>
                {t('report.openShort')}
              </button>
            ) : deletion && !deletion.asking ? (
              <button type="button" onClick={deletion.onAsk} className={clsx(SMALL_ACTION, 'font-medium underline underline-offset-2')}>
                {t('replies.delete')}
              </button>
            ) : null}
          </div>
          {deletion?.asking ? (
            <div className={nested ? 'pl-7' : 'pl-8'}>
              <div role="group" aria-label={t('replies.deleteAsk', { network: t(`networks.${reply.platform}`) })} className="flex flex-col gap-1.5 rounded-tile border border-rule bg-surface-raised px-3 py-2">
                <p className="font-body text-micro leading-copy text-title">{t('replies.deleteAsk', { network: t(`networks.${reply.platform}`) })}</p>
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" onClick={deletion.onConfirm} disabled={deletion.busy} aria-busy={deletion.busy || undefined} className={clsx(SMALL_ACTION_BASE, 'text-error disabled:opacity-50')}>
                    {deletion.busy ? t('replies.deleting') : t('replies.deleteConfirm')}
                  </button>
                  <button type="button" onClick={deletion.onCancel} disabled={deletion.busy} className={SMALL_ACTION}>
                    {t('replies.deleteCancel')}
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {deletion?.failure ? (
            <div className={nested ? 'pl-7' : 'pl-8'}>
              <LikeFailure failure={deletion.failure} message="deleteFailed" {...deletion.failureActions} />
            </div>
          ) : null}
          {likeFailure ? (
            <div className={nested ? 'pl-7' : 'pl-8'}>
              <LikeFailure failure={likeFailure} {...failureActions} />
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex flex-col gap-0.5 rounded-tile bg-surface-soft px-3 py-2">
          <span className="font-display text-caption leading-[normal] text-subtle">{t('replies.unavailableTitle')}</span>
          <span className="font-body text-micro leading-copy text-subtle">{t('replies.unavailableBody')}</span>
        </div>
      )}
    </li>
  );
}

/** Les deux pastilles de tri (26/11), dès 3 réponses : la plus récente en haut (par défaut), ou les plus aimées. */
function SortPills({ sort, onChange }: { sort: RepliesSort; onChange: (sort: RepliesSort) => void }) {
  const t = useTranslations('v3Feed');
  return (
    <div role="group" aria-label={t('replies.sortLabel')} className="flex flex-wrap gap-1.5">
      {(['recent', 'liked'] as const).map((value) => {
        const on = sort === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(value)}
            className={clsx(
              'inline-flex min-h-8 items-center gap-1 rounded-pill border-control px-3 font-body text-micro leading-flat transition-colors duration-150 motion-reduce:transition-none',
              on ? 'border-interactive bg-interactive-faint font-semibold text-title' : 'border-default font-medium text-subtle',
              FOCUS,
            )}
          >
            {on ? <Check size={11} weight="bold" aria-hidden className="text-interactive" /> : null}
            {t(value === 'recent' ? 'replies.sortRecent' : 'replies.sortLiked')}
          </button>
        );
      })}
    </div>
  );
}

function RepliesSkeleton() {
  const bar = 'animate-pulse rounded-tag bg-current opacity-20 motion-reduce:animate-none';
  return (
    <div aria-hidden="true" className="flex flex-col gap-2.5 text-title">
      <span className={clsx(bar, 'h-2.5 w-3/4')} />
      <span className={clsx(bar, 'h-2.5 w-1/2')} />
      <span className={clsx(bar, 'h-2.5 w-2/3')} />
    </div>
  );
}

function Failure({ state, reconnecting, onConnect, onReconnect }: { state: FeedPostRepliesState } & Pick<FeedPostRepliesHandlers, 'reconnecting' | 'onConnect' | 'onReconnect'>) {
  const t = useTranslations('v3Feed');
  if (state.status.kind !== 'failed') return null;
  const { failure } = state.status;
  const network = t(`networks.${failure.network}`);
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-tile border border-l-4 border-error bg-surface-raised p-3">
      {state.sentOn.map((entry) => (
        <p key={entry} className="font-body text-caption leading-copy text-subtle">
          {t('replies.sentOn', { network: t(`networks.${entry}`) })}
        </p>
      ))}
      <SettingsErrorMessage code={failure.code} />
      <div className="flex flex-wrap gap-2">
        {failure.kind === 'retry' ? <PillButton onClick={state.retry}>{t('replies.retryOn', { network })}</PillButton> : null}
        {failure.kind === 'reconnect' ? (
          <PillButton loading={reconnecting} onClick={() => onReconnect(failure.network)}>
            {t('action.reconnect.action', { network })}
          </PillButton>
        ) : null}
        {failure.kind === 'connect' ? <PillButton onClick={() => onConnect(failure.network)}>{t('action.connect.action', { network })}</PillButton> : null}
        <PillButton tone="secondary" disabled={reconnecting} onClick={state.dismissFailure}>
          {t('replies.backToText')}
        </PillButton>
      </div>
    </div>
  );
}

function Composer({ state, linked, onConnect, first }: { state: FeedPostRepliesState; linked: Record<FeedPlatform, boolean>; onConnect: (network: FeedPlatform) => void; first: boolean }) {
  const t = useTranslations('v3Feed');
  const textId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const { post, target, status } = state;
  const sending = status.kind === 'sending';
  const emoji = useEmojiPicker({ textareaRef: textRef, value: state.text, onChange: state.setText });
  const available = target.kind === 'reply' ? [target.reply.platform] : postThreadUris(post).map((entry) => entry.platform);
  const usable = available.filter((network) => linked[network]);
  const toName = target.kind === 'reply' ? (target.reply.mine ? t('replies.you') : `@${(target.reply.handle ?? '').replace(/^@/, '')}`) : authorName(post);

  if (usable.length === 0) {
    return (
      <div className="flex">
        <PillButton onClick={() => onConnect(available[0])}>{t('replies.connect', { network: t(`networks.${available[0]}`) })}</PillButton>
      </div>
    );
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    state.submit();
  };

  return (
    <form noValidate onSubmit={handleSubmit} aria-busy={sending || undefined} className="flex flex-col gap-2">
      {target.kind === 'reply' ? (
        <div className="flex">
          <span className="inline-flex max-w-full items-center gap-1 rounded-pill bg-interactive-faint py-0.5 pr-0.5 pl-2.5 font-body text-micro leading-flat font-semibold text-interactive">
            <span className="min-w-0 truncate">{t('replies.replyingTo', { name: toName })}</span>
            <button type="button" onClick={() => state.replyTo(null)} disabled={sending} aria-label={t('replies.replyToPost')} className={clsx('flex size-7 items-center justify-center rounded-full', FOCUS)}>
              <X size={11} weight="bold" aria-hidden />
            </button>
          </span>
        </div>
      ) : null}
      <label htmlFor={textId} className="sr-only">
        {t('replies.textLabel')}
      </label>
      <textarea
        ref={textRef}
        id={textId}
        name="text"
        rows={2}
        maxLength={FEED_COMPOSE_TEXT_HARD_MAX}
        placeholder={first && target.kind === 'post' ? t('replies.placeholderFirst') : t('replies.placeholder', { name: toName })}
        value={state.text}
        onChange={(event) => state.setText(event.target.value)}
        disabled={sending}
        className={clsx(FIELD, 'min-h-14')}
      />
      <EmojiPanelSlot open={emoji.open && !sending} panelId={emoji.panelId} onPick={emoji.insert} onClose={emoji.close} />
      {state.images.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {state.images.map((image, position) => {
            const index = position + 1;
            const altId = `${textId}-alt-${image.id}`;
            return (
              <li key={image.id} className="flex flex-col gap-1.5">
                <div className="relative aspect-[4/3] w-full max-w-72 overflow-hidden rounded-tile bg-surface-sunken" aria-busy={image.status === 'preparing' || undefined}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- URL d'objet locale (blob:). */}
                  <img src={image.previewUrl} alt={t('compose.imageAlt', { index })} className="size-full object-cover" />
                  {image.status === 'preparing' ? (
                    <span className="absolute inset-0 flex items-center justify-center bg-overlay">
                      <Spinner />
                      <span className="sr-only">{t('compose.imagePreparing')}</span>
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => state.removeImage(image.id)}
                    disabled={sending}
                    aria-label={t('compose.removeImage', { index })}
                    className={clsx('absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full bg-overlay text-on-brand', FOCUS)}
                  >
                    <X size={13} weight="bold" aria-hidden />
                  </button>
                </div>
                <label htmlFor={altId} className="font-body text-micro leading-flat font-semibold text-title">
                  {t('compose.altLabel', { index })}
                </label>
                <textarea
                  id={altId}
                  name={`alt-${image.id}`}
                  rows={1}
                  required
                  maxLength={FEED_COMPOSE_ALT_MAX}
                  placeholder={t('compose.altPlaceholder')}
                  value={image.alt}
                  onChange={(event) => state.setAlt(image.id, event.target.value)}
                  disabled={sending}
                  className={FIELD}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      {state.imageError ? (
        <p role="alert" className="font-body text-caption leading-copy text-error">
          {t('compose.imageUnreadable')}
        </p>
      ) : null}
      {state.tooLong ? (
        <p role="alert" className="font-body text-caption leading-copy text-error">
          {t('replies.tooLong')}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            if (event.target.files?.length) state.addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={sending || state.images.length >= FEED_COMPOSE_MAX_IMAGES}
          aria-label={t('compose.addImage')}
          className={clsx('flex size-8 shrink-0 items-center justify-center rounded-full text-interactive disabled:opacity-40', FOCUS)}
        >
          <ImageSquare size={20} aria-hidden />
        </button>
        <EmojiToggle compact open={emoji.open} onToggle={() => emoji.setOpen(!emoji.open)} panelId={emoji.panelId} disabled={sending} />
        <div className="flex min-w-0 flex-1 flex-wrap gap-1">
          {usable.map((network) => {
            const on = state.networks.includes(network);
            const sent = state.sentOn.includes(network);
            return (
              <button
                key={network}
                type="button"
                aria-pressed={on}
                disabled={sending || target.kind === 'reply' || sent}
                onClick={() => state.toggleNetwork(network)}
                className={clsx(
                  'flex h-8 items-center gap-1 rounded-pill border-control pr-2 pl-0.5 font-body text-micro leading-flat font-medium transition-colors duration-150 motion-reduce:transition-none disabled:cursor-default',
                  on ? 'border-interactive bg-interactive-faint text-title' : 'border-default text-subtle',
                  FOCUS,
                )}
              >
                {on ? <NetworkDot network={network} size="md" /> : <span className="size-6" aria-hidden />}
                <span>{t(`networks.${network}`)}</span>
                {sent ? <span className="text-subtle">· {t('replies.sent')}</span> : on ? <Check size={11} weight="bold" aria-hidden className="text-interactive" /> : null}
              </button>
            );
          })}
        </div>
        <button
          type="submit"
          disabled={!state.canSend || sending}
          aria-busy={sending || undefined}
          className={clsx(
            'flex h-9 shrink-0 items-center gap-2 rounded-pill bg-brand px-4 font-body text-caption leading-flat font-semibold text-on-brand',
            'transition-opacity duration-150 disabled:opacity-40 motion-reduce:transition-none',
            FOCUS,
          )}
        >
          {sending ? <Spinner size="sm" /> : null}
          {sending ? t('replies.sending') : t('replies.send')}
        </button>
      </div>
    </form>
  );
}

/** Le bloc, à partir d'un état (la vitrine le nourrit sans hook ni appel). */
export function FeedPostRepliesView({ state, linked, reconnecting = false, onConnect, onReconnect, onReport, onCollapse, hidden, now }: FeedPostRepliesHandlers & { state: FeedPostRepliesState }) {
  const t = useTranslations('v3Feed');
  const { post, load } = state;
  const thread = postThreadUris(post);
  const twin = thread.length > 1;

  let body: ReactNode;
  if (load.kind === 'loading') {
    body = (
      <div aria-busy="true">
        <RepliesSkeleton />
        <span role="status" className="sr-only">
          {t('replies.loading')}
        </span>
      </div>
    );
  } else if (load.kind === 'error') {
    body = (
      <div className="flex flex-col gap-2 rounded-tile border border-l-4 border-error bg-surface-raised p-3">
        <SettingsErrorMessage code={load.code} />
        {canRetry(load.code) ? (
          <div className="flex">
            <PillButton tone="secondary" onClick={state.retryLoad}>
              {t('replies.retryLoad')}
            </PillButton>
          </div>
        ) : null}
      </div>
    );
  } else {
    // Les réponses supprimées d'ici (27/11) partent comme celles signalées, leurs réponses avec elles.
    const gone = state.deleted.size > 0 ? new Set([...(hidden ?? []), ...state.deleted]) : hidden;
    const { shown, more } = visibleReplies(state.replies, state.expanded, gone);
    // Une réponse supprimée d'ici compte encore dans le nombre du réseau tant que le service n'a
    // pas relu le post (27/11) : elle ne le fait pas dire « elle ne se lit pas ici ».
    const total = Math.max(0, repliesTotal(load.data) - state.deletedHere);
    const network = thread.filter((entry) => hasMoreOnNetwork(load.data, entry.platform));
    body = (
      <div className="flex flex-col gap-3">
        {state.replies.length >= REPLIES_SORT_MIN ? <SortPills sort={state.sort} onChange={state.setSort} /> : null}
        {shown.length === 0 ? (
          <p role="status" className="font-body text-caption leading-copy text-subtle">
            {total === 0
              ? t('replies.emptyNone')
              : repliesPending(load.data)
                ? t('replies.emptyPending', { count: total })
                : t('replies.emptyElsewhere', { count: total })}
          </p>
        ) : (
          <ul className="flex flex-col gap-3.5">
            {shown.map((reply) => (
              <ReplyItem
                key={`${reply.platform}:${reply.uri}`}
                reply={reply}
                now={now}
                showNetwork={twin}
                likeBusy={state.likePending.has(reply.uri)}
                likeFailure={state.likeFailure?.uri === reply.uri ? state.likeFailure : null}
                onReply={() => state.replyTo(reply)}
                onReport={() => onReport(reply)}
                onLike={() => void state.like(reply)}
                failureActions={{
                  onRetry: () => void state.like(reply, true),
                  onReconnect: () => onReconnect(reply.platform),
                  onConnect: () => onConnect(reply.platform),
                  onClose: state.dismissLikeFailure,
                }}
                deletion={
                  reply.mine
                    ? {
                        asking: state.deleteAsk === reply.uri,
                        busy: state.deletePending.has(reply.uri),
                        failure: state.deleteFailure?.uri === reply.uri ? state.deleteFailure : null,
                        onAsk: () => state.askDelete(reply),
                        onConfirm: () => void state.confirmDelete(reply),
                        onCancel: () => state.cancelDelete(reply),
                        failureActions: {
                          onRetry: () => void state.confirmDelete(reply),
                          onReconnect: () => onReconnect(reply.platform),
                          onConnect: () => onConnect(reply.platform),
                          onClose: state.dismissDeleteFailure,
                        },
                      }
                    : undefined
                }
              />
            ))}
          </ul>
        )}
        <div className="flex flex-col items-start gap-1">
          {more > 0 ? (
            <button type="button" onClick={state.expand} className={clsx('-my-1 min-h-9 rounded-pill font-body text-caption leading-flat font-semibold text-brand', FOCUS)}>
              {t('replies.showMore', { count: more })}
            </button>
          ) : null}
          {more === 0
            ? network.map((entry) => (
                <TextLink key={entry.platform} href={entry.url} target="_blank" rel="noopener noreferrer" icon={<ArrowRight size={14} aria-hidden />}>
                  {t('replies.more', { network: t(`networks.${entry.platform}`) })}
                </TextLink>
              ))
            : null}
          {state.expanded || shown.length > 0 ? (
            <button type="button" onClick={onCollapse} className={clsx('-my-1 min-h-9 rounded-pill font-body text-caption leading-flat font-semibold text-subtle hover:text-title', FOCUS)}>
              {t('replies.hide')}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <section aria-label={t('replies.label')} className="flex flex-col gap-3 border-t border-rule pt-3">
      {body}
      <Failure state={state} reconnecting={reconnecting} onConnect={onConnect} onReconnect={onReconnect} />
      {state.status.kind !== 'failed' ? (
        <Composer state={state} linked={linked} onConnect={onConnect} first={load.kind === 'ready' && state.replies.length === 0} />
      ) : null}
    </section>
  );
}

/** Le bloc d'une carte dépliée : un état par carte (le hook se monte au dépliage). */
export function FeedPostReplies({ post, ...handlers }: FeedPostRepliesHandlers & { post: FeedNetworkPost }) {
  const state = useFeedPostReplies({ post, linked: handlers.linked, onCountChange: handlers.onCountChange });
  return <FeedPostRepliesView state={state} {...handlers} />;
}

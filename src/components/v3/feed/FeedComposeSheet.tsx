'use client';

import { Butterfly, Check, Globe, ImageSquare, MastodonLogo, PencilSimple, X, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useId, useRef, type FormEvent } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { FeedComposeResultContent } from '@/components/v3/feed/FeedComposeResult';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { SHEET_PRIMARY_CLASSES, SHEET_SECONDARY_CLASSES, SheetHeader } from '@/components/v3/ui/SheetHeader';
import { Spinner } from '@/components/v3/ui/Spinner';
import type { ComposeImageItem, ComposeStatus } from '@/hooks/useFeedCompose';
import type { FeedPlatform } from '@/lib/types/feedActions';
import {
  FEED_COMPOSE_ALT_MAX,
  FEED_COMPOSE_MAX_IMAGES,
  FEED_COMPOSE_TEXT_HARD_MAX,
  composeMaxCharacters,
  composeRemaining,
  type ComposeBlocker,
  type FeedComposeLimits,
  type FeedPublishResponse,
} from '@/lib/v3/feedCompose';
import { EmojiPanelSlot, EmojiToggle, useEmojiPicker } from './EmojiPicker';

/**
 * Écrire et publier un post : la sheet du + de `/app/feed` (04/11/2026) — NON DESSINÉE.
 * Choisie le 05/11 : une sheet sur un voile appuyé (`--color-overlay-strong`), qui se détache
 * nettement du fil ; le 10/11, elle rejoint la famille Publier / Signaler / Contacter (esquisse de
 * la session, maquettes 181:9020) : `BottomSheet dialog="wide"` — par le bas sous 1024 px, centrée
 * au-dessus (600 px) ; blanche en light, violet nuit en dark (`.v3-sheet`).
 *
 * - en tête, fixe : la poignée (mobile), la tuile au crayon, « Nouveau post », ✕ (= « Annuler ») ;
 * - le corps, qui défile : les réseaux en pastilles (logo à la couleur du réseau, coche ; les deux
 *   liés cochés par défaut, 04/11), le texte dans un cadre, puis chaque image en grand avec,
 *   juste dessous, son champ de description, obligatoire (04/11 : à même la sheet) ;
 * - en pied, fixe : ajouter une image, « 🌐 Public » (Mastodon en public seulement), l'anneau des
 *   caractères du réseau le plus serré, la raison quand « Publier » est inactif ; puis « Publier »
 *   (inactif tant que quelque chose manque) et « Annuler » — pleine largeur sous les outils sur
 *   mobile, à leur droite sur desktop.
 * Le résultat (publié, erreur par réseau, `FeedComposeResult`) prend la place du formulaire dans
 * la même sheet. Elle ne se ferme pas d'un geste à côté tant qu'un texte ou une image est là.
 */
export type FeedComposeSheetContentProps = {
  /** Les réseaux liés, dans l'ordre d'affichage. */
  available: FeedPlatform[];
  limits: FeedComposeLimits;
  text: string;
  networks: FeedPlatform[];
  published: Partial<Record<FeedPlatform, FeedPublishResponse>>;
  images: ComposeImageItem[];
  imageError: 'unreadable' | 'tooLarge' | null;
  blocker: ComposeBlocker | null;
  status: ComposeStatus;
  reconnecting?: boolean;
  onTextChange: (text: string) => void;
  onToggleNetwork: (network: FeedPlatform) => void;
  onAddFiles: (files: FileList) => void;
  onRemoveImage: (id: string) => void;
  onAltChange: (id: string, alt: string) => void;
  onPublish: () => void;
  /** « Annuler » : le brouillon part. */
  onCancel: () => void;
  onRetry: () => void;
  onReconnect: (network: FeedPlatform) => void;
  onOpenPost: (network: FeedPlatform) => void;
  /** Le résultat fermé : publié → la sheet se ferme ; en échec → retour au formulaire. */
  onResultClose: () => void;
};

const GLYPHS: Record<FeedPlatform, { Glyph: Icon; bg: string }> = {
  bluesky: { Glyph: Butterfly, bg: 'bg-platform-bluesky' },
  mastodon: { Glyph: MastodonLogo, bg: 'bg-platform-mastodon' },
};

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';
/** Le cadre d'un champ : fond de champ de la sheet (lavande en light, verre en dark), liseré, violet au focus. */
const FIELD = clsx(
  'w-full resize-none rounded-field border-control border-default bg-field px-4 py-3 font-body text-body leading-copy text-title',
  'placeholder:text-subtle focus:border-interactive focus:outline-none disabled:opacity-60',
);

/** Un anneau qui se remplit avec le texte, pour le réseau le plus serré ; le nombre sous 20, rouge au-delà. */
function CounterRing({ pending, text, limits }: { pending: FeedPlatform[]; text: string; limits: FeedComposeLimits }) {
  const t = useTranslations('v3Feed');
  if (pending.length === 0) return null;
  const tightest = pending.reduce((best, network) => (composeRemaining(network, text, limits) < composeRemaining(best, text, limits) ? network : best));
  const remaining = composeRemaining(tightest, text, limits);
  const max = composeMaxCharacters(tightest, limits);
  const ratio = Math.min(1, Math.max(0, (max - remaining) / max));
  const r = 10;
  const circumference = 2 * Math.PI * r;
  const tone = remaining < 0 ? 'text-error' : remaining < 20 ? 'text-brand' : 'text-interactive';
  const labels = pending.map((network) => {
    const left = composeRemaining(network, text, limits);
    return left < 0
      ? t('compose.over', { network: t(`networks.${network}`), count: -left })
      : t('compose.remaining', { network: t(`networks.${network}`), count: left });
  });
  return (
    <span className={clsx('flex items-center gap-1.5 font-body text-caption font-medium tabular-nums', tone)} title={labels.join(' · ')}>
      {remaining < 20 ? <span aria-hidden="true">{remaining}</span> : null}
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true" className="-rotate-90">
        <circle cx="13" cy="13" r={r} fill="none" strokeWidth="2.5" stroke="var(--color-border)" />
        <circle cx="13" cy="13" r={r} fill="none" strokeWidth="2.5" strokeLinecap="round" className="stroke-current" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} />
      </svg>
      <span className="sr-only">{labels.join(', ')}</span>
    </span>
  );
}

function ComposeForm(props: FeedComposeSheetContentProps) {
  const {
    available, limits, text, networks, published, images, imageError, blocker, status,
    onTextChange, onToggleNetwork, onAddFiles, onRemoveImage, onAltChange, onPublish, onCancel,
  } = props;
  const t = useTranslations('v3Feed');
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const textId = useId();
  const sending = status.kind === 'sending';
  const pending = networks.filter((network) => !published[network]);
  const emoji = useEmojiPicker({ textareaRef: textRef, value: text, onChange: onTextChange });

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!blocker && !sending) onPublish();
  };

  return (
    <form noValidate onSubmit={handleSubmit} aria-busy={sending || undefined} className="flex min-h-0 flex-1 flex-col">
      {/* En tête, fixe : poignée (mobile), crayon, « Nouveau post », ✕ */}
      <div className="shrink-0 px-6 pt-2 pb-4 desktop:px-8 desktop:pt-7">
        <span aria-hidden="true" className="mx-auto mb-3 block h-1.5 w-10 rounded-pill bg-[var(--color-border)] desktop:hidden" />
        <SheetHeader icon={PencilSimple} title={t('compose.title')} closeLabel={t('compose.cancel')} onClose={onCancel} closeDisabled={sending} />
      </div>

      {/* Le corps, qui défile */}
      <div className="scrollbar-fine flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-4 desktop:px-8">
        <div role="group" aria-label={t('compose.networksLabel')} className="flex flex-wrap gap-2">
          {available.map((network) => {
            const isPublished = Boolean(published[network]);
            const on = isPublished || networks.includes(network);
            const { Glyph, bg } = GLYPHS[network];
            return (
              <button
                key={network}
                type="button"
                aria-pressed={on}
                aria-label={t('compose.publishOn', { network: t(`networks.${network}`) })}
                disabled={isPublished || sending}
                onClick={() => onToggleNetwork(network)}
                className={clsx(
                  'flex h-9 items-center gap-1.5 rounded-pill border-control pr-3 pl-1 font-body text-caption leading-flat font-medium transition-colors duration-150 motion-reduce:transition-none',
                  on ? 'border-interactive bg-interactive-faint text-title' : 'border-default text-subtle',
                  'disabled:cursor-default',
                  FOCUS,
                )}
              >
                <span aria-hidden="true" className={clsx('flex size-7 items-center justify-center rounded-full', on ? clsx(bg, 'text-on-brand') : 'text-subtle')}>
                  <Glyph size={14} weight="bold" focusable="false" />
                </span>
                <span>{t(`networks.${network}`)}</span>
                {isPublished ? (
                  <span className="text-subtle">· {t('compose.published')}</span>
                ) : on ? (
                  <Check size={13} weight="bold" aria-hidden className="text-interactive" />
                ) : null}
              </button>
            );
          })}
        </div>

        <label htmlFor={textId} className="sr-only">
          {t('compose.textLabel')}
        </label>
        <textarea
          ref={textRef}
          id={textId}
          name="text"
          rows={6}
          maxLength={FEED_COMPOSE_TEXT_HARD_MAX}
          placeholder={t('compose.textPlaceholder')}
          value={text}
          onChange={(event) => onTextChange(event.target.value)}
          disabled={sending}
          className={clsx(FIELD, 'min-h-36 text-card-title')}
        />
        <EmojiPanelSlot open={emoji.open && !sending} panelId={emoji.panelId} onPick={emoji.insert} onClose={emoji.close} />

        {images.length > 0 ? (
          <ul className="flex flex-col gap-5">
            {images.map((image, position) => {
              const index = position + 1;
              const altId = `${textId}-alt-${image.id}`;
              return (
                <li key={image.id} className="flex flex-col gap-2">
                  <div className="relative aspect-[4/3] overflow-hidden rounded-card bg-surface-sunken" aria-busy={image.status === 'preparing' || undefined}>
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
                      onClick={() => onRemoveImage(image.id)}
                      disabled={sending}
                      aria-label={t('compose.removeImage', { index })}
                      className={clsx('absolute top-2 right-2 flex size-8 items-center justify-center rounded-full bg-overlay text-on-brand', FOCUS)}
                    >
                      <X size={16} weight="bold" aria-hidden />
                    </button>
                  </div>
                  <label htmlFor={altId} className="font-body text-caption leading-flat font-medium text-title">
                    {t('compose.altLabel', { index })}
                  </label>
                  <textarea
                    id={altId}
                    name={`alt-${image.id}`}
                    rows={2}
                    required
                    maxLength={FEED_COMPOSE_ALT_MAX}
                    placeholder={t('compose.altPlaceholder')}
                    value={image.alt}
                    onChange={(event) => onAltChange(image.id, event.target.value)}
                    disabled={sending}
                    className={FIELD}
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>

      {/* En pied, fixe : image, public, compteur (la raison quand Publier est inactif), puis Publier et Annuler */}
      <div className="flex shrink-0 flex-col gap-3 border-t border-rule px-6 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))] desktop:flex-row desktop:items-center desktop:gap-6 desktop:px-8 desktop:pt-4 desktop:pb-6">
        <div className="flex min-w-0 flex-1 flex-col">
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
              if (event.target.files?.length) onAddFiles(event.target.files);
              event.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={sending || images.length >= FEED_COMPOSE_MAX_IMAGES}
            aria-label={t('compose.addImage')}
            title={t('compose.imagesCount', { count: images.length, max: FEED_COMPOSE_MAX_IMAGES })}
            className={clsx('flex size-11 items-center justify-center rounded-full text-interactive disabled:opacity-40', FOCUS)}
          >
            <ImageSquare size={24} aria-hidden />
          </button>
          <EmojiToggle open={emoji.open} onToggle={() => emoji.setOpen(!emoji.open)} panelId={emoji.panelId} disabled={sending} />
          <span className="flex items-center gap-1 rounded-pill bg-surface-soft px-3 py-1.5 font-body text-caption leading-flat font-medium text-default">
            <Globe size={14} weight="bold" aria-hidden />
            {t('compose.publicShort')}
          </span>
          <span className="flex-1 desktop:hidden" />
          <CounterRing pending={pending} text={text} limits={limits} />
        </div>
        {imageError ? (
          <p role="alert" className="px-1 font-body text-caption leading-copy text-error">
            {t('compose.imageUnreadable')}
          </p>
        ) : null}
        {blocker && blocker !== 'emptyText' ? <p className="px-1 font-body text-caption leading-copy text-subtle">{t(`compose.blocker.${blocker}`)}</p> : null}
        </div>
        <div className="flex flex-col gap-3 desktop:shrink-0 desktop:flex-row-reverse desktop:items-center">
          <PrimaryButton type="submit" fullWidth className={SHEET_PRIMARY_CLASSES} disabled={Boolean(blocker)} loading={sending} loadingLabel={t('compose.publishing')}>
            {t('compose.publish')}
          </PrimaryButton>
          <SecondaryButton fullWidth className={SHEET_SECONDARY_CLASSES} disabled={sending} onClick={onCancel}>
            {t('compose.cancel')}
          </SecondaryButton>
        </div>
      </div>
    </form>
  );
}

/** Le contenu de la sheet : le formulaire, ou le résultat à sa place. */
export function FeedComposeSheetContent(props: FeedComposeSheetContentProps) {
  const { status } = props;
  if (status.kind === 'done' || status.kind === 'failed') {
    return (
      <div className="scrollbar-fine overflow-y-auto bg-surface p-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <FeedComposeResultContent
          status={status}
          limits={props.limits}
          published={props.published}
          reconnecting={props.reconnecting}
          onRetry={props.onRetry}
          onReconnect={props.onReconnect}
          onOpenPost={props.onOpenPost}
          onClose={props.onResultClose}
        />
      </div>
    );
  }
  return <ComposeForm {...props} />;
}

export function FeedComposeSheet({
  open,
  onDismiss,
  ...content
}: FeedComposeSheetContentProps & {
  open: boolean;
  /** Fermée d'un geste à côté ou par Échap (seulement sans texte ni image, ou sur le résultat). */
  onDismiss: () => void;
}) {
  const t = useTranslations('v3Feed.compose');
  const { status } = content;
  const editing = status.kind === 'editing' || status.kind === 'sending';
  const dismissible = status.kind !== 'sending' && (!editing || (content.text.trim() === '' && content.images.length === 0));
  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (next || !dismissible || content.reconnecting) return;
        if (status.kind === 'done' || status.kind === 'failed') content.onResultClose();
        else onDismiss();
      }}
      label={t('label')}
      dismissible={dismissible}
      scrim="strong"
      bare
      dialog="wide"
      className={clsx('max-h-[92svh] bg-surface shadow-modal', status.kind === 'failed' && 'border-t border-l-4 border-error')}
    >
      {open ? <FeedComposeSheetContent {...content} /> : null}
    </BottomSheet>
  );
}

'use client';

import { Check, Flag } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { SettingsErrorMessage, canRetry } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { SHEET_PRIMARY_CLASSES, SHEET_SECONDARY_CLASSES, SheetActions, SheetHeader } from '@/components/v3/ui/SheetHeader';
import { TextAreaField } from '@/components/v3/ui/TextAreaField';
import type { ErrorCode } from '@/lib/client-errors';
import type { FeedPost, FeedReadPlatform } from '@/lib/types/feed';
import { apiRequest, type ApiResult } from '@/lib/v3/apiRequest';
import { authorName, safeHttpUrl, videoAuthorName } from '@/lib/v3/feedScreen';
import { FEED_REPORT_COMMENT_MAX, FEED_REPORT_REASONS, reportNeedsComment, type FeedReportReason, type FeedReportResponse } from '@/lib/v3/feedReport';
import { trackUmami } from '@/lib/v3/umami';

/**
 * « Signaler ce post » (F15 C2a, règle 11 du standard RGPD) — NON DESSINÉE.
 * Sur le modèle de FeedActionSheet et de DataExportRequestSheet :
 *
 * - `form` : cinq motifs (liste fermée, un seul choix), un commentaire de 500 caractères,
 *   « Envoyer le signalement » (inactif tant qu'aucun motif n'est choisi) / « Annuler ».
 *   Le commentaire est facultatif, sauf pour « Autre » (09/10) : choisir « Autre » change
 *   son libellé en « Précisez (obligatoire) », y porte le focus, et l'envoi reste inactif tant
 *   qu'il est vide.
 * - `sent` : confirmation — le post ne sera plus montré à la personne. L'écran l'a déjà retiré
 *   (`onReported`, appelé dès la réponse de la route).
 * - `failed` : l'erreur DANS la sheet, avec son code ; « Réessayer » seulement pour la famille
 *   `retry` (jamais pour ERR_SRV_INTERNAL) ; accent de l'« Error modal » (bordure --color-error).
 * - La sheet ne se ferme pas pendant l'envoi.
 *
 * Une vidéo YouTube d'une personne morale se signale aussi (27/10) : mêmes motifs, mêmes
 * états ; titre et textes parlent de « cette vidéo » (`v3Feed.report.video.*`).
 *
 * Famille Publier / Signaler / Contacter (10/11, esquisse 181:9020) : `BottomSheet dialog`
 * (centrée sur desktop, violet nuit en dark) ; en-tête à drapeau rouge et ✕ ; le post signalé
 * rappelé dessous, en carte claire (`preview`, son auteur et le début du texte) ; les motifs en
 * pastilles (toujours un seul choix : des boutons radio sous le dessin) ; actions côte à côte sur
 * desktop.
 *
 * Umami (09/10) : `feed_report_submit` `{network, reason}` quand le signalement est
 * enregistré (`network: youtube` pour une vidéo) ; `feed_report_open` est émis par l'écran, à
 * l'ouverture. Jamais l'identifiant d'un post, jamais le commentaire.
 */
/** Ce que la sheet rappelle du post signalé : l'auteur, le début du texte (le titre d'une vidéo). */
export type FeedReportPreview = { name: string; avatarUrl: string | null; text: string };

export type FeedReportTarget = {
  platform: FeedReadPlatform;
  uri: string;
  preview?: FeedReportPreview;
  /** Une réponse sous un post (26/11) : « Signaler cette réponse ». */
  variant?: 'reply';
};

/** La cible d'un signalement depuis un post ou une vidéo du feed. Rien de plus ne part à la route. */
export function reportTargetOf(post: FeedPost): FeedReportTarget {
  const name = post.platform === 'youtube' ? videoAuthorName(post) : authorName(post);
  return { platform: post.platform, uri: post.uri, preview: { name, avatarUrl: safeHttpUrl(post.avatarUrl), text: post.text.trim() } };
}

/** Le post signalé, en carte claire comme dans le feed (`data-theme="light"`, même en dark). */
function ReportedPostPreview({ preview }: { preview: FeedReportPreview }) {
  return (
    <div data-theme="light" className="flex items-start gap-3 rounded-card border border-default bg-surface-raised p-3">
      {preview.name || preview.avatarUrl ? <ContactAvatar name={preview.name} avatarUrl={preview.avatarUrl} community={null} backdrop="surface" /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {preview.name ? <span className="min-w-0 truncate font-display text-label leading-[normal] text-title">{preview.name}</span> : null}
        {preview.text ? <p className="line-clamp-2 font-body text-caption leading-copy break-words text-default">{preview.text}</p> : null}
      </div>
    </div>
  );
}

export type FeedReportSheetStatus = { kind: 'form' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; code: ErrorCode };

export type FeedReportSend = (body: FeedReportTarget & { reason: FeedReportReason; comment?: string }) => Promise<ApiResult<unknown>>;

export const postFeedReport: FeedReportSend = (body) =>
  apiRequest<FeedReportResponse>('/api/contents/report', { method: 'POST', body: JSON.stringify(body) });

export type FeedReportSheetContentProps = {
  status: FeedReportSheetStatus;
  reason: FeedReportReason | null;
  comment: string;
  onReasonChange: (reason: FeedReportReason) => void;
  onCommentChange: (comment: string) => void;
  onSubmit: () => void;
  onClose: () => void;
  /** Une vidéo YouTube : « Signaler cette vidéo ». */
  video?: boolean;
  /** Une réponse à un post (26/11) : « Signaler cette réponse » ; l'emporte sur `video`. */
  variant?: 'reply';
  /** Le post signalé, rappelé sous le titre. */
  preview?: FeedReportPreview;
};

export function FeedReportSheetContent({ status, reason, comment, onReasonChange, onCommentChange, onSubmit, onClose, video = false, variant, preview }: FeedReportSheetContentProps) {
  const t = useTranslations('v3Feed.report');
  const k = (key: 'title' | 'body' | 'sentBody') => (variant === 'reply' ? (`reply.${key}` as const) : video ? (`video.${key}` as const) : key);
  const groupName = useId();
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const sending = status.kind === 'sending';
  const commentRequired = reportNeedsComment(reason);
  const ready = reason !== null && (!commentRequired || comment.trim().length > 0);

  if (status.kind === 'sent') {
    return (
      <div className="flex flex-col gap-6">
        <div role="status" className="flex flex-col gap-3">
          <p className="font-display text-heading leading-[normal] text-title">{t('sentTitle')}</p>
          <p className="font-body text-body leading-copy text-default">{t(k('sentBody'))}</p>
        </div>
        <SheetActions>
          <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={onClose}>
            {t('close')}
          </PrimaryButton>
        </SheetActions>
      </div>
    );
  }

  if (status.kind === 'failed') {
    return (
      <div className="flex flex-col gap-6">
        <SettingsErrorMessage code={status.code} />
        <SheetActions>
          {canRetry(status.code) ? (
            <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={onSubmit}>
              {t('retry')}
            </PrimaryButton>
          ) : null}
          <SecondaryButton fullWidth className={SHEET_SECONDARY_CLASSES} onClick={onClose}>
            {t('close')}
          </SecondaryButton>
        </SheetActions>
      </div>
    );
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (ready && !sending) onSubmit();
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-6">
      <SheetHeader icon={Flag} tone="error" title={t(k('title'))} intro={t(k('body'))} closeLabel={t('cancel')} onClose={onClose} closeDisabled={sending} />

      {preview ? <ReportedPostPreview preview={preview} /> : null}

      <fieldset disabled={sending}>
        <legend className="mb-2.5 font-display text-label leading-flat text-strong">{t('reasonLabel')}</legend>
        <div className="flex flex-wrap gap-2">
          {FEED_REPORT_REASONS.map((value) => {
            const checked = reason === value;
            return (
              <label
                key={value}
                className={clsx(
                  'inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-pill border-control px-3.5 py-2 font-body text-label leading-flat',
                  'transition-colors duration-150 motion-reduce:transition-none',
                  checked ? 'border-interactive bg-interactive-faint font-semibold text-title' : 'border-default bg-field font-medium text-default',
                  'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-interactive',
                  sending && 'cursor-default opacity-60',
                )}
              >
                <input
                  type="radio"
                  name={groupName}
                  value={value}
                  checked={checked}
                  onChange={() => {
                    onReasonChange(value);
                    if (reportNeedsComment(value)) commentRef.current?.focus();
                  }}
                  className="sr-only"
                />
                <span>{t(`reasons.${value}`)}</span>
                {checked ? <Check size={14} weight="bold" aria-hidden focusable="false" className="text-interactive" /> : null}
              </label>
            );
          })}
        </div>
      </fieldset>

      <TextAreaField
        ref={commentRef}
        name="comment"
        rows={3}
        maxLength={FEED_REPORT_COMMENT_MAX}
        required={commentRequired}
        label={t(commentRequired ? 'commentRequiredLabel' : 'commentLabel')}
        placeholder={t(commentRequired ? 'commentRequiredPlaceholder' : 'commentPlaceholder')}
        hint={t('commentHint', { count: FEED_REPORT_COMMENT_MAX - comment.length })}
        value={comment}
        onChange={(event) => onCommentChange(event.target.value)}
        disabled={sending}
      />

      <SheetActions>
        <PrimaryButton type="submit" fullWidth className={SHEET_PRIMARY_CLASSES} disabled={!ready} loading={sending} loadingLabel={t('sending')}>
          {t('send')}
        </PrimaryButton>
        <SecondaryButton fullWidth className={SHEET_SECONDARY_CLASSES} disabled={sending} onClick={onClose}>
          {t('cancel')}
        </SecondaryButton>
      </SheetActions>
    </form>
  );
}

export function FeedReportSheet({
  post,
  onOpenChange,
  onReported,
  send = postFeedReport,
}: {
  /** Le post à signaler ; null = fermée. */
  post: FeedReportTarget | null;
  onOpenChange: (open: boolean) => void;
  /** Le signalement est enregistré : l'écran retire le post (et son jumeau) sans attendre. */
  onReported: (post: FeedReportTarget) => void;
  /** Remplaçable pour la vitrine /dev/components (aucun vrai envoi). */
  send?: FeedReportSend;
}) {
  const t = useTranslations('v3Feed.report');
  const [reason, setReason] = useState<FeedReportReason | null>(null);
  const [comment, setComment] = useState('');
  const [status, setStatus] = useState<FeedReportSheetStatus>({ kind: 'form' });
  const sending = status.kind === 'sending';

  const handleOpenChange = (next: boolean) => {
    if (!next && sending) return;
    // « Annuler » ou fermeture avant tout envoi ; après un échec (déjà mesuré), « Fermer » ne compte pas.
    if (!next && post && status.kind === 'form') trackUmami('feed_report_cancel', { network: post.platform });
    if (!next) {
      setReason(null);
      setComment('');
      setStatus({ kind: 'form' });
    }
    onOpenChange(next);
  };

  const submit = async () => {
    if (!post || !reason || sending) return;
    if (reportNeedsComment(reason) && !comment.trim()) return;
    if (status.kind === 'failed') trackUmami('feed_report_retry', { network: post.platform });
    setStatus({ kind: 'sending' });
    const trimmed = comment.trim();
    const result = await send({ platform: post.platform, uri: post.uri, reason, ...(trimmed ? { comment: trimmed } : {}) });
    if (result.ok) {
      trackUmami('feed_report_submit', { network: post.platform, reason });
      onReported(post);
      setStatus({ kind: 'sent' });
    } else {
      trackUmami('feed_report_error', { network: post.platform, code: result.code });
      setStatus({ kind: 'failed', code: result.code });
    }
  };

  return (
    <BottomSheet
      open={post !== null}
      onOpenChange={handleOpenChange}
      label={post?.variant === 'reply' ? t('reply.label') : post?.platform === 'youtube' ? t('video.label') : t('label')}
      dismissible={!sending}
      dialog
      className={status.kind === 'failed' ? 'border-t border-l-4 border-error' : undefined}
    >
      {post ? (
        <FeedReportSheetContent
          status={status}
          reason={reason}
          comment={comment}
          onReasonChange={setReason}
          onCommentChange={setComment}
          onSubmit={() => void submit()}
          onClose={() => handleOpenChange(false)}
          video={post.platform === 'youtube'}
          variant={post.variant}
          preview={post.preview}
        />
      ) : null}
    </BottomSheet>
  );
}

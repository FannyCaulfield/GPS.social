'use client';

import { Check, Copy, DownloadSimple, Export, LinkedinLogo, XLogo, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { Spinner } from '@/components/v3/ui/Spinner';
import type { ErrorCode } from '@/lib/client-errors';
import { INVITE_IMAGE_FILENAME, linkedInShareUrl, xShareUrl, type InviteScope } from '@/lib/v3/invite';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Les morceaux de la sheet Publier en mode invitation (10/12/2026 ; esquisses C `306:51`, D `306:183`,
 * E `307:31`) : le choix « Ma communauté » / « Ma sous-communauté », l'état de l'image (elle se dessine,
 * elle a échoué, elle est retirée), « Ailleurs ». Sans état propre à la sheet : `InviteProvider` les
 * pose dans `FeedComposeSheet` (`slots`) ; la vitrine les montre seuls.
 */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';
const BLOCK_TITLE = 'm-0 font-display text-label leading-[normal] text-subtle uppercase';
/** Un bouton d'« Ailleurs » : contour violet, comme les pastilles des réseaux. */
const OUTLINE = clsx(
  'flex min-h-11 items-center justify-center gap-2 rounded-pill border-control border-interactive px-4 py-2',
  'font-body text-caption leading-flat font-semibold text-interactive transition-opacity duration-150 hover:opacity-80 disabled:opacity-40 motion-reduce:transition-none',
  FOCUS,
);
const FILLED = clsx(
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-pill bg-brand px-5 py-3',
  'font-body text-body leading-flat font-semibold text-on-brand transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none',
  FOCUS,
);

export type InviteImageState =
  | { status: 'loading' }
  | { status: 'ready'; file: File }
  | { status: 'error'; code: ErrorCode }
  | { status: 'removed'; file: File | null };

export function InviteSectionTitle({ children }: { children: ReactNode }) {
  return <h3 className={BLOCK_TITLE}>{children}</h3>;
}

/** « Ma communauté » / « Ma sous-communauté » : deux boutons au-dessus de l'image (maquette C). */
export function InviteChoice({ scope, onChoose, disabled }: { scope: InviteScope; onChoose: (scope: InviteScope) => void; disabled?: boolean }) {
  const t = useTranslations('v3Invite.choice');
  return (
    <div role="group" aria-label={t('label')} className="flex rounded-pill bg-surface-soft p-1">
      {(['community', 'sub'] as const).map((value) => {
        const on = value === scope;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChoose(value)}
            className={clsx(
              'min-h-10 flex-1 rounded-pill px-3 font-body text-caption leading-flat font-semibold transition-colors duration-150 motion-reduce:transition-none',
              on ? 'bg-interactive text-on-brand' : 'text-title hover:bg-interactive/8',
              FOCUS,
            )}
          >
            {t(value)}
          </button>
        );
      })}
    </div>
  );
}

/**
 * L'image tant qu'elle n'est pas jointe : un cadre 16:9 qui attend, l'échec (le code, « Réessayer
 * l'image » ; l'invitation peut partir sans elle), ou « Remettre l'image » après l'avoir retirée.
 */
export function InviteImageStatus({ state, onRetry }: { state: InviteImageState; onRetry: () => void }) {
  const t = useTranslations('v3Invite');
  const tErrors = useTranslations('landingUpload.error');
  if (state.status === 'loading') {
    return (
      <div aria-busy="true" className="flex aspect-video items-center justify-center rounded-card bg-surface-sunken">
        <Spinner />
        <span role="status" className="sr-only">
          {t('imageLoading')}
        </span>
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 rounded-card border-l-4 border-error bg-error-soft px-4 py-3">
        <p className="m-0 font-body text-caption leading-copy text-error">{t('imageError')}</p>
        <ErrorReference code={state.code} codeLabel={tErrors('codeLabel')} copyLabel={tErrors('copy')} copiedLabel={tErrors('copied')} />
        <button type="button" onClick={onRetry} className={clsx('font-body text-caption font-semibold text-interactive underline-offset-2 hover:underline', FOCUS)}>
          {t('imageRetry')}
        </button>
      </div>
    );
  }
  if (state.status === 'removed') {
    return (
      <p className="m-0 flex items-center gap-2 font-body text-caption leading-copy text-subtle">
        {t('imageRemoved')} ·
        <button type="button" onClick={onRetry} className={clsx('font-semibold text-interactive underline-offset-2 hover:underline', FOCUS)}>
          {t('imageRestore')}
        </button>
      </p>
    );
  }
  return null;
}

function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

function OutlineButton({ icon: Glyph, label, ariaLabel, onClick, disabled }: { icon: Icon; label: string; ariaLabel?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={ariaLabel} className={OUTLINE}>
      <Glyph size={16} weight="bold" aria-hidden />
      {label}
    </button>
  );
}

/**
 * « Ailleurs » : sur mobile, « Partager… » (le partage du téléphone, l'image jointe si l'appareil prend un
 * fichier, sinon le texte et son lien), « Copier le texte et le lien » quand rien d'autre n'est possible ;
 * sur desktop, copier, télécharger l'image, LinkedIn (le lien), X (le texte) dans un nouvel onglet.
 * LinkedIn ne prend que l'adresse (ni texte ni image venus d'un autre site) : le texte est copié avant
 * d'ouvrir l'onglet, et la sheet dit de le coller (10/12, Fanny) ; l'aperçu du lien vient des balises de la landing.
 * `primary` : sans réseau lié, « Partager… » est l'action principale (maquette D). Umami :
 * `invite_native_share_click` / `_done`, `invite_copy_click`, `invite_image_download_click`,
 * `invite_linkedin_click`, `invite_x_click`. Jamais le texte.
 */
/**
 * L'aperçu de `/admin/textes` seulement : le partage du téléphone forcé (présent ou absent, quel que soit
 * le navigateur) et un message posé d'avance (copié, copie ratée, LinkedIn ouvert), qui reste affiché.
 */
export type InviteElsewherePreview = { native?: boolean; feedback?: 'copied' | 'copyFailed' | 'linkedinCopied' };

export function InviteElsewhere({
  text,
  file,
  desktop,
  primary = false,
  preview,
}: {
  text: string;
  file: File | null;
  desktop: boolean;
  primary?: boolean;
  preview?: InviteElsewherePreview;
}) {
  const t = useTranslations('v3Invite');
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>(preview?.feedback === 'copied' ? 'done' : preview?.feedback === 'copyFailed' ? 'failed' : 'idle');
  // LinkedIn ouvert, le texte copié : le message reste jusqu'à la fermeture de la sheet.
  const [linkedinCopied, setLinkedinCopied] = useState(preview?.feedback === 'linkedinCopied');
  const [native, setNative] = useState(preview?.native ?? false);
  const forcedNative = preview?.native;
  useEffect(() => setNative(forcedNative ?? canNativeShare()), [forcedNative]);
  const keepCopied = preview?.feedback === 'copied';
  useEffect(() => {
    if (copy !== 'done' || keepCopied) return;
    const timer = window.setTimeout(() => setCopy('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [copy, keepCopied]);

  const copyText = async () => {
    trackUmami('invite_copy_click');
    try {
      await navigator.clipboard.writeText(text);
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  };

  const share = async () => {
    trackUmami('invite_native_share_click');
    const data: ShareData = { text };
    if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) data.files = [file];
    try {
      await navigator.share(data);
      trackUmami('invite_native_share_done');
    } catch {
      // Partage annulé ou refusé : rien à dire.
    }
  };

  const download = () => {
    if (!file) return;
    trackUmami('invite_image_download_click');
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = INVITE_IMAGE_FILENAME;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const open = (url: string, event: 'invite_linkedin_click' | 'invite_x_click') => {
    trackUmami(event);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // La copie part dans le même geste que l'ouverture (avant tout `await`) : le navigateur garde les deux permis.
  const openLinkedIn = () => {
    setLinkedinCopied(false);
    navigator.clipboard?.writeText(text).then(
      () => setLinkedinCopied(true),
      () => setCopy('failed'),
    );
    open(linkedInShareUrl(), 'invite_linkedin_click');
  };

  const copyLabel = copy === 'done' ? t('copied') : t('copy');
  const CopyIcon = copy === 'done' ? Check : Copy;
  const mobileShare = !desktop && native;

  return (
    <section className="flex flex-col gap-3 border-t border-rule pt-4">
      {primary ? null : <InviteSectionTitle>{t('elsewhereTitle')}</InviteSectionTitle>}
      {mobileShare ? (
        <div className="flex flex-col gap-3">
          <button type="button" onClick={() => void share()} className={primary ? FILLED : clsx(OUTLINE, 'w-full')}>
            <Export size={18} weight="bold" aria-hidden />
            {t('nativeShare')}
          </button>
          {primary ? (
            <button type="button" onClick={() => void copyText()} className={clsx(OUTLINE, 'w-full')}>
              <CopyIcon size={16} weight="bold" aria-hidden />
              {copyLabel}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <OutlineButton icon={CopyIcon} label={copyLabel} onClick={() => void copyText()} />
          <OutlineButton icon={DownloadSimple} label={t('download')} onClick={download} disabled={!file} />
          <OutlineButton icon={LinkedinLogo} label={t('linkedin')} ariaLabel={t('linkedinLabel')} onClick={openLinkedIn} />
          <OutlineButton icon={XLogo} label={t('x')} ariaLabel={t('xLabel')} onClick={() => open(xShareUrl(text), 'invite_x_click')} />
        </div>
      )}
      {linkedinCopied ? <p className="m-0 font-body text-caption leading-copy text-default">{t('linkedinCopied')}</p> : null}
      <span aria-live="polite" className="sr-only">
        {copy === 'done' ? t('copied') : linkedinCopied ? t('linkedinCopied') : ''}
      </span>
      {copy === 'failed' ? <p className="m-0 font-body text-caption leading-copy text-error">{t('copyFailed')}</p> : null}
    </section>
  );
}

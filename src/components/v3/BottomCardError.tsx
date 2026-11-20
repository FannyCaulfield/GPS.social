'use client';

import clsx from 'clsx';
import { Check, Copy, OctagonAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ErrorRecovery } from '@/lib/api-errors-recovery';
import { getErrorRecovery, type ErrorCode } from '@/lib/client-errors';
import { BottomCardHeader } from './BottomCardHeader';
import { PrimaryButton } from './ui/PrimaryButton';
import { trackErrorShown } from '@/lib/v3/umami';

/**
 * BottomCardError — carte d'erreur, contenu d'une BottomSheet.
 * Figma kJkLML7HU3it5iJ2aT2yQP — dark : 1:6753, 1:6755 ; light : 1:10495, 1:10511.
 *
 * Les deux variantes dessinées :
 * - 1:6753 / 1:10495 « error-interne » : pastille, titre, message, référence
 *   d'erreur, UN bouton « Réessayer ». C'est `recovery: 'retry'`.
 * - 1:6755 / 1:10511 « Compte déjà existant » : PAS de référence d'erreur, et
 *   trois actions (connexion avec le compte existant, support, fermer). Ni
 *   `retry` ni `back` : ces actions passent par `actions`, sous le bouton principal.
 * `recovery: 'back'` n'est pas dessiné : même carte, le bouton principal appelle `onBack`.
 *
 * Règle produit, contre la seconde maquette : le code d'erreur est TOUJOURS
 * affiché, en mono, et copiable — c'est ce que la personne transmet au support.
 * La référence est un bouton (copie dans le presse-papiers, confirmation
 * annoncée) ; le code reste sélectionnable à la main si l'API est indisponible.
 *
 * Aucun appel réseau, aucune traduction ici : le parent résout `apiErrors.<code>`
 * (ou `clientErrors.<code>` pour un code front, voir `errorMessagesNamespace`) et passe les textes.
 */

export type BottomCardErrorProps = {
  /** Code API (`ApiErrorCode`) ou code front (`ClientErrorCode`, src/lib/client-errors.ts). */
  code: ErrorCode;
  /** Par défaut lu dans ERROR_RECOVERY[code] (CLIENT_ERROR_RECOVERY pour un code front). À ne forcer que si l'écran en sait plus que la table. */
  recovery?: ErrorRecovery;
  title: string;
  /** Message d'erreur. */
  children: ReactNode;
  /** Libellé devant le code (« N° d'erreur »). */
  codeLabel: string;
  /** Nom de l'action de copie, lu par les lecteurs d'écran (« Copier »). */
  copyLabel: string;
  /** Confirmation annoncée après la copie (« Copié »). */
  copiedLabel: string;
  /** Libellé du bouton principal : « Réessayer » ou « Retour », selon `recovery`. */
  actionLabel: string;
  /** Appelé par le bouton principal quand `recovery` vaut `retry`. */
  onRetry?: () => void;
  loading?: boolean;
  loadingLabel?: string;
  /** Actions supplémentaires sous le bouton principal (SecondaryButton, TextLink…). */
  actions?: ReactNode;
  /** Nom accessible de la flèche de retour. */
  backLabel: string;
  /** Flèche de retour, et bouton principal quand `recovery` vaut `back`. */
  onBack: () => void;
  className?: string;
};

const COPIED_FEEDBACK_MS = 2000;

/** La référence d'erreur copiable, seule — aussi pour ErrorModal, qui n'affiche pas le code d'elle-même. */
export function ErrorReference({ code, codeLabel, copyLabel, copiedLabel }: Pick<BottomCardErrorProps, 'code' | 'codeLabel' | 'copyLabel' | 'copiedLabel'>) {
  const [copied, setCopied] = useState(false);

  // Umami : toute erreur affichée, une fois (`error_shown`, trackErrorShown).
  useEffect(() => {
    trackErrorShown(code);
  }, [code]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // Presse-papiers refusé ou contexte non sécurisé : le code reste sélectionnable à la main.
    }
  };

  const Icon = copied ? Check : Copy;

  return (
    <>
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-field bg-error-soft px-3 py-2 text-left transition-opacity duration-150 hover:opacity-80 active:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
      >
        <span className="shrink-0 font-body text-micro leading-flat text-subtle">{codeLabel}</span>
        {/* break-all : les vrais codes (ERR_FEDI_TOKEN_EXCHANGE_FAILED) sont bien plus longs que celui de la maquette. */}
        <code className="min-w-0 select-all break-all font-display text-label leading-flat text-error">{code}</code>
        <Icon aria-hidden="true" focusable="false" className="size-3.5 shrink-0 text-subtle" />
        <span className="sr-only">{copyLabel}</span>
      </button>
      <span aria-live="polite" className="sr-only">
        {copied ? copiedLabel : ''}
      </span>
    </>
  );
}

export function BottomCardError({
  code,
  recovery = getErrorRecovery(code),
  title,
  children,
  codeLabel,
  copyLabel,
  copiedLabel,
  actionLabel,
  onRetry,
  loading = false,
  loadingLabel,
  actions,
  backLabel,
  onBack,
  className,
}: BottomCardErrorProps) {
  return (
    <div className={clsx('flex flex-col gap-5', className)}>
      <BottomCardHeader backLabel={backLabel} onBack={onBack} />

      <div className="flex flex-col items-center gap-4">
        <div className="flex size-13 shrink-0 items-center justify-center rounded-pill bg-error-soft">
          <OctagonAlert aria-hidden="true" focusable="false" className="size-[26px] text-error" />
        </div>
        {/* role="alert" : la carte remplace un contenu déjà affiché, l'erreur doit être annoncée. */}
        <div role="alert" className="flex flex-col items-center gap-2 text-center">
          <h2 className="font-display text-heading leading-flat text-title">{title}</h2>
          <div className="font-body text-field leading-copy text-subtle">{children}</div>
        </div>
        <ErrorReference code={code} codeLabel={codeLabel} copyLabel={copyLabel} copiedLabel={copiedLabel} />
      </div>

      <div className="flex flex-col items-center gap-6">
        <PrimaryButton
          fullWidth
          loading={loading}
          loadingLabel={loadingLabel}
          onClick={recovery === 'retry' ? onRetry : onBack}
        >
          {actionLabel}
        </PrimaryButton>
        {actions}
      </div>
    </div>
  );
}

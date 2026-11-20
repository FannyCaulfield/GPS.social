'use client';

import { CloudSlash, LinkBreak } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { BottomCardHeader } from '@/components/v3/BottomCardHeader';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';

/**
 * « Injoignable depuis <instance> » expliqué (30/09, migration 050) : le compte existe sur son
 * instance, mais celle de la personne ne le joint pas (fédération, blocage d'instance). S'ouvre
 * depuis le texte de droite d'une ligne d'À suivre `unreachable`.
 *
 * NON DESSINÉ. Dérivé de BottomCardError (même en-tête, même pastille
 * --color-error-soft, même titre et corps) SANS code, SANS « Réessayer » ni support (30/09 :
 * une explication seulement) : rien à faire, un seul bouton ferme. Pictogramme LinkBreak (lien rompu)
 * au lieu de l'octogone d'alerte : ce n'est pas une panne.
 *
 * `kind: 'instance_down'` (30/09, migration 051) : même sheet pour « L'instance ne répond pas » —
 * l'instance du contact ne sert plus. Nuage barré ; le texte dit que ce n'est pas une erreur de
 * GPS.social.
 */
export type UnreachableSheetContentProps = {
  /** `unreachable` (défaut) : injoignable depuis l'instance de la personne ; `instance_down` : l'instance du contact ne répond plus. */
  kind?: 'unreachable' | 'instance_down';
  /** Nom affiché du contact. */
  name: string;
  /** Instance Mastodon de la personne ; null → « votre instance ». */
  instance: string | null;
  /** Instance du compte cible ; null → « son instance ». */
  targetInstance: string | null;
  onClose: () => void;
};

export function UnreachableSheetContent({ kind = 'unreachable', name, instance, targetInstance, onClose }: UnreachableSheetContentProps) {
  const t = useTranslations('v3Relations');
  const from = instance || t('row.yourInstance');
  const target = targetInstance || t('unreachable.theirInstance');
  const group = kind === 'instance_down' ? 'instanceDown' : 'unreachable';
  const Icon = kind === 'instance_down' ? CloudSlash : LinkBreak;
  return (
    <div className="flex flex-col gap-5">
      <BottomCardHeader backLabel={t('unreachable.close')} onBack={onClose} />

      <div className="flex flex-col items-center gap-4">
        <div aria-hidden="true" className="flex size-13 shrink-0 items-center justify-center rounded-pill bg-error-soft">
          <Icon focusable="false" size={26} weight="bold" className="text-error" />
        </div>
        <div className="flex flex-col items-center gap-2 text-center">
          <h2 className="font-display text-heading leading-flat break-words text-title">{t(`${group}.title`, { instance: from })}</h2>
          <div className="flex flex-col gap-3 font-body text-field leading-copy text-subtle">
            <p className="break-words">{t(`${group}.body`, { name, instance: from, targetInstance: target })}</p>
            <p>{t(`${group}.why`)}</p>
            <p>{t(`${group}.later`)}</p>
          </div>
        </div>
      </div>

      <PrimaryButton fullWidth onClick={onClose}>
        {t('unreachable.ok')}
      </PrimaryButton>
    </div>
  );
}

export function UnreachableSheet({
  target,
  onOpenChange,
}: {
  /** null = fermée. */
  target: Omit<UnreachableSheetContentProps, 'onClose'> | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('v3Relations');
  return (
    <BottomSheet
      open={target !== null}
      onOpenChange={onOpenChange}
      label={
        target
          ? target.kind === 'instance_down'
            ? t('instanceDown.title')
            : t('unreachable.title', { instance: target.instance || t('row.yourInstance') })
          : ''
      }
    >
      {target ? <UnreachableSheetContent {...target} onClose={() => onOpenChange(false)} /> : null}
    </BottomSheet>
  );
}

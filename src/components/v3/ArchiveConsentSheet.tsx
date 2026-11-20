'use client';

import { useTranslations } from 'next-intl';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { ArchiveNetwork } from '@/lib/v3/archive/prepareArchive';

/**
 * Consentement avant l'envoi d'une archive — le même engagement que la ConsentModal de l'ancien
 * front (propriété des données, usage par le CNRS, création du profil), en composants v3. Décidé le
 * 21/09 : on le garde, dans une modale par-dessus /onboarding/upload-archive ; aussi par-dessus
 * l'écran de dépôt des Réglages (membre déjà inscrit, 04/11).
 * BottomSheet (Radix Dialog) : c'est une interruption posée sur l'écran, pas sa sheet permanente.
 * Fermer (Échap, clic hors de la sheet) vaut refus : rien n'est envoyé.
 */
const CONDITIONS = ['ownership', 'cnrsUsage', 'profileCreation'] as const;

export function ArchiveConsentSheet({
  network,
  open,
  onAccept,
  onDecline,
}: {
  network: ArchiveNetwork | null;
  open: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const t = useTranslations('archiveUpload.consent');

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onDecline();
      }}
      label={t('title')}
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <h2 className="font-display text-heading leading-flat text-title">{t('title')}</h2>
          <p className="font-body text-field leading-copy text-default">{t(`description.${network ?? 'twitter'}`)}</p>
          <ul className="flex list-disc flex-col gap-2 pl-5 font-body text-field leading-copy text-default marker:text-interactive">
            {CONDITIONS.map((condition) => (
              <li key={condition}>{t(`conditions.${condition}`)}</li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col items-center gap-4">
          <PrimaryButton fullWidth onClick={onAccept}>
            {t('accept')}
          </PrimaryButton>
          <TextLink onClick={onDecline}>{t('decline')}</TextLink>
        </div>
      </div>
    </BottomSheet>
  );
}

'use client';

import { ArrowUpRight, Heart } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { SHEET_PRIMARY_CLASSES, SHEET_SECONDARY_CLASSES, SheetActions, SheetHeader } from '@/components/v3/ui/SheetHeader';
import { DONATE_EVENTS, DONATION_PURPOSE, DONATION_URL } from '@/lib/v3/donate';
import { trackUmami } from '@/lib/v3/umami';

/**
 * La sheet entre la page « Soutenir GPS.social » et la Fondation CNRS (13/11) : pour que
 * le don arrive, il doit être fait dans « Je donne pour : Autre → ISCPIF ». Elle dit les deux gestes à faire dans le formulaire de la
 * Fondation (« Autre », puis « ISCPIF » dans « Précisez »), ce qui arrive sans eux, puis ouvre la page
 * de don dans un nouvel onglet et se ferme.
 *
 * Non dessinée : la famille Publier / Signaler / Contacter (`BottomSheet dialog`, `SheetHeader`,
 * `SheetActions`) — par le bas sur mobile, centrée sur desktop. Icône : le cœur de « Soutenir ».
 * Umami : `donate_platform_click` (« Aller sur la Fondation CNRS »), `donate_sheet_cancel`
 * (« Annuler », ✕, Échap ou un clic à côté) ; l'ouverture (`donate_sheet_open`) est émise par la page.
 * `openPlatform` : remplaçable pour la vitrine /dev/components (aucun onglet ouvert).
 */
export function DonateSheet({
  open,
  onOpenChange,
  openPlatform = openDonationPage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openPlatform?: () => void;
}) {
  const t = useTranslations('v3Donate.sheet');
  const tAbout = useTranslations('v3About');
  const strong = (chunks: ReactNode) => <strong className="font-bold text-title">{chunks}</strong>;

  const handleOpenChange = (next: boolean) => {
    if (!next) trackUmami(DONATE_EVENTS.sheetCancel);
    onOpenChange(next);
  };
  const go = () => {
    trackUmami(DONATE_EVENTS.platform);
    openPlatform();
    onOpenChange(false);
  };

  return (
    <BottomSheet open={open} onOpenChange={handleOpenChange} label={t('title')} dialog>
      <div className="flex flex-col gap-6">
        <SheetHeader icon={Heart} title={t('title')} intro={t('intro')} closeLabel={t('close')} onClose={() => handleOpenChange(false)} />
        <ol className="flex list-decimal flex-col gap-2 pl-6 font-body text-body leading-copy text-default marker:font-bold marker:text-interactive">
          <li>{t.rich('step1', { strong })}</li>
          <li>{t.rich('step2', { strong, purpose: DONATION_PURPOSE })}</li>
        </ol>
        <p className="font-body text-caption leading-copy text-subtle">{t('warning')}</p>
        <SheetActions>
          <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={go}>
            <span className="inline-flex items-center gap-2">
              {t('go')}
              <ArrowUpRight aria-hidden="true" focusable="false" size={20} className="shrink-0" />
            </span>
            <span className="sr-only"> {tAbout('newTab')}</span>
          </PrimaryButton>
          <SecondaryButton fullWidth className={SHEET_SECONDARY_CLASSES} onClick={() => handleOpenChange(false)}>
            {t('cancel')}
          </SecondaryButton>
        </SheetActions>
      </div>
    </BottomSheet>
  );
}

/** La page de don de la Fondation CNRS, dans un nouvel onglet (au clic : le navigateur ne la bloque pas). */
function openDonationPage() {
  window.open(DONATION_URL, '_blank', 'noopener,noreferrer');
}

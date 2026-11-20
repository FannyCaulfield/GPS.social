'use client';

import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { SupportContext } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';
import { SupportSheet } from './SupportSheet';
import { SecondaryButton } from './ui/SecondaryButton';
import { TextLink } from './ui/TextLink';

/**
 * « Contacter le support » + la SupportSheet qu'il ouvre, pour un écran qui affiche un code de
 * SUPPORT_ERROR_CODES (voir `offersSupport`). Le code et le réseau (`context`) sont joints au
 * message ; l'email de la session, s'il y en a une, préremplit le champ.
 *
 * - `button` (défaut) : SecondaryButton, sous l'action principale d'une carte ou d'une modale ;
 * - `link` : TextLink, dans une ligne compacte (résultat d'une source, message d'erreur des Réglages).
 * Umami : `support_open` `{code?}` à l'ouverture (02/11) ; l'envoi, `support_request_sent`.
 */
export function SupportAction({
  context,
  variant = 'button',
  backdrop = 'surface',
  fullWidth = true,
}: {
  context: SupportContext;
  variant?: 'button' | 'link';
  backdrop?: 'surface' | 'page';
  fullWidth?: boolean;
}) {
  const t = useTranslations('v3Support');
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const openSheet = () => {
    trackUmami('support_open', context.code ? { code: context.code } : undefined);
    setOpen(true);
  };

  return (
    <>
      {variant === 'link' ? (
        <TextLink onClick={openSheet}>{t('contact')}</TextLink>
      ) : (
        <SecondaryButton fullWidth={fullWidth} backdrop={backdrop} onClick={openSheet}>
          {t('contact')}
        </SecondaryButton>
      )}
      <SupportSheet open={open} onOpenChange={setOpen} context={context} defaultEmail={session?.user?.email} />
    </>
  );
}

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DonateScreen } from '@/components/v3/donate/DonateScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Donate');
  return { title: t('metaTitle') };
}

/**
 * /app/soutenir — « Soutenir GPS.social » (le don ; voir `DonateScreen`, état `docs/etat/ETAT_don.md`).
 * Garde de session : le layout de l'app. Sur desktop, dans le panneau (`isDesktopPanelPath`).
 */
export default function DonatePage() {
  return <DonateScreen />;
}

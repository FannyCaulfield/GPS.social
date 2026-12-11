import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { HowtoScreen } from '@/components/v3/howto/HowtoScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Howto');
  return { title: t('metaTitle') };
}

/**
 * /app/comment-ca-marche — « Comment ça marche » (le tutoriel ; voir `HowtoScreen`).
 * Garde de session : le layout de l'app. Sur desktop, dans le panneau
 * (`isDesktopPanelPath`).
 */
export default function HowtoPage() {
  return <HowtoScreen />;
}

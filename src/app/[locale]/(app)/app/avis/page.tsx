import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SurveyScreen } from '@/components/v3/survey/SurveyScreen';
import { isBetaSurveyEnabled } from '@/lib/v3/betaSurvey';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Survey');
  return { title: t('metaTitle') };
}

/**
 * /app/avis — « Votre avis sur la beta » (voir `SurveyScreen`, état `docs/etat/ETAT_avis_beta.md`). Sur la
 * beta seulement (`NEXT_PUBLIC_BETA_SURVEY=true`) ; ailleurs, la 404 d'une page qui n'existe pas.
 * Garde de session : le layout de l'app. Sur desktop, dans le panneau (`isDesktopPanelPath`).
 */
export default function SurveyPage() {
  if (!isBetaSurveyEnabled()) notFound();
  return <SurveyScreen />;
}

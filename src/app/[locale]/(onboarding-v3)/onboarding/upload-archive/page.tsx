import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { ONBOARDING_NETWORK_PARAM } from '@/lib/onboarding/callback';
import { V3_LANDING_PATH } from '@/lib/v3/routes';
import { ArchiveUploadScreen } from './ArchiveUploadScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('archiveUpload');
  return { title: t('metaTitle') };
}

/**
 * Dépôt d'une archive X ou LinkedIn (V3_UPLOAD_ARCHIVE_PATH). Pas de maquette dédiée : écran
 * composé des primitives v3 sur la structure OnboardingShell.
 * Le réseau est reconnu d'après le fichier (src/lib/v3/archive/prepareArchive.ts), pas d'après
 * l'URL : `?network=` ne sert qu'au lien de retour.
 * Hors de `(entry)` : on y arrive session ouverte. Sans session, l'envoi serait refusé (401).
 */
export default async function UploadArchivePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session?.user) redirect(`/${await getLocale()}${V3_LANDING_PATH}`);

  const from = (await searchParams)[ONBOARDING_NETWORK_PARAM];
  return <ArchiveUploadScreen from={typeof from === 'string' ? from : undefined} />;
}

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { parseArchiveFrom, parseArchiveNetwork } from '@/lib/v3/archiveImport';
import { V3_ARCHIVE_FROM_PARAM, V3_ARCHIVE_NETWORK_PARAM } from '@/lib/v3/routes';
import { ArchiveImportScreen } from './ArchiveImportScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.archivePage');
  return { title: t('metaTitle') };
}

// Réglages › Importer une archive X ou LinkedIn, pour un membre déjà inscrit (04/11 ; non
// dessiné). Garde de session dans le layout de l'app. `?network=` : le réseau proposé ; le réseau
// réel est reconnu d'après le fichier. `?from=relations` : le retour.
export default async function SettingsArchivePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  return <ArchiveImportScreen network={parseArchiveNetwork(params[V3_ARCHIVE_NETWORK_PARAM])} from={parseArchiveFrom(params[V3_ARCHIVE_FROM_PARAM])} />;
}

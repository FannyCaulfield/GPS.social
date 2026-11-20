import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { devPagesEnabled } from '@/lib/v3/devPages';
import { CommunitiesProvider } from '@/components/v3/CommunitiesProvider';
import { DEV_COMMUNITY_CATALOG } from '../devCommunities';
import ComponentsShowcase from './ComponentsShowcase';

export const metadata: Metadata = {
  title: 'Primitives UI v3',
  robots: { index: false, follow: false },
};

// Page de travail : vitrine des primitives v3 (src/components/v3/ui), dans tous
// leurs états, en light et en dark. Même traitement que /dev/tokens.
// Fermée par défaut (V3-15) : ouverte par DEV_PAGES=on, ou par `next dev` (devPagesEnabled).
export const dynamic = 'force-dynamic';

export default function ComponentsPage() {
  if (!devPagesEnabled()) notFound();

  // Hors du layout de l'app : le catalogue des communautés des pages de travail (dix-huit, C6, 079).
  return (
    <CommunitiesProvider catalog={DEV_COMMUNITY_CATALOG}>
      <ComponentsShowcase />
    </CommunitiesProvider>
  );
}

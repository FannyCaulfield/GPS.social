import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { devPagesEnabled } from '@/lib/v3/devPages';
import { CommunitiesProvider } from '@/components/v3/CommunitiesProvider';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import ShapesExplorer from './ShapesExplorer';

export const metadata: Metadata = {
  title: 'Carte v3 — formes des sous-communautés',
  robots: { index: false, follow: false },
};

// Page de travail (21/10) : les sous-communautés du graphe EN SERVICE dessinées autrement qu'en
// bulles (flaques, enveloppes, mosaïque, hexagones, poussière), à comparer avec les bulles
// d'aujourd'hui. La carte de l'app n'en dépend pas. Les vrais noms et teintes : le catalogue de la
// version en cours, comme le layout de /app. Il faut être connecté (la route de l'échantillon l'est).
// Fermée par défaut (V3-15) : ouverte par DEV_PAGES=on, ou par `next dev` (devPagesEnabled).
export const dynamic = 'force-dynamic';

export default async function MapShapesPage() {
  if (!devPagesEnabled()) notFound();
  const catalog = await communityCatalogService.current();

  return (
    <CommunitiesProvider catalog={catalog}>
      <ShapesExplorer version={catalog?.version ?? null} />
    </CommunitiesProvider>
  );
}

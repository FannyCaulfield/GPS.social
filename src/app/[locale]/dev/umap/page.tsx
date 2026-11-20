import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { devPagesEnabled } from '@/lib/v3/devPages';
import { CommunitiesProvider } from '@/components/v3/CommunitiesProvider';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import UmapExplorer from './UmapExplorer';

export const metadata: Metadata = {
  title: 'Carte v3 — sous-communautés sur la carte UMAP',
  robots: { index: false, follow: false },
};

// Page de travail (26/10) : sur la carte UMAP en service, où les sous-communautés se mêlent et
// s'étirent, d'autres dessins des sous-communautés que la bulle (grappes, contours, cœurs purs,
// peinture mêlée, épines), avec des nuances par sous-communauté. Même route et même canevas que
// /dev/carte-formes ; la carte de l'app n'en dépend pas. Il faut être connecté.
// Fermée par défaut (V3-15) : ouverte par DEV_PAGES=on, ou par `next dev` (devPagesEnabled).
export const dynamic = 'force-dynamic';

export default async function UmapShapesPage() {
  if (!devPagesEnabled()) notFound();
  const catalog = await communityCatalogService.current();

  return (
    <CommunitiesProvider catalog={catalog}>
      <UmapExplorer version={catalog?.version ?? null} />
    </CommunitiesProvider>
  );
}

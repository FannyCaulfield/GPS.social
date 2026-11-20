import type { ReactNode } from 'react';
import { PageTimeTracker } from '@/components/v3/PageTimeTracker';

/** Communautés : le temps passé sur l'onglet (`community_page_time`, 30/10). Aucun élément ajouté au rendu. */
export default function CommunityLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <PageTimeTracker event="community_page_time" />
    </>
  );
}

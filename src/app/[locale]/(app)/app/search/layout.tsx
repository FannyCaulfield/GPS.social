import type { ReactNode } from 'react';
import { PageTimeTracker } from '@/components/v3/PageTimeTracker';

/** Recherche : le temps passé sur l'écran (`search_page_time`, 30/10). Aucun élément ajouté au rendu. */
export default function SearchLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <PageTimeTracker event="search_page_time" />
    </>
  );
}

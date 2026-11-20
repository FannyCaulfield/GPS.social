import type { ReactNode } from 'react';
import { PageTimeTracker } from '@/components/v3/PageTimeTracker';

/** Relations : le temps passé sur l'écran (`relations_page_time`, 30/10). Aucun élément ajouté au rendu. */
export default function RelationsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <PageTimeTracker event="relations_page_time" />
    </>
  );
}

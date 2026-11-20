import type { ReactNode } from 'react';
import { PageTimeTracker } from '@/components/v3/PageTimeTracker';

/** Feeds : le temps passé sur l'écran (`feed_page_time`, 30/10). Aucun élément ajouté au rendu. */
export default function FeedLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <PageTimeTracker event="feed_page_time" />
    </>
  );
}

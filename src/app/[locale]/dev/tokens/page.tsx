import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { devPagesEnabled } from '@/lib/v3/devPages';
import TokensShowcase from './TokensShowcase';

export const metadata: Metadata = {
  title: 'Design tokens',
  robots: { index: false, follow: false },
};

// Page de travail : vitrine des design tokens (src/app/tokens.css).
// Fermée par défaut (V3-15) : ouverte par DEV_PAGES=on, ou par `next dev` (devPagesEnabled).
export const dynamic = 'force-dynamic';

export default function TokensPage() {
  if (!devPagesEnabled()) notFound();

  return <TokensShowcase />;
}

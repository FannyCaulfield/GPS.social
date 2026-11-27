import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PostScreen } from '@/components/v3/feed/PostScreen';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Feed.postPage');
  return { title: t('metaTitle') };
}

/**
 * /app/post/<id> — la fiche d'un post (27/11 ; voir `PostScreen`, règles `src/lib/v3/postView.ts`,
 * état `docs/etat/ETAT_feeds_app.md`). Garde de session : le layout de l'app. Sur desktop, dans le
 * panneau (`isDesktopPanelPath`).
 */
export default async function PostPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PostScreen id={id} />;
}

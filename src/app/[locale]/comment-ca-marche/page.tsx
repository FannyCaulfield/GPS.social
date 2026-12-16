import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { PublicPageFrame, PublicPageRoot } from '@/components/v3/about/PublicPage';
import { HowtoScreen } from '@/components/v3/howto/HowtoScreen';
import { PUBLIC_HOWTO_PATH, backToAppPath } from '@/lib/v3/routes';
import { publicAlternates } from '@/lib/v3/seo';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Howto');
  return {
    title: t('metaTitle'),
    alternates: publicAlternates(PUBLIC_HOWTO_PATH, await getLocale()),
  };
}

/**
 * `/comment-ca-marche` (`PUBLIC_HOWTO_PATH`) — « Comment ça marche » sans compte (la page est
 * publique ), au dessin des pages publiques (`PublicPage`, modèle `/soutenir`) :
 * les six sections, sans les liens « → » ni « Revoir les astuces » (`HowtoScreen variant="public"`). Ouverte
 * depuis la Landing et `/discover` ; un membre connecté a `/app/comment-ca-marche`. « Revenir à l'appli » :
 * l'app avec une session, la Landing sinon.
 */
export default async function PublicHowtoPage() {
  const session = await getSession();
  const t = await getTranslations('v3Howto');

  return (
    <PublicPageRoot>
      <PublicPageFrame backPath={backToAppPath(Boolean(session?.user))} title={t('title')}>
        <HowtoScreen variant="public" />
      </PublicPageFrame>
    </PublicPageRoot>
  );
}

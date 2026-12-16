import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { PublicPageFrame, PublicPageRoot } from '@/components/v3/about/PublicPage';
import { DonateScreen } from '@/components/v3/donate/DonateScreen';
import { PUBLIC_DONATE_PATH, backToAppPath } from '@/lib/v3/routes';
import { publicAlternates } from '@/lib/v3/seo';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Donate');
  return {
    title: t('metaTitle'),
    alternates: publicAlternates(PUBLIC_DONATE_PATH, await getLocale()),
  };
}

/**
 * `/soutenir` (`PUBLIC_DONATE_PATH`) — « Soutenir GPS.social » sans compte (Fanny, 26/11 ;
 * `docs/etat/ETAT_don.md`), au dessin de la politique de confidentialité (`PublicPage`). Le contenu de
 * `/app/soutenir` (`DonateScreen variant="public"`), la même sheet de la Fondation CNRS ; « écrivez-nous »
 * du badge ouvre la SupportSheet, qui part aussi sans session. Ouverte depuis la Landing et `/discover` ;
 * un membre connecté garde `/app/soutenir`. « Revenir à l'appli » : l'app avec une session, la Landing sinon.
 */
export default async function PublicDonatePage() {
  const session = await getSession();
  const t = await getTranslations('v3Donate');

  return (
    <PublicPageRoot>
      <PublicPageFrame backPath={backToAppPath(Boolean(session?.user))} title={t('title')}>
        <DonateScreen variant="public" />
      </PublicPageFrame>
    </PublicPageRoot>
  );
}

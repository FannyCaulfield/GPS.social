import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { LegalSections } from '@/components/v3/about/LegalSections';
import { PublicPageFrame, PublicPageRoot } from '@/components/v3/about/PublicPage';
import { PUBLIC_LEGAL_PATH, backToAppPath } from '@/lib/v3/routes';
import { publicAlternates } from '@/lib/v3/seo';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.legalPage');
  return {
    title: t('metaTitle'),
    alternates: publicAlternates(PUBLIC_LEGAL_PATH, await getLocale()),
  };
}

/**
 * `/mentions-legales` (`PUBLIC_LEGAL_PATH`) — les Mentions légales sans compte (Fanny, 26/11 ;
 * `docs/etat/ETAT_a_propos.md`), au dessin de la politique de confidentialité (`PublicPage`). Le même
 * texte que Réglages › Mentions légales (`LegalSections`). Ouverte depuis la Landing et `/discover` ;
 * « Revenir à l'appli » : l'app avec une session, la Landing sinon.
 */
export default async function PublicLegalPage() {
  const session = await getSession();
  const t = await getTranslations('v3Settings.legalPage');

  return (
    <PublicPageRoot>
      <PublicPageFrame backPath={backToAppPath(Boolean(session?.user))} title={t('title')}>
        <LegalSections size="field" />
      </PublicPageFrame>
    </PublicPageRoot>
  );
}

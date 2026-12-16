import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { PublicPageRoot } from '@/components/v3/about/PublicPage';
import { PRIVACY_POLICY_PATH, backToAppPath } from '@/lib/v3/routes';
import { publicAlternates } from '@/lib/v3/seo';
import { PrivacyPolicyContent } from './PrivacyPolicyContent';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('privacy_policy');
  return {
    title: t('title'),
    alternates: publicAlternates(PRIVACY_POLICY_PATH, await getLocale()),
  };
}

/**
 * La politique de confidentialité, au dessin du v3 (13/11 ; non dessinée : le cadre des pages publiques,
 * `PublicPage`). Page publique, connecté ou non : sa propre racine de thème.
 * Le texte : `privacy_policy.content` (balises h2 / p / ul / li / link) ; sa version v3
 * attend les textes du consentement (`docs/etat/ETAT_a_propos.md`). Ouverte dans un nouvel onglet
 * par « À propos » : on en sort par le logo ou « Revenir à l'appli » — l'app avec une session, la
 * landing sinon (13/11).
 */
export default async function PrivacyPolicyPage() {
  const session = await getSession();
  const backPath = backToAppPath(Boolean(session?.user));

  return (
    <PublicPageRoot>
      <PrivacyPolicyContent backPath={backPath} />
    </PublicPageRoot>
  );
}

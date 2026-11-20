import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { auth } from '@/app/auth';
import { GalaxyBackground } from '@/components/v3/GalaxyBackground';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { backToAppPath } from '@/lib/v3/routes';
import { PrivacyPolicyContent } from './PrivacyPolicyContent';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('privacy_policy');
  return { title: t('title') };
}

/**
 * La politique de confidentialité, au dessin du v3 (13/11 ; non dessinée : le fond galaxie de
 * l'onboarding, le logo en haut, le texte dans le verre du panneau de l'accueil, titres et corps
 * aux tokens de Mentions légales). Page publique, connecté ou non : sa propre racine de thème.
 * Le texte est inchangé (`privacy_policy.content`, balises h2 / p / ul / li / link) ; sa version v3
 * attend les textes du consentement (`docs/etat/ETAT_a_propos.md`). Ouverte dans un nouvel onglet
 * par « À propos » : on en sort par le logo ou « Revenir à l'appli » — l'app avec une session, la
 * landing sinon (13/11).
 */
export default async function PrivacyPolicyPage() {
  const session = await auth();
  const backPath = backToAppPath(Boolean(session?.user));

  return (
    <ThemeRoot className="relative isolate min-h-lvh bg-page text-on-bg">
      {/* Le fond reste en place pendant la lecture : la page est longue. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10">
        <GalaxyBackground />
      </div>

      <PrivacyPolicyContent backPath={backPath} />
    </ThemeRoot>
  );
}

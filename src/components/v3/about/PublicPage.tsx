import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { GalaxyBackground } from '@/components/v3/GalaxyBackground';
import { Logo } from '@/components/v3/Logo';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { primaryButtonClasses } from '@/components/v3/ui/primaryButtonClasses';
import { Link } from '@/i18n/navigation';

/**
 * Les pages publiques au dessin du v3 (`docs/etat/ETAT_a_propos.md`) : la politique de confidentialité
 * (13/11), « Soutenir » et les Mentions légales sans compte (26/11). Non dessinées : le fond galaxie de
 * l'onboarding, fixe pendant la lecture, le logo en haut, le texte dans le verre du panneau de l'accueil
 * (`--color-panel-solid`), colonne de 760 px au plus, « Revenir à l'appli » en bas.
 *
 * Hors des layouts du v3, connecté ou non : `PublicPageRoot` pose sa propre racine de thème (le thème de
 * l'appareil). `backPath` : le logo et « Revenir à l'appli » mènent à l'app avec une session, à la
 * Landing sinon (`backToAppPath`, lu par la page). Sans `async` (`useTranslations`) : la page les rend
 * côté serveur, l'aperçu de `/admin/textes` côté navigateur.
 */
export function PublicPageRoot({ children }: { children: ReactNode }) {
  return (
    <ThemeRoot className="relative isolate min-h-lvh bg-page text-on-bg">
      {/* Le fond reste en place pendant la lecture : la page peut être longue. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10">
        <GalaxyBackground />
      </div>
      {children}
    </ThemeRoot>
  );
}

export function PublicPageFrame({
  backPath,
  title,
  subtitle,
  children,
}: {
  backPath: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const tLanding = useTranslations('landing');
  const tNotFound = useTranslations('notFound');

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col px-4 pb-12 desktop:px-6">
      <header className="flex justify-center py-6">
        <Link
          href={backPath}
          className="rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        >
          <Logo label={tLanding('logoLabel')} className="w-[150px]" />
        </Link>
      </header>

      <article className="flex flex-col gap-4 rounded-panel border border-panel bg-(--color-panel-solid) px-6 py-8 backdrop-blur-md desktop:px-12 desktop:py-12">
        <div className="flex flex-col gap-2 pb-2">
          <h1 className="font-display text-app-title leading-[normal] text-on-bg desktop:text-desktop-title">{title}</h1>
          {subtitle ? <p className="font-body text-caption leading-copy text-on-bg-muted">{subtitle}</p> : null}
        </div>
        {children}
      </article>

      <div className="flex justify-center pt-8">
        <Link href={backPath} className={`${primaryButtonClasses()} hover:opacity-90 active:opacity-80`}>
          {tNotFound('backToApp')}
        </Link>
      </div>
    </div>
  );
}

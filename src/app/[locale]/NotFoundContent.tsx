import { useTranslations } from 'next-intl';
import { Logo } from '@/components/v3/Logo';
import { primaryButtonClasses } from '@/components/v3/ui/primaryButtonClasses';
import { Link } from '@/i18n/navigation';

/**
 * Le contenu de la page 404 : logo, carte, retour. Sans `async` (`useTranslations`) : `not-found.tsx` le
 * rend côté serveur, l'aperçu de `/admin/textes` côté navigateur. `backPath` : lu par la page (session).
 */
export function NotFoundContent({ backPath }: { backPath: string }) {
  const t = useTranslations('notFound');
  const tLanding = useTranslations('landing');
  return (
  <div className="flex min-h-svh flex-col items-center justify-center gap-8 px-4 py-10">
    <Logo label={tLanding('logoLabel')} className="w-[180px]" />
    <section
      aria-labelledby="not-found-title"
      className="flex w-full max-w-[412px] flex-col items-center gap-6 rounded-sheet bg-surface p-8 text-center shadow-modal"
    >
      <div className="flex flex-col gap-2">
        <h1 id="not-found-title" className="font-display text-heading leading-flat text-title">
          {t('title')}
        </h1>
        <p className="font-body text-field leading-copy text-subtle">{t('message')}</p>
        <p className="sr-only">{t('subtitle')}</p>
      </div>
      <Link href={backPath} className={`${primaryButtonClasses(true)} hover:opacity-90 active:opacity-80`}>
        {t('backToApp')}
      </Link>
    </section>
  </div>
  );
}

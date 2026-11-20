import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Logo } from '@/components/v3/Logo';
import { primaryButtonClasses } from '@/components/v3/ui/primaryButtonClasses';
import { Link } from '@/i18n/navigation';

const LINK_CLASSES =
  'font-medium break-words text-interactive underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';
const PARAGRAPH_CLASSES = 'font-body text-field leading-copy text-on-bg-muted';

/**
 * Le contenu de la politique de confidentialité (`/privacy_policy`) : logo, texte, retour. Sans `async`
 * (`useTranslations`) : la page le rend côté serveur, l'aperçu de `/admin/textes` côté navigateur.
 * `backPath` : le retour vers l'app ou la Landing, selon la session (lue par la page).
 */
export function PrivacyPolicyContent({ backPath }: { backPath: string }) {
  const t = useTranslations('privacy_policy');
  const tLanding = useTranslations('landing');
  const tNotFound = useTranslations('notFound');
  const newTab = useTranslations('v3About')('newTab');

  const content = t.rich('content', {
    h2: (chunks: ReactNode) => <h2 className="mt-4 font-display text-body leading-[normal] text-on-bg">{chunks}</h2>,
    p: (chunks: ReactNode) => <p className={PARAGRAPH_CLASSES}>{chunks}</p>,
    ul: (chunks: ReactNode) => <ul className={`flex list-disc flex-col gap-2 pl-5 marker:text-brand ${PARAGRAPH_CLASSES}`}>{chunks}</ul>,
    li: (chunks: ReactNode) => <li>{chunks}</li>,
    link: (chunks: ReactNode) => (
      <a href={String(chunks)} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
        {chunks}
        <span className="sr-only"> {newTab}</span>
      </a>
    ),
  });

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
        <h1 className="font-display text-app-title leading-[normal] text-on-bg desktop:text-desktop-title">{t('title')}</h1>
        <p className="font-body text-caption leading-copy text-on-bg-muted">{t('subtitle')}</p>
      </div>
      {content}
    </article>

    <div className="flex justify-center pt-8">
      <Link href={backPath} className={`${primaryButtonClasses()} hover:opacity-90 active:opacity-80`}>
        {tNotFound('backToApp')}
      </Link>
    </div>
  </div>
  );
}

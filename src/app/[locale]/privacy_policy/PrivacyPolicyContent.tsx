import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { PublicPageFrame } from '@/components/v3/about/PublicPage';

const LINK_CLASSES =
  'font-medium break-words text-interactive underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';
const PARAGRAPH_CLASSES = 'font-body text-field leading-copy text-on-bg-muted';

/**
 * Le contenu de la politique de confidentialité (`/privacy_policy`) : logo, texte, retour, dans le cadre
 * des pages publiques (`PublicPageFrame`). Sans `async` (`useTranslations`) : la page le rend côté
 * serveur, l'aperçu de `/admin/textes` côté navigateur.
 * `backPath` : le retour vers l'app ou la Landing, selon la session (lue par la page).
 */
export function PrivacyPolicyContent({ backPath }: { backPath: string }) {
  const t = useTranslations('privacy_policy');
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
    <PublicPageFrame backPath={backPath} title={t('title')} subtitle={t('subtitle')}>
      {content}
    </PublicPageFrame>
  );
}

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LegalContactLink } from '@/components/v3/settings/LegalContactLink';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { Link } from '@/i18n/navigation';
import { SOURCE_CODE_URL } from '@/lib/v3/about';
import { PRIVACY_POLICY_PATH } from '@/lib/v3/routes';

const MAXMIND_URL = 'https://www.maxmind.com';
/** La page GitHub de la développeuse, sur son nom dans « Équipe ». */
const DEVELOPER_URL = 'https://github.com/FannyCaulfield';
/**
 * Le designer des maquettes, dans « Équipe » (10/11). À null, la ligne « Design » ne s'affiche
 * pas ; `url` facultatif (son nom en lien, nouvel onglet, en bleu comme les autres liens ; seul le nom
 * de la développeuse est en rose — 10/11).
 */
const DESIGNER: { name: string; url?: string } | null = { name: 'David Cadusseau', url: 'http://www.kaduma.net/' };
const LINK_CLASSES = 'font-medium text-interactive underline underline-offset-2';
/** Le nom de la développeuse : en rose (la couleur de la marque), cliquable. */
const NAME_LINK_CLASSES = 'font-medium text-brand underline underline-offset-2 hover:opacity-80';

/**
 * Réglages › Mentions légales (10/11 : une page courte écrite par la session) — ouverte
 * par « À propos » (la carte de la barre desktop, la section des Réglages). Ce qu'on sait : l'éditeur
 * (CNRS, projet OpenPortability de l'ISC-PIF), le directeur de la publication, l'hébergeur (l'ISC-PIF, comme le disait l'ancien pied de
 * page), le contact, la politique de confidentialité, le code source, l'attribution GeoLite2
 * (MaxMind) exigée par sa licence, qui a réalisé le service. Le reste attend le juridique :
 * `docs/etat/ETAT_a_propos.md`. Garde de session : le layout des Réglages.
 *
 * Un composant sans `async` (`useTranslations`) : rendu par la page côté serveur, et dans l'aperçu de
 * `/admin/textes` côté navigateur.
 */
export function LegalScreen() {
  const t = useTranslations('v3Settings.legalPage');
  const newTab = useTranslations('v3About')('newTab');
  const external = (href: string, className = LINK_CLASSES) => (chunks: ReactNode) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {chunks}
      <span className="sr-only"> {newTab}</span>
    </a>
  );
  const sections: Array<{ key: string; title: string; body: ReactNode[] }> = [
    { key: 'publisher', title: t('publisherTitle'), body: [t('publisher'), t('publisherAddress')] },
    { key: 'director', title: t('directorTitle'), body: [t('director')] },
    { key: 'host', title: t('hostTitle'), body: [t('host')] },
    {
      key: 'team',
      title: t('teamTitle'),
      body: [
        t.rich('team', { link: external(DEVELOPER_URL, NAME_LINK_CLASSES) }),
        ...(DESIGNER
          ? [DESIGNER.url ? t.rich('designWithLink', { name: DESIGNER.name, link: external(DESIGNER.url) }) : t('design', { name: DESIGNER.name })]
          : []),
      ],
    },
    {
      key: 'contact',
      title: t('contactTitle'),
      // « ici » ouvre la SupportSheet (10/11).
      body: [t.rich('contact', { link: (chunks) => <LegalContactLink className={LINK_CLASSES}>{chunks}</LegalContactLink> })],
    },
    {
      key: 'data',
      title: t('dataTitle'),
      body: [
        t.rich('data', {
          link: (chunks) => (
            <Link href={PRIVACY_POLICY_PATH} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
              {chunks}
              <span className="sr-only"> {newTab}</span>
            </Link>
          ),
        }),
      ],
    },
    { key: 'source', title: t('sourceTitle'), body: [t.rich('source', { link: external(SOURCE_CODE_URL) })] },
    { key: 'credits', title: t('creditsTitle'), body: [t.rich('credits', { link: external(MAXMIND_URL) })] },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <SettingsSubHeader title={t('title')} />
      <div className="flex flex-col gap-6 px-6 pb-8">
        {sections.map((section) => (
          <section key={section.key} className="flex flex-col gap-2">
            <h2 className="font-display text-body leading-[normal] text-on-bg">{section.title}</h2>
            {section.body.map((paragraph, index) => (
              <p key={index} className="font-body text-caption leading-copy text-on-bg-muted">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

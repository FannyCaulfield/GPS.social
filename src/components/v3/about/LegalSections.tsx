import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LegalContactLink } from '@/components/v3/settings/LegalContactLink';
import { Link } from '@/i18n/navigation';
import { SOURCE_CODE_URL } from '@/lib/v3/about';
import { PRIVACY_POLICY_PATH } from '@/lib/v3/routes';

const MAXMIND_URL = 'https://www.maxmind.com';
/** La page GitHub de la développeuse, sur son nom dans « Développement ». */
const DEVELOPER_URL = 'https://github.com/FannyCaulfield';
/**
 * Le designer des maquettes, dans « Développement » (10/11). À null, sa ligne ne s'affiche
 * pas ; `url` facultatif (son nom en lien, nouvel onglet, en bleu comme les autres liens ; seul le nom
 * de la développeuse est en rose — 10/11).
 */
const DESIGNER: { name: string; url?: string } | null = { name: 'David Cadusseau', url: 'http://www.kaduma.net/' };
/** Le consultant en sécurité, dans « Développement » (Fanny, 26/11) : son nom en bleu, en lien, nouvel onglet. */
const SECURITY_CONSULTANT = { name: 'Gregory Fabre', url: 'https://granite.host/' };
const LINK_CLASSES = 'font-medium text-interactive underline underline-offset-2';
/** Le nom de la développeuse : en rose (la couleur de la marque), cliquable. */
const NAME_LINK_CLASSES = 'font-medium text-brand underline underline-offset-2 hover:opacity-80';

/**
 * Le texte des Mentions légales, un seul contenu rendu par deux pages (`docs/etat/ETAT_a_propos.md`) :
 * Réglages › Mentions légales (`LegalScreen`, connecté) et la page publique (`PUBLIC_LEGAL_PATH`,
 * sans compte, 26/11) — et par l'aperçu de `/admin/textes`.
 *
 * Le texte de Fanny (26/11), tel quel : la phrase d'ouverture, « Hébergement (serveur) » (les serveurs
 * d'Orsay), « Équipe », « Développement ». Puis les rubriques gardées de la page du 10/11 (l'éditeur et
 * le directeur de la publication retirés, Fanny 26/11) : « Nous écrire » (« ici » ouvre la SupportSheet, sans compte aussi),
 * les données personnelles (la politique de confidentialité), le code source, l'attribution GeoLite2
 * (MaxMind) exigée par sa licence. Le reste attend le juridique.
 *
 * `size` : `caption` dans les Réglages (le corps des sous-pages), `field` sur la page publique (le
 * corps de la politique de confidentialité : texte long). Sans `async` (`useTranslations`).
 */
export function LegalSections({ size = 'caption' }: { size?: 'caption' | 'field' }) {
  const t = useTranslations('v3Settings.legalPage');
  const newTab = useTranslations('v3About')('newTab');
  const external = (href: string, className = LINK_CLASSES) => (chunks: ReactNode) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {chunks}
      <span className="sr-only"> {newTab}</span>
    </a>
  );
  const sections: Array<{ key: string; title: string | null; body: ReactNode[] }> = [
    { key: 'intro', title: null, body: [t('intro')] },
    { key: 'host', title: t('hostTitle'), body: [t('host')] },
    { key: 'team', title: t('teamTitle'), body: [t('team')] },
    {
      key: 'development',
      title: t('devTitle'),
      body: [
        t.rich('lead', { link: external(DEVELOPER_URL, NAME_LINK_CLASSES) }),
        ...(DESIGNER
          ? [DESIGNER.url ? t.rich('designWithLink', { name: DESIGNER.name, link: external(DESIGNER.url) }) : t('design', { name: DESIGNER.name })]
          : []),
        t.rich('security', { name: SECURITY_CONSULTANT.name, link: external(SECURITY_CONSULTANT.url) }),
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
  const textSize = size === 'field' ? 'text-field' : 'text-caption';

  return (
    <div className="flex flex-col gap-6">
      {sections.map((section) => (
        <section key={section.key} className="flex flex-col gap-2">
          {section.title ? <h2 className="font-display text-body leading-[normal] text-on-bg">{section.title}</h2> : null}
          {section.body.map((text, index) => (
            // La phrase d'ouverture, sans intertitre : le ton du texte, pas celui d'un corps de rubrique.
            <p key={index} className={`font-body ${textSize} leading-copy ${section.title ? 'text-on-bg-muted' : 'text-on-bg'}`}>
              {text}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}

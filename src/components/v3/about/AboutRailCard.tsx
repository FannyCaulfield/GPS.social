'use client';

import clsx from 'clsx';
import { ArrowUpRight, CaretRight, EnvelopeSimple, GitlabLogo, Lightbulb, Scales, ShieldCheck, Tag, X, type Icon } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { forwardRef, type ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { ABOUT_EVENTS, ABOUT_LINKS, ABOUT_TARGETS, type AboutLink } from '@/lib/v3/about';
import { V3_APP_HOWTO_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';
import { AboutHosting } from './AboutHosting';

export const ABOUT_ICONS: Record<AboutLink, Icon> = { privacy: ShieldCheck, legal: Scales, source: GitlabLogo, changelog: Tag, contact: EnvelopeSimple };

const ROW_CLASSES = clsx(
  'flex w-full items-center gap-3 rounded-field px-2 py-2.5 text-left',
  'transition-colors duration-150 motion-reduce:transition-none hover:bg-interactive/8',
  'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
);

/**
 * La carte « À propos » de la barre latérale desktop (10/11 ; esquisse F1 `173:8909`, carte
 * `173:9623` ; non dessinée) : en verre, comme la modale de Relations — le titre, le
 * texte d'hébergement, « Comment ça marche » (le tutoriel, 10/12), les cinq liens (`ABOUT_LINKS`), puis le logo du CNRS, l'année et la version.
 * Composant d'affichage : `DesktopRailAbout` la pose contre la barre, l'ouvre et la ferme.
 *
 * `onNavigate` : un lien suivi (la carte se ferme) ; `onContact` : « Contacter l'équipe » (la
 * SupportSheet) ; `onClose` : le ✕. En verre, avec l'en-tête de la modale de Relations (titre en
 * Fragment Mono 14, ✕ à droite), dans le thème de l'app (dark compris). Umami : `rail_about_<lien>_click`.
 */
export const AboutRailCard = forwardRef<
  HTMLDivElement,
  { id?: string; titleId: string; onNavigate: () => void; onContact: () => void; onClose: () => void; className?: string }
>(function AboutRailCard({ id, titleId, onNavigate, onContact, onClose, className }, ref) {
  const t = useTranslations('v3About');
  const tHowto = useTranslations('v3Howto');

  const row = (link: AboutLink, trailing: Icon): ReactNode => {
    const LinkIcon = ABOUT_ICONS[link];
    const Trailing = trailing;
    return (
      <>
        <LinkIcon aria-hidden="true" focusable="false" size={20} className="shrink-0 text-on-bg-muted" />
        <span className="min-w-0 flex-1 font-body text-label leading-[normal] font-medium text-on-bg">{t(`links.${link}`)}</span>
        <Trailing aria-hidden="true" focusable="false" size={16} className="shrink-0 text-on-bg-muted" />
      </>
    );
  };

  return (
    <div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      className={clsx(
        // Le verre presque plein du panneau (--color-panel-solid) : du texte lu par-dessus la carte, lisible sur un fond clair comme sombre.
        'flex w-[320px] flex-col gap-3 rounded-panel border border-panel bg-(--color-panel-solid) px-4 pt-3.5 pb-3.5 text-on-bg shadow-panel backdrop-blur-panel',
        className,
      )}
    >
      {/* L'en-tête de la modale de Relations (RelationsMapModal) : le titre, le ✕ à droite. */}
      <header className="flex items-start gap-2">
        <h2 id={titleId} className="min-w-0 flex-1 pt-1 font-display text-label leading-flat text-on-bg">
          {t('title')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('close')}
          className="-mt-2 -mr-2 inline-flex min-h-11 min-w-11 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <X aria-hidden="true" focusable="false" size={16} weight="bold" />
        </button>
      </header>
      <p className="font-body text-caption leading-copy text-on-bg-muted">{t('hosting')}</p>
      <ul className="flex flex-col gap-0.5">
        {/* Le tutoriel (10/12) : « Comment ça marche », en tête des liens. Umami : `rail_about_howto_click`. */}
        <li>
          <Link
            href={V3_APP_HOWTO_PATH}
            className={ROW_CLASSES}
            onClick={() => {
              trackUmami('rail_about_howto_click');
              onNavigate();
            }}
          >
            <Lightbulb aria-hidden="true" focusable="false" size={20} className="shrink-0 text-on-bg-muted" />
            <span className="min-w-0 flex-1 font-body text-label leading-[normal] font-medium text-on-bg">{tHowto('rail')}</span>
            <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0 text-on-bg-muted" />
          </Link>
        </li>
        {ABOUT_LINKS.map((link) => {
          const target = ABOUT_TARGETS[link];
          const track = () => trackUmami(ABOUT_EVENTS.rail[link]);
          return (
            <li key={link}>
              {target.kind === 'contact' ? (
                <button
                  type="button"
                  className={ROW_CLASSES}
                  onClick={() => {
                    track();
                    onContact();
                  }}
                >
                  {row(link, CaretRight)}
                </button>
              ) : target.kind === 'page' ? (
                <Link
                  href={target.href}
                  className={ROW_CLASSES}
                  onClick={() => {
                    track();
                    onNavigate();
                  }}
                >
                  {row(link, CaretRight)}
                </Link>
              ) : target.href.startsWith('/') ? (
                // Une page de l'app (la politique de confidentialité) : le Link localisé, dans un nouvel onglet.
                <Link href={target.href} target="_blank" rel="noopener noreferrer" className={ROW_CLASSES} onClick={track}>
                  {row(link, ArrowUpRight)}
                  <span className="sr-only">{t('newTab')}</span>
                </Link>
              ) : (
                <a href={target.href} target="_blank" rel="noopener noreferrer" className={ROW_CLASSES} onClick={track}>
                  {row(link, ArrowUpRight)}
                  <span className="sr-only">{t('newTab')}</span>
                </a>
              )}
            </li>
          );
        })}
      </ul>
      <div aria-hidden="true" className="border-t border-nav" />
      <AboutHosting variant="row" />
    </div>
  );
});

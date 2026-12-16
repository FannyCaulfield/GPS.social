'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { PUBLIC_LINK_EVENTS, PUBLIC_LINK_TARGETS, PUBLIC_LINKS } from '@/lib/v3/about';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Les liens vers les pages sans compte (26/11) : « Soutenir »,
 * « Confidentialité », « Mentions légales », côte à côte, séparés par un point médian. Hors maquette : le
 * lien discret de la Landing du 20/11 (texte `caption`, souligné), qu'ils remplacent. Au-dessus, seul sur sa
 * ligne (le tutoriel, 10/12, choix de la session : à quatre, la ligne se coupait à 360 px avec un point en
 * tête) : « Comment ça marche ».
 *
 * Sans préchargement (15/12/2026) : chaque vue de la Landing faisait rendre ces pages par le serveur,
 * presque jamais ouvertes ensuite. Les onglets de l'app gardent le leur.
 *
 * `from` : la page d'origine, pour Umami (`landing_<lien>_click`, `discover_<lien>_click`). `newTab` :
 * sur `/discover`, la carte reste où elle est (comme les liens de la carte « À propos »). La couleur du
 * texte vient du parent (`className`).
 */
export function PublicLinks({ from, newTab = false, className }: { from: 'landing' | 'discover'; newTab?: boolean; className?: string }) {
  const t = useTranslations('landing.links');
  const newTabLabel = useTranslations('v3About')('newTab');
  return (
    <nav aria-label={t('label')} className={clsx('font-body text-caption leading-copy', className)}>
      <ul className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
        {PUBLIC_LINKS.map((link, index) => (
          <li key={link} className={clsx('flex items-center gap-x-2', link === 'howto' && 'basis-full justify-center')}>
            {index > 0 && PUBLIC_LINKS[index - 1] !== 'howto' ? (
              <span aria-hidden="true" className="select-none">
                ·
              </span>
            ) : null}
            <Link
              href={PUBLIC_LINK_TARGETS[link]}
              prefetch={false}
              {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              onClick={() => trackUmami(PUBLIC_LINK_EVENTS[from][link])}
              className="rounded-tile underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
            >
              {t(link)}
              {newTab ? <span className="sr-only"> {newTabLabel}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

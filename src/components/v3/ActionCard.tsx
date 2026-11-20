import clsx from 'clsx';
import type { ElementType, MouseEvent, ReactNode } from 'react';

/**
 * ActionCard — carte d'action à icône, titre et description.
 * Figma kJkLML7HU3it5iJ2aT2yQP : « Importer mon archive X » (1:7139) et « AddButton » (1:7146)
 * dans 1:7107 (light) ; mêmes cartes dans 1:3574 (dark).
 *
 * Dessiné dans Figma : l'état au repos (fond --color-surface-raised, bordure 2px
 * --color-interactive, rayon --radius-card, marge 20px ; tuile d'icône 32px en
 * --color-surface-sunken ; titre Fragment Mono 16 --color-text-title, description General Sans
 * Medium 13 à 60 %, rendue en --color-text-subtle comme ailleurs).
 * La maquette dark n'a pas de tuile derrière l'icône : la maquette light est suivie, le token
 * --color-surface-sunken existant justement pour les deux thèmes.
 * Conçus ici, non dessinés : hover, pressed, focus-visible — ceux de NetworkCard (voile
 * --color-interactive à 8 % puis 12 %).
 *
 * Trois rendus, comme TextLink : `href` → <a> ; `as` → ce composant (le `Link` localisé de
 * '@/i18n/navigation') ; ni l'un ni l'autre → <button type="button">.
 */
export type ActionCardProps = {
  /** Icône 24px, décorative. */
  icon: ReactNode;
  title: string;
  description?: string;
  as?: ElementType;
  href?: string;
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  className?: string;
};

export function ActionCard({ icon, title, description, as, href, onClick, className }: ActionCardProps) {
  const Component: ElementType = as ?? (href ? 'a' : 'button');

  return (
    <Component
      {...(Component === 'button' ? { type: 'button' } : { href })}
      onClick={onClick}
      className={clsx(
        'flex w-full items-start gap-4 rounded-card border-2 border-interactive bg-surface-raised p-5 text-left',
        'cursor-pointer transition-colors duration-150 hover:bg-interactive/8 active:bg-interactive/12 motion-reduce:transition-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center rounded-tile bg-surface-sunken text-title [&_svg]:size-6"
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 leading-[normal]">
        <span className="font-display text-body text-title">{title}</span>
        {description ? <span className="font-body text-caption font-medium text-subtle">{description}</span> : null}
      </span>
    </Component>
  );
}

import clsx from 'clsx';
import type { ReactNode } from 'react';

/**
 * Lien externe des sous-pages des Réglages, dont l'URL peut manquer (settingsLinks.ts). Ouvre dans
 * un nouvel onglet. Sans URL (30/10) : même rendu, cliquable, un bouton qui ne mène nulle
 * part — `onClick` (mesure Umami) dit l'intérêt pour l'information avant que la page existe.
 */
export function SettingsExternalLink({
  href,
  className,
  onClick,
  children,
}: {
  href: string | null;
  className?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const classes = clsx('focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive', className);
  if (!href) {
    return (
      <button type="button" onClick={onClick} className={classes}>
        {children}
      </button>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={onClick} className={classes}>
      {children}
    </a>
  );
}

/**
 * Bandeau « ⓘ Pourquoi c'est important ? » en bas des sous-pages — Figma 36:9602 / 36:9637 :
 * fond --color-interactive, Fragment Mono 14. Collé au bas de la zone qui défile, au-dessus de la
 * NavTab qui passe par-dessus le contenu (`--v3-nav-space`).
 */
export function SettingsWhyBand({ href, label, onClick }: { href: string | null; label: string; onClick?: () => void }) {
  return (
    <div className="sticky bottom-[var(--v3-nav-space,0px)] mt-auto">
      <SettingsExternalLink
        href={href}
        onClick={onClick}
        className="flex w-full items-center justify-center bg-interactive p-6 font-display text-label leading-[normal] text-on-brand"
      >
        {label}
      </SettingsExternalLink>
    </div>
  );
}

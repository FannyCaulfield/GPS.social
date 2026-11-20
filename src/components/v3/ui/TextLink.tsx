import clsx from 'clsx';
import type { ComponentPropsWithRef, ElementType, MouseEvent, ReactNode, Ref } from 'react';

/**
 * TextLink — Figma node 1:2423 (fichier kJkLML7HU3it5iJ2aT2yQP).
 *
 * Dessiné dans Figma : le texte souligné (Fragment Mono 14, --color-interactive)
 * et une icône de tête optionnelle (ex. lien vers un tutoriel).
 * Conçus ici, non dessinés : hover, focus-visible, active, disabled, la variante
 * <button> (un lien texte sert aussi à des actions comme « passer cette étape »),
 * la navigation app via `as`, et la cible tactile 44px.
 *
 * Trois rendus : `href` → <a> ; `as` → ce composant (ex. le `Link` localisé de
 * '@/i18n/navigation') ; ni l'un ni l'autre → <button type="button">.
 *
 * Pas de 'use client' : ni hook ni gestionnaire propre. Un Server Component
 * peut donc passer `as={Link}`, ce qu'une frontière client refuserait.
 */

type TextLinkElement = HTMLAnchorElement | HTMLButtonElement;

type TextLinkOwnProps = {
  /** Composant de rendu pour la navigation interne. Par défaut : 'a' si `href`, sinon 'button'. */
  as?: ElementType;
  href?: string;
  disabled?: boolean;
  /** Icône de tête, purement décorative et non interactive : son conteneur reçoit aria-hidden. */
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
  ref?: Ref<TextLinkElement>;
  onClick?: (event: MouseEvent<TextLinkElement>) => void;
};

// On étend les attributs de <a> (cas le plus riche : target, rel, download…) plutôt que ceux de
// <button>, puisque ce composant est avant tout un lien ; la branche <button> caste ce qu'elle
// reçoit, en supposant que personne ne passe d'attribut propre à <a> quand `href` est absent.
export type TextLinkProps = TextLinkOwnProps & Omit<ComponentPropsWithRef<'a'>, keyof TextLinkOwnProps>;

export function TextLink({
  as,
  href,
  disabled = false,
  icon,
  className,
  children,
  target,
  rel,
  onClick,
  ref,
  ...rest
}: TextLinkProps) {
  // Cible tactile : inline-flex + min-h-11/min-w-11 plutôt qu'un pseudo-élément. Ce composant est
  // un lien autonome, jamais un mot au milieu d'un paragraphe : la boîte de 44px ne casse aucun
  // interligne. Ne pas ajouter la classe Tailwind qui retire l'outline : en v4 elle force
  // --tw-outline-style à none, ce qui éteint aussi l'anneau de focus-visible.
  const classes = clsx(
    'inline-flex min-h-11 min-w-11 items-center gap-2',
    'font-display text-label leading-flat text-interactive underline',
    'transition-opacity duration-150 motion-reduce:transition-none',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
    // Aucune couleur inventée pour hover/active : on joue sur l'opacité.
    disabled ? 'cursor-not-allowed opacity-50' : 'hover:opacity-80 active:opacity-70',
    className,
  );

  const content = (
    <>
      {icon ? (
        <span aria-hidden="true" className="inline-flex size-4 shrink-0">
          {icon}
        </span>
      ) : null}
      {children}
    </>
  );

  if (!as && !href) {
    // Cast nécessaire : TextLinkProps est typé sur les attributs de <a>, mais l'élément réel est
    // ici un <button> (disabled natif : ni clic, ni clavier, hors de l'ordre de tabulation).
    return (
      <button
        type="button"
        disabled={disabled}
        className={classes}
        onClick={onClick}
        ref={ref as Ref<HTMLButtonElement> | undefined}
        {...(rest as ComponentPropsWithRef<'button'>)}
      >
        {content}
      </button>
    );
  }

  if (disabled) {
    // Un lien n'a pas de `disabled` natif. On rend toujours un <a> SANS href, même quand `as` est
    // fourni : un Link Next plante sans href, et un <a> sans href n'est ni activable ni
    // focusable (il sort donc de l'ordre de tabulation sans tabIndex). role="link" le garde
    // annoncé comme lien, aria-disabled comme indisponible. Le onClick de l'appelant n'est pas
    // branché. Les props imposées passent APRÈS `rest` pour ne pas pouvoir être réécrites.
    return (
      <a
        {...rest}
        role="link"
        aria-disabled="true"
        tabIndex={undefined}
        className={classes}
        ref={ref as Ref<HTMLAnchorElement> | undefined}
      >
        {content}
      </a>
    );
  }

  // target="_blank" sans rel sécurisé expose à window.opener : on complète plutôt que d'exiger
  // que chaque appelant y pense.
  const safeRel =
    target === '_blank'
      ? Array.from(new Set([...(rel ?? '').split(' ').filter(Boolean), 'noopener', 'noreferrer'])).join(' ')
      : rel;

  const Component = as ?? 'a';

  return (
    <Component
      href={href}
      target={target}
      rel={safeRel}
      className={classes}
      onClick={onClick}
      ref={ref}
      {...rest}
    >
      {content}
    </Component>
  );
}

import clsx from 'clsx';

/**
 * L'apparence au repos du PrimaryButton (Figma node 1:2387), à part pour qu'un lien de navigation
 * (`<Link>` d'un Server Component : la page 404, la politique de confidentialité) ait la même forme
 * qu'un bouton sans passer par un composant client. Les états propres au bouton (disabled, loading)
 * restent dans PrimaryButton.
 */
export function primaryButtonClasses(fullWidth = false) {
  return clsx(
    'relative inline-flex min-h-11 items-center justify-center rounded-pill bg-brand py-[18px]',
    fullWidth ? 'w-full px-6' : 'px-10',
    'font-display text-cta leading-flat text-on-brand',
    'transition-opacity duration-150 motion-reduce:transition-none',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
  );
}

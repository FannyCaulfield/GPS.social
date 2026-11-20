'use client';

import clsx from 'clsx';
import { useCommunities } from '@/components/v3/CommunitiesProvider';

// Une étiquette qui ouvre une fiche (carte de profil, 03/11) : un bouton, la zone de tap
// agrandie à 44 px de haut sans changer le dessin (pseudo-élément), le focus visible.
const TAG_BUTTON =
  'relative transition-opacity duration-150 after:absolute after:-inset-x-1 after:-inset-y-3 after:content-[""] hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none';

/**
 * Communauté d'un contact — Figma « ContactRelation » 51:5778 :
 * - `tag` (ToAdd, ToSelect, selected) : étiquette pleine à la couleur de la communauté, General
 *   Sans Bold 13, padding 2/6, rayon 4 ; texte blanc ou sombre selon le contraste (tokens
 *   --color-text-on-hue-N, la maquette variait d'un écran à l'autre) ;
 * - `text` (Added) : le nom seul, Medium 13, --color-interactive (blanc en dark, Logo/White-logo).
 * Hors de la version (community null ou inconnue) : rien. Nom et teinte : le catalogue (C6,
 * `useCommunities`).
 * `onOpen` (carte de profil, 03/11) : l'étiquette devient un bouton qui ouvre la fiche de la
 * communauté, `label` son nom accessible.
 */
export function CommunityTag({
  community,
  variant = 'tag',
  className,
  onOpen,
  label,
}: {
  community: number | null;
  variant?: 'tag' | 'text';
  className?: string;
  onOpen?: () => void;
  label?: string;
}) {
  const communities = useCommunities();
  const style = communities.style(community);
  const name = communities.name(community);
  if (!style || !name) return null;

  if (variant === 'text') {
    return <span className={clsx('shrink-0 font-body text-caption leading-[normal] font-medium text-on-bg-accent', className)}>{name}</span>;
  }
  const tagClass = clsx('shrink-0 rounded-tag px-1.5 py-0.5 font-body text-caption leading-[normal] font-bold', style.tag, className);
  if (onOpen) {
    return (
      <button type="button" onClick={onOpen} aria-label={label} className={clsx(tagClass, TAG_BUTTON)}>
        {name}
      </button>
    );
  }
  return <span className={tagClass}>{name}</span>;
}

/**
 * La sous-communauté d'une personne, à côté de son étiquette de communauté (carte de profil ;
 * 19/10). Non dessinée par la maquette :
 * même forme que l'étiquette, fond pâle (12 %) et liseré à la couleur de la communauté, texte de la
 * couleur du texte (lisible quelle que soit la teinte). Rien si la clé n'est pas de cette
 * communauté (une autre version du graphe) ou si la sous-communauté n'a pas de nom.
 * `onOpen` (03/11) : un bouton qui ouvre la fiche de la sous-communauté.
 */
export function SubCommunityTag({
  community,
  sub,
  className,
  onOpen,
  label,
}: {
  community: number | null;
  sub: string | null | undefined;
  className?: string;
  onOpen?: () => void;
  label?: string;
}) {
  const communities = useCommunities();
  const style = communities.style(community);
  const name = communities.subName(sub);
  if (!style || !name || !sub || sub.split('.')[0] !== String(community)) return null;
  const tagClass = clsx('min-w-0 rounded-tag border px-1.5 py-px font-body text-caption leading-[normal] font-medium text-strong', style.chip, style.ring, className);
  if (onOpen) {
    return (
      <button type="button" onClick={onOpen} aria-label={label} className={clsx(tagClass, 'text-left', TAG_BUTTON)}>
        {name}
      </button>
    );
  }
  return <span className={tagClass}>{name}</span>;
}

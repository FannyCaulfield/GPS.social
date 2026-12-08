'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { OrganisationTag } from '@/components/v3/OrganisationTag';
import { CommunityTag } from '@/components/v3/relations/CommunityTag';
import { ContactAvatar } from '@/components/v3/relations/ContactAvatar';
import { NAME_SIZE } from '@/components/v3/relations/ContactRow';
import { NetworkBadges } from '@/components/v3/relations/NetworkBadges';
import { RelationTag } from '@/components/v3/relations/RelationTag';
import type { SearchAccount } from '@/lib/types/search';
import { searchAccountLabel } from '@/lib/v3/searchScreen';

/**
 * Une ligne de résultat — Figma « ContactRelation » dans Search_Results (93:11364) : 80px, avatar
 * à l'anneau de la communauté, texte principal et étiquette de relation sur la même ligne, dessous
 * la communauté en texte et les icônes des réseaux. Toute la ligne ouvre la carte de profil.
 *
 * Écarts à la maquette :
 * - le texte principal est le PSEUDO (`@pseudo`, `@pseudo@instance`), celui qui a matché la
 *   saisie — la maquette écrit un nom (« Prof. Martin ») ; même police que les lignes de Relations
 *   (General Sans semibold, taille fluide : un pseudo Mastodon est long). Un membre : le nom de son
 *   identité (29/10), sauf s'il a demandé « séparément » ;
 * - sans communauté (consentement feed seul, relation non visible sur le graphe) : anneau neutre,
 *   les icônes des réseaux seules ;
 * - sans relation : pas d'étiquette ;
 * - une personne morale (niveau `legal`, 08/12) : l'étiquette « Organisation », compacte, sur la deuxième
 *   ligne après les icônes des réseaux — sur la première, elle coupait le pseudo (vitrine, 08/12) ; non
 *   dessinée : `OrganisationTag`.
 */
export function SearchAccountRow({
  account,
  onOpen,
  onHover,
  highlighted = false,
  className,
}: {
  account: SearchAccount;
  onOpen: () => void;
  /**
   * Desktop (DK7) : la ligne survolée ou parcourue au clavier — sa balise s'allume sur la carte. Absent
   * (mobile, vitrines) : rien.
   */
  onHover?: () => void;
  /** Desktop (DK7) : la ligne dont la balise est allumée (le fond du survol, gardé). */
  highlighted?: boolean;
  className?: string;
}) {
  const t = useTranslations('v3Search');
  const tRelations = useTranslations('v3Relations');
  const label = searchAccountLabel(account) ?? tRelations('row.unnamed');
  // L'initiale de l'avatar ne vient jamais du « @ » du pseudo (un nom n'est là que pour un membre — son identité — ou une personne morale sans identité).
  const avatarName = account.name?.trim() || label.replace(/^@/, '');

  // Le bouton qui ouvre la carte s'étire sous la ligne : le badge (07/12), un bouton à lui, ne peut pas être dedans.
  return (
    <div className={clsx('relative flex min-h-20 w-full items-center', className)}>
      <button
        type="button"
        onClick={onOpen}
        onPointerEnter={onHover}
        onFocus={onHover}
        aria-label={t('row.open', { name: label })}
        className={clsx(
          'absolute inset-0',
          'transition-colors duration-150 motion-reduce:transition-none',
          'hover:bg-interactive/8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
          highlighted && 'bg-interactive/8',
        )}
      />
      <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-4 px-6 py-3 text-left">
        <ContactAvatar name={avatarName} avatarUrl={account.avatarUrl} community={account.community} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-3">
            <span className="flex min-w-0 items-center gap-1">
              <span style={{ fontSize: NAME_SIZE }} className="min-w-0 truncate font-body leading-[normal] font-semibold text-on-bg">
                {label}
              </span>
              {account.badge ? <MemberBadge badge={account.badge} name={label} source="search" className="pointer-events-auto" /> : null}
            </span>
            {account.relation ? <RelationTag relation={account.relation} /> : null}
          </span>
          <span className="flex min-w-0 items-center gap-2 overflow-hidden">
            <CommunityTag community={account.community} variant="text" />
            <NetworkBadges networks={account.networks} />
            {account.level === 'legal' ? <OrganisationTag compact /> : null}
          </span>
        </span>
      </span>
    </div>
  );
}

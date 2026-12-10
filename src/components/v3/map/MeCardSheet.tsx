'use client';

import { Export, GpsFix } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { CommunityTag, SubCommunityTag } from '@/components/v3/relations/CommunityTag';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import { SHEET_PRIMARY_CLASSES, SheetActions, SheetHeader } from '@/components/v3/ui/SheetHeader';
import { hueColorCss } from '@/lib/v3/map/colors';
import type { MeCardFollowing } from '@/lib/v3/map/meCard';

/**
 * Ce que dit la carte « Vous êtes ici » : tout vient de ce que la carte a déjà lu.
 * - `community`, `sub` : ma communauté ; ma sous-communauté seulement sur mon nœud X (`map/me`,
 *   `source: node` ; un membre posé d'après ses abonnements n'en a pas, Fanny, 04/12) ;
 * - `source` : `node` = mon compte X sur le graphe ; `median` = posé sur un compte de ma
 *   sous-communauté majoritaire (132) ;
 * - `relations`, `found`, `truncated` : mes abonnements placés sur la carte, ceux retrouvés sur
 *   Bluesky ou Mastodon, la liste coupée au plafond de la route ;
 * - `following` : les mêmes, par communauté (`meCardFollowing`) ;
 * - `followers` : la part de mes followers par communauté (046, `meCardFollowers`) ; null : pas
 *   encore lue, illisible ou vide — le bloc ne s'affiche pas.
 */
export type MeCardData = {
  community: number | null;
  sub: string | null;
  source: 'node' | 'median';
  relations: number;
  found: number;
  truncated: boolean;
  following: MeCardFollowing;
  followers: { community: number; share: number }[] | null;
};

/** D'où vient la communauté touchée (un nom Umami par cas). */
export type MeCardCommunityFrom = 'mine' | 'following' | 'followers';

const BLOCK_TITLE = 'm-0 font-display text-label leading-[normal] text-title uppercase';
const BODY = 'm-0 font-body text-body leading-copy text-default';

/**
 * Le contenu de la carte « Vous êtes ici » (03/12, détaillée le 04/12 ; non dessinée) : la famille
 * des sheets (`SheetHeader`, icône ⌖ de Localiser) ; ma communauté et ma sous-communauté (leur fiche
 * au tap), comment « Vous » est placé ; « Votre portabilité » (la jauge des retrouvés, ceux qui
 * manquent) ; « Où sont les comptes que vous suivez » (trois communautés et « Autres », la part
 * retrouvée de chacune) ; « Où sont vos followers » (pourcentages) ; « Voir mes relations ».
 * Ni nom ni photo : la session n'a pas ceux de « Mon nom et ma photo ».
 * « Partager ma position » (10/12, esquisse F3 `307:221`, `docs/etat/ETAT_invitation.md`) : l'action
 * principale, en haut sous le titre, qui ouvre la sheet de l'invitation (`onShare`, absent hors de
 * `/app`) ; « Voir mes relations » passe alors en lien, en bas.
 */
export function MeCardContent({
  data,
  onClose,
  onOpenCommunity,
  onOpenSub,
  onSeeRelations,
  onShare,
}: {
  data: MeCardData;
  onClose: () => void;
  onShare?: () => void;
  onOpenCommunity: (community: number, from: MeCardCommunityFrom) => void;
  onOpenSub: (community: number, sub: string) => void;
  onSeeRelations: () => void;
}) {
  const t = useTranslations('v3Map.meCard');
  const tInvite = useTranslations('v3Invite');
  const format = useFormatter();
  const communities = useCommunities();
  const strong = (chunks: ReactNode) => <strong className="font-bold text-title">{chunks}</strong>;
  const percent = (share: number) => format.number(share / 100, { style: 'percent', maximumFractionDigits: share > 0 && share < 1 ? 1 : 0 });
  const { community, sub, following, followers } = data;
  const communityName = community !== null ? communities.name(community) : null;
  const subName = sub ? communities.subName(sub) : null;
  const missing = data.relations - data.found;
  const foundShare = data.relations > 0 ? (data.found / data.relations) * 100 : 0;
  const maxCount = Math.max(1, ...following.rows.map((r) => r.count), following.others?.count ?? 0);

  return (
    <div className="flex flex-col gap-6">
      <SheetHeader icon={GpsFix} title={t('title')} closeLabel={t('close')} onClose={onClose} />
      {onShare ? (
        <PrimaryButton fullWidth className="!px-5 !text-body" onClick={onShare}>
          <Export size={20} weight="bold" aria-hidden className="shrink-0" />
          {tInvite('meCardShare')}
        </PrimaryButton>
      ) : null}

      <div className="flex flex-col gap-3">
        {community !== null && communityName ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={BODY}>{t('community')}</span>
            <CommunityTag community={community} onOpen={() => onOpenCommunity(community, 'mine')} label={t('openCommunity', { name: communityName })} />
            {sub && subName ? <SubCommunityTag community={community} sub={sub} onOpen={() => onOpenSub(community, sub)} label={t('openSub', { name: subName })} /> : null}
          </div>
        ) : null}
        <p className={BODY}>{data.source === 'node' ? t('placedOnNode') : t('placedByFollows')}</p>
      </div>

      {data.relations > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="me-card-portability">
          <h3 id="me-card-portability" className={BLOCK_TITLE}>
            {t('portabilityTitle')}
          </h3>
          <div
            role="meter"
            aria-valuemin={0}
            aria-valuemax={data.relations}
            aria-valuenow={data.found}
            aria-label={t('portabilityTitle')}
            className="h-2.5 w-full overflow-hidden rounded-pill bg-surface-soft"
          >
            <div className="h-full rounded-pill bg-brand" style={{ width: `${foundShare}%` }} />
          </div>
          <p className={BODY}>{t.rich('portability', { strong, found: data.found, count: data.relations, percent: percent(foundShare) })}</p>
          {missing > 0 ? <p className="m-0 font-body text-caption leading-copy text-subtle">{t('missing', { missing })}</p> : null}
          {data.truncated ? <p className="m-0 font-body text-caption leading-copy text-subtle">{t('truncated', { count: data.relations })}</p> : null}
        </section>
      ) : null}

      {following.rows.length > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="me-card-following">
          <h3 id="me-card-following" className={BLOCK_TITLE}>
            {t('followingTitle')}
          </h3>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {following.rows.map((row) => {
              const name = communities.name(row.community) ?? '';
              return (
                <ShareRow
                  key={row.community}
                  name={name}
                  color={hueColorCss(communities.hue(row.community))}
                  value={format.number(row.count)}
                  detail={t('followingFound', { found: row.found })}
                  fill={row.count / maxCount}
                  inner={row.count > 0 ? row.found / row.count : 0}
                  onOpen={() => onOpenCommunity(row.community, 'following')}
                  label={t('openCommunity', { name })}
                />
              );
            })}
            {following.others ? (
              <ShareRow
                name={t('others')}
                color={null}
                value={format.number(following.others.count)}
                detail={t('followingFound', { found: following.others.found })}
                fill={following.others.count / maxCount}
                inner={following.others.found / following.others.count}
              />
            ) : null}
          </ul>
        </section>
      ) : null}

      {followers && followers.length > 0 ? (
        <section className="flex flex-col gap-3" aria-labelledby="me-card-followers">
          <h3 id="me-card-followers" className={BLOCK_TITLE}>
            {t('followersTitle')}
          </h3>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {followers.map((row) => {
              const name = communities.name(row.community) ?? '';
              return (
                <ShareRow
                  key={row.community}
                  name={name}
                  color={hueColorCss(communities.hue(row.community))}
                  value={percent(row.share)}
                  fill={row.share / 100}
                  inner={1}
                  onOpen={() => onOpenCommunity(row.community, 'followers')}
                  label={t('openCommunity', { name })}
                />
              );
            })}
          </ul>
        </section>
      ) : null}

      {onShare ? (
        <div className="flex justify-center">
          <TextLink onClick={onSeeRelations}>{t('seeRelations')}</TextLink>
        </div>
      ) : (
        <SheetActions>
          <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={onSeeRelations}>
            {t('seeRelations')}
          </PrimaryButton>
        </SheetActions>
      )}
    </div>
  );
}

/**
 * Une ligne de communauté : pastille et nom (un bouton qui ouvre sa fiche), le chiffre, un détail, et
 * une barre à la couleur de la communauté — `fill` : la longueur (0..1), `inner` : la part pleine de
 * cette longueur (les retrouvés), le reste en clair. `color` null : « Autres », gris.
 */
function ShareRow({
  name,
  color,
  value,
  detail,
  fill,
  inner,
  onOpen,
  label,
}: {
  name: string;
  color: string | null;
  value: string;
  detail?: string;
  fill: number;
  inner: number;
  onOpen?: () => void;
  label?: string;
}) {
  const tint = color ?? 'var(--color-text-subtle)';
  const title = (
    <>
      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-pill" style={{ backgroundColor: tint }} />
      <span className="truncate font-body text-body leading-[normal] font-medium text-title">{name}</span>
    </>
  );
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            aria-label={label}
            className="flex min-w-0 flex-1 items-center gap-2 text-left transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
          >
            {title}
          </button>
        ) : (
          <span className="flex min-w-0 flex-1 items-center gap-2">{title}</span>
        )}
        <span className="shrink-0 font-body text-body leading-[normal] font-bold text-title tabular-nums">{value}</span>
        {detail ? <span className="w-28 shrink-0 text-right font-body text-caption leading-[normal] text-subtle tabular-nums">{detail}</span> : null}
      </div>
      <div aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-pill bg-surface-soft">
        <div
          className="h-full overflow-hidden rounded-pill"
          style={{ width: `${Math.max(0, Math.min(1, fill)) * 100}%`, backgroundColor: `color-mix(in srgb, ${tint} 35%, transparent)` }}
        >
          <div className="h-full rounded-pill" style={{ width: `${Math.max(0, Math.min(1, inner)) * 100}%`, backgroundColor: tint }} />
        </div>
      </div>
    </li>
  );
}

/** La carte « Vous êtes ici », par le bas sur mobile, au centre sur desktop (`BottomSheet dialog`). */
export function MeCardSheet({
  data,
  open,
  onOpenChange,
  onOpenCommunity,
  onOpenSub,
  onSeeRelations,
  onShare,
}: {
  data: MeCardData | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenCommunity: (community: number, from: MeCardCommunityFrom) => void;
  onOpenSub: (community: number, sub: string) => void;
  onSeeRelations: () => void;
  onShare?: () => void;
}) {
  const t = useTranslations('v3Map.meCard');
  return (
    <BottomSheet open={open && data !== null} onOpenChange={onOpenChange} label={t('title')} dialog>
      {data ? (
        <MeCardContent
          data={data}
          onClose={() => onOpenChange(false)}
          onOpenCommunity={onOpenCommunity}
          onOpenSub={onOpenSub}
          onSeeRelations={onSeeRelations}
          onShare={onShare}
        />
      ) : null}
    </BottomSheet>
  );
}

'use client';

import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight } from '@phosphor-icons/react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { CommunityFiche, noteCommunitySheetOrigin, type CommunityFicheTarget } from '@/components/v3/community/CommunitySheet';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import type { ErrorCode } from '@/lib/client-errors';
import type { FeedPost } from '@/lib/types/feed';
import type { ProfileItem } from '@/lib/types/feedAuthor';
import type { MyNetworkAccount } from '@/lib/types/myNetwork';
import type { GraphMapAccountResponse, GraphMapName } from '@/lib/types/graphMap';
import { mapAccountFrom, mapAccountHref, mapAccountUrl, profileMapKey } from '@/lib/v3/mapAccount';
import { usePathname, useRouter } from '@/i18n/navigation';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useHomePanel, type HomeProfileBack } from '@/components/v3/HomePanelState';
import { desktopHomeFicheHref, homeSelectionKey, isDesktopHomePath } from '@/lib/v3/desktop';
import { noteProfileBeforeFiche } from '@/lib/v3/ficheBack';
import { apiRequest } from '@/lib/v3/apiRequest';
import { accountHandleLabel, accountHref } from '@/lib/v3/profileLinks';
import { V3_APP_COMMUNITY_PATH, V3_MAP_FOCUS_PARAM } from '@/lib/v3/routes';
import { scrollRootOf } from '@/lib/v3/scrollRoot';
import { trackUmami, type ProfileSource } from '@/lib/v3/umami';
import { profileYoutubeDescription } from '@/lib/v3/youtubeChannel';
import { SEARCH_PERSON_KEY_PATTERN, type SearchSubCommunityResponse } from '@/lib/types/search';
import { useCommonRelations } from '@/hooks/useCommonRelations';
import {
  opensCommonRelations,
  popStack,
  profileIdentityId,
  pushStack,
  stackFor,
  type ProfileStack,
  type ProfileStackEntry,
} from '@/lib/v3/commonRelations';
import { CommonRelationsList } from './CommonRelationsList';
import { SupporterTag } from '@/components/v3/donate/SupporterTag';
import { OrganisationTag } from '@/components/v3/OrganisationTag';
import { CommunityTag, SubCommunityTag } from './CommunityTag';
import { DeveloperTag, type DeveloperTagLook } from './DeveloperTag';
import { ContactAvatar } from './ContactAvatar';
import { contactDisplayName } from './ContactRow';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { NetworkBadges } from './NetworkBadges';
import { ProfileChannelAbout } from './ProfileChannelAbout';
import { ProfilePostCard } from './ProfilePostCard';
import { GpsTag, RelationTag } from './RelationTag';

/** Le nom accessible d'un lien de compte (nouvel onglet). */
function accountLinkLabelKey(network: MyNetworkAccount['network']): 'profile.linkedinProfile' | 'profile.youtubeChannel' | 'profile.accountProfile' {
  if (network === 'linkedin') return 'profile.linkedinProfile';
  if (network === 'youtube') return 'profile.youtubeChannel';
  return 'profile.accountProfile';
}

/**
 * Carte de profil — Figma « BottomSheetContentRelation » (dark 75:11201, light 75:13907 ; avant le
 * 06/10 : instance 51:5711), ouverte par le chevron › ou la ligne d'un contact (Relations) et par
 * l'auteur d'un post (Feeds, F8) : UN composant pour les deux. Avatar de 80px à anneau de 3px, nom
 * en Fragment Mono 20, étiquette de communauté, icônes réseau.
 *
 * Ce qu'on a : nom, avatar, communauté, icônes réseau, étiquette de relation (+ « via
 * GPS.social »), les comptes (handle par réseau), le dernier post (`lastPost` — Feeds : pris dans
 * la liste affichée ; Relations : GET /api/contents/author-post), et un bouton. Le dernier post est
 * la carte du feed, avec ses gestes (`ProfilePostCard`, 27/11 : ♡ ↻ 💬 signet « Signaler »).
 * - Relations : « Suivre » depuis À suivre seulement (`onFollow`, décision du 29/09).
 * - Feeds : `action` — « Suivre », « Suivre en retour », « Connecter … pour suivre »,
 *   « Reconnecter … », ou « Suivi en cours… » (inactif). Voir `feedProfileAction`. Tant que le
 *   profil n'est pas lu : le bouton en chargement, à sa place.
 * - Partout (U3, 21/10 ; sur la carte de profil seulement) : `unfollow` — « Ne plus
 *   suivre » quand la personne est suivie, en bouton secondaire sous l'action s'il y en a une
 *   (suivie sur un réseau, suivable sur l'autre). Non dessiné.
 * La maquette écrit « Suivre en retour » en lien à côté des icônes et garde le bouton pour « Voir
 * son réseau » : ce dernier n'existe pas, l'action prend sa place.
 * « Communs » (`commonRelations`, migration 062) : le nombre de relations en commun, chiffre rose
 * et libellé dessous comme la maquette, masqué quand il est inconnu (null) ; 0 s'affiche. La
 * maquette le range en troisième d'une rangée Abonnés / Abonnements / Communs : les deux autres
 * n'ont pas de données, la case est seule, à gauche. À partir de 1
 * (16/11) : un bouton, « 179 relations en commun → » sur une ligne, qui ouvre la liste de ces personnes à
 * la place du contenu de la carte (`CommonRelationsList`, non dessiné) ; la carte d'une ligne
 * s'ouvre au même endroit, chacune avec sa flèche de retour.
 * Masqués faute de données (chantier à part) : Abonnés / Abonnements, « Communautés
 * partagées », « Voir son réseau ». Un auteur hors graphe n'a pas de communauté : la carte est la
 * même, sans l'étiquette (carte « réduite »).
 * Comptes et communautés (03/11) : les pseudos X, Bluesky et Mastodon sont des liens
 * (`accountHref`, nouvel onglet) ; l'étiquette de communauté et celle de sous-communauté ouvrent
 * leur fiche par-dessus la carte (`CommunityFiche`, non dessiné).
 * Personne morale à chaîne YouTube (04/11) : la description de la chaîne au-dessus des comptes
 * (`ProfileChannelAbout`, non dessiné).
 * « Voir sur la carte → » (04/11) : un bouton comme « Suivre », sous lui (05/11),
 * pour une personne visible sur le graphe ou une personne morale qui a une place dans la version
 * en cours — la route de la position le dit (118), l'écran ne déduit rien ; partout
 * sauf sur une carte ouverte depuis la carte elle-même (04/11). Non dessiné (« Voir son
 * réseau » de la maquette est un autre bouton, qui n'existe pas).
 * Dark : dérivé des tokens (la sheet est blanche en dark, comme toutes les sheets v3).
 */

export type ProfileSheetAction = {
  label: string;
  onClick: () => void;
  /** « Suivi en cours… » : le bouton est là, inactif. */
  disabled?: boolean;
  /**
   * Le profil n'est pas encore lu : le bouton occupe déjà sa place, en chargement (`label` est
   * alors le texte lu par les lecteurs d'écran). Sans lui, la carte semblait ne rien proposer
   * avant que le bouton n'arrive (07/10).
   */
  loading?: boolean;
};

export type ProfileSheetContentProps = {
  item: ProfileItem;
  /** Relations, onglet À suivre : « Suivre ». */
  onFollow?: () => void;
  /** Feeds : le bouton de la carte. L'emporte sur `onFollow`. */
  action?: ProfileSheetAction | null;
  /** « Ne plus suivre » (ou « Retrait en cours… », inactif) : `useProfileUnfollow`. */
  unfollow?: ProfileSheetAction | null;
  /** Étiquette de relation affichée même avec un bouton (« Vous suit » + « Suivre en retour »). */
  showRelation?: boolean;
  lastPost?: FeedPost | null;
  /**
   * Le dernier post changé par un geste fait ici (♡ ↻ signet, 27/11) : l'écran qui a la même carte
   * ailleurs (le feed) la tient à jour.
   */
  onLastPostChange?: (post: FeedPost) => void;
  /** Horloge de l'écran (ms), pour l'âge du dernier post. */
  now?: number;
  /**
   * Recherche : un texte à la place du bouton, pour une relation qu'on ne peut pas suivre d'ici
   * (variantes sur /dev/components, à choisir ; l'écran n'en passe aucun). Ignoré s'il
   * y a un bouton.
   */
  note?: string;
  /**
   * Recherche (S8) : les comptes de la personne n'ont pas pu être lus (quota de cartes atteint,
   * panne). Le message et son code s'affichent DANS la carte, au-dessus du bouton s'il y en a un
   * (« Réessayer »). La carte reste sur ce que la ligne savait.
   */
  error?: ErrorCode | null;
  /**
   * La sous-communauté de la personne (`C.k`, C5 ; 19/10) : lue par `ProfileSheet` à
   * l'ouverture (GET /api/search/sub-community) ; rien tant qu'elle n'est pas lue, ou sans.
   */
  subCommunity?: string | null;
  /**
   * L'écran d'où vient la carte (Umami, 30/10) : `profile_card_open` à l'ouverture,
   * `profile_account_open` / `profile_last_post_open` aux liens. Sans lui (vitrines), rien n'est mesuré.
   */
  source?: ProfileSource;
  /**
   * Tap sur l'étiquette de communauté / de sous-communauté (03/11) : `ProfileSheet` ouvre
   * leur fiche par-dessus la carte. Absents : des étiquettes, pas des boutons.
   */
  onOpenCommunity?: () => void;
  onOpenSubCommunity?: () => void;
  /**
   * « Voir sur la carte → » (04/11) : `ProfileSheet` le passe quand la route de la position a
   * répondu oui. Absent : pas de bouton, rien à la place.
   */
  onSeeOnMap?: () => void;
  /**
   * « Ne plus suivre » : `button` (défaut, mobile) le bouton secondaire pleine largeur ; `link` (desktop,
   * le panneau de l'accueil ; 06/11, choisi parmi quatre, le moins grand) un lien discret
   * centré sous le bouton.
   */
  unfollowLook?: ProfileUnfollowLook;
  /**
   * Easter egg (proposition, /dev/components#easter_egg) : le compte qui a codé l'application.
   * « Développeuse de l'application » à la place des étiquettes de communauté et de
   * sous-communauté ; la valeur choisit son look. Absent : la carte ordinaire. Aucun écran ne le
   * passe encore.
   */
  appDeveloper?: DeveloperTagLook;
  /**
   * Le badge « Soutien » (133 ; 10/11 et 13/11 : la carte de profil seule) : la personne a donné et
   * l'a demandé. Lu par `ProfileSheet` avec la sous-communauté ; après les étiquettes de communauté.
   */
  supporter?: boolean;
  /**
   * La case « Communs » ouvre la liste des relations en commun (16/11) : passé par
   * `ProfileSheet` quand la liste peut exister (`opensCommonRelations`). Absent : la case est un
   * chiffre, pas un bouton.
   */
  onOpenCommon?: () => void;
};

export type ProfileUnfollowLook = 'button' | 'link';

export function ProfileSheetContent({
  item,
  onFollow,
  action,
  unfollow = null,
  showRelation,
  lastPost,
  onLastPostChange,
  now,
  note,
  error,
  subCommunity = null,
  source,
  onOpenCommunity,
  onOpenSubCommunity,
  onSeeOnMap,
  unfollowLook = 'button',
  appDeveloper,
  supporter = false,
  onOpenCommon,
}: ProfileSheetContentProps) {
  const t = useTranslations('v3Relations');
  const format = useFormatter();
  const communities = useCommunities();
  const viewer = useViewerAccounts().links;
  const name = contactDisplayName(item, t('row.unnamed'));
  const button: ProfileSheetAction | null = action ?? (onFollow ? { label: t('profile.follow'), onClick: onFollow } : null);
  const relation = item.relation;
  const relationVisible = relation !== null && (showRelation ?? !button);
  const viaGps = relation !== null && relation !== 'follows_you' && item.accounts.some((account) => account.followedViaGps);
  const channelDescription = profileYoutubeDescription(item.accounts);
  const handles = item.accounts
    .map((account) => ({
      network: account.network,
      label: accountHandleLabel(account),
      // La chaîne YouTube d'une personne morale (27/10), la page LinkedIn d'un membre quand son nom
      // ne désigne qu'une page (28/10), les profils X, Bluesky, Mastodon (03/11) : un lien ; sans
      // adresse sûre, le pseudo reste du texte.
      href: accountHref(account, viewer),
    }))
    .filter((entry): entry is { network: MyNetworkAccount['network']; label: string; href: string | null } => entry.label !== null);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <ContactAvatar name={name} avatarUrl={item.avatarUrl} community={item.community} size="lg" backdrop="surface" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2 className="font-display text-number leading-[normal] break-words text-title">
            {name}
            {/* Le badge (07/12), dans le flux du titre : il suit le dernier mot d'un nom sur deux lignes. */}
            {item.badge ? (
              <>
                {'\u00a0'}
                <MemberBadge badge={item.badge} name={name} source="profile" size="md" className="align-middle" />
              </>
            ) : null}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {appDeveloper ? (
              <DeveloperTag look={appDeveloper} />
            ) : (
              <>
                <CommunityTag
                  community={item.community}
                  onOpen={onOpenCommunity}
                  label={onOpenCommunity ? t('profile.openCommunity', { name: communities.name(item.community) ?? '' }) : undefined}
                />
                <SubCommunityTag
                  community={item.community}
                  sub={subCommunity}
                  onOpen={onOpenSubCommunity}
                  label={onOpenSubCommunity ? t('profile.openSubCommunity', { name: communities.subName(subCommunity) ?? '' }) : undefined}
                />
              </>
            )}
            {supporter ? <SupporterTag /> : null}
            {/* Une personne morale (08/12) : « Organisation », après les étiquettes de communauté. */}
            {item.level === 'legal' ? <OrganisationTag backdrop="surface" /> : null}
            <NetworkBadges networks={item.accounts.map((account) => account.network)} />
          </div>
          {relationVisible ? (
            <div className="flex flex-wrap items-center gap-2">
              <RelationTag relation={relation} backdrop="surface" />
              {viaGps ? <GpsTag /> : null}
            </div>
          ) : null}
        </div>
      </div>
      {item.commonRelations !== null && onOpenCommon && item.commonRelations > 0 ? (
        <div className="flex border-t border-nav pt-4">
          <button
            type="button"
            onClick={onOpenCommon}
            aria-label={t('profile.commonOpenLabel', { count: item.commonRelations, name })}
            className="-m-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-[12px] p-2 text-left transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
          >
            <span className="font-display text-number leading-[normal] text-brand">{format.number(item.commonRelations)}</span>
            <span className="inline-flex items-center gap-1 font-body text-caption leading-copy font-medium text-interactive">
              {t('profile.commonOpen', { count: item.commonRelations })}
              <ArrowRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
            </span>
          </button>
        </div>
      ) : item.commonRelations !== null ? (
        <dl className="flex border-t border-nav pt-4">
          <div className="flex flex-col-reverse items-center gap-1">
            <dt className="font-body text-caption leading-copy text-subtle">{t('profile.common')}</dt>
            <dd className="font-display text-number leading-[normal] text-brand">{format.number(item.commonRelations)}</dd>
          </div>
        </dl>
      ) : null}
      {channelDescription ? <ProfileChannelAbout key={item.id} description={channelDescription} source={source} /> : null}
      {handles.length > 0 ? (
        <ul className="flex flex-col gap-1 border-t border-nav pt-4">
          {handles.map((entry) => (
            <li key={`${entry.network}:${entry.label}`} className="flex items-baseline gap-2 font-body text-caption leading-copy">
              <span className="w-20 shrink-0 font-medium text-subtle">{t(`networks.${entry.network}`)}</span>
              {entry.href ? (
                <a
                  href={entry.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={source ? () => trackUmami('profile_account_open', { network: entry.network, source }) : undefined}
                  aria-label={t(accountLinkLabelKey(entry.network), { title: entry.label, network: t(`networks.${entry.network}`) })}
                  className="min-w-0 break-words text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
                >
                  {entry.label}
                </a>
              ) : (
                <span className="min-w-0 break-all text-strong">{entry.label}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {lastPost ? (
        // La carte du feed, avec ses gestes (27/11, à la place du bloc compact « Dernier post »).
        <section aria-label={t('profile.lastPostLabel', { name })} className="flex flex-col gap-2 border-t border-nav pt-4">
          <span className="font-body text-body leading-[normal] font-bold text-title">{t('profile.lastPost')}</span>
          <ProfilePostCard post={lastPost} now={now ?? Date.now()} source={source} onPostChange={onLastPostChange} />
        </section>
      ) : null}
      {error ? (
        <div className="border-t border-nav pt-4">
          <SettingsErrorMessage code={error} />
        </div>
      ) : null}
      {button || onSeeOnMap || unfollow ? (
        <div className="flex flex-col gap-3">
          {button ? (
            <PrimaryButton fullWidth onClick={button.onClick} disabled={button.disabled} loading={button.loading} loadingLabel={button.loading ? button.label : undefined}>
              {button.label}
            </PrimaryButton>
          ) : null}
          {onSeeOnMap ? (
            // Le même bouton que « Suivre » (05/11 : le lien sous les étiquettes était trop discret).
            <PrimaryButton fullWidth onClick={onSeeOnMap} aria-label={t('profile.seeOnMapLabel', { name })}>
              {t('profile.seeOnMap')}
              <ArrowRight aria-hidden="true" focusable="false" size={20} className="shrink-0" />
            </PrimaryButton>
          ) : null}
          {unfollow && unfollowLook === 'button' ? (
            <SecondaryButton fullWidth onClick={unfollow.onClick} disabled={unfollow.disabled}>
              {unfollow.label}
            </SecondaryButton>
          ) : null}
          {unfollow && unfollowLook === 'link' ? (
            <button
              type="button"
              onClick={unfollow.onClick}
              disabled={unfollow.disabled}
              className="self-center rounded-pill px-3 py-1 font-body text-label text-subtle underline-offset-4 transition-colors duration-150 hover:text-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
            >
              {unfollow.label}
            </button>
          ) : null}
        </div>
      ) : note ? (
        <p className="border-t border-nav pt-4 text-center font-body text-caption leading-copy text-subtle">{note}</p>
      ) : null}
    </div>
  );
}

/**
 * Ce que la carte d'une personne lit à son ouverture (GET /api/search/sub-community) : sa
 * sous-communauté (19/10), montrée seulement si la carte montre une communauté, et le badge
 * « Soutien » (133, 10/11 et 13/11), pour toute carte. Une lecture par carte, quand la clé
 * désigne une identité ou un compte X (`i:` / `x:`) ; une lecture en échec laisse la carte sans
 * (jamais bloquant). Avant le badge (13/11), une carte sans communauté ne lisait rien.
 */
function usePersonCardExtras(item: ProfileItem | null): { sub: string | null; supporter: boolean } {
  const key = item && SEARCH_PERSON_KEY_PATTERN.test(item.id) ? item.id : null;
  const [read, setRead] = useState<{ key: string; sub: string | null; supporter: boolean } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    void apiRequest<SearchSubCommunityResponse>(`/api/search/sub-community?id=${encodeURIComponent(key)}`, { cache: 'no-store' }).then((result) => {
      if (!cancelled) setRead({ key, sub: result.ok ? (result.data.sub ?? null) : null, supporter: result.ok && result.data.supporter === true });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  if (!read || read.key !== key) return { sub: null, supporter: false };
  return { sub: item?.community !== null ? read.sub : null, supporter: read.supporter };
}

/**
 * « Voir sur la carte → » (04/11) : la position d'une personne dont la carte est ouverte,
 * une lecture par carte (GET /api/graph/v3/map/account) quand elle peut répondre oui
 * (`profileMapKey`) ; jamais bloquant. La route seule décide : sa réponse pour la version du
 * catalogue = le bouton (desktop, dans le panneau : la balise) ; tout le reste (404, erreur, autre
 * version) = ni bouton ni balise.
 */
function usePersonMapPosition(item: ProfileItem | null, source: ProfileSource | undefined, inPanel: boolean): GraphMapName | null {
  const version = useCommunities().version;
  const key = profileMapKey(item, source, version, inPanel);
  const [read, setRead] = useState<{ key: string; account: GraphMapName | null } | null>(null);
  useEffect(() => {
    if (key === null || version === null) return;
    let cancelled = false;
    void apiRequest<GraphMapAccountResponse>(mapAccountUrl(version, key, { mine: inPanel }), { cache: 'no-store' }).then((result) => {
      if (!cancelled) setRead({ key, account: mapAccountFrom(result, version, key) });
    });
    return () => {
      cancelled = true;
    };
  }, [key, version, inPanel]);
  return read && read.key === key ? read.account : null;
}

/**
 * La carte de profil dans le panneau de l'accueil desktop (DK3, D6 `139:9149`) : le retour en haut,
 * puis la carte, au fond des posts (sombre en dark, sous `[data-v3-panel]`), coins de 20px.
 */
export function ProfilePanelFrame({
  label,
  back,
  onBack,
  stackBack,
  children,
}: {
  label: string;
  back: HomeProfileBack;
  onBack: () => void;
  /** La liste des relations en commun, ou la carte d'une de ses lignes (16/11) : le retour dans la pile. */
  stackBack?: { label: string; onClick: () => void } | null;
  children: ReactNode;
}) {
  return (
    // `data-v3-tip-wait` : une carte de profil ouverte dans le panneau, la bulle d'une astuce attend (tutoriel, 10/12).
    <section aria-label={label} data-v3-tip-wait="" className="flex flex-col gap-3">
      {stackBack ? <PanelBackLink label={stackBack.label} onClick={stackBack.onClick} /> : <ProfilePanelBack back={back} onBack={onBack} />}
      <div className="rounded-[20px] border border-panel bg-surface-raised p-5">{children}</div>
    </section>
  );
}

/**
 * Le lien de retour du panneau desktop (« ← … », 14px) : celui de la carte de profil, et celui de la
 * fiche d'une communauté (09/11 : revenir à la vue d'avant).
 */
export function PanelBackLink({ label, onClick, className }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'flex items-center gap-1.5 self-start rounded-pill px-2 py-1 text-label text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
        className,
      )}
    >
      <ArrowLeft aria-hidden="true" focusable="false" size={16} />
      {label}
    </button>
  );
}

/** Le retour de la carte de profil du panneau : son texte et son événement (06/11). */
function ProfilePanelBack({ back, onBack }: { back: HomeProfileBack; onBack: () => void }) {
  const t = useTranslations('v3Relations.profile.panelBack');
  const communities = useCommunities();
  const label =
    back.kind === 'community'
      ? t('community', { name: communities.name(back.community) ?? '' })
      : t(back.kind);
  return (
    <PanelBackLink
      label={label}
      onClick={() => {
        trackUmami(
          back.kind === 'fiche'
            ? 'profile_back_to_fiche_click'
            : back.kind === 'list'
              ? 'profile_back_to_list_click'
              : back.kind === 'relations'
                ? 'profile_back_to_relations_click'
                : back.kind === 'search'
                  ? 'profile_back_to_search_click'
                  : 'profile_back_to_feed_click',
        );
        onBack();
      }}
    />
  );
}

export function ProfileSheet({
  item,
  onOpenChange,
  ...content
}: Omit<ProfileSheetContentProps, 'item' | 'subCommunity' | 'supporter' | 'onOpenCommunity' | 'onOpenSubCommunity' | 'onSeeOnMap'> & {
  /** null = fermée. */
  item: ProfileItem | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations('v3Relations');
  const router = useRouter();
  const pathname = usePathname();
  const isDesktop = useIsDesktop();
  const name = item ? contactDisplayName(item, t('row.unnamed')) : '';
  const { sub: subCommunity, supporter } = usePersonCardExtras(item);
  // Une ouverture = la carte qui passe de fermée à ouverte (pas le profil qui arrive ensuite).
  const isOpen = item !== null;
  const { source } = content;
  // Desktop, sur l'accueil (DK3, esquisse D6), sur Relations (DK5, 06/11 : « ← Mes
  // relations ») et sur la Recherche (DK7 : « ← La recherche ») : la carte s'ouvre dans le panneau, à
  // la place de ce qui y était, et sa balise se pose sur la carte, sans la bouger.
  const home = useHomePanel();
  const inPanel = isDesktop && home.profileSlot !== null;
  const instanceId = useId();
  const closeRef = useRef(onOpenChange);
  closeRef.current = onOpenChange;
  // Le nom, lu par le panneau quand une bulle est cliquée pendant que la carte est ouverte (« ← <nom> », 04/12).
  const nameRef = useRef(name);
  nameRef.current = name;
  const { claimProfile, releaseProfile, setProfileMark } = home;
  useEffect(() => {
    if (!inPanel || !isOpen) return;
    // Ouverte depuis un compte influent de la fiche : « ← La fiche ».
    claimProfile(instanceId, () => closeRef.current(false), source === 'community' ? 'fiche' : undefined, source, () => nameRef.current);
    return () => releaseProfile(instanceId);
  }, [inPanel, isOpen, instanceId, source, claimProfile, releaseProfile]);
  const ownsPanel = inPanel && isOpen && home.profile?.id === instanceId;
  // Sur la carte elle-même, pas de bouton (04/11 : on y est déjà) ; dans le panneau non plus
  // (D6 : la balise est déjà sur la carte) ; sans `source` (vitrines), rien.
  const mapAccount = usePersonMapPosition(item, source, inPanel);
  useEffect(() => {
    // Une de mes relations mutuelles non visible sur le graphe (`mine=1`, 128) : la balise porte le nom
    // de la carte. Un abonné seul ou un abonnement seul non consentant n'a pas de balise (10/11).
    if (ownsPanel) setProfileMark(mapAccount && !mapAccount.name ? { ...mapAccount, name } : mapAccount);
  }, [ownsPanel, mapAccount, setProfileMark, name]);
  const mapKey = mapAccount && !inPanel ? mapAccount.key : null;
  const seeOnMap = mapKey
    ? () => {
        if (source) trackUmami('profile_map_click', { source });
        onOpenChange(false);
        router.push(mapAccountHref(mapKey));
      }
    : undefined;
  useEffect(() => {
    if (isOpen && source) trackUmami('profile_card_open', { source });
  }, [isOpen, source]);
  // La fiche de la communauté ou de la sous-communauté, par-dessus la carte (03/11) ; la
  // fermer rend la carte. Une autre personne : la fiche de la précédente ne reste pas.
  const [fiche, setFiche] = useState<(CommunityFicheTarget & { for: string }) | null>(null);
  const shownFiche = fiche && item && fiche.for === item.id ? fiche : null;
  const openFiche = (target: CommunityFicheTarget) => {
    if (!item) return;
    if (source) trackUmami(target.sub ? 'profile_sub_community_open' : 'profile_community_open', { source });
    noteCommunitySheetOrigin('profile');
    // Desktop (DK2) : la fiche s'ouvre dans le panneau de l'accueil (la carte glisse vers sa bulle) ;
    // la carte de profil se ferme. Sur l'accueil, la même page ; ailleurs, l'accueil.
    if (isDesktop) {
      // Sa fiche est déjà là (la même communauté, sur l'accueil) : la carte de profil se ferme et la carte
      // montre la communauté à son échelle (09/11 : cohérent partout), sans autre fiche.
      if (isDesktopHomePath(pathname) && homeSelectionKey(home.selection) === homeSelectionKey(target)) {
        onOpenChange(false);
        home.showSelection();
        return;
      }
      // La flèche de la fiche reviendra à cette carte (09/11) : l'écran qui l'a ouverte la rouvrira.
      if (source) noteProfileBeforeFiche(source, name, pathname, home.selection, home.feedOpen);
      onOpenChange(false);
      router.push(desktopHomeFicheHref(pathname, target));
      return;
    }
    setFiche({ ...target, for: item.id });
  };
  const community = item?.community ?? null;
  // Relations en commun (16/11) : la liste, puis la carte d'une de ses lignes, À LA PLACE du
  // contenu de la carte, dans la même sheet ou le même panneau ; une pile, propre à cette carte.
  const [stack, setStack] = useState<ProfileStack | null>(null);
  const rootId = item?.id ?? null;
  const entries = stackFor(stack, rootId);
  const top: ProfileStackEntry | null = entries.length > 0 ? entries[entries.length - 1] : null;
  const openCommon = (of: ProfileItem) => () => {
    if (rootId === null) return;
    if (source) trackUmami('profile_common_open', { source });
    setStack((current) => pushStack(current, rootId, { kind: 'common', of }));
  };
  const popEntry = () => {
    if (rootId === null || !top) return;
    // Les deux retours, sans `source` (16/11).
    if (source) trackUmami(top.kind === 'common' ? 'profile_common_back_click' : 'profile_back_to_common_click');
    setStack((current) => popStack(current, rootId));
  };
  const stackBack = top
    ? {
        label:
          top.kind === 'common'
            ? contactDisplayName(top.of, t('row.unnamed'))
            : t('profile.commonList.backToList'),
        onClick: popEntry,
      }
    : null;
  useEffect(() => {
    // La carte fermée : la rouvrir repart de la carte elle-même.
    if (rootId === null) setStack(null);
  }, [rootId]);
  const stackBodyRef = useRef<HTMLDivElement>(null);
  const depth = entries.length;
  useEffect(() => {
    // Une autre vue de la pile : on la lit depuis son haut, la flèche de retour prend le focus.
    const node = stackBodyRef.current;
    if (!node) return;
    const scroller = node.closest('[role="dialog"]') ?? scrollRootOf(node);
    scroller?.scrollTo?.({ top: 0 });
    node.querySelector<HTMLElement>('[data-stack-back]')?.focus();
  }, [depth, top]);
  const rootBody = item ? (
    <ProfileSheetContent
      item={item}
      subCommunity={subCommunity}
      supporter={supporter}
      {...content}
      onOpenCommunity={community !== null ? () => openFiche({ community, sub: null }) : undefined}
      onOpenSubCommunity={community !== null && subCommunity ? () => openFiche({ community, sub: subCommunity }) : undefined}
      onSeeOnMap={seeOnMap}
      onOpenCommon={opensCommonRelations(item) ? openCommon(item) : undefined}
      // Dans le panneau, « Ne plus suivre » en lien discret (06/11 : B).
      unfollowLook={inPanel ? 'link' : 'button'}
    />
  ) : null;
  const stackBody = top ? (
    <div ref={stackBodyRef} className="flex flex-col gap-4">
      {/* Dans la sheet, la flèche est dans le contenu ; dans le panneau, à la place de « ← Mes relations ». */}
      {!inPanel && stackBack ? <SheetBackLink label={stackBack.label} onClick={stackBack.onClick} /> : null}
      {top.kind === 'common' ? (
        <CommonRelationsPanel
          key={`common:${top.of.id}`}
          person={top.of}
          source={source}
          onBack={popEntry}
          onOpen={(row) => rootId !== null && setStack((current) => pushStack(current, rootId, { kind: 'profile', item: row }))}
        />
      ) : (
        <StackedProfileCard
          key={`profile:${top.item.id}`}
          item={top.item}
          onOpenCommon={opensCommonRelations(top.item) ? openCommon(top.item) : undefined}
          onOpenFiche={openFiche}
        />
      )}
    </div>
  ) : null;
  const body = stackBody ?? rootBody;
  const panelProfile = ownsPanel ? home.profile : null;
  return (
    <>
      <BottomSheet open={item !== null && !inPanel} onOpenChange={onOpenChange} label={t('profile.label', { name })}>
        {inPanel ? null : (
          <>
            {/* Une vue empilée a sa propre flèche (« ← <nom> ») : une seule à la fois. */}
            {top ? null : <SheetCloseBack label={t('profile.back')} onClick={() => onOpenChange(false)} />}
            {body}
          </>
        )}
      </BottomSheet>
      {panelProfile && home.profileSlot
        ? createPortal(
            <ProfilePanelFrame label={t('profile.label', { name })} back={panelProfile.back} onBack={() => onOpenChange(false)} stackBack={stackBack}>
              {body}
            </ProfilePanelFrame>,
            home.profileSlot,
          )
        : null}
      {shownFiche ? (
        <CommunityFiche
          target={shownFiche}
          onChange={(next) => setFiche({ ...next, for: shownFiche.for })}
          onClose={() => setFiche(null)}
          // « Voir sur la carte → » : la carte des communautés, cadrée et zoomée sur la bulle de la
          // sous-communauté (échelle Clusters) ; la fiche et la carte de profil se ferment.
          onSeeMap={(sub) => {
            setFiche(null);
            onOpenChange(false);
            router.push(`${V3_APP_COMMUNITY_PATH}?${V3_MAP_FOCUS_PARAM}=${sub}`);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * La flèche ← de la carte de profil en sheet (Fanny, 07/12, sur la beta : « pas de ✕ ni de ← pour revenir en
 * arrière » ; puis « mets plutôt ← de l'autre côté », le ✕ à droite tombait sur l'arobase de « Mentionner ») :
 * une carte haute couvre tout l'écran, il ne restait rien à toucher au-dessus d'elle pour la fermer. En haut à
 * gauche, le rond gris du ✕ des sheets Publier / Signaler / Contacter (`SheetHeader`) ; il reste visible quand
 * la carte défile et ferme la carte. Pas sur une vue empilée, qui a déjà sa flèche. Non dessiné. Sans événement
 * (la carte qui se ferme n'en a jamais eu).
 */
function SheetCloseBack({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="sticky top-0 z-10 -mt-4 -ml-4 flex justify-start">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className={clsx(
          'flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-soft text-title',
          'transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
        )}
      >
        <ArrowLeft size={16} weight="bold" aria-hidden focusable="false" />
      </button>
    </div>
  );
}

/**
 * La flèche de retour dans la sheet (mobile) : celle du panneau (`PanelBackLink`), à la couleur du
 * texte de la sheet (le panneau est sur le fond de page, la sheet sur sa surface).
 */
function SheetBackLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      data-stack-back=""
      onClick={onClick}
      className="-ml-2 flex items-center gap-1.5 self-start rounded-pill px-2 py-1 text-label text-strong transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
    >
      <ArrowLeft aria-hidden="true" focusable="false" size={16} />
      {label}
    </button>
  );
}

/** La liste des relations en commun d'une personne, lue à son ouverture (GET /api/my_network/common). */
function CommonRelationsPanel({
  person,
  source,
  onBack,
  onOpen,
}: {
  person: ProfileItem;
  source?: ProfileSource;
  onBack: () => void;
  onOpen: (row: ProfileItem) => void;
}) {
  const common = useCommonRelations(profileIdentityId(person), person.commonProof);
  return (
    <CommonRelationsList
      person={person}
      state={common.state}
      source={source}
      onRetry={common.reload}
      onLoadMore={common.loadMore}
      onOpen={onOpen}
      onBack={onBack}
    />
  );
}

/**
 * La carte d'une ligne de la liste : la carte de profil, sans bouton (c'est une personne que je
 * suis déjà ; suivre et ne plus suivre se font depuis Relations ou sa propre carte), avec sa
 * sous-communauté, son badge et sa propre case « Communs ». Ses étiquettes de communauté et de
 * sous-communauté ouvrent leur fiche comme celles de la carte (16/11 ; on y navigue
 * librement) : par-dessus sur mobile (la fermer rend cette carte), dans le panneau sur desktop.
 */
function StackedProfileCard({
  item,
  onOpenCommon,
  onOpenFiche,
}: {
  item: ProfileItem;
  onOpenCommon?: () => void;
  onOpenFiche: (target: CommunityFicheTarget) => void;
}) {
  const { sub, supporter } = usePersonCardExtras(item);
  const community = item.community;
  return (
    <ProfileSheetContent
      item={item}
      subCommunity={sub}
      supporter={supporter}
      onOpenCommon={onOpenCommon}
      onOpenCommunity={community !== null ? () => onOpenFiche({ community, sub: null }) : undefined}
      onOpenSubCommunity={community !== null && sub ? () => onOpenFiche({ community, sub }) : undefined}
      showRelation
    />
  );
}

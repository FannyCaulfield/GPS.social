'use client';

import clsx from 'clsx';
import { ArrowLeft, ArrowRight, CaretRight, DeviceRotate, Heart, X } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { COMMUNITY_INFLUENCERS_MOBILE, visibleSubCommunities } from '@/lib/v3/communityCard';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { useHoveredSub, useSetHoveredSub } from '@/components/v3/HoveredSub';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { PostAge } from '@/components/v3/feed/FeedPostCard';
import { AccountCardSheets, useAccountCard, type AccountCardLinked, type AccountCardReconnectTargets } from '@/components/v3/relations/AccountCard';
import { NetworkBadges } from '@/components/v3/relations/NetworkBadges';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { OrganisationTag } from '@/components/v3/OrganisationTag';
import { Link, useRouter } from '@/i18n/navigation';
import type { CommunityCardResponse, CommunityInfluencer } from '@/lib/types/community';
import type { FeedPost } from '@/lib/types/feed';
import { MAP_CLUSTERS_REVISION, type GraphMapClustersResponse } from '@/lib/types/graphMap';
import { useReadyTime } from '@/hooks/useReadyTime';
import { apiRequest } from '@/lib/v3/apiRequest';
import { hueColorCss } from '@/lib/v3/map/colors';
import { safeHttpUrl } from '@/lib/v3/feedScreen';
import { feedPostPagePath } from '@/lib/v3/postView';
import { V3_APP_FEED_PATH, V3_COMMUNITY_PARAM, V3_FROM_ONBOARDING_PARAM, V3_FROM_SEARCH_VALUE, V3_SUB_COMMUNITY_PARAM } from '@/lib/v3/routes';
import { searchAccountLabel } from '@/lib/v3/searchScreen';
import { trackUmami, type BadgeSource } from '@/lib/v3/umami';

/**
 * D'où s'ouvre la prochaine fiche (Umami, `community_sheet_open {from}`) : la carte (tap sur une
 * bulle), une carte de profil (son étiquette de communauté ou de sous-communauté, 03/11) ou la
 * fiche elle-même (une sous-communauté, retour à la communauté : pas une ouverture). Posé juste
 * avant le changement d'adresse ou d'état, lu une fois par la fiche qui se monte ; sans lui, la
 * recherche (`&from=search`) ou un lien.
 */
export type CommunitySheetOrigin = 'map' | 'sheet' | 'profile' | 'feed' | 'link' | 'search';
let nextSheetOrigin: CommunitySheetOrigin | null = null;
/**
 * Desktop (DK2) : `feed` — une pastille de communauté du feed du panneau (05/11) ; `link` — un
 * lien explicite (« Voir le feed → » d'une carte de la vue Liste, qui sélectionne la communauté) ; `search`
 * — une carte de communauté de la Recherche, choisie sans attendre la page (17/11).
 */
export function noteCommunitySheetOrigin(origin: CommunitySheetOrigin) {
  nextSheetOrigin = origin;
}

/**
 * Fiche d'une communauté — Figma « Cluster_Sheet » 93:11255 (sur la carte : « C — Vue clusters »
 * 93:9002) : le nom à la couleur de la communauté (Fragment Mono) et une loupe ; « N comptes » et
 * « n % de votre réseau » ; un post ; à gauche la liste des communautés, à droite les comptes
 * influents ; « Rejoins la communauté → » (remplacé ici, voir `onSeeFeed`).
 *
 * Chaque bloc ne s'affiche que si sa donnée est passée. Branchés à l'écran (lot 1, 13/10, par
 * GET /api/communities/card) :
 * - `size` : les comptes du graphe ;
 * - `share` : la part de mes abonnés dans la communauté (le bloc « Communautés de vos followers »
 *   de Relations) ;
 * - `post` : le post le plus populaire de la communauté sur 48 h ;
 * - `onSeeFeed` : « Voir le feed → » (13/10, à la place du « Rejoins la communauté → »
 *   de la maquette : le feed par communauté existe) — ouvre /app/feed sur la pastille de la
 *   communauté. Texte court : « Voir le feed de la communauté → » passait sur deux lignes à
 *   393px (vu sur la beta le 13/10) ;
 * - la croix en haut à droite (`onClose`), à la place de la loupe de la maquette ;
 * - `influencers` (lot 2, migration 067) : les comptes montrables de la communauté les plus
 *   suivis par les membres, avec « suivi par N membres » ; tap → la carte de profil ;
 * - `subCommunities` : le bloc « Sous-communautés » (pas « Communautés » comme la maquette :
 *   13/10), depuis C5 (19/10) les sous-communautés de la version, les plus grosses d'abord ;
 *   un tap ouvre leur fiche (`onOpenSub`) ;
 * - `sub` (C5) : la fiche d'une SOUS-communauté (19/10 : complète, sans le post pour
 *   l'instant) — son nom en titre, sa communauté en pilule dessous (`onOpenCommunity`), ses chiffres ;
 *   la couleur reste celle de la communauté.
 * Un bloc par ligne, sur toute la largeur : la maquette met sous-communautés et comptes influents
 * côte à côte, les pseudos y étaient coupés (vu sur la beta le 13/10). Repris de la maquette
 * (CardCategorySheet 93:6859) malgré ce changement d'ordre : les filets entre les blocs et entre
 * les deux chiffres, les comptes influents en capsules (fond lavande, rayon 12) avec leur avatar —
 * la photo, sinon l'initiale sur la couleur de la communauté —, l'avatar de l'auteur du post.
 * Sans aucun bloc : une ligne « bientôt » (non dessinée).
 *
 * **Les valeurs sont celles du composant du designer, `CardCategorySheet` 93:6859** (13/10 :
 * les couleurs viennent de la maquette) : fond BLANC et liseré haut à la couleur de
 * la communauté, en dark aussi ; titre Fragment Mono 32 et « % » à cette couleur ; chiffres en
 * General Sans 24 (#4a5568) et libellés Medium 13 (#2c2c2c), deux colonnes et un trait au
 * milieu ; capsules des comptes influents au violet à 8 % de la maquette (rayon 8, 52px) — très
 * pâle, un écran peu contrasté peut ne pas le montrer, on garde la valeur du designer ; filets
 * FONCÉS par rapport à la maquette (noir à 40 % au lieu de 20 %) ;
 * pastille de 30px, pseudo Fragment Mono 15, « • », chiffre Medium 12 ; bouton en capsule à la
 * couleur de la communauté, Fragment Mono 20. Seul l'ORDRE change : un bloc par ligne.
 * Écarts assumés : le texte du bouton (« Voir le feed → ») ; le chiffre d'un compte influent est le
 * nombre de membres qui le suivent, pas ses abonnés ; l'initiale d'une pastille suit
 * --color-text-on-hue-N (sombre ou blanc selon le contraste ; blanc dans la maquette,
 * dessinée sur le seul corail). Le texte du bouton aussi (16/11 : le bleu nuit de la maquette ne se
 * lisait pas sur les teintes foncées).
 */
/** Une sous-communauté du bloc de la fiche (C5) : sa clé `C.k` (nom : le catalogue) et sa taille. */
export type CommunitySubCommunity = { key: string; size: number };

export type CommunitySheetProps = {
  community: number;
  size: number | null;
  share?: number | null;
  post?: FeedPost | null;
  /** Horloge de l'écran (ms), pour l'âge du post. */
  now?: number;
  /** Les sous-communautés de la communauté, les plus grosses d'abord (C5). */
  subCommunities?: readonly CommunitySubCommunity[];
  /** C5 : la fiche de cette sous-communauté (`C.k`) plutôt que celle de la communauté. */
  sub?: string | null;
  /** C5 : tap sur une sous-communauté du bloc. */
  onOpenSub?: (key: string) => void;
  /** C5 : tap sur la pilule de la communauté, dans la fiche d'une sous-communauté. */
  onOpenCommunity?: () => void;
  influencers?: readonly CommunityInfluencer[];
  onOpenInfluencer?: (influencer: CommunityInfluencer) => void;
  /** La source de l'événement du badge d'un compte influent (08/12) : `community`, `discover` sur /discover. */
  badgeSource?: BadgeSource;
  onSeeFeed?: () => void;
  /**
   * `/discover` (16/11) : le texte du bouton de la fiche à la place de « Voir le feed → » —
   * « Calculer ma position → », qui mène à l'onboarding.
   */
  ctaLabel?: string;
  /**
   * Le tap sur le post ouvre sa fiche (`/app/post/…`, 30/11) au lieu de son réseau. Les
   * écrans de l'app le passent ; jamais `/discover` (sans compte), ni l'admin.
   */
  openPostInApp?: boolean;
};

/** Le post de la fiche : sa fiche dans l'app (`page`, même onglet), sinon son réseau (nouvel onglet). */
function CommunityPostLink({ page, href, onClick, label, className, children }: { page: string | null; href: string | null; onClick: () => void; label: string; className: string; children: ReactNode }) {
  if (page) {
    return (
      <Link href={page} prefetch={false} onClick={onClick} aria-label={label} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={href ?? undefined} target="_blank" rel="noopener noreferrer" onClick={onClick} aria-label={label} className={className}>
      {children}
    </a>
  );
}

/**
 * Pastille d'un compte — maquette : un rond de 28px (auteur du post) ou 30px (compte influent) à
 * la couleur de la communauté, l'initiale en gras dessus. Ici : la photo du compte quand il y en a
 * une et qu'elle charge, sinon cette initiale. Texte sur la couleur : le token
 * --color-text-on-hue-N (blanc ou sombre selon le contraste ; la maquette, dessinée sur une
 * seule couleur, met du blanc).
 */
const AVATAR_SIZES = { post: 'size-7 text-micro', influencer: 'size-[30px] text-label', panel: 'size-6 text-micro', tile: 'size-full text-body' } as const;

function MiniAvatar({ name, avatarUrl, community, size }: { name: string; avatarUrl: string | null; community: number; size: keyof typeof AVATAR_SIZES }) {
  const style = useCommunities().style(community);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const photoUrl = avatarUrl && avatarUrl !== failedUrl ? avatarUrl : null;
  if (photoUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, comme ContactAvatar.
      <img
        ref={(node) => {
          if (node?.complete && node.naturalWidth === 0) setFailedUrl(photoUrl);
        }}
        src={photoUrl}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(photoUrl)}
        className={clsx('shrink-0 object-cover', size === 'tile' ? 'rounded-field' : 'rounded-pill', AVATAR_SIZES[size])}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'flex shrink-0 items-center justify-center font-body leading-[normal] font-bold',
        size === 'tile' ? 'rounded-field' : 'rounded-pill',
        AVATAR_SIZES[size],
        style?.tag ?? 'bg-interactive-soft text-title',
      )}
    >
      {name.replace(/^@/, '').charAt(0).toUpperCase()}
    </span>
  );
}

// Titres de bloc de la maquette : Fragment Mono 14, capitales.
const BLOCK_TITLE = 'font-display text-label leading-[normal] uppercase';
// Filet entre deux blocs voisins : --color-border-rule, plus foncé que le noir à 20 % de la maquette
// (13/10 : elle ne les voyait pas à l'écran).
const BETWEEN_RULE = '[&>*+*]:border-t [&>*+*]:border-rule';

export function CommunitySheetContent({
  community,
  size,
  share = null,
  post = null,
  now,
  subCommunities = [],
  sub = null,
  onOpenSub,
  onOpenCommunity,
  influencers = [],
  onOpenInfluencer,
  badgeSource = 'community',
  onSeeFeed,
  ctaLabel,
  openPostInApp = false,
  onClose,
  rank = null,
  listCard = false,
  onSeeMap,
  panel = false,
  band = false,
  hoveredSub = null,
  onHoverSub,
  frameless = false,
}: CommunitySheetProps & {
  /** La croix de la fiche. Absente : pas de croix (une carte de la vue Liste). */
  onClose?: () => void;
  /** Vue Liste (C4) : le rang par part de mon réseau, la pastille « 1er » à côté du nom. */
  rank?: number | null;
  /**
   * Une carte de la vue Liste (C4, Figma 93:10157) : le nom en 24px ; en pied « Voir sur la carte → »
   * à gauche (`onSeeMap`, absent sans WebGL) et le bouton du feed en capsule compacte à droite (la
   * maquette : « Rejoindre »).
   */
  listCard?: boolean;
  /**
   * « Voir sur la carte → » : en pied d'une carte de la vue Liste ; dans la fiche d'une
   * sous-communauté ouverte depuis une carte de profil (03/11), le bouton en capsule.
   */
  onSeeMap?: () => void;
  /**
   * Desktop (DK2) : la fiche du panneau de l'accueil (esquisse D2 v2 `134:9012`, sans son dégradé :
   * le fond des posts et une bande à gauche à la couleur, `.v3-fiche`, choisi le 05/11),
   * textes clairs en dark (sombres en light), une pastille de couleur devant le nom ; nom,
   * taille, part de mon réseau, sous-communautés en pilules, comptes influents en lignes ; puis (09/11,
   * le feed détaché de la fiche, sur une remarque du design) le post de la fiche mobile et « Voir le
   * feed de <nom> → » (`onSeeFeed`), qui ouvre son feed dans le panneau.
   */
  panel?: boolean;
  /**
   * Desktop, la vue Liste en mosaïque (DK10) : une carte de la bande de L3 (nom, rang, comptes et
   * part ; dans un bouton, rien que des `span`). Une tuile de la mosaïque (L1), elle, est la fiche du
   * panneau (`panel`) avec `listCard` : le rang à côté du nom et, en pied, « Voir sur la carte → » et
   * « Voir le feed → » (09/11 : le même aspect que la fiche ouverte depuis la carte).
   */
  band?: boolean;
  /**
   * Desktop (DK6, esquisse D7 `139:9193`) : la fiche du panneau liée à la carte — la pilule survolée
   * (ou au focus) le dit (`onHoverSub`, null en sortant) ; la pilule de `hoveredSub` (la bulle survolée
   * sur la carte, ou la pilule elle-même) s'allume. Fiche du panneau seulement.
   */
  hoveredSub?: string | null;
  onHoverSub?: (key: string | null) => void;
  /**
   * Desktop (09/11) : la fiche du panneau sans cadre — ni fond, ni bord, ni bande — posée sur le
   * verre du panneau, à ses couleurs (`.v3-fiche-bare`) ; le post reste une carte de post. Fiche du
   * panneau seulement (pas les tuiles de la mosaïque).
   */
  frameless?: boolean;
}) {
  const t = useTranslations('v3Community');
  const tRelations = useTranslations('v3Relations');
  const format = useFormatter();
  const communities = useCommunities();
  const [imageFailed, setImageFailed] = useState(false);
  // « Voir + » (10/11) : les 5 premières sous-communautés, puis toute la liste dépliée sur
  // place ; « Voir − » replie. Dépliée pour CETTE communauté seulement : une autre fiche repart repliée.
  const [subsOpenFor, setSubsOpenFor] = useState<number | null>(null);
  const subsListId = useId();
  // Nom et teinte : le catalogue de la version en cours (C6). Un numéro hors de la version : rien.
  const communityName = communities.name(community);
  if (!communityName) return null;
  // La fiche d'une sous-communauté (C5) : son nom (sans nom : « Sous-communauté sans nom »), et sa
  // communauté en pilule sous le titre (à la place du nom long de la communauté).
  const title = sub ? (communities.subName(sub) ?? t('subUnnamed')) : communityName;
  // Le nom long sous le titre, quand le titre est le nom court (083, 19/10).
  const description = sub ? null : communities.description(community);
  const inList = listCard;

  const style = communities.style(community);
  const accent = style?.icon;
  const compact = (value: number) => format.number(value, { notation: 'compact', maximumFractionDigits: 1 });
  const picture = post?.media.map((media) => ({ src: safeHttpUrl(media.url), alt: media.alt })).find((media) => media.src);
  const postHref = post ? safeHttpUrl(post.url) : null;
  const postPage = openPostInApp && post ? feedPostPagePath(post) : null;
  const postAuthor = post ? `@${post.handle.replace(/^@/, '')}` : '';
  const subList = sub ? [] : subCommunities;
  const subsView = visibleSubCommunities(subList, subsOpenFor === community);
  const toggleSubs = () => {
    const open = subsView.toggle === 'more';
    trackUmami(open ? 'community_subcommunities_more_click' : 'community_subcommunities_less_click', { community });
    setSubsOpenFor(open ? community : null);
  };
  // La fiche d'une sous-communauté n'a ni post ni bouton du feed : sans part ni comptes influents
  // (pas encore lus), elle garde son nom et sa taille, sans la ligne « bientôt ».
  const bare = !sub && share === null && !post && subList.length === 0 && influencers.length === 0 && !onSeeFeed && !onSeeMap;

  // post-preview de la maquette : l'auteur, l'âge, deux lignes de texte, ♡ et ↻, la vignette à droite.
  const postBlock = post ? (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="flex min-w-0 items-center gap-2.5">
          <MiniAvatar name={postAuthor} avatarUrl={post.avatarUrl} community={community} size="post" />
          <span className="min-w-0 truncate font-display text-field leading-[normal] text-default">{postAuthor}</span>
          <NetworkBadges networks={[post.platform]} />
        </span>
        <PostAge createdAt={post.createdAt} now={now ?? Date.now()} className="font-body text-label leading-[normal] font-medium whitespace-nowrap text-strong" />
        {post.text ? <p className="line-clamp-2 font-body text-label leading-[16px] break-words text-strong">{post.text}</p> : null}
        <span className="flex items-center gap-8 font-body text-label leading-[normal] font-medium text-subtle">
          <span className="inline-flex items-center gap-1">
            <Heart aria-hidden="true" focusable="false" size={20} />
            <span aria-hidden="true">{compact(post.likes)}</span>
            <span className="sr-only">{tRelations('profile.likes', { count: post.likes })}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <DeviceRotate aria-hidden="true" focusable="false" size={20} />
            <span aria-hidden="true">{compact(post.reposts)}</span>
            <span className="sr-only">{tRelations('profile.reposts', { count: post.reposts })}</span>
          </span>
        </span>
      </div>
      {picture?.src && !imageFailed ? (
        <span className={clsx('relative block aspect-[147/123] shrink-0 overflow-hidden rounded-tile bg-surface-sunken', frameless ? 'w-[28%]' : 'w-2/5')}>
          {/* eslint-disable-next-line @next/next/no-img-element -- adresse du CDN Bluesky ou d'une instance quelconque. */}
          <img src={picture.src} alt={picture.alt ?? ''} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setImageFailed(true)} className="absolute inset-0 size-full object-cover" />
        </span>
      ) : null}
    </>
  ) : null;
  // La fiche du panneau sans cadre, dense pour défiler le moins possible (09/11) : une vignette
  // plus étroite, moins de marge autour du post.
  const postFrame = clsx('flex items-center gap-4', frameless ? 'py-3' : 'py-3.5');

  if (band) {
    // Une carte de la bande de L3 : le nom (la pastille à la couleur de la communauté, le nom dans le texte de la
    // fiche : à la couleur de la teinte, un jaune ou un vert clair ne se lisait pas sur la carte blanche ; 16/11),
    // le rang, les comptes et la part.
    return (
      <span className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 font-display text-body leading-[normal] text-tint">
            <span aria-hidden="true" className={clsx('size-2.5 shrink-0 rounded-pill', style?.dot ?? 'bg-interactive')} />
            <span className="min-w-0 truncate">{title}</span>
          </span>
          {rank !== null ? (
            <span aria-label={t('rankLabel', { rank })} className="shrink-0 font-body text-micro leading-[normal] font-bold text-subtle">
              <span aria-hidden="true">{t('rank', { rank })}</span>
            </span>
          ) : null}
        </span>
        {size !== null ? (
          <span className="block truncate font-body text-micro leading-[normal] text-subtle">
            {t('bandStats', { count: size })}
            {share !== null ? ` · ${format.number(share / 100, { style: 'percent', maximumFractionDigits: 0 })}` : ''}
          </span>
        ) : null}
      </span>
    );
  }

  if (panel) {
    // Mesures de D2 v2 (134:9012) : marges de 20px, « COMMUNAUTÉ » 11px (12, le plus petit token), nom
    // Fragment Mono 34 (32, `text-display`), chiffres en gras 22, libellés 13 et 12 à 70 %, pilules à
    // 12 % de blanc (6 × 12, coins ronds, point de 8px), lignes de 38px (fond bleu nuit à 35 %, coins
    // de 12, pastille de 24) ; bord à 35 % de la teinte, coins de 20.
    const tint = { '--v3-tint': hueColorCss(communities.hue(community)) } as CSSProperties;
    const TINT_FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current';
    const tintLabel = 'font-body text-micro leading-[normal] text-tint-muted';
    // Le post de la fiche : sur la fiche blanche, dans son flux ; sans cadre, une carte de post (le fond et
    // les textes des posts du feed, en light et en dark).
    const postCard = frameless ? 'rounded-card border border-panel bg-surface-raised px-4' : '-my-1 rounded-field';
    return (
      <div
        style={tint}
        className={clsx(
          'flex flex-col text-tint',
          frameless ? 'v3-fiche-bare gap-3 px-1 pt-1 pb-2' : 'v3-fiche gap-4 rounded-[20px] border px-5 pt-4 pb-5',
          listCard && 'w-full',
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="m-0 font-body text-micro leading-[normal] tracking-[0.12em] text-tint-muted uppercase">{t(sub ? 'subEyebrow' : 'eyebrow')}</p>
            <h2 className={clsx('flex min-w-0 items-center gap-2.5 font-display leading-[normal] break-words', frameless ? 'text-app-title' : 'text-display')}>
              <span aria-hidden="true" className={clsx('size-3 shrink-0 rounded-pill', style?.dot ?? 'bg-current')} />
              <span className="min-w-0">{title}</span>
              {/* Une tuile de la mosaïque (DK10) : le rang de la liste (la pastille de la vue Liste). */}
              {listCard && rank !== null ? (
                <span aria-label={t('rankLabel', { rank })} className={clsx('shrink-0 self-center rounded-[10px] px-2 py-1 font-body text-label leading-[normal] font-bold', style?.tag ?? 'bg-interactive-soft text-title')}>
                  <span aria-hidden="true">{t('rank', { rank })}</span>
                </span>
              ) : null}
            </h2>
          </div>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className={clsx('-mt-1 -mr-2.5 inline-flex size-10 shrink-0 items-center justify-center rounded-pill text-tint transition-colors duration-150 hover:bg-tint-pill motion-reduce:transition-none', TINT_FOCUS)}
            >
              <X aria-hidden="true" focusable="false" size={20} />
            </button>
          ) : null}
        </div>
        {sub ? (
          <button
            type="button"
            onClick={onOpenCommunity}
            disabled={!onOpenCommunity}
            aria-label={t('openParent', { name: communityName })}
            className={clsx('-mt-2 flex h-[27px] max-w-full items-center gap-1.5 self-start rounded-pill border border-current/40 px-3 text-tint transition-opacity duration-150 hover:opacity-80 disabled:hover:opacity-100 motion-reduce:transition-none', TINT_FOCUS)}
          >
            <span aria-hidden="true" className={clsx('size-2 shrink-0 rounded-pill', style?.dot ?? 'bg-current')} />
            <span className="truncate font-display text-[11px] leading-none font-bold uppercase">{communityName}</span>
          </button>
        ) : null}
        {description ? <p className={clsx('m-0 font-body text-caption leading-[normal] break-words text-tint-muted', frameless ? '-mt-2' : '-mt-3')}>{description}</p> : null}
        {size !== null || share !== null ? (
          // Sans cadre (le panneau, dense) : les deux chiffres sur une ligne, « 86 772 comptes · 37 % de votre réseau ».
          <dl className={clsx('m-0', frameless ? 'flex flex-wrap items-baseline gap-x-5 gap-y-1' : 'grid grid-cols-2 gap-5')}>
            {size !== null ? (
              <div className={clsx('flex min-w-0', frameless ? 'flex-row-reverse items-baseline justify-end gap-1.5' : 'flex-col-reverse')}>
                <dt className="font-body text-caption leading-[normal] text-tint-muted">{t('accounts', { count: size })}</dt>
                <dd className={clsx('m-0 font-body leading-[normal] font-bold', frameless ? 'text-number' : 'text-heading')}>{format.number(size)}</dd>
              </div>
            ) : null}
            {share !== null ? (
              <div className={clsx('flex min-w-0', frameless ? 'flex-row-reverse items-baseline justify-end gap-1.5' : 'flex-col-reverse')}>
                <dt className="font-body text-caption leading-[normal] text-tint-muted">{t('networkShare')}</dt>
                <dd className={clsx('m-0 font-body leading-[normal] font-bold', frameless ? 'text-number' : 'text-heading')}>{format.number(share / 100, { style: 'percent', maximumFractionDigits: 0 })}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {subList.length > 0 ? (
          <section className="flex flex-col gap-1">
            <h3 className={tintLabel}>{t('communities')}</h3>
            <ul id={subsListId} className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {subsView.shown.map((entry) => {
                const label = communities.subName(entry.key) ?? t('subUnnamed');
                return (
                  <li key={entry.key}>
                    <button
                      type="button"
                      onClick={() => onOpenSub?.(entry.key)}
                      // DK6 : survoler (ou parcourir au clavier) une pilule allume sa bulle sur la carte.
                      onPointerEnter={onHoverSub ? () => onHoverSub(entry.key) : undefined}
                      onPointerLeave={onHoverSub ? () => onHoverSub(null) : undefined}
                      onFocus={onHoverSub ? () => onHoverSub(entry.key) : undefined}
                      onBlur={onHoverSub ? () => onHoverSub(null) : undefined}
                      disabled={!onOpenSub}
                      aria-label={t('openSub', { name: label })}
                      data-hovered={hoveredSub === entry.key || undefined}
                      className={clsx(
                        'flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-left font-body text-micro leading-[normal] transition-[opacity,background-color,box-shadow] duration-150 hover:opacity-80 disabled:hover:opacity-100 motion-reduce:transition-none',
                        // DK6 (D7) : la pilule de la bulle survolée sur la carte, allumée à la couleur de sa communauté.
                        hoveredSub === entry.key ? 'bg-[color-mix(in_srgb,var(--v3-tint)_22%,transparent)] ring-[1.5px] ring-[var(--v3-tint)]' : 'bg-tint-pill',
                        TINT_FOCUS,
                      )}
                    >
                      <span aria-hidden="true" className={clsx('size-2 shrink-0 rounded-pill', style?.dot ?? 'bg-current')} />
                      <span>
                        {label}
                        <span aria-hidden="true"> · {compact(entry.size)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {subsView.toggle ? (
              <button
                type="button"
                onClick={toggleSubs}
                aria-expanded={subsView.toggle === 'less'}
                aria-controls={subsListId}
                className={clsx(
                  'self-start rounded-tag font-body text-micro leading-[normal] font-medium underline transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none',
                  TINT_FOCUS,
                )}
              >
                {subsView.toggle === 'more' ? t('subsMore') : t('subsLess')}
              </button>
            ) : null}
          </section>
        ) : null}
        {influencers.length > 0 ? (
          <section className="flex flex-col gap-1">
            <h3 className={tintLabel}>{t('influencers')}</h3>
            {/* Desktop (09/11) : une rangée d'avatars, les 8 comptes sur une ligne — la photo seule ; au
                survol (ou au focus du clavier), le pseudo et « suivi par N » dans une étiquette au-dessus (alignée
                au bord pour les vignettes des bords, pour ne pas sortir du panneau). La fiche du panneau et les
                tuiles de la vue Liste ; mobile : les lignes. */}
            <ul className="m-0 grid list-none grid-cols-8 gap-1.5 p-0">
              {influencers.map((entry, index) => {
                const handle = searchAccountLabel(entry) ?? tRelations('row.unnamed');
                const tipSide = index < 2 ? 'left-0' : index >= influencers.length - 2 ? 'right-0' : 'left-1/2 -translate-x-1/2';
                return (
                  <li key={entry.id} className="flex min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenInfluencer?.(entry)}
                      className={clsx(
                        'group relative flex aspect-square w-full min-w-0 rounded-field bg-tint-row transition-transform duration-150 hover:scale-[1.06] motion-reduce:transition-none motion-reduce:hover:scale-100',
                        TINT_FOCUS,
                      )}
                    >
                      <MiniAvatar name={entry.name?.trim() || handle} avatarUrl={entry.avatarUrl} community={community} size="tile" />
                      <span
                        aria-hidden="true"
                        className={clsx(
                          'pointer-events-none absolute bottom-full z-20 mb-1.5 flex w-max max-w-44 flex-col gap-0.5 rounded-field bg-overlay-strong px-2 py-1.5 text-left text-on-brand opacity-0 shadow-panel transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none',
                          tipSide,
                        )}
                      >
                        <span className="line-clamp-2 font-display text-micro leading-[13px] break-words">{handle}</span>
                        <span className="font-body text-micro leading-[normal] whitespace-nowrap opacity-80">{t('followedBy', { n: compact(entry.followers) })}</span>
                      </span>
                      <span className="sr-only">{t('followers', { count: entry.followers, n: compact(entry.followers) })}</span>
                      <span className="sr-only">{t('openAccount', { name: handle })}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        {/* La fiche du panneau, sans son feed dessous (09/11) : le post de la fiche mobile (sur le fond
            des posts, `.v3-fiche`), puis le bouton du feed, la capsule de la fiche mobile. */}
        {!listCard && post ? (
          postPage || postHref ? (
            <CommunityPostLink
              page={postPage}
              href={postHref}
              onClick={() => trackUmami('community_post_open', { network: post.platform, from: 'sheet' })}
              label={t('postBy', { name: postAuthor })}
              className={clsx(postFrame, postCard, 'transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none', TINT_FOCUS)}
            >
              {postBlock}
            </CommunityPostLink>
          ) : (
            <div className={clsx(postFrame, postCard)}>{postBlock}</div>
          )
        ) : null}
        {!listCard && onSeeFeed ? (
          <button
            type="button"
            onClick={onSeeFeed}
            className={clsx(
              'flex w-full items-center justify-center rounded-pill px-4 py-3 text-center font-display text-body leading-[normal]',
              'transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none',
              TINT_FOCUS,
              style?.tag ?? 'bg-brand text-on-brand',
            )}
          >
            {ctaLabel ?? <>{t('seeFeedOf', { name: communityName })}</>}
          </button>
        ) : null}
        {listCard && (onSeeMap || onSeeFeed) ? (
          // Le pied d'une tuile de la mosaïque (DK10) : celui de la carte de la vue Liste, aux couleurs de la fiche.
          <div className="mt-auto flex items-center justify-between gap-4 pt-1">
            {onSeeMap ? (
              <button type="button" onClick={onSeeMap} className={clsx('inline-flex min-w-0 items-center gap-1.5 rounded-tile font-display text-label leading-[normal] text-tint transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none', TINT_FOCUS)}>
                {t('seeMap')}
                <ArrowRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
              </button>
            ) : null}
            {onSeeFeed ? (
              <button
                type="button"
                onClick={onSeeFeed}
                className={clsx(
                  'ml-auto flex h-10 shrink-0 items-center justify-center rounded-pill px-5 font-display text-body leading-[normal] whitespace-nowrap transition-opacity duration-150 hover:opacity-90 motion-reduce:transition-none',
                  TINT_FOCUS,
                  style?.tag ?? 'bg-brand text-on-brand',
                )}
              >
                {t('seeFeed')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <h2 className={clsx('min-w-0 font-display leading-[normal] break-words', inList ? 'text-stat' : 'text-display', accent)}>{title}</h2>
            {/* rank de la maquette (93:10198) : pastille pleine à la couleur de la communauté, rayon 10,
                gras 14 ; texte --color-text-on-community-N (blanc dans la maquette, dessinée sur le corail). */}
            {rank !== null ? (
              <span
                aria-label={t('rankLabel', { rank })}
                className={clsx('shrink-0 rounded-[10px] px-2 py-1 font-body text-label leading-[normal] font-bold', style?.tag ?? 'bg-interactive-soft text-title')}
              >
                <span aria-hidden="true">{t('rank', { rank })}</span>
              </span>
            ) : null}
          </div>
          {/* La croix à la place de la loupe de la maquette (13/10) : sur un petit téléphone la
              fiche couvre tout l'écran, il lui faut une sortie visible. */}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className="-mr-2.5 inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-default transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
            >
              <X aria-hidden="true" focusable="false" size={24} />
            </button>
          ) : null}
        </div>
        {/* Le nom long, quand le titre est le nom court (083, 19/10 : résumer sans perdre
            l'information) ; non dessiné par la maquette : collé au titre, petit, atténué. */}
        {/* Fiche d'une sous-communauté (C5) : sa communauté, en pilule (la couleur du badge de ma
            communauté), qui ouvre la fiche de la communauté. Non dessinée par la maquette. */}
        {sub ? (
          <button
            type="button"
            onClick={onOpenCommunity}
            disabled={!onOpenCommunity}
            aria-label={t('openParent', { name: communityName })}
            className={clsx(
              '-mt-2 flex h-[27px] max-w-full items-center gap-1.5 self-start rounded-pill border border-current/40 px-3 transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive disabled:hover:opacity-100 motion-reduce:transition-none',
              accent ?? 'text-interactive',
            )}
          >
            <span aria-hidden="true" className={clsx('size-2 shrink-0 rounded-pill', style?.dot ?? 'bg-current')} />
            <span className="truncate font-display text-[11px] leading-none font-bold uppercase">{communityName}</span>
          </button>
        ) : null}
        {description ? (
          <p className="-mt-3 font-body text-label leading-[normal] font-medium break-words text-subtle">{description}</p>
        ) : null}
        {/* Deux colonnes égales, le trait au milieu, comme la maquette (158px + trait sur 364px). */}
        {size !== null || share !== null ? (
          <dl className="grid grid-cols-[1fr_auto_1fr] items-center gap-5">
            <div className="flex min-w-0 flex-col-reverse gap-1">
              {size !== null ? (
                <>
                  <dt className="font-body text-caption leading-[normal] font-medium text-strong">{t('accounts', { count: size })}</dt>
                  <dd className="font-body text-stat leading-[normal] text-default">{format.number(size)}</dd>
                </>
              ) : null}
            </div>
            <span aria-hidden="true" className={clsx('h-[49px] border-l border-rule', (size === null || share === null) && 'invisible')} />
            <div className="flex min-w-0 flex-col-reverse gap-1">
              {share !== null ? (
                <>
                  <dt className="font-body text-caption leading-[normal] font-medium text-strong">{t('networkShare')}</dt>
                  <dd className={clsx('font-body text-stat leading-[normal]', accent)}>{format.number(share / 100, { style: 'percent', maximumFractionDigits: 0 })}</dd>
                </>
              ) : null}
            </div>
          </dl>
        ) : null}
      </div>

      {/* Un bloc par ligne, sur toute la largeur (13/10 : côte à côte comme dans la maquette,
          les pseudos des comptes influents étaient coupés), séparés par le filet de la maquette.
          Pas de filet sous le dernier bloc : dans la maquette rien ne sépare les comptes influents
          du bouton (13/10). */}
      {post || subList.length > 0 || influencers.length > 0 ? (
        <div className={clsx('flex flex-col border-t border-rule', BETWEEN_RULE)}>
          {post && (postPage || postHref) ? (
            <CommunityPostLink
              page={postPage}
              href={postHref}
              onClick={() => trackUmami('community_post_open', { network: post.platform, from: inList ? 'list' : 'sheet' })}
              label={t('postBy', { name: postAuthor })}
              className={clsx(postFrame, 'transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none')}
            >
              {postBlock}
            </CommunityPostLink>
          ) : post ? (
            <div className={postFrame}>{postBlock}</div>
          ) : null}

          {/* Les sous-communautés (C5), les plus grosses d'abord : la pastille de la maquette à la
              couleur de la communauté, le nom, le nombre de comptes ; un tap ouvre leur fiche. */}
          {subList.length > 0 ? (
            <section className="flex flex-col gap-4 py-4">
              <h3 className={clsx('text-strong', BLOCK_TITLE)}>{t('communities')}</h3>
              <ul id={subsListId} className="flex flex-wrap gap-x-5 gap-y-2">
                {subsView.shown.map((entry) => {
                  const label = communities.subName(entry.key) ?? t('subUnnamed');
                  return (
                    <li key={entry.key}>
                      <button
                        type="button"
                        onClick={() => onOpenSub?.(entry.key)}
                        disabled={!onOpenSub}
                        aria-label={t('openSub', { name: label })}
                        className="flex items-center gap-3 rounded-tag text-left font-body text-label leading-[normal] text-strong transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive disabled:hover:opacity-100 motion-reduce:transition-none"
                      >
                        <span aria-hidden="true" className={clsx('size-[17px] shrink-0 rounded-pill', style?.dot ?? 'bg-interactive/30')} />
                        <span>
                          {label}
                          <span aria-hidden="true" className="ml-1.5 font-medium text-subtle">
                            {compact(entry.size)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {subsView.toggle ? (
                <button
                  type="button"
                  onClick={toggleSubs}
                  aria-expanded={subsView.toggle === 'less'}
                  aria-controls={subsListId}
                  className="self-start rounded-tag font-body text-label leading-[normal] font-medium text-subtle underline transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
                >
                  {subsView.toggle === 'more' ? t('subsMore') : t('subsLess')}
                </button>
              ) : null}
            </section>
          ) : null}

          {influencers.length > 0 ? (
            <section className="flex flex-col gap-1 py-4">
              <h3 className={clsx(BLOCK_TITLE, accent)}>{t('influencers')}</h3>
              <ul className="flex flex-col gap-1">
                {/* Mobile : trois lignes, comme la maquette (la route en lit huit pour la mosaïque desktop). */}
                {influencers.slice(0, COMMUNITY_INFLUENCERS_MOBILE).map((entry) => {
                  const handle = searchAccountLabel(entry) ?? tRelations('row.unnamed');
                  return (
                    <li key={entry.id} className="relative">
                      {/* influencer-row de la maquette : capsule de 52px, rayon 8 ; fond --color-interactive-faint.
                          Sans `onOpenInfluencer` : la même capsule, qui n'ouvre rien. Le badge (08/12) est un bouton à
                          part : le bouton de la ligne est étiré sous le contenu (comme `SearchAccountRow`). */}
                      {onOpenInfluencer ? (
                        <>
                          <button
                            type="button"
                            onClick={() => onOpenInfluencer(entry)}
                            aria-label={t('openAccount', { name: handle })}
                            className="absolute inset-0 rounded-tile bg-interactive-faint transition-colors duration-150 hover:bg-interactive-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
                          />
                          <div className="pointer-events-none relative flex h-13 w-full items-center gap-2.5 px-3 py-2">
                            <InfluencerRowBody entry={entry} handle={handle} community={community} compact={compact} badgeSource={badgeSource} />
                            <CaretRight aria-hidden="true" focusable="false" size={16} className="shrink-0 text-interactive" />
                          </div>
                        </>
                      ) : (
                        <div className="flex h-13 w-full items-center gap-2.5 rounded-tile bg-interactive-faint px-3 py-2">
                          <InfluencerRowBody entry={entry} handle={handle} community={community} compact={compact} badgeSource={badgeSource} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {bare ? <p className="font-body text-caption leading-copy text-default">{t('soon')}</p> : null}
      {inList ? (
        // actions de la maquette (93:10253) : « Voir sur la carte → » (Fragment Mono 14, couleur de la
        // communauté) à gauche ; à droite la capsule de 40px (« Rejoindre » dans la maquette, ici
        // « Voir le feed → » comme la fiche), Fragment Mono 16, texte de l’étiquette pleine (`text-on-hue-N`).
        <div className="flex items-center justify-between gap-4 py-4">
          {onSeeMap ? (
            <button
              type="button"
              onClick={onSeeMap}
              className={clsx(
                'inline-flex min-w-0 items-center gap-1.5 rounded-tile font-display text-label leading-[normal] transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
                accent ?? 'text-interactive',
              )}
            >
              {t('seeMap')}
              <ArrowRight aria-hidden="true" focusable="false" size={16} className="shrink-0" />
            </button>
          ) : null}
          {onSeeFeed ? (
            <button
              type="button"
              onClick={onSeeFeed}
              className={clsx(
                'ml-auto flex h-10 shrink-0 items-center justify-center rounded-pill px-5 font-display text-body leading-[normal] whitespace-nowrap',
                'transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
                style?.tag ?? 'bg-brand text-on-brand',
              )}
            >
              {t('seeFeed')}
            </button>
          ) : null}
        </div>
      ) : null}
      {onSeeMap && !inList ? (
        // « Voir sur la carte → » d'une sous-communauté ouverte depuis une carte de profil
        // (03/11) : le bouton du feed de la maquette, même capsule ; non dessiné.
        <button
          type="button"
          onClick={onSeeMap}
          className={clsx(
            'flex w-full items-center justify-center rounded-pill px-4 py-4 text-center font-display text-cta leading-[normal]',
            'transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
            style?.tag ?? 'bg-brand text-on-brand',
          )}
        >
          {t('seeMapCta')}
        </button>
      ) : null}
      {onSeeFeed && !inList ? (
        // Le bouton de la maquette (« Rejoins la communauté → ») : capsule à la couleur de la
        // communauté, texte de l'étiquette pleine, Fragment Mono 20, 16px au-dessus et au-dessous. Pas
        // PrimaryButton, qui est rose à texte blanc.
        <button
          type="button"
          onClick={onSeeFeed}
          className={clsx(
            'flex w-full items-center justify-center rounded-pill px-4 py-4 text-center font-display text-cta leading-[normal]',
            'transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
            // Le texte de l'étiquette pleine (`--color-text-on-hue-N`, blanc ou bleu nuit selon la teinte ;
            // la maquette, dessinée sur une teinte claire, le met en bleu nuit) : lisible sur toutes les
            // teintes (16/11 ; test de contraste `community-hue-contrast.test.ts`).
            style?.tag ?? 'bg-brand text-on-brand',
          )}
        >
          {ctaLabel ?? t('seeFeed')}
        </button>
      ) : null}
    </div>
  );
}

/** Le pseudo (ou le nom), « • » et le nombre de membres qui suivent : le corps d'une ligne de compte influent. */
function InfluencerRowBody({
  entry,
  handle,
  community,
  compact,
  badgeSource,
}: {
  entry: CommunityInfluencer;
  handle: string;
  community: number;
  compact: (value: number) => string;
  badgeSource: BadgeSource;
}) {
  const t = useTranslations('v3Community');
  return (
    <>
      <MiniAvatar name={entry.name?.trim() || handle} avatarUrl={entry.avatarUrl} community={community} size="influencer" />
      <span className="flex min-w-0 flex-1 items-center gap-1.5 whitespace-nowrap">
        <span className="min-w-0 truncate font-display text-field leading-[normal] text-default">{handle}</span>
        {entry.badge ? (
          <MemberBadge badge={entry.badge} name={entry.name?.trim() || handle} source={badgeSource} className="pointer-events-auto" />
        ) : null}
        {/* Une personne morale (08/12) : l'étiquette « Organisation », compacte, avant le nombre de suiveurs. */}
        {entry.level === 'legal' ? <OrganisationTag compact backdrop="surface" /> : null}
        <span aria-hidden="true" className="shrink-0 font-body text-micro leading-[normal] text-strong">
          •
        </span>
        <span aria-hidden="true" className="shrink-0 font-body text-micro leading-[normal] font-medium text-subtle">
          {compact(entry.followers)}
        </span>
        <span className="sr-only">{t('followers', { count: entry.followers, n: compact(entry.followers) })}</span>
      </span>
    </>
  );
}

/**
 * La fiche ouverte à l'arrivée sur /app/communaute?community=<id> (carte de communauté de la
 * recherche, tap sur une bulle). La fermer (croix, Échap, tap hors de la fiche) ramène à la
 * recherche ou laisse sur la carte (`closeHref`).
 *
 * Le nom et le nombre de comptes viennent de la page (affichés tout de suite) ; la part de mes
 * abonnés, le post et les comptes influents arrivent par GET /api/communities/card. Un compte
 * influent ouvre sa carte de profil par-dessus la fiche (`useAccountCard`). Lecture en échec : la fiche reste
 * sur ce qu'elle a, sans message — aucun bloc n'est indispensable.
 *
 * C5 : `&sub=<C.k>` — la fiche d'une sous-communauté (route `…&sub=`, sans post) ; la pilule de sa
 * communauté rouvre la fiche de la communauté ; le bloc « Sous-communautés » d'une communauté ouvre
 * celle d'une sous-communauté. Les deux restent sur la page (`basePath`), `from=search` gardé.
 * Une sous-communauté n'a pas de feed : sa fiche n'a pas « Voir le feed → » (03/11) ; sur la
 * carte, la carte glisse déjà vers elle, pas de « Voir sur la carte → » non plus.
 */
export function CommunitySheet({
  community,
  sub = null,
  subCommunities = [],
  size,
  linked,
  reconnect,
  closeHref,
  basePath,
  fromSearch = false,
}: Pick<CommunitySheetProps, 'community' | 'size' | 'sub' | 'subCommunities'> & {
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  /** Où mène la fermeture : la recherche si l'on vient d'elle, sinon la carte, sans `?community=`. */
  closeHref: string;
  /** La page qui porte la fiche (C5 : passer d'une communauté à une sous-communauté et retour). */
  basePath: string;
  /** Ouverte depuis la recherche (`&from=search`) : gardé en passant d'une fiche à l'autre. */
  fromSearch?: boolean;
}) {
  const router = useRouter();
  const from = fromSearch ? `&${V3_FROM_ONBOARDING_PARAM}=${V3_FROM_SEARCH_VALUE}` : '';
  return (
    <CommunitySheetFrame
      community={community}
      sub={sub}
      subCommunities={subCommunities}
      size={size}
      linked={linked}
      reconnect={reconnect}
      fromSearch={fromSearch}
      onOpenFiche={(key) =>
        router.replace(`${basePath}?${V3_COMMUNITY_PARAM}=${community}${key ? `&${V3_SUB_COMMUNITY_PARAM}=${key}` : ''}${from}`, { scroll: false })
      }
      // Fermer rend la page d'où l'on vient : la recherche, qui a gardé la saisie et ses listes
      // (13/10), ou la carte, recentrée sur la communauté.
      onClose={() => router.replace(closeHref, { scroll: false })}
    />
  );
}

/** La fiche ouverte par une carte de profil (03/11) : une communauté, ou une de ses sous-communautés. */
export type CommunityFicheTarget = { community: number; sub: string | null };

/**
 * La fiche ouverte PAR-DESSUS une carte de profil, sur tout écran (Relations, Feeds, recherche,
 * fiche, carte ; 03/11) : tap sur l'étiquette de communauté ou de sous-communauté de la
 * carte. La fermer rend la carte de profil, l'écran n'a pas bougé. Passer de la sous-communauté à sa
 * communauté (la pilule) et retour (le bloc « Sous-communautés ») change la fiche sans changer
 * d'adresse (`onChange`). La communauté : « Voir le feed → », comme sur la carte ; la
 * sous-communauté : « Voir sur la carte → » (`onSeeMap`), pas de feed. Les sous-communautés du bloc
 * sont lues par la route de la carte (la même réponse, en cache dans le navigateur) ; les réseaux
 * liés de la personne, par le layout (`useViewerAccounts`).
 */
export function CommunityFiche({
  target,
  onChange,
  onClose,
  onSeeMap,
}: {
  target: CommunityFicheTarget;
  onChange: (next: CommunityFicheTarget) => void;
  onClose: () => void;
  onSeeMap: (sub: string) => void;
}) {
  const { linked, reconnect } = useViewerAccounts();
  const communities = useCommunities();
  const subCommunities = useSubCommunitiesOf(target.sub ? null : target.community, communities.version);
  return (
    <CommunitySheetFrame
      key={`${target.community}:${target.sub ?? ''}`}
      community={target.community}
      sub={target.sub}
      subCommunities={subCommunities}
      size={null}
      linked={linked}
      reconnect={reconnect}
      onOpenFiche={(key) => onChange({ community: target.community, sub: key })}
      onClose={onClose}
      onSeeMap={target.sub ? () => onSeeMap(target.sub!) : undefined}
    />
  );
}

/** Les sous-communautés d'une communauté, les plus grosses d'abord (le bloc de sa fiche) ; illisibles : aucune. */
function useClustersOf(enabled: boolean, version: number | null): GraphMapClustersResponse['clusters'] | null {
  const [read, setRead] = useState<{ version: number; clusters: GraphMapClustersResponse['clusters'] } | null>(null);
  useEffect(() => {
    if (!enabled || version === null) return;
    let cancelled = false;
    void apiRequest<GraphMapClustersResponse>(`/api/graph/v3/map/clusters?v=${version}&r=${MAP_CLUSTERS_REVISION}`).then((result) => {
      if (!cancelled) setRead({ version, clusters: result.ok ? (result.data.clusters ?? []) : [] });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, version]);
  if (!enabled || !read || read.version !== version) return null;
  return read.clusters;
}

function useSubCommunitiesOf(community: number | null, version: number | null): CommunitySubCommunity[] {
  const clusters = useClustersOf(community !== null, version);
  if (community === null || !clusters) return [];
  return clusters
    .filter((c) => c.community === community)
    .sort((a, b) => b.size - a.size)
    .map((c) => ({ key: c.key, size: c.size }));
}

/**
 * Les sous-communautés de toutes les communautés de la version, les plus grosses d'abord (la vue
 * Liste en mosaïque, DK10) : la même lecture que la fiche (la route des disques de l'échelle
 * Clusters, celle que la carte lit déjà), une fois pour toutes les tuiles.
 */
export function useAllSubCommunities(enabled: boolean): ReadonlyMap<number, CommunitySubCommunity[]> {
  const clusters = useClustersOf(enabled, useCommunities().version);
  return useMemo(() => {
    const byCommunity = new Map<number, CommunitySubCommunity[]>();
    for (const c of [...(clusters ?? [])].sort((a, b) => b.size - a.size)) {
      const list = byCommunity.get(c.community) ?? [];
      list.push({ key: c.key, size: c.size });
      byCommunity.set(c.community, list);
    }
    return byCommunity;
  }, [clusters]);
}

/**
 * Le corps commun des deux fiches (par l'adresse, par-dessus une carte de profil) : la lecture de
 * GET /api/communities/card, la mesure, la carte de profil des comptes influents.
 */
function CommunitySheetFrame({
  community,
  sub = null,
  subCommunities = [],
  size,
  linked,
  reconnect,
  fromSearch = false,
  onOpenFiche,
  onClose,
  onSeeMap,
}: Pick<CommunitySheetProps, 'community' | 'size' | 'sub' | 'subCommunities'> & {
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  fromSearch?: boolean;
  /** Passer à une sous-communauté (`key`) ou revenir à la communauté (null). */
  onOpenFiche: (key: string | null) => void;
  onClose: () => void;
  onSeeMap?: () => void;
}) {
  const t = useTranslations('v3Community');
  const communities = useCommunities();
  const router = useRouter();
  const [open, setOpen] = useState(true);
  const [card, setCard] = useState<{ data: CommunityCardResponse; at: number } | null>(null);
  const [reads, setReads] = useState(0);
  // La carte de profil d'un compte influent s'ouvre par-dessus la fiche ; un suivi lancé d'ici
  // qui se termine fait relire la fiche (les statuts ont changé).
  const account = useAccountCard({ linked, reconnect, returnTo: 'community', source: 'community', onFollowEnded: () => setReads((value) => value + 1) });

  useEffect(() => {
    let cancelled = false;
    const subQuery = sub ? `&${V3_SUB_COMMUNITY_PARAM}=${sub}` : '';
    void apiRequest<CommunityCardResponse>(`/api/communities/card?community=${community}${subQuery}`, { cache: 'no-store' }).then((result) => {
      if (!cancelled && result.ok) setCard({ data: result.data, at: Date.now() });
    });
    return () => {
      cancelled = true;
    };
  }, [community, sub, reads]);

  // Umami (02/12) : le temps d'attente de la fiche, de son ouverture à sa lecture (`perf_community_ready_*`,
  // `perf_sub_community_ready_*`) ; une fois par fiche montée, pas après un suivi qui la fait relire.
  useReadyTime(sub ? 'sub_community' : 'community', { ready: card !== null, data: sub ? { community, sub } : { community } });

  // Une ouverture par fiche montée (la page la remonte à chaque communauté ou sous-communauté).
  useEffect(() => {
    const origin = nextSheetOrigin;
    nextSheetOrigin = null;
    if (origin === 'sheet') return;
    trackUmami('community_sheet_open', { community, ...(sub ? { sub } : {}), from: origin ?? (fromSearch ? 'search' : 'link') });
  }, [community, sub, fromSearch]);

  const name = communities.name(community);
  if (!name) return null;
  const influencers = card?.data.influencers ?? [];
  const label = sub ? t('subSheetLabel', { name: communities.subName(sub) ?? t('subUnnamed') }) : t('sheetLabel', { name });
  const openFiche = (key: string | null) => {
    if (key) trackUmami('community_sub_open', { community, sub: key });
    else trackUmami('community_parent_open', { community });
    noteCommunitySheetOrigin('sheet');
    onOpenFiche(key);
  };

  // Fermer : croix, Échap, tap hors de la fiche.
  const close = () => {
    trackUmami('community_sheet_close', { community, ...(sub ? { sub } : {}) });
    setOpen(false);
    onClose();
  };

  return (
    <>
      <BottomSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        label={label}
        // Maquette (CardCategorySheet 93:6859) : fond blanc (en dark aussi), liseré haut à la couleur de
        // la communauté, coins de 16px, 24px de marge sur les côtés. Les `!` l'emportent sur les
        // valeurs des autres sheets (fond lavande en light, coins de 32px, marges de 32px).
        className={clsx('rounded-t-card! border-t bg-surface-raised! px-6!', communities.style(community)?.ring)}
      >
        <CommunitySheetContent
          community={community}
          sub={sub}
          subCommunities={subCommunities}
          size={card?.data.size ?? size}
          share={card?.data.share ?? null}
          // La fiche d'une sous-communauté n'a pas de post (un prochain chantier, 19/10).
          post={sub ? null : (card?.data.post ?? null)}
          openPostInApp
          now={card?.at}
          influencers={influencers}
          onOpenInfluencer={account.open}
          onOpenSub={(key) => openFiche(key)}
          onOpenCommunity={() => openFiche(null)}
          // Une sous-communauté n'a pas de feed (03/11) : pas de bouton sur sa fiche.
          onSeeFeed={
            sub
              ? undefined
              : () => {
                  trackUmami('community_feed_click', { community, from: 'sheet' });
                  router.push(`${V3_APP_FEED_PATH}?${V3_COMMUNITY_PARAM}=${community}`);
                }
          }
          onSeeMap={
            sub && onSeeMap
              ? () => {
                  trackUmami('community_map_click', { community, sub });
                  setOpen(false);
                  onSeeMap();
                }
              : undefined
          }
          onClose={close}
        />
      </BottomSheet>
      <AccountCardSheets sheets={account.sheets} />
    </>
  );
}

/**
 * Desktop (DK2) : le contenu de GET /api/communities/card pour la communauté (ou la sous-communauté)
 * choisie sur l'accueil — lu par le panneau, qui le donne à la fiche teintée et à sa barre réduite.
 * Lecture en échec : rien (la fiche garde son nom) ; `reload` après un suivi lancé depuis la fiche.
 */
export function useCommunityCard(target: { community: number; sub: string | null } | null): {
  card: { data: CommunityCardResponse; at: number } | null;
  reload: () => void;
} {
  const community = target?.community ?? null;
  const sub = target?.sub ?? null;
  const [read, setRead] = useState<{ key: string; data: CommunityCardResponse; at: number } | null>(null);
  const [reads, setReads] = useState(0);
  const key = community === null ? null : `${community}:${sub ?? ''}`;
  useEffect(() => {
    if (community === null || key === null) return;
    let cancelled = false;
    const subQuery = sub ? `&${V3_SUB_COMMUNITY_PARAM}=${sub}` : '';
    void apiRequest<CommunityCardResponse>(`/api/communities/card?community=${community}${subQuery}`, { cache: 'no-store' }).then((result) => {
      if (!cancelled && result.ok) setRead({ key, data: result.data, at: Date.now() });
    });
    return () => {
      cancelled = true;
    };
  }, [community, sub, key, reads]);
  return { card: read && read.key === key ? { data: read.data, at: read.at } : null, reload: () => setReads((value) => value + 1) };
}

/** Les sous-communautés d'une communauté, pour la fiche du panneau (la route de la carte, en cache). */
export function useCommunitySubCommunities(community: number | null): CommunitySubCommunity[] {
  return useSubCommunitiesOf(community, useCommunities().version);
}

/**
 * Desktop (DK2, esquisse D2 v2) : la fiche de la communauté choisie, en haut du panneau de l'accueil
 * — la variante teintée de `CommunitySheetContent`, dans le flux (pas une sheet : elle ne bloque
 * pas la carte). Le panneau la remonte à chaque communauté ou sous-communauté (`key`).
 *
 * Umami, les noms de la fiche mobile : `community_sheet_open` à l'ouverture (`from` : `map`, `feed`
 * — une pastille du feed —, `profile`, `link`, ou `search` quand on arrive de la recherche), rien
 * en passant d'une fiche à l'autre (`community_sub_open`, `community_parent_open`) ; la fermeture
 * est comptée par le panneau (`community_sheet_close`).
 */
export function CommunityPanelFiche({
  community,
  sub,
  subCommunities,
  card,
  linked,
  reconnect,
  fromSearch = false,
  onOpenFiche,
  onClose,
  onFollowEnded,
  onSeeFeed,
}: {
  community: number;
  sub: string | null;
  subCommunities: readonly CommunitySubCommunity[];
  card: { data: CommunityCardResponse; at: number } | null;
  /** « Voir le feed de <nom> → » (09/11) : le feed de la communauté (celui de sa communauté pour une sous-communauté). */
  onSeeFeed?: () => void;
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  /** L'adresse d'arrivée porte `&from=search` (« Voir sur la carte → » de la recherche). */
  fromSearch?: boolean;
  /** Passer à une sous-communauté (`key`) ou revenir à la communauté (null). */
  onOpenFiche: (key: string | null) => void;
  onClose: () => void;
  onFollowEnded: () => void;
}) {
  const t = useTranslations('v3Community');
  const communities = useCommunities();
  const account = useAccountCard({ linked, reconnect, returnTo: 'community', source: 'community', onFollowEnded });
  // DK6 : la pilule survolée et la bulle de la carte, liées ; la fiche partie, plus rien d'allumé.
  const hoveredSub = useHoveredSub();
  const setHoveredSub = useSetHoveredSub();
  useEffect(() => () => setHoveredSub(null), [setHoveredSub]);
  // Umami (02/12) : le temps d'attente de la fiche du panneau, de son ouverture à sa lecture par
  // `useCommunityCard` ; rien si elle était déjà lue.
  useReadyTime(sub ? 'sub_community' : 'community', { ready: card !== null, enabled: card === null, data: sub ? { community, sub } : { community } });

  useEffect(() => {
    const origin = nextSheetOrigin;
    nextSheetOrigin = null;
    if (origin === 'sheet') return;
    trackUmami('community_sheet_open', { community, ...(sub ? { sub } : {}), from: origin ?? (fromSearch ? 'search' : 'link') });
  }, [community, sub, fromSearch]);

  const name = communities.name(community);
  if (!name) return null;
  const label = sub ? t('subSheetLabel', { name: communities.subName(sub) ?? t('subUnnamed') }) : t('sheetLabel', { name });
  const openFiche = (key: string | null) => {
    if (key) trackUmami('community_sub_open', { community, sub: key });
    else trackUmami('community_parent_open', { community });
    noteCommunitySheetOrigin('sheet');
    onOpenFiche(key);
  };
  return (
    <>
      <section aria-label={label}>
        <CommunitySheetContent
          panel
          frameless
          community={community}
          sub={sub}
          subCommunities={sub ? [] : subCommunities}
          size={card?.data.size ?? null}
          share={card?.data.share ?? null}
          influencers={card?.data.influencers ?? []}
          onOpenInfluencer={account.open}
          // Le post de la fiche mobile (une sous-communauté n'en a pas, 19/10) et le bouton du feed.
          post={sub ? null : (card?.data.post ?? null)}
          openPostInApp
          now={card?.at}
          onSeeFeed={onSeeFeed}
          onOpenSub={(key) => {
            setHoveredSub(null);
            openFiche(key);
          }}
          onOpenCommunity={() => openFiche(null)}
          onClose={onClose}
          hoveredSub={hoveredSub}
          onHoverSub={setHoveredSub}
        />
      </section>
      <AccountCardSheets sheets={account.sheets} />
    </>
  );
}

/**
 * Desktop (DK2, esquisse D3 v2 `134:9920`) : la fiche réduite, collée en haut du panneau quand la
 * fiche est partie au défilement — une barre de 64px (coins de 16) au fond de la fiche (`.v3-fiche`) : le
 * nom (Fragment Mono 22), « N comptes · n % de votre réseau » (12px), ✕. Un clic ailleurs que sur ✕
 * ne fait rien (non dessiné).
 */
export function CommunityPanelBar({
  community,
  sub,
  size,
  share,
  onClose,
  onBack,
}: {
  community: number;
  sub: string | null;
  size: number | null;
  share: number | null;
  onClose: () => void;
  /** Le feed ouvert (09/11) : « ← » vers la fiche, avant le nom. */
  onBack?: () => void;
}) {
  const t = useTranslations('v3Community');
  const format = useFormatter();
  const communities = useCommunities();
  const name = communities.name(community);
  if (!name) return null;
  const title = sub ? (communities.subName(sub) ?? t('subUnnamed')) : name;
  const tint = { '--v3-tint': hueColorCss(communities.hue(community)) } as CSSProperties;
  const stats = [
    size !== null ? `${format.number(size)} ${t('accounts', { count: size })}` : null,
    share !== null ? `${format.number(share / 100, { style: 'percent', maximumFractionDigits: 0 })} ${t('networkShare')}` : null,
  ].filter((part): part is string => part !== null);
  return (
    <section
      aria-label={t('barLabel', { name: title })}
      style={tint}
      className={clsx('v3-fiche flex min-h-16 items-center gap-3 rounded-card border py-2 pr-2 text-tint', onBack ? 'pl-1.5' : 'pl-4')}
    >
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label={t('backToFiche', { name: title })}
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-pill text-tint transition-colors duration-150 hover:bg-tint-pill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current motion-reduce:transition-none"
        >
          <ArrowLeft aria-hidden="true" focusable="false" size={20} />
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="m-0 flex min-w-0 items-center gap-2 font-display text-heading leading-[normal]">
          <span aria-hidden="true" className={clsx('size-2.5 shrink-0 rounded-pill', communities.style(community)?.dot ?? 'bg-current')} />
          <span className="truncate">{title}</span>
        </p>
        {stats.length > 0 ? <p className="m-0 truncate font-body text-micro leading-[normal] text-tint-muted">{stats.join(' · ')}</p> : null}
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('close')}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-pill text-tint transition-colors duration-150 hover:bg-tint-pill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current motion-reduce:transition-none"
      >
        <X aria-hidden="true" focusable="false" size={20} />
      </button>
    </section>
  );
}

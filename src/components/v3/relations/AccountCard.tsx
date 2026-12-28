'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { useFollowJob } from '@/hooks/useFollowJob';
import { useRouter } from '@/i18n/navigation';
import type { OnboardingNetworkId } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { ErrorCode } from '@/lib/client-errors';
import type { FeedPost } from '@/lib/types/feed';
import type { FeedPlatform } from '@/lib/types/feedActions';
import type { SearchAccount, SearchProfile, SearchProfileResponse } from '@/lib/types/search';
import { startReadyTime } from '@/hooks/useReadyTime';
import { apiRequest } from '@/lib/v3/apiRequest';
import { markAppReturn, type AppReturnTarget } from '@/lib/v3/appReturn';
import { followNetworksLabel } from '@/lib/v3/feedAuthor';
import { feedErrorCanRetry } from '@/lib/v3/feedScreen';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { searchProfileAction, searchProfileFollowId, searchProfileMayFollow, searchProfilePlaceholder, searchProfileUrl } from '@/lib/v3/searchScreen';
import { trackUmami, type ProfileSource } from '@/lib/v3/umami';
import { useProfileReturn } from '@/hooks/useProfileReturn';
import { rememberProfileOpen } from '@/lib/v3/ficheBack';
import { FollowJobSheet } from './FollowJobSheet';
import { ProfileSheet, type ProfileSheetAction } from './ProfileSheet';
import { UnfollowSheets, useProfileUnfollow } from './UnfollowSheets';

/**
 * La carte de profil d'un compte trouvé hors de mes listes — un résultat de la recherche, un
 * compte influent d'une fiche de communauté — et son suivi. Sorti de SearchScreen le 13/10 pour
 * servir aux deux.
 *
 * - `open(account)` : la carte de Relations (ProfileSheet). Depuis S8 la ligne ne porte plus les
 *   comptes de la personne : la carte s'ouvre aussitôt sur ce que la ligne sait (pseudo, photo,
 *   communauté, relation), puis lit GET /api/search/profile — les comptes, « Communs », le
 *   bouton et le dernier post, dans la même réponse. Une carte déjà lue pendant la visite n'est pas
 *   relue (chaque lecture compte dans le quota de 500 cartes par jour) ; un suivi lancé d'ici
 *   vide cette mémoire (les statuts ont changé).
 * - Lecture en échec ou quota atteint (ERR_SEARCH_PROFILE_QUOTA) : le message et son code DANS
 *   la carte, « Réessayer » si le code s'y prête. Pas de carte pour la personne
 *   (`profile: null`) : la carte reste sur la ligne, sans bouton.
 * - Bouton selon `searchProfileAction` (les règles de la carte du feed, F8) : « Suivre » /
 *   « Suivre en retour » → le job de follow de Relations, entrée `searchAccount`, et sa sheet
 *   (FollowJobSheet) ; « Connecter … pour suivre » et la reconnexion → le détour par
 *   l'onboarding, retour sur `returnTo`. Pas de bouton : personne morale non membre sans
 *   Bluesky ni Mastodon (avec : suivie par sa clé, 209), relation
 *   non montrable, compte déjà suivi.
 * - `followMany(identityIds)` : suivre une liste d'un coup (la sélection du « @ » de la carte, C3),
 *   même job et même sheet ; « Réessayer » rejoue la même liste.
 * - « Ne plus suivre » (U3) : quand la personne est suivie, le bouton secondaire de la carte, sa
 *   confirmation et la sheet du retrait (`useProfileUnfollow`). À la fin, la mémoire des cartes
 *   est vidée et `onFollowEnded` relit l'écran, comme après un suivi.
 * - `onFollowEnded` : un job lancé d'ici vient de finir — suivi ou retrait (l'écran relit ses listes).
 * - `onFollowClick` : pour la mesure de l'écran. La fin du job émet toujours
 *   `relations_follow_job_end`, comme depuis Relations et Feeds.
 * - `source` : l'écran de la carte, pour Umami (ouverture, liens, « Ne plus suivre » ; 30/10).
 */
type ReconnectTarget = { networkId: OnboardingNetworkId; input: string };
export type AccountCardReconnectTargets = Partial<Record<FeedPlatform, ReconnectTarget>>;
export type AccountCardLinked = Record<FeedPlatform, boolean>;

export function useAccountCard({
  linked,
  reconnect,
  returnTo,
  source,
  onFollowEnded,
  onFollowClick,
  onReopen,
  enabled = true,
}: {
  linked: AccountCardLinked;
  reconnect: AccountCardReconnectTargets;
  returnTo: AppReturnTarget;
  source: ProfileSource;
  onFollowEnded?: () => void;
  onFollowClick?: (networks: FeedPlatform | 'both', back: boolean) => void;
  /**
   * Desktop (09/11) : la carte rouverte par la flèche d'une fiche ouverte depuis son étiquette de
   * communauté (`useProfileReturn`) — l'écran y ajoute ce qui va avec (la Recherche : sa ligne allumée).
   */
  onReopen?: (account: SearchAccount) => void;
  /**
   * À false (`/discover`, la carte sans compte, qui n'ouvre jamais de carte de profil) : ni le job de suivi
   * ni le retrait en cours ne sont lus (des routes connectées).
   */
  enabled?: boolean;
}) {
  const tFeed = useTranslations('v3Feed');
  const tSearch = useTranslations('v3Search');
  const locale = useLocale();
  const router = useRouter();

  const [opened, setOpened] = useState<{ account: SearchAccount; at: number } | null>(null);
  // La lecture de la carte ouverte : le profil (null = pas de carte pour cette personne) ou un code.
  const [read, setRead] = useState<{ id: string; profile: SearchProfile | null; lastPost: FeedPost | null; code: ErrorCode | null } | null>(null);
  // Les cartes déjà lues pendant la visite, par clé de ligne.
  const profiles = useRef(new Map<string, { profile: SearchProfile | null; lastPost: FeedPost | null }>());
  // La réponse d'une carte fermée ou remplacée entre-temps est ignorée.
  const current = useRef<string | null>(null);
  const quotaTracked = useRef(false);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const [jobSheetOpen, setJobSheetOpen] = useState(false);
  // Un job lancé ailleurs (Relations, Feeds, reconnexion automatique) ne fait rien apparaître ici.
  // Ce qui a été lancé d'ici, pour « Réessayer » : une personne, ou une liste (le « @ » de la carte).
  const followedHere = useRef<{ one: string } | { many: string[] } | null>(null);
  const followJob = useFollowJob({
    enabled,
    onEnded: (job) => {
      if (!followedHere.current) return;
      trackUmami('relations_follow_job_end', { state: job.state });
      setJobSheetOpen(true);
      profiles.current.clear();
      onFollowEnded?.();
    },
  });

  const load = useCallback((id: string) => {
    const known = profiles.current.get(id);
    if (known !== undefined) {
      setRead({ id, ...known, code: null });
      return;
    }
    setRead(null);
    // Umami (02/12) : le temps d'attente de la carte, du tap à sa lecture (`perf_profile_ready_*`) ; une
    // carte déjà lue pendant la visite s'affiche sans attente, rien ne part.
    const timer = startReadyTime('profile');
    void apiRequest<SearchProfileResponse>(searchProfileUrl(id), { cache: 'no-store' }).then((result) => {
      if (current.current !== id) {
        timer.cancel();
        return;
      }
      if (!result.ok) {
        timer.cancel();
        // Le quota des cartes atteint : mesuré une fois par écran.
        if (result.code === 'ERR_SEARCH_PROFILE_QUOTA' && !quotaTracked.current) {
          quotaTracked.current = true;
          trackUmami('search_quota_profile_reached');
        }
        setRead({ id, profile: null, lastPost: null, code: result.code });
        return;
      }
      const found = { profile: result.data.profile, lastPost: result.data.lastPost ?? null };
      profiles.current.set(id, found);
      setRead({ id, ...found, code: null });
      timer.done({ source: sourceRef.current });
    });
  }, []);

  const close = () => {
    current.current = null;
    setOpened(null);
  };

  const followAccount = async (identityId: string) => {
    followedHere.current = { one: identityId };
    close();
    const result = await followJob.startSearchAccount(identityId);
    if (result === 'started' || result === 'error') setJobSheetOpen(true);
  };

  const followMany = async (identityIds: string[]) => {
    followedHere.current = { many: identityIds };
    close();
    const result = await followJob.startMapAccounts(identityIds);
    if (result === 'started' || result === 'error') setJobSheetOpen(true);
    return result;
  };

  const unfollow = useProfileUnfollow({
    linked,
    source,
    enabled,
    onEnded: () => {
      profiles.current.clear();
      onFollowEnded?.();
    },
    onReconnect: (network) => void reconnectNetwork(network),
  });

  const connectNetwork = () => {
    markAppReturn(returnTo);
    router.push(V3_NETWORK_PATH);
  };

  const reconnectNetwork = async (network: FeedPlatform) => {
    markAppReturn(returnTo);
    const target = reconnect[network];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    // Handle ou instance inconnus ou refusés : le choix du réseau, avec le même retour.
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const account = opened?.account ?? null;
  const loaded = account && read?.id === account.id ? read : null;
  const profile = loaded?.profile ?? null;
  const errorCode = loaded?.code ?? null;
  // Le dernier post vient avec le profil (un post désigne un compte : sous le quota des cartes).
  const lastPost = profile ? (loaded?.lastPost ?? null) : null;
  const jobReauth = followJob.job?.state === 'needs_reauth' && followJob.job.reauthProvider ? [followJob.job.reauthProvider] : [];
  // Une personne morale qui n'est pas membre se suit par sa clé de suivi (209).
  const followId = profile ? searchProfileFollowId(profile) : null;
  const action = profile
    ? searchProfileAction(profile, linked, {
        needsReauth: jobReauth,
        pending: followId !== null && followJob.pendingIdentityIds.has(followId),
      })
    : null;
  const button: ProfileSheetAction | null =
    account && !loaded
      ? searchProfileMayFollow(account)
        ? { label: tFeed('author.loading'), onClick: () => undefined, loading: true }
        : null
      : account && errorCode
        ? feedErrorCanRetry(errorCode)
          ? { label: tSearch('retry'), onClick: () => load(account.id) }
          : null
        : !action || action.kind === 'none'
      ? null
      : action.kind === 'follow'
        ? followId
          ? {
              label: tFeed(action.back ? 'author.followBack' : 'author.follow'),
              onClick: () => {
                onFollowClick?.(followNetworksLabel(action.networks), action.back);
                void followAccount(followId);
              },
            }
          : null
        : action.kind === 'pending'
          ? { label: tFeed('author.pending'), onClick: () => undefined, disabled: true }
          : action.kind === 'connect'
            ? { label: tFeed('author.connect', { network: tFeed(`networks.${action.network}`) }), onClick: connectNetwork }
            : { label: tFeed('author.reconnect', { network: tFeed(`networks.${action.network}`) }), onClick: () => void reconnectNetwork(action.network) };

  // La carte ouverte est notée (la flèche d'une fiche la rouvrira) ; rouverte, sans événement d'ouverture.
  const open = (next: SearchAccount) => {
    current.current = next.id;
    rememberProfileOpen(source, 'account-card', next.id, next);
    setOpened({ account: next, at: Date.now() });
    load(next.id);
  };
  useProfileReturn<SearchAccount>(source, 'account-card', (account) => {
    open(account);
    onReopen?.(account);
  });

  return {
    open,
    followMany,
    sheets: {
      // Le profil lu, sinon ce que la ligne sait.
      item: account ? (profile ?? searchProfilePlaceholder(account)) : null,
      error: errorCode,
      openedAt: opened?.at,
      close,
      button,
      // Seulement sur le profil lu : la ligne seule ne dit pas si je suis la personne.
      unfollowButton: profile ? unfollow.action(profile, followId, close, action?.kind === 'follow' || action?.kind === 'pending' || action?.kind === 'reconnect') : null,
      unfollow: unfollow.sheets,
      showRelation: action?.kind !== 'follow' || action.back,
      lastPost,
      source,
      jobSheetOpen,
      setJobSheetOpen,
      followJob,
      retry: () => {
        const last = followedHere.current;
        if (!last) return;
        trackUmami('profile_follow_retry', { source });
        if ('one' in last) void followAccount(last.one);
        else void followMany(last.many);
      },
      reconnectNetwork,
      mastodonInstance: reconnect.mastodon?.input ?? null,
    },
  };
}

/** Les sheets de `useAccountCard` : la carte de profil, la sheet du job de follow, et celles du retrait. */
export function AccountCardSheets({ sheets }: { sheets: ReturnType<typeof useAccountCard>['sheets'] }) {
  const { followJob } = sheets;
  return (
    <>
      <ProfileSheet
        item={sheets.item}
        error={sheets.error}
        onOpenChange={(open) => {
          if (!open) sheets.close();
        }}
        action={sheets.button}
        unfollow={sheets.unfollowButton}
        showRelation={sheets.showRelation}
        lastPost={sheets.lastPost}
        now={sheets.openedAt}
        source={sheets.source}
      />
      <FollowJobSheet
        open={sheets.jobSheetOpen}
        onOpenChange={(open) => {
          sheets.setJobSheetOpen(open);
          if (!open) followJob.clearLaunchError();
        }}
        job={followJob.launchError ? null : followJob.job}
        launchError={followJob.launchError}
        retrying={followJob.starting}
        onContinue={() => sheets.setJobSheetOpen(false)}
        onClose={() => {
          sheets.setJobSheetOpen(false);
          followJob.clearLaunchError();
        }}
        onRetry={sheets.retry}
        onReconnect={(network) => void sheets.reconnectNetwork(network)}
        mastodonInstance={sheets.mastodonInstance}
      />
      <UnfollowSheets sheets={sheets.unfollow} />
    </>
  );
}

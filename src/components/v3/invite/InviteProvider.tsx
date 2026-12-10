'use client';

import { UserPlus } from '@phosphor-icons/react';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { FeedComposeSheet, type ComposeSlots } from '@/components/v3/feed/FeedComposeSheet';
import { useViewerAccounts } from '@/components/v3/ViewerAccountsProvider';
import { useFeedCompose, type ComposeEvents } from '@/hooks/useFeedCompose';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { usePathname, useRouter } from '@/i18n/navigation';
import { isApiErrorCode, type ErrorCode } from '@/lib/client-errors';
import { startConnection } from '@/lib/onboarding/startConnection';
import type { FeedPlatform } from '@/lib/types/feedActions';
import { apiRequest } from '@/lib/v3/apiRequest';
import { appReturnTargetForPath, markAppReturn } from '@/lib/v3/appReturn';
import type { CommunityLookup } from '@/lib/v3/communities';
import {
  INVITE_IMAGE_FILENAME,
  INVITE_LINK,
  inviteAltKey,
  inviteFoundShown,
  invitePostKey,
  inviteScopeFor,
  inviteShortName,
  type InviteData,
  type InviteFrom,
  type InviteScope,
} from '@/lib/v3/invite';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';
import { InviteChoice, InviteElsewhere, InviteImageStatus, InviteSectionTitle, type InviteImageState } from './InviteSheetParts';

/**
 * Inviter son réseau (10/12/2026 ; état : `docs/etat/ETAT_invitation.md`) : la sheet Publier en mode
 * invitation, UNE pour toute l'app, posée par le layout de `/app` et ouverte par `openInvite({ scope,
 * from })` — le bandeau, la ligne des Réglages, l'entrée de la barre desktop, « Partager ma position »
 * de la carte « Vous êtes ici ». Sur `github-main`, la sheet Publier du + de Feeds a son instance à
 * elle ; à la fusion dans `semantics`, `openInvite` se range dans `ComposeProvider` (`openPrepared`).
 *
 * À l'ouverture : `GET /api/invite` (le chiffre, ma communauté, ma sous-communauté), puis le texte
 * (`v3Invite.post.*`) et l'image (`GET /api/invite/image`, jointe comme une image choisie, avec sa
 * description). Le choix communauté / sous-communauté change l'image, sa description et le texte —
 * sauf un texte retouché par la personne. Réseaux liés cochés ; sans Bluesky ni Mastodon, « Ailleurs »
 * seul. Pas de brouillon gardé. Umami : les entrées comptent leur clic ; la sheet,
 * `invite_post_success_<réseau>`, `invite_post_error` `{code}`, `invite_sheet_cancel`, `invite_choice_*`,
 * `invite_image_removed`, `invite_image_error` `{code}` ; « Ailleurs », les siens. Jamais le texte.
 */
export type InviteApi = {
  /** `scope` : ce que la sheet montre d'abord (la sous-communauté seulement si j'en ai une). */
  openInvite: (options: { scope?: InviteScope; from: InviteFrom }) => void;
};

const InviteContext = createContext<InviteApi | null>(null);

/** null hors du layout de `/app` (vitrines) : les entrées ne s'affichent pas ou n'ouvrent rien. */
export function useInvite(): InviteApi | null {
  return useContext(InviteContext);
}

const IMAGE_ROUTE = '/api/invite/image';

export const INVITE_COMPOSE_EVENTS: ComposeEvents = {
  publish: (network) => trackUmami(network === 'bluesky' ? 'invite_post_success_bluesky' : 'invite_post_success_mastodon'),
  error: (_network, code) => trackUmami('invite_post_error', { code }),
  retry: () => undefined,
  cancel: () => trackUmami('invite_sheet_cancel'),
  postOpen: () => undefined,
};

/** Les noms à écrire : ma communauté, ma sous-communauté (null sans nom ou hors de la carte). */
function placeOf(data: InviteData | null, communities: CommunityLookup) {
  const community = data?.community != null ? communities.name(data.community) : null;
  const sub = community !== null && data?.sub ? communities.subName(data.sub) : null;
  return { community, sub };
}

type Translate = ReturnType<typeof useTranslations<'v3Invite'>>;

/** Le texte du post : la variante (communauté, sous-communauté, hors de la carte ; avec ou sans chiffre), le lien. */
export function invitePostText(t: Translate, scope: InviteScope, data: InviteData | null, communities: CommunityLookup): string {
  const place = placeOf(data, communities);
  const found = inviteFoundShown(data?.found);
  const key = invitePostKey(scope, place, found);
  const community = inviteShortName(place.community) ?? '';
  const sub = inviteShortName(place.sub) ?? '';
  return t(`post.${key}`, { count: found ?? 0, community, sub, link: INVITE_LINK });
}

/** La description de l'image, le chiffre à la suite. */
export function inviteImageAlt(t: Translate, scope: InviteScope, data: InviteData | null, communities: CommunityLookup): string {
  const place = placeOf(data, communities);
  const found = inviteFoundShown(data?.found);
  const alt = t(`imageAlt.${inviteAltKey(scope, place)}`, { community: place.community ?? '', sub: place.sub ?? '' });
  return found === null ? alt : `${alt} ${t('imageAlt.count', { count: found })}`;
}

async function fetchInviteImage(scope: InviteScope, lang: 'fr' | 'en'): Promise<{ ok: true; file: File } | { ok: false; code: ErrorCode }> {
  const url = `${IMAGE_ROUTE}?scope=${scope}&lang=${lang}`;
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch {
    rememberFailedRoute('ERR_NET_OFFLINE', url);
    return { ok: false, code: 'ERR_NET_OFFLINE' };
  }
  if (!response.ok || !(response.headers.get('content-type') ?? '').startsWith('image/png')) {
    const raw = ((await response.json().catch(() => null)) as { code?: unknown } | null)?.code;
    const code: ErrorCode = isApiErrorCode(raw) ? raw : 'ERR_SRV_INTERNAL';
    rememberFailedRoute(code, url);
    return { ok: false, code };
  }
  const blob = await response.blob();
  return { ok: true, file: new File([blob], INVITE_IMAGE_FILENAME, { type: 'image/png' }) };
}

export function InviteProvider({ children }: { children: ReactNode }) {
  const t = useTranslations('v3Invite');
  const locale = useLocale();
  const lang: 'fr' | 'en' = locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
  const communities = useCommunities();
  const { linked, reconnect } = useViewerAccounts();
  const compose = useFeedCompose({ linked });
  const desktop = useIsDesktop();
  const router = useRouter();
  const pathname = usePathname();
  const [data, setData] = useState<InviteData | null>(null);
  const [scope, setScope] = useState<InviteScope>('community');
  const [image, setImage] = useState<InviteImageState>({ status: 'loading' });
  const [reconnecting, setReconnecting] = useState(false);
  // Le dernier texte posé par la sheet : un texte différent a été retouché, il n'est plus remplacé.
  const preparedTextRef = useRef('');
  const textRef = useRef('');
  textRef.current = compose.text;
  // Une demande d'image remplace la précédente (choix changé pendant le dessin, sheet rouverte).
  const imageRequestRef = useRef(0);
  const sessionRef = useRef(0);

  const { openPrepared, setText, setPreparedImage } = compose;

  const loadImage = useCallback(
    (next: InviteScope, nextData: InviteData | null) => {
      const request = ++imageRequestRef.current;
      setImage({ status: 'loading' });
      setPreparedImage(null, '');
      void fetchInviteImage(next, lang).then((result) => {
        if (request !== imageRequestRef.current) return;
        if (!result.ok) {
          trackUmami('invite_image_error', { code: result.code });
          setImage({ status: 'error', code: result.code });
          return;
        }
        setImage({ status: 'ready', file: result.file });
        setPreparedImage(result.file, inviteImageAlt(t, next, nextData, communities));
      });
    },
    [communities, lang, setPreparedImage, t],
  );

  /** Le texte de cette variante, sauf si la personne a déjà retouché celui de la sheet. */
  const applyText = useCallback(
    (next: InviteScope, nextData: InviteData | null) => {
      const current = textRef.current;
      if (current !== '' && current !== preparedTextRef.current) return;
      const text = invitePostText(t, next, nextData, communities);
      preparedTextRef.current = text;
      setText(text);
    },
    [communities, setText, t],
  );

  const openInvite = useCallback(
    ({ scope: wanted = 'community' }: { scope?: InviteScope; from: InviteFrom }) => {
      const session = ++sessionRef.current;
      preparedTextRef.current = '';
      textRef.current = '';
      setData(null);
      setScope(wanted);
      setImage({ status: 'loading' });
      openPrepared({ text: '', events: INVITE_COMPOSE_EVENTS });
      void apiRequest<InviteData>('/api/invite', { cache: 'no-store' }).then((result) => {
        if (session !== sessionRef.current) return;
        // Illisible : le texte sans chiffre ni communauté, l'image dit le reste (la route relit tout).
        const nextData = result.ok ? result.data : null;
        const next = inviteScopeFor(wanted, nextData);
        setData(nextData);
        setScope(next);
        applyText(next, nextData);
        loadImage(next, nextData);
      });
    },
    [applyText, loadImage, openPrepared],
  );

  const choose = (next: InviteScope) => {
    if (next === scope || compose.status.kind === 'sending') return;
    trackUmami(next === 'community' ? 'invite_choice_community_click' : 'invite_choice_sub_click');
    setScope(next);
    applyText(next, data);
    loadImage(next, data);
  };

  const removeImage = (id: string) => {
    trackUmami('invite_image_removed');
    compose.removeImage(id);
    setImage((current) => ({ status: 'removed', file: current.status === 'ready' ? current.file : null }));
  };

  // « Reconnecter … » d'une publication en échec : le détour par l'onboarding, retour à l'écran d'où l'on vient.
  const reconnectNetwork = async (network: FeedPlatform) => {
    markAppReturn(appReturnTargetForPath(pathname));
    setReconnecting(true);
    const target = reconnect[network];
    const result = target ? await startConnection(target.networkId, { locale, input: target.input }) : null;
    if (result?.status !== 'redirecting') router.push(V3_NETWORK_PATH);
  };

  const value = useMemo<InviteApi>(() => ({ openInvite }), [openInvite]);
  const available = (['bluesky', 'mastodon'] as const).filter((network) => linked[network]);
  const noNetwork = available.length === 0;
  const hasSub = data?.community != null && Boolean(data.sub);
  const file = image.status === 'ready' ? image.file : image.status === 'removed' ? image.file : null;

  const slots: ComposeSlots = {
    title: t('title'),
    icon: UserPlus,
    intro: noNetwork ? t('noNetwork') : undefined,
    wideImages: true,
    hidePublish: noNetwork,
    aboveImages: (
      <div className="flex flex-col gap-3">
        {noNetwork && !hasSub ? null : <InviteSectionTitle>{t('shareTitle')}</InviteSectionTitle>}
        {hasSub ? <InviteChoice scope={scope} onChoose={choose} disabled={compose.status.kind === 'sending'} /> : null}
        <InviteImageStatus state={image} onRetry={() => loadImage(scope, data)} />
      </div>
    ),
    belowImages: <InviteElsewhere text={compose.text} file={file} desktop={desktop} primary={noNetwork} />,
  };

  return (
    <InviteContext.Provider value={value}>
      {children}
      <FeedComposeSheet
        open={compose.open}
        onDismiss={() => compose.close({ discard: false })}
        available={[...available]}
        limits={compose.limits}
        text={compose.text}
        networks={compose.networks}
        published={compose.published}
        images={compose.images}
        imageError={compose.imageError}
        blocker={compose.blocker}
        status={compose.status}
        reconnecting={reconnecting}
        onTextChange={compose.setText}
        onToggleNetwork={compose.toggleNetwork}
        onAddFiles={compose.addFiles}
        onRemoveImage={removeImage}
        onAltChange={compose.setAlt}
        onPublish={compose.publish}
        onCancel={() => compose.close({ discard: true })}
        onRetry={compose.retry}
        onReconnect={(network) => void reconnectNetwork(network)}
        onOpenPost={compose.openPost}
        onResultClose={() => (compose.status.kind === 'done' ? compose.close({ discard: true }) : compose.backToForm())}
        slots={slots}
      />
    </InviteContext.Provider>
  );
}

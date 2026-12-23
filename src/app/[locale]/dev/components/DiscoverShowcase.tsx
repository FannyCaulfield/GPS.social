'use client';

import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { AppHeaderOverMap } from '@/components/v3/AppHeader';
import { CommunitySheetContent } from '@/components/v3/community/CommunitySheet';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { DiscoverFeed, DiscoverJoinSheet, DiscoverViewSwitch } from '@/components/v3/discover/DiscoverFeed';
import { DiscoverSearch } from '@/components/v3/discover/DiscoverSearch';
import { DiscoverStats } from '@/components/v3/discover/DiscoverScreen';
import { DiscoverProfileCard } from '@/components/v3/discover/DiscoverProfile';
import { ThemeToggle } from '@/components/v3/settings/ThemeToggle';
import { ActionDegreeSelector, ActionSwitchView } from '@/components/v3/map/MapControls';
import { CommunityList } from '@/components/v3/map/CommunityList';
import { MapErrorPanel } from '@/components/v3/map/MapErrorPanel';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { discoverInfluencerRow, discoverListCard } from '@/lib/v3/discover';
import type { DiscoverInfluencer } from '@/lib/types/discover';
import type { FeedNetworkPost } from '@/lib/types/feed';
import { ArrowRight } from '@phosphor-icons/react';

/**
 * Vitrine de `/discover` (« Explorer incognito », la carte sans compte, 16/11 ; maquette « Vue incognito »
 * 93:10083) : l'en-tête sur la carte qui mène à la Landing et dont la loupe ouvre la recherche de la page, la
 * carte de chiffres, « Calculer ma position → », la fiche publique (sans part de mon réseau, ni post, comptes
 * influents qui n'ouvrent rien), le feed des organisations et « Rejoignez GPS.social » (22/12), la recherche (catalogue + organisations ; les organisations lisent la route
 * publique si la base répond), la vue Liste publique et les erreurs (un 429 par adresse sans « Réessayer »).
 * Le canevas deck.gl ne se montre que sur la page (il lit la base).
 */
const noop = () => undefined;

export const PUBLIC_INFLUENCERS: DiscoverInfluencer[] = [
  { key: 'x:1001', name: 'Le Média', handle: 'lemedia.bsky.social', handleNetwork: 'bluesky', avatarUrl: null, followers: 5400 },
  { key: 'i:00000000-0000-4000-8000-000000000002', name: 'Une personne', handle: 'personne@piaille.fr', handleNetwork: 'mastodon', avatarUrl: null, followers: 1200 },
  { key: 'x:1003', name: 'Association', handle: 'asso', handleNetwork: 'twitter', avatarUrl: null, followers: 150 },
];

const publicPost = (over: Partial<FeedNetworkPost>): FeedNetworkPost => ({
  platform: 'bluesky',
  uri: 'at://demo/1',
  url: 'https://bsky.app/profile/exemple.org/post/1',
  handle: 'institut-climat.org',
  displayName: 'Institut du climat',
  avatarUrl: null,
  text: 'L’hiver 2026 démarre avec 1,4 °C au-dessus des normales. Notre bulletin complet, région par région, est en ligne.',
  createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
  likes: 128,
  reposts: 34,
  replies: 12,
  media: [],
  actions: { liked: false, reposted: false },
  twin: null,
  organisation: true,
  ...over,
});

/** Des posts d'organisations inventées, tels que `GET /api/discover/feed` les rend. */
export const PUBLIC_POSTS: FeedNetworkPost[] = [
  publicPost({ badge: { level: 'certified', organisation: true, certifications: [], domains: [] } }),
  publicPost({
    uri: 'at://demo/2',
    handle: 'revue-sciences.fr',
    displayName: 'La Revue des sciences',
    text: 'Comment les villes mesurent-elles vraiment la qualité de l’air ? Une enquête dans douze agglomérations.',
    createdAt: new Date(Date.now() - 38 * 60_000).toISOString(),
    likes: 86,
    reposts: 21,
    replies: 7,
  }),
  publicPost({
    platform: 'mastodon',
    uri: 'https://mastodon.exemple/radiorivages/3',
    url: 'https://mastodon.exemple/@radiorivages/3',
    handle: 'radiorivages@mastodon.exemple',
    displayName: 'Radio Rivages',
    text: 'Ce soir à 19 h : deux heures en direct sur le retour du train de nuit, avec celles et ceux qui le prennent.',
    createdAt: new Date(Date.now() - 65 * 60_000).toISOString(),
    likes: 54,
    reposts: 18,
    replies: 0,
  }),
];

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function Frame({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`relative w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page ${className}`}>{children}</div>;
}

function JoinSheetDemo() {
  const t = useTranslations('v3Discover.feed');
  const [open, setOpen] = useState(false);
  return (
    <>
      <PrimaryButton onClick={() => setOpen(true)}>{t('joinTitle')}</PrimaryButton>
      <DiscoverJoinSheet open={open} onOpenChange={setOpen} onJoin={noop} />
    </>
  );
}

export function DiscoverParts() {
  const t = useTranslations('v3Discover');
  const communities = useCommunities();
  const community = communities.ids[0] ?? 0;
  const influencers = PUBLIC_INFLUENCERS.map((influencer) => discoverInfluencerRow(influencer, community));
  // Le catalogue des pages de travail, rebâti pour la recherche (elle cherche dans le catalogue de la page).
  const catalog = {
    version: communities.version ?? 0,
    communities: communities.ids.map((id) => ({ id, name: { fr: communities.name(id) ?? '', en: communities.name(id) ?? '' }, hue: communities.hue(id) })),
  };
  const cards = communities.ids.slice(0, 3).map((id, index) => discoverListCard({ community: id, size: 300_000 - index * 80_000, influencers: index === 0 ? PUBLIC_INFLUENCERS : [] }));

  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo
        label="Mobile — l’en-tête sur la carte, le switch clair / sombre (16/11), la carte de chiffres, la bascule, le sélecteur, « Calculer ma position → »"
        note="Maquette 93:10083. Le logo mène à la Landing ; la bascule « Carte / Feed » (22/12) montre le feed des organisations ; la loupe ouvre la recherche de la page (pas /app/search). « @ », ⌖ et « i » de la maquette : retirés (pas grisés). Le sélecteur remonte au-dessus du bouton du bas."
      >
        <Frame className="h-[640px]">
          <AppHeaderOverMap updatedAt="2025-11-02T23:00:00.000Z" homeHref="/landing" onSearchOpen={noop} />
          <ActionSwitchView view="map" onSwitch={noop} className="absolute top-[83px] right-6 z-20" />
          <DiscoverViewSwitch view="map" onChange={noop} className="absolute top-[85px] left-5 z-20" />
          <ThemeToggle onThemeChange={noop} className="absolute top-[89px] right-[84px] z-20" />
          <div className="absolute inset-x-0 top-[146px] z-10 px-3">
            <DiscoverStats stats={{ communities: communities.ids.length, relations: 57_106_312, accounts: 658_069 }} />
          </div>
          <ActionDegreeSelector value="map" onChange={noop} className="absolute right-3 bottom-28 z-10" />
          <div className="absolute inset-x-0 bottom-0 z-10 px-11 pb-4">
            <PrimaryButton fullWidth onClick={noop}>
              {t('computePosition')}
              <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
            </PrimaryButton>
          </div>
        </Frame>
      </Demo>

      <Demo
        label="Le feed des organisations (22/12, esquisses M1 et D2) : ♡, ↻, 💬 et le signet ouvrent « Rejoignez GPS.social » ; la carte de fin"
        note="Mobile : à la place de la carte, par la bascule « Carte / Feed ». Desktop : dans le panneau, sous la recherche. Un tap sur un post l’ouvre sur son réseau."
      >
        <Frame className="px-5 py-4">
          <DiscoverFeed state={{ status: 'ready', posts: PUBLIC_POSTS, at: 0 }} onRetry={noop} onJoin={noop} />
        </Frame>
      </Demo>

      <Demo label="Le feed des organisations — chargement ; aucun post ; aucun sur la plateforme choisie ; service injoignable ; 429 par adresse">
        <Frame className="flex flex-col gap-6 px-5 py-4">
          <DiscoverFeed state={{ status: 'loading' }} onRetry={noop} onJoin={noop} />
          <DiscoverFeed state={{ status: 'ready', posts: [], at: 0 }} onRetry={noop} onJoin={noop} />
          <DiscoverFeed state={{ status: 'ready', posts: [], at: 0 }} onRetry={noop} onJoin={noop} onShowAll={noop} />
          <DiscoverFeed state={{ status: 'error', code: 'ERR_FEED_SERVICE_UNAVAILABLE' }} onRetry={noop} onJoin={noop} />
          <DiscoverFeed state={{ status: 'error', code: 'ERR_SRV_RATE_LIMITED' }} onRetry={noop} onJoin={noop} />
        </Frame>
      </Demo>

      <Demo label="« Rejoignez GPS.social » — la sheet d’un geste sans compte : par le bas sur mobile, au centre sur desktop">
        <JoinSheetDemo />
      </Demo>

      <Demo label="Carte de chiffres — desktop (dans le panneau, sans champ) : communautés, relations, comptes ; sans le nombre de comptes (route des communautés illisible)">
        <Frame className="flex flex-col gap-4 p-4">
          <DiscoverStats stats={{ communities: communities.ids.length, relations: 57_106_312, accounts: 658_069 }} />
          <DiscoverStats stats={{ communities: communities.ids.length, relations: 57_106_312, accounts: null }} />
        </Frame>
      </Demo>

      <Demo
        label="Fiche publique — communauté : sans « part de votre réseau », sans post ; un compte influent ouvre la carte de profil sans compte ; « Calculer ma position → »"
        note="CommunitySheetContent (CardCategorySheet 93:6859). Le bouton de la maquette (« Rejoins la communauté → », « Voir le feed → » pour un membre) devient « Calculer ma position → »."
      >
        <Frame className="bg-surface-raised px-6">
          <CommunitySheetContent
            community={community}
            size={312_412}
            subCommunities={[{ key: `${community}.0`, size: 120_000 }, { key: `${community}.1`, size: 80_000 }]}
            influencers={influencers}
            onOpenSub={noop}
            onOpenInfluencer={noop}
            onSeeFeed={noop}
            ctaLabel={t('computePositionCta')}
            onClose={noop}
          />
        </Frame>
      </Demo>

      <Demo label="Fiche publique — en erreur (le code dans la fiche, « Réessayer ») ; 429 par adresse (le code, sans « Réessayer » immédiat)">
        <Frame className="flex flex-col gap-4 bg-surface-raised p-4">
          <MapErrorPanel inline publicPage code="ERR_SRV_UNAVAILABLE" onRetry={noop} />
          <MapErrorPanel inline publicPage code="ERR_SRV_RATE_LIMITED" onRetry={noop} />
        </Frame>
      </Demo>

      <Demo
        label="Recherche — communautés et sous-communautés (catalogue, sans appel), organisations (route publique, dès 3 caractères)"
        note="Taper ici : « eco », « sport »… Les organisations ne s’affichent que si la base répond (en local : l’erreur, avec son code)."
      >
        <Frame className="bg-surface p-4">
          <DiscoverSearch catalog={catalog} onPick={noop} onClose={noop} />
        </Frame>
      </Demo>

      <Demo
        label="Carte de profil sans compte (16/11) — nom, photo, communauté et sous-communauté, icônes des réseaux sans pseudo, « Rejoindre pour découvrir → »"
        note="Ouverte par un nom ou une balise de la carte, un compte influent d’une fiche, une organisation trouvée. Jamais : relations en commun, suivi, dernier post. Non dessinée : dérivée de la carte de profil de l’app."
      >
        <Frame className="bg-surface p-6">
          <DiscoverProfileCard
            target={{ key: 'x:1001', name: 'Le Média', avatarUrl: null, community, from: 'map' }}
            preview={{ key: 'x:1001', name: 'Le Média', avatarUrl: null, community, sub: null, networks: ['twitter', 'bluesky', 'mastodon'] }}
            onClose={noop}
            onJoin={noop}
          />
        </Frame>
      </Demo>

      <Demo label="Vue Liste publique — triée par taille, ni rang, ni part, ni « Voir le feed → » ; « Voir sur la carte → » gardé">
        <Frame className="h-[640px]">
          <CommunityList state={{ status: 'ready', cards, at: 0 }} besidePanel={false} onSeeMap={noop} onRetry={noop} publicList />
          <AppHeaderOverMap homeHref="/landing" onSearchOpen={noop} />
        </Frame>
      </Demo>
    </div>
  );
}

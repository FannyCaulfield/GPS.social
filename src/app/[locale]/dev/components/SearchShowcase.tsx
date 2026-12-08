'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { AppHeader } from '@/components/v3/AppHeader';
import { CommunityPanelBar, CommunitySheetContent, type CommunitySubCommunity } from '@/components/v3/community/CommunitySheet';
import { DEV_CLUSTERS } from '../devClusters';
import type { CommunityInfluencer } from '@/lib/types/community';
import { EndFeedError } from '@/components/v3/feed/EndFeed';
import { ContactRowSkeleton } from '@/components/v3/relations/ContactRowSkeleton';
import { ProfileSheetContent } from '@/components/v3/relations/ProfileSheet';
import { SearchAccountRow } from '@/components/v3/search/SearchAccountRow';
import { SearchCommunityCard } from '@/components/v3/search/SearchCommunityCard';
import { SearchEmptyState } from '@/components/v3/search/SearchEmptyState';
import { SearchField } from '@/components/v3/search/SearchField';
import { SearchHome, type SearchHomeList } from '@/components/v3/search/SearchHome';
import { useCommunities } from '@/components/v3/CommunitiesProvider';
import { SearchTabs } from '@/components/v3/search/SearchTabs';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { FeedNetworkPost } from '@/lib/types/feed';
import type { SearchAccount, SearchCommunity, SearchProfile, SearchResponse } from '@/lib/types/search';
import { isSearchInputTooShort, searchHomeCommunities, searchProfilePlaceholder, selectSearchFilter, type SearchFilter } from '@/lib/v3/searchScreen';

/*
 * Recherche v3 (/app/search, S5) : tous les états des composants de src/components/v3/search,
 * dessinés et inventés, et les variantes à choisir. Données fictives.
 */

const noop = () => undefined;
const IDENTITY = '00000000-0000-4000-8000-000000000001';
export const NOW = Date.parse('2026-10-13T12:00:00Z');

// Fiche de communauté : données fictives, celles de la maquette (Cluster_Sheet 93:11255).
export const COMMUNITY_POST: FeedNetworkPost = {
  platform: 'bluesky',
  uri: 'at://did:plc:demo/app.bsky.feed.post/1',
  url: 'https://bsky.app/profile/sport.fr/post/1',
  handle: 'Sport_FR',
  displayName: 'Sport FR',
  avatarUrl: null,
  text: 'Le cluster Sport s’étend vers de nouvelles interactions transfrontalières.',
  createdAt: new Date(NOW - 10 * 60_000).toISOString(),
  likes: 24_000,
  reposts: 1234,
  replies: 9,
  media: [],
  actions: { liked: false, reposted: false },
  twin: null,
};
/** Les sous-communautés de la Recherche (communauté 1 du 22/07), les plus grosses d'abord (C5). */
export const SUB_COMMUNITIES: CommunitySubCommunity[] = DEV_CLUSTERS.filter((c) => c.community === 1)
  .sort((a, b) => b.size - a.size)
  .map((c) => ({ key: c.key, size: c.size }));


/** La carte d'une personne (GET /api/search/profile) : ses comptes, ses cibles de suivi, « Communs ». */
export function profile(over: Partial<SearchProfile> = {}): SearchProfile {
  return {
    id: `i:${IDENTITY}`,
    identityId: IDENTITY,
    name: 'Prof. Martin',
    avatarUrl: null,
    community: 1,
    relation: null,
    accounts: [
      { network: 'mastodon', accountId: '1', handle: 'martin', instance: 'piaille.fr', followedViaGps: false },
      { network: 'bluesky', accountId: 'did:plc:demo', handle: 'martin.bsky.social', instance: null, followedViaGps: false },
      { network: 'twitter', accountId: '42', handle: 'prof_martin', instance: null, followedViaGps: false },
    ],
    follow: {
      identityId: IDENTITY,
      nodeId: null,
      targets: [{ network: 'bluesky', accountId: 'did:plc:demo', handle: 'martin.bsky.social', instance: null, status: 'available' }],
    },
    becameFollowableAt: null,
    commonRelations: 23,
    handle: 'martin.bsky.social',
    handleNetwork: 'bluesky',
    level: 'graph',
    ...over,
  };
}

const NO_X = profile().accounts.filter((entry) => entry.network !== 'twitter');

/** La ligne d'une liste (S8) : ce qu'elle affiche, sans les comptes. */
export function toRow(full: SearchProfile): SearchAccount {
  return {
    id: full.id,
    identityId: full.identityId,
    handle: full.handle,
    handleNetwork: full.handleNetwork,
    name: full.identityId ? null : full.name,
    avatarUrl: full.avatarUrl,
    community: full.community,
    relation: full.relation,
    level: full.level,
    networks: full.accounts.map((entry) => entry.network),
  };
}

export const INFLUENCERS: CommunityInfluencer[] = [
  { ...toRow(profile({ id: 'i:inf1', handle: 'sport.fr', name: 'Sport FR', community: 6 })), followers: 5400 },
  { ...toRow(profile({ id: 'i:inf2', handle: 'lequipe@piaille.fr', handleNetwork: 'mastodon', name: 'L’Équipe', community: 6, relation: 'following' })), followers: 1200 },
  { ...toRow(profile({ id: 'i:inf3', handle: 'stade2.bsky.social', name: 'Stade 2', community: 6 })), followers: 150 },
];

const PROFILES: { label: string; item: SearchProfile }[] = [
  { label: 'visible sur le graphe, il me suit (la ligne de la maquette, pseudo à la place du nom)', item: profile({ relation: 'follows_you' }) },
  { label: 'lien mutuel', item: profile({ id: 'i:2', relation: 'mutual', community: 7, handle: 'helene.bsky.social', name: 'Hélène' }) },
  { label: 'visible sur le graphe, sans relation : pas d’étiquette', item: profile({ id: 'i:3', community: 3 }) },
  {
    label: 'consentement feed seul : sans communauté, anneau neutre, compte X non rendu',
    item: profile({ id: 'i:4', level: 'feed', community: null, accounts: NO_X, name: 'Camille' }),
  },
  {
    label: 'pseudo Mastodon long (celui qui a matché), tronqué',
    item: profile({ id: 'i:5', relation: 'following', handle: 'martin_de_la_recherche_publique@mastodon.sciences-ouvertes.example', handleNetwork: 'mastodon', community: 9 }),
  },
  {
    label: 'personne morale sans identité : pseudo X, rien à suivre',
    item: profile({
      id: 'x:123',
      identityId: null,
      level: 'legal',
      name: 'Ambassade d’Allemagne en France',
      community: 3,
      accounts: [{ network: 'twitter', accountId: '123', handle: 'AllemagneDiplo', instance: null, followedViaGps: false }],
      follow: null,
      commonRelations: null,
      handle: 'AllemagneDiplo',
      handleNetwork: 'twitter',
    }),
  },
  {
    label: 'relation de « Lié » non montrable : sans communauté',
    item: profile({ id: 'i:6', level: null, relation: 'follows_you', community: null, accounts: NO_X, name: 'Martin', commonRelations: 4 }),
  },
];

export const ROWS: { label: string; item: SearchAccount }[] = PROFILES.map(({ label, item }) => ({ label, item: toRow(item) }));

/* ── La page du champ vide (07/12) : données fictives ─────────────────────────────────────────── */

const homeList = (list: 'relevant' | 'popular', accounts: SearchAccount[]): SearchHomeList => ({
  status: accounts.length > 0 ? 'shown' : 'empty',
  data: { list, query: '', accounts, communities: [], followingKnown: true, nextCursor: null } satisfies SearchResponse,
  code: null,
});
/** « À découvrir » : des comptes que je ne suis pas (il me suit, sans relation, consentement feed seul). */
export const HOME_DISCOVER = homeList('relevant', [ROWS[0].item, ROWS[2].item, ROWS[3].item]);
/** « Les plus suivis » : une personne morale sans identité d'abord. */
export const HOME_POPULAR = homeList('popular', [ROWS[5].item, ROWS[2].item, ROWS[0].item]);
export const HOME_EMPTY = homeList('relevant', []);
export const HOME_LOADING: SearchHomeList = { status: 'loading', data: null, code: null };

/**
 * « Votre communauté » : la communauté `community` du catalogue de la page, sa sous-communauté `.2` à moi,
 * ses sous-communautés du graphe du 22/07 (DEV_CLUSTERS : celles que le catalogue nomme).
 */
export function useHomeCommunities(community?: number): SearchCommunity[] {
  const lookup = useCommunities();
  const id = community ?? lookup.ids[1] ?? lookup.ids[0];
  if (id === undefined) return [];
  const subs = DEV_CLUSTERS.filter((cluster) => cluster.community === id).map((cluster) => ({ key: cluster.key, size: cluster.size }));
  return searchHomeCommunities({ community: id, sub: `${id}.2`, size: 74_212, subs }, lookup);
}

/** La page, telle que l'écran la pose (le pied « explorez la carte → » sur mobile). */
export function SearchHomeDemo({
  desktop = false,
  communities,
  discover = HOME_DISCOVER,
  popular = HOME_POPULAR,
}: {
  desktop?: boolean;
  communities: readonly SearchCommunity[];
  discover?: SearchHomeList;
  popular?: SearchHomeList;
}) {
  const t = useTranslations('v3Search');
  const showPopular = communities.length === 0 || discover.status === 'empty';
  return (
    <SearchHome
      communities={communities}
      discover={discover}
      popular={popular}
      showDiscover={discover.status !== 'empty'}
      showPopular={showPopular}
      desktop={desktop}
      onOpenCommunity={(event) => event.preventDefault()}
      onOpenAccount={noop}
      onSeeAll={noop}
      onRetry={noop}
      footer={
        desktop ? null : (
          <p className="px-6 pt-6 pb-4 text-center font-body text-body leading-copy text-on-bg">
            {t.rich('home.footer', { link: (chunks) => <span className="font-bold text-brand">{chunks}</span> })}
          </p>
        )
      }
    />
  );
}

function SearchHomeDemos() {
  const communities = useHomeCommunities();
  return (
    <>
      <Demo
        label="Champ vide, la page de découverte (07/12) — NON DESSINÉE : mobile, la page complète"
        note="Esquisse « À voir avec David » 257:32. Votre communauté (ma communauté puis ses sous-communautés nommées, la mienne d'abord, en bande qui défile ; « Voir la fiche → »), À découvrir (3 lignes de « Pertinent pour vous », « Tout voir › »), le pied. « On en parle en ce moment » : sur semantics ; « Mes veilles » : avec la veille."
      >
        <Screen>
          <SearchField value="" onChange={noop} onClear={noop} hint={null} className="px-6 pt-3" />
          <SearchHomeDemo communities={communities} />
        </Screen>
      </Demo>
      <Demo label="Champ vide — sans communauté (aucun abonnement placé, ou la communauté masquée) : « Les plus suivis » à sa place">
        <Screen>
          <SearchHomeDemo communities={[]} />
        </Screen>
      </Demo>
      <Demo label="Champ vide — sans suivi connu (« À découvrir » vide) : « Les plus suivis » à sa place, la communauté reste">
        <Screen>
          <SearchHomeDemo communities={communities} discover={HOME_EMPTY} />
        </Screen>
      </Demo>
      <Demo label="Champ vide — lecture en cours (les lignes fantômes), « À découvrir » illisible (la carte d'erreur, son code, « Réessayer »)">
        <Screen className="flex flex-col gap-6">
          <SearchHomeDemo communities={[]} discover={HOME_LOADING} popular={HOME_LOADING} />
          <SearchHomeDemo communities={communities} discover={{ status: 'error', data: null, code: 'ERR_SRV_UNAVAILABLE' }} />
        </Screen>
      </Demo>
      <Demo
        label="Champ vide — desktop, dans le panneau (412 px) : ma communauté en ligne, ses sous-communautés en pastilles, « + N »"
        note="Esquisse D12 252:9144 (fichier des maquettes). Pas de bande qui défile à la souris ; la carte du layout ne change pas (survoler une ligne allume sa balise)."
      >
        <Screen>
          <SearchHomeDemo desktop communities={communities} />
        </Screen>
      </Demo>
      <Demo label="Champ vide — desktop, sans communauté">
        <Screen>
          <SearchHomeDemo desktop communities={[]} />
        </Screen>
      </Demo>
    </>
  );
}
const NOT_SHOWABLE = PROFILES[PROFILES.length - 1].item;
const LEGAL = PROFILES[PROFILES.length - 2].item;

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

/** Colonne de la largeur de la maquette, sur le fond de page. */
function Screen({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={clsx('w-full max-w-[412px] overflow-hidden rounded-card border border-dashed border-strong bg-page', className)}>{children}</div>;
}

function Sheet({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[412px] rounded-t-sheet bg-surface p-8 text-title shadow-sheet">{children}</div>;
}

/** La sheet d'une fiche de communauté : blanche dans les deux thèmes, liseré haut à la couleur de la communauté. */
export function CommunitySheetFrame({ children }: { children: ReactNode }) {
  return <div className="w-full max-w-[412px] rounded-t-card border-t border-hue-6 bg-surface-raised px-6 py-8 shadow-sheet">{children}</div>;
}

function LiveField() {
  const [value, setValue] = useState('');
  const t = useTranslations('v3Search');
  return <SearchField value={value} onChange={setValue} onClear={() => setValue('')} hint={isSearchInputTooShort(value) ? t('field.minChars') : null} className="px-6" />;
}

function LiveTabs() {
  const [active, setActive] = useState<SearchFilter | null>(null);
  return <SearchTabs active={active} onSelect={(list) => setActive((current) => selectSearchFilter(current, list))} />;
}

export function SearchParts() {
  const t = useTranslations('v3Search');
  const tFeed = useTranslations('v3Feed');
  // DK6 : la pilule survolée de la fiche du panneau (sur la carte, sa bulle s'allume).
  const [hoveredSub, setHoveredSub] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo
        label="AppHeader — loupe « Par défaut » (lien vers /app/search) et « active » (sur l'écran de recherche)"
        note="Figma BtnRecherche 93:8185 / 93:8188. Active : bordure rose, fond --color-search-active ; un tap remet le curseur dans le champ."
      >
        <Screen className="flex flex-col gap-2 py-2">
          <AppHeader />
          <AppHeader onSearchPress={noop} />
        </Screen>
      </Demo>

      <Demo
        label="SearchField — vide, en saisie (halo au focus), croix « Effacer », « trois caractères au moins »"
        note="Figma SearchField 93:8192 / 93:8196. La croix et la ligne d'aide ne sont pas dessinées. Tapez une ou deux lettres pour voir l'aide."
      >
        <Screen className="py-4">
          <LiveField />
        </Screen>
      </Demo>

      <Demo
        label="SearchTabs — quatre chips, « Tous » cochée par défaut ; visibles seulement avec une saisie"
        note="La maquette dessine trois chips, aucune cochée (Tabs-Feeds 93:8138). Retaper sur un filtre coché ramène à « Tous ». La rangée défile."
      >
        <Screen className="py-2">
          <LiveTabs />
        </Screen>
      </Demo>

      <Demo label="SearchAccountRow — toutes les lignes" note="Figma ContactRelation dans Search_Results (93:11364). Le texte principal est le pseudo, pas le nom.">
        <Screen className="flex flex-col">
          {ROWS.map(({ label, item }) => (
            <div key={item.id} className="flex flex-col border-b border-dashed border-strong last:border-b-0">
              <code className="px-6 pt-2 font-display text-micro leading-flat">{label}</code>
              <SearchAccountRow account={item} onOpen={noop} />
            </div>
          ))}
        </Screen>
      </Demo>

      <Demo
        label="SearchAccountRow — desktop (DK7) : la ligne dont la balise est allumée sur la carte"
        note="Esquisse D9 146:9488. La dernière ligne survolée (ou parcourue au clavier) garde le fond du survol tant que sa balise est allumée ; sous 1024 px, jamais."
      >
        <Screen className="flex flex-col">
          {ROWS.slice(0, 2).map(({ item }, index) => (
            <SearchAccountRow key={item.id} account={item} onOpen={noop} onHover={noop} highlighted={index === 0} />
          ))}
        </Screen>
      </Demo>

      <Demo label="SearchCommunityCard — avec chiffre, sans chiffre (comptage indisponible), une sous-communauté, identifiant hors table" note="Figma Cat-community 93:8144. « comptes » au lieu de « connexions ». Le nom vient de la réponse (le catalogue du serveur) ; une sous-communauté dit sa communauté (17/11).">
        <Screen>
          <div className="flex gap-3 overflow-x-auto px-6 py-4">
            <SearchCommunityCard community={{ kind: 'community', id: 6, sub: null, parentId: null, size: 141_794, name: { fr: 'Médias français', en: 'French media' }, communityName: { fr: 'Médias français', en: 'French media' } }} />
            <SearchCommunityCard community={{ kind: 'community', id: 3, sub: null, parentId: null, size: 1, name: { fr: 'Culture', en: 'Culture' }, communityName: { fr: 'Culture', en: 'Culture' } }} />
            <SearchCommunityCard community={{ kind: 'community', id: 1, sub: null, parentId: null, size: null, name: { fr: 'Climat & science', en: 'Climate & science' }, communityName: { fr: 'Climat & science', en: 'Climate & science' } }} />
            <SearchCommunityCard community={{ kind: 'sub_community', id: 1, sub: '1.4', parentId: 1, size: 8_420, name: { fr: 'Océans', en: 'Oceans' }, communityName: { fr: 'Climat & science', en: 'Climate & science' } }} />
            <SearchCommunityCard community={{ kind: 'community', id: 42, sub: null, parentId: null, size: 1200, name: { fr: 'Hors catalogue', en: 'Off catalogue' }, communityName: { fr: 'Hors catalogue', en: 'Off catalogue' } }} />
          </div>
        </Screen>
      </Demo>

      <Demo
        label="Fiche de communauté — AUJOURD'HUI à l'écran (/app/communaute?community=<id>) : le nom et le nombre de comptes"
        note="Figma Cluster_Sheet 93:11255. Les seuls blocs qui ont une donnée branchée. Sans comptage : le nom seul."
      >
        <CommunitySheetFrame>
          <CommunitySheetContent community={6} size={141_794} onClose={noop} />
        </CommunitySheetFrame>
      </Demo>

      <Demo
        label="Fiche — étape intermédiaire possible : + « % de votre réseau », le post, le bouton"
        note="% = la part de vos abonnés dans la communauté (le bloc de Relations). Post = le plus populaire de la communauté sur 48 h. Bouton = montre la communauté sur la carte. Données fictives."
      >
        <CommunitySheetFrame>
          <CommunitySheetContent community={6} size={141_794} share={51} post={COMMUNITY_POST} now={NOW} onSeeFeed={noop} onClose={noop} />
        </CommunitySheetFrame>
      </Demo>

      <Demo
        label="Fiche — avec ses sous-communautés (C5) : les plus grosses d'abord, un tap ouvre leur fiche ; les 5 premières, puis « Voir + » / « Voir − » (10/11)"
        note="La Recherche du 22/07 et ses douze sous-communautés (noms de 081, tailles du calcul) ; chiffres et post fictifs. « Voir + » déplie la liste sur place ; cinq ou moins : pas de bouton."
      >
        <CommunitySheetFrame>
          <CommunitySheetContent
            community={1}
            size={74_212}
            share={18}
            post={COMMUNITY_POST}
            now={NOW}
            subCommunities={SUB_COMMUNITIES}
            influencers={INFLUENCERS}
            onOpenInfluencer={noop}
            onOpenSub={noop}
            onSeeFeed={noop}
            onClose={noop}
          />
        </CommunitySheetFrame>
      </Demo>

      <Demo
        label="Fiche d'une sous-communauté (C5) — son nom, sa communauté en pilule (tap = la fiche de la communauté), ses chiffres, ses comptes influents ; pas de post (un prochain chantier)"
        note="« Universités et recherche » (1.1) ; chiffres fictifs. Sans nom en base : « Sous-communauté sans nom ». Une sous-communauté n'a pas de feed : pas de « Voir le feed → » (03/11). Ouverte sur la carte, la carte glisse déjà vers elle : pas de bouton."
      >
        <CommunitySheetFrame>
          <CommunitySheetContent
            community={1}
            sub="1.1"
            size={19_823}
            share={4}
            now={NOW}
            influencers={INFLUENCERS}
            onOpenInfluencer={noop}
            onOpenCommunity={noop}
            onClose={noop}
          />
        </CommunitySheetFrame>
      </Demo>

      <Demo
        label="Desktop (DK2, DK6, 09/11) — la fiche du panneau de l'accueil (son post, « Voir le feed de <nom> → »), la barre du feed ouvert, la fiche d'une sous-communauté"
        note="DK6 (esquisse D7) : la pilule survolée — ou celle de la bulle survolée sur la carte — s'allume à la couleur de sa communauté (la deuxième ici, tant qu'aucune n'est survolée ; survolez-en une autre). Le fond des posts et une bande de 4px à gauche à la couleur de la communauté, une pastille devant le nom (05/11, choisie sur la beta à la place du dégradé de D2 v2). Chiffres fictifs."
      >
        <div data-v3-panel className="flex w-full max-w-[440px] flex-col gap-4 rounded-panel border border-panel bg-panel p-[14px] shadow-panel backdrop-blur-panel">
          {/* Sans cadre (09/11 : pas une sheet sous la sheet) : posée sur le verre, à ses couleurs. */}
          <CommunitySheetContent
            panel
            frameless
            community={1}
            size={74_212}
            share={18}
            subCommunities={SUB_COMMUNITIES}
            influencers={INFLUENCERS}
            onOpenInfluencer={noop}
            onOpenSub={noop}
            onClose={noop}
            hoveredSub={hoveredSub ?? SUB_COMMUNITIES[1]?.key ?? null}
            onHoverSub={setHoveredSub}
            // Le feed détaché de la fiche (09/11) : le post de la fiche mobile et « Voir le feed de <nom> → ».
            post={COMMUNITY_POST}
            now={NOW}
            onSeeFeed={noop}
          />
          {/* La barre du feed ouvert (09/11) : « ← » vers la fiche, le nom, ✕. Puis la barre sans « ← ». */}
          <CommunityPanelBar community={1} sub={null} size={74_212} share={18} onClose={noop} onBack={noop} />
          <CommunityPanelBar community={1} sub={null} size={74_212} share={18} onClose={noop} />
          <CommunitySheetContent panel frameless community={1} sub="1.1" size={19_823} share={4} influencers={INFLUENCERS.slice(0, 1)} onOpenInfluencer={noop} onOpenCommunity={noop} onClose={noop} onSeeFeed={noop} />
        </div>
      </Demo>

      <Demo
        label="Fiche d'une sous-communauté ouverte depuis une carte de profil (03/11) — « Voir sur la carte → »"
        note="Tap sur la sous-communauté d'une carte de profil, sur tout écran : la fiche s'ouvre par-dessus la carte de profil. « Voir sur la carte → » ferme les deux et ouvre /app/communaute?focus=1.1, la carte cadrée et zoomée sur la bulle (échelle Clusters). Même capsule que « Voir le feed → » ; non dessiné."
      >
        <CommunitySheetFrame>
          <CommunitySheetContent
            community={1}
            sub="1.1"
            size={19_823}
            share={4}
            now={NOW}
            influencers={INFLUENCERS}
            onOpenInfluencer={noop}
            onOpenCommunity={noop}
            onSeeMap={noop}
            onClose={noop}
          />
        </CommunitySheetFrame>
      </Demo>

      <Demo label="Fiche d'une sous-communauté sans nom (C5)" note="Une clé sans ligne dans graph.sub_communities (19/10 : elle s'affiche quand même).">
        <CommunitySheetFrame>
          <CommunitySheetContent community={1} sub="1.99" size={412} share={null} now={NOW} onOpenCommunity={noop} onClose={noop} />
        </CommunitySheetFrame>
      </Demo>

      <SearchHomeDemos />

      <Demo label="Pied — « Affinez votre recherche ou explorez la carte → » (seulement avec une saisie)">
        <Screen className="py-4">
          <p className="px-6 text-center font-body text-body leading-copy text-on-bg">
            {t.rich('footer', { link: (chunks) => <span className="font-bold text-brand">{chunks}</span> })}
          </p>
        </Screen>
      </Demo>

      <Demo label="Chargement — NON DESSINÉ (les lignes fantômes de Relations)">
        <Screen>
          {[0, 1, 2].map((index) => (
            <ContactRowSkeleton key={index} index={index} />
          ))}
        </Screen>
      </Demo>

      <Demo label="Liste vide — NON DESSINÉ : aucun résultat (dit pourquoi)" note="Textes proposés par la session, à relire.">
        <Screen>
          <SearchEmptyState kind="no_result" />
        </Screen>
      </Demo>
      <Demo label="Liste vide — NON DESSINÉ : filtre « Pertinent pour vous » sans suivi connu (followingKnown: false)">
        <Screen>
          <SearchEmptyState kind="following_unknown" />
        </Screen>
      </Demo>
      <Demo label="Liste vide — NON DESSINÉ : « Tout voir » de la page du champ vide (« Pertinent pour vous ») vide">
        <Screen>
          <SearchEmptyState kind="empty_list" />
        </Screen>
      </Demo>

      <Demo label="Erreur — NON DESSINÉ (la carte d'erreur de Feeds) : 503, « Réessayer »">
        <Screen className="p-6">
          <EndFeedError code="ERR_SRV_UNAVAILABLE" onRetry={noop} />
        </Screen>
      </Demo>
      <Demo label="Erreur — ERR_SRV_INTERNAL : jamais de « Réessayer », « Contacter le support »">
        <Screen className="p-6">
          <EndFeedError code="ERR_SRV_INTERNAL" onRetry={noop} />
        </Screen>
      </Demo>
      <Demo
        label="Quota de recherches atteint — NON DESSINÉ (S6) : ERR_SEARCH_DAILY_QUOTA, pas de « Réessayer »"
        note="100 recherches avec une saisie par jour et par personne ; le quota se lève à minuit UTC. Vider le champ ramène à la page du champ vide, qui ne compte pas."
      >
        <Screen className="p-6">
          <EndFeedError code="ERR_SEARCH_DAILY_QUOTA" onRetry={noop} />
        </Screen>
      </Demo>
      <Demo label="La suite d'une liste — NON DESSINÉ (S6) : page suivante en cours, page en échec (avec son code) ; plus demandée depuis la page du champ vide (07/12)">
        <Screen>
          <ContactRowSkeleton />
          <div className="flex flex-col items-center gap-1 px-6 py-4">
            <p className="flex flex-wrap items-center justify-center gap-2 font-body text-caption text-on-bg-muted">
              {t('loadMoreError')}
              <TextLink onClick={noop}>{t('retry')}</TextLink>
            </p>
            <p className="font-body text-caption text-on-bg-muted">ERR_SRV_UNAVAILABLE</p>
          </div>
        </Screen>
      </Demo>

      <Demo
        label="Carte de profil, S8 — NON DESSINÉ : le profil se lit (ce que la ligne sait, bouton en chargement)"
        note="La ligne ne porte plus les comptes de la personne : la carte s'ouvre sur le pseudo, la photo, la communauté et les icônes, puis lit GET /api/search/profile."
      >
        <Sheet>
          <ProfileSheetContent item={searchProfilePlaceholder(toRow(profile()))} action={{ label: tFeed('author.loading'), onClick: noop, loading: true }} showRelation />
        </Sheet>
      </Demo>
      <Demo
        label="Carte de profil, S8 — NON DESSINÉ : quota de cartes atteint (ERR_SEARCH_PROFILE_QUOTA), pas de bouton"
        note="500 cartes ouvertes par jour et par personne ; le quota se lève à minuit UTC."
      >
        <Sheet>
          <ProfileSheetContent item={searchProfilePlaceholder(toRow(profile({ relation: 'follows_you' })))} action={null} showRelation error="ERR_SEARCH_PROFILE_QUOTA" />
        </Sheet>
      </Demo>
      <Demo label="Carte de profil, S8 — lecture en échec (503) : le message, son code, « Réessayer »">
        <Sheet>
          <ProfileSheetContent item={searchProfilePlaceholder(toRow(profile()))} action={{ label: t('retry'), onClick: noop }} showRelation error="ERR_SRV_UNAVAILABLE" />
        </Sheet>
      </Demo>

      <Demo label="Carte de profil depuis la recherche — montrable, suivable : « Suivre »">
        <Sheet>
          <ProfileSheetContent item={profile()} action={{ label: tFeed('author.follow'), onClick: noop }} showRelation={false} />
        </Sheet>
      </Demo>
      <Demo label="Carte de profil — il me suit : « Vous suit » + « Suivre en retour »">
        <Sheet>
          <ProfileSheetContent item={profile({ relation: 'follows_you' })} action={{ label: tFeed('author.followBack'), onClick: noop }} showRelation />
        </Sheet>
      </Demo>
      <Demo label="Carte de profil — personne morale sans identité : ni bouton, ni case « Communs »">
        <Sheet>
          <ProfileSheetContent item={LEGAL} action={null} showRelation />
        </Sheet>
      </Demo>
      <Demo
        label="Carte de profil, 04/11 — NON DESSINÉ : « Voir sur la carte → », visible sur le graphe, suivable"
        note="Seulement quand GET /api/graph/v3/map/account a répondu oui (118 : visible sur le graphe ou personne morale, avec une place dans la version en cours). Pas sur une carte ouverte depuis la carte. Ouvre /app/communaute?account=<clé> : l'échelle Réseau, une balise et son nom."
      >
        <Sheet>
          <ProfileSheetContent item={profile()} action={{ label: tFeed('author.follow'), onClick: noop }} showRelation={false} onSeeOnMap={noop} />
        </Sheet>
      </Demo>
      <Demo label="Carte de profil, 04/11 — NON DESSINÉ : « Voir sur la carte → », personne morale sans identité">
        <Sheet>
          <ProfileSheetContent item={LEGAL} action={null} showRelation onSeeOnMap={noop} />
        </Sheet>
      </Demo>
      <Demo
        label="Carte de profil, 04/11 — sans « Voir sur la carte → » : consentement feed seul (sans communauté)"
        note="Pas de bouton grisé : rien. Même chose pour une relation de « Lié » non visible sur le graphe (variantes ci-dessous) et un compte sans position."
      >
        <Sheet>
          <ProfileSheetContent item={profile({ community: null })} action={{ label: tFeed('author.follow'), onClick: noop }} showRelation={false} />
        </Sheet>
      </Demo>

      <Demo
        label="CHOISIE (13/10, pour l'instant) — relation de « Lié » non montrable, variante A : rien à la place du bouton"
        note="C'est ce que l'écran fait. Ni la recherche ni Relations ne savent suivre cette personne (ETAT_recherche §4.6)."
      >
        <Sheet>
          <ProfileSheetContent item={NOT_SHOWABLE} action={null} showRelation />
        </Sheet>
      </Demo>
      <Demo label="Écartée pour l'instant — variante B : un texte neutre, vrai que la personne soit membre ou non">
        <Sheet>
          <ProfileSheetContent item={NOT_SHOWABLE} action={null} showRelation note={t('profile.notFollowable.neutral')} />
        </Sheet>
      </Demo>
      <Demo
        label="Écartée pour l'instant — variante C : la piste de Flora"
        note="⚠️ Faux pour un MEMBRE qui n'a pas consenti à être visible : la réponse de la route ne dit pas si la personne est membre."
      >
        <Sheet>
          <ProfileSheetContent item={NOT_SHOWABLE} action={null} showRelation note={t('profile.notFollowable.invite')} />
        </Sheet>
      </Demo>
    </div>
  );
}

import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { communityCatalogService } from '@/lib/services/communityCatalogService';
import { V3_COMMUNITY_PARAM } from '@/lib/v3/routes';
import { DesktopFeedRedirect } from './DesktopFeedRedirect';
import { feedAccounts } from './feedAccounts';
import { FeedScreen } from './FeedScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3App.feed');
  return { title: t('metaTitle') };
}

/**
 * /app/feed — onglet Feeds de l'app v3 (voir FeedScreen ; Figma dark 75:11123, light 75:13896).
 * Garde de session dans le layout de l'app. La sheet d'information du partage des posts est posée
 * par le layout, sur toutes les pages (131, 10/11/2026).
 *
 * Côté serveur, depuis la session : les réseaux liés (sur lequel agir pour un ♡ ou un ↻ : le post
 * ou son jumeau) et de quoi reconnecter un compte en un clic — le handle Bluesky, l'instance
 * Mastodon, sous le nom de leur réseau (Eurosky, Fediverse : resolveSyncNetworkIds), comme la
 * page Relations. `?community=<numéro>` (bouton de la fiche d'une communauté) : l'écran s'ouvre sur
 * la pastille de cette communauté au lieu de « Mes abonnements » — un numéro de la version en cours
 * seulement (catalogue, C6).
 * Desktop (à partir de 1024px, DK1) : la page renvoie sur l'accueil, dont le panneau porte le feed
 * (`DesktopFeedRedirect`).
 */
export default async function AppFeedPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // `?community=<numéro>` : arrivée depuis la fiche d'une communauté, sur le feed de cette communauté.
  const rawCommunity = (await searchParams)[V3_COMMUNITY_PARAM];
  const parsed = typeof rawCommunity === 'string' && /^\d{1,4}$/.test(rawCommunity) ? Number(rawCommunity) : null;
  const community = parsed !== null && (await communityCatalogService.has(parsed)) ? parsed : null;

  const { linked, reconnect } = await feedAccounts();

  return (
    <>
      {/* Le bandeau du haut (logo, loupe) est posé par FeedScreen : il part et revient avec les pastilles. */}
      <FeedScreen
        linked={linked}
        reconnect={reconnect}
        initialCommunity={community}
      />
      <DesktopFeedRedirect community={community} />
    </>
  );
}

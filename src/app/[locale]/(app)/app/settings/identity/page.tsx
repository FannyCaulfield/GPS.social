import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import logger from '@/lib/log_utils';
import { pgSupporterRepository } from '@/lib/repositories/network/pg-supporter-repository';
import { pgGraphNodesRepository } from '@/lib/repositories/graph/pg-graph-nodes-repository';
import { pgViewerCommunityRepository } from '@/lib/repositories/graph/pg-viewer-community-repository';
import { memberIdentitySettings } from '@/lib/services/memberIdentityService';
import { profileCommunityPreview, type IdentitySettings, type ProfileCommunityPreview } from '@/lib/v3/memberIdentity';
import { IdentityScreen } from './IdentityScreen';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('v3Settings.identityPage');
  return { title: t('metaTitle') };
}

/**
 * Les étiquettes de communauté de l'aperçu (10/11) : ce que ma carte de profil montre aux
 * autres, lu sans route nouvelle — la communauté et la sous-communauté du nœud X de mon identité
 * (`ownProfileCommunity`), ma visibilité sur le graphe par `consent_names`. Jamais bloquant : une
 * lecture en échec = pas d'étiquettes (un avertissement au journal).
 */
async function readCommunityPreview(userId: string): Promise<ProfileCommunityPreview | null> {
  try {
    const [tags, consent] = await Promise.all([pgViewerCommunityRepository.ownProfileCommunity(userId), pgGraphNodesRepository.getNameConsent(userId)]);
    return profileCommunityPreview(tags, consent === 'all_consent');
  } catch (error) {
    logger.logWarning('Page', '/app/settings/identity', 'Community preview unavailable', userId, {
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Le badge « Soutien » de l'aperçu (133) : jamais bloquant, faux sur une lecture en échec. */
async function readSupporter(userId: string): Promise<boolean> {
  return pgSupporterRepository.userSupporter(userId).catch((error: unknown) => {
    logger.logWarning('Page', '/app/settings/identity', 'Supporter badge unavailable', userId, {
      reason: error instanceof Error ? error.message : String(error),
    });
    return false;
  });
}

// Réglages › Mon nom et ma photo (29/10 ; non dessiné). Garde de session dans le layout.
// L'identité et les choix sont lus côté serveur ; une erreur de base (sans 102…) = écran indisponible.
export default async function SettingsIdentityPage() {
  const userId = (await getSession())?.user?.id;
  let settings: IdentitySettings | null = null;
  let community: ProfileCommunityPreview | null = null;
  let supporter = false;
  if (userId) {
    const [read, preview, isSupporter] = await Promise.all([
      memberIdentitySettings(userId).catch((error: unknown) => {
        logger.logWarning('Page', '/app/settings/identity', 'Identity settings unavailable', userId, {
          reason: error instanceof Error ? error.message : String(error),
        });
        return null;
      }),
      readCommunityPreview(userId),
      readSupporter(userId),
    ]);
    settings = read;
    community = preview;
    supporter = isSupporter;
  }
  return <IdentityScreen initial={settings} community={community} supporter={supporter} />;
}

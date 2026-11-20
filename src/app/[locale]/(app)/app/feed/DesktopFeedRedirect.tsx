'use client';

import { useEffect } from 'react';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useRouter } from '@/i18n/navigation';
import { desktopFeedTarget } from '@/lib/v3/desktop';
import { V3_APP_COMMUNITY_PATH } from '@/lib/v3/routes';

/**
 * Sur desktop (à partir de 1024px, DK1), le feed est dans le panneau de l'accueil : un lien vers
 * `/app/feed` (retour d'un détour avec la cible `feed`, « Voir le feed → » d'une fiche ou d'une
 * carte de la liste, bandeau d'identité…) remplace l'adresse par l'accueil, `?community=` gardé —
 * le panneau s'ouvre sur ce feed. Choix de la session, 05/11 : le mécanisme le plus simple, sans
 * toucher aux liens ni au marqueur de retour. Le serveur ne connaît pas la largeur : la page du
 * feed s'affiche un instant avant le remplacement. Sous le seuil : rien.
 */
export function DesktopFeedRedirect({ community }: { community: number | null }) {
  const isDesktop = useIsDesktop();
  const router = useRouter();
  useEffect(() => {
    if (isDesktop) router.replace(desktopFeedTarget(V3_APP_COMMUNITY_PATH, community));
  }, [isDesktop, community, router]);
  return null;
}

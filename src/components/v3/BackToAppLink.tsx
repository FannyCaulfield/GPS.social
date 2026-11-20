'use client';

import { useTranslations } from 'next-intl';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useAppReturn } from '@/hooks/useAppReturn';
import { Link } from '@/i18n/navigation';
import { appReturnPath, type AppReturnTarget } from '@/lib/v3/appReturn';

/**
 * « Retour aux réglages » / « Retour aux relations » / « Retour aux feeds » / « Retour à la recherche » / « Retour aux communautés » — sur les écrans de l'onboarding traversés
 * depuis l'app (choix du réseau, page d'import ; voir appReturn). Rien sinon : l'onboarding
 * normal ne le montre jamais.
 */
/** Le libellé du retour vers l'écran de l'app d'où part le détour (« Retour aux réglages »…). */
export function useAppReturnLabel(): (target: AppReturnTarget) => string {
  const tSettings = useTranslations('v3Settings');
  const tRelations = useTranslations('v3Relations');
  const tFeed = useTranslations('v3Feed');
  const tSearch = useTranslations('v3Search');
  const tCommunity = useTranslations('v3Community');
  return (target) =>
    target === 'settings'
      ? tSettings('backToSettings')
      : target === 'feed'
        ? tFeed('backToFeed')
        : target === 'search'
          ? tSearch('backToSearch')
          : target === 'community'
            ? tCommunity('backToCommunity')
            : tRelations('backToRelations');
}

export function BackToAppLink({ className }: { className?: string }) {
  const label = useAppReturnLabel();
  const target = useAppReturn();
  if (!target) return null;
  return (
    <TextLink as={Link} href={appReturnPath(target)} className={className}>
      {label(target)}
    </TextLink>
  );
}

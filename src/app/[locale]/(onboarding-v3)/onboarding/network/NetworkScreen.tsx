'use client';

import { useCallback, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { NetworkCard } from '@/components/v3/NetworkCard';
import { BackToAppLink } from '@/components/v3/BackToAppLink';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { getLinkedProviders, getVisibleNetworks, type OnboardingNetwork } from '@/lib/onboarding/networks';
import { startConnection } from '@/lib/onboarding/startConnection';
import { trackUmami } from '@/lib/v3/umami';
import { OnboardingShell, fluid } from '../../OnboardingShell';
import { ConnectCard, usePageRestore, type CardNetwork } from './ConnectCard';

// Le header est à 52px du haut sur la maquette (44 de barre d'état + 8) ; 8px sur un petit écran.
const HEADER_OFFSET = fluid(8, 52);

/**
 * Écran 2 — choix du réseau. Figma 1:3720 (fond + header, dark), 1:3866 / 1:10100 (sheet).
 * La liste vient de `ONBOARDING_NETWORKS` ; « déjà lié » se lit dans la session (fournie par le
 * layout de locale au SessionProvider), sans appel serveur. L'écran sert aussi à « Ajouter un autre
 * réseau » : il n'est pas sous la garde de `(entry)` et fonctionne session ouverte.
 *
 * Responsive : OnboardingShell. Les 7 cartes dépassent presque tous les écrans : c'est la PAGE qui
 * défile (règle du chantier), la sheet garde la hauteur de son contenu.
 */
export function NetworkScreen() {
  const t = useTranslations('networkSelect');
  const locale = useLocale();
  const { data: session, status } = useSession();
  const [openCard, setOpenCard] = useState<CardNetwork | null>(null);
  // Une connexion directe est en route vers le fournisseur : on ignore les clics suivants.
  const directPending = useRef(false);

  const linkedProviders = getLinkedProviders(session?.user);
  // YouTube et LinkedIn (liaison seule) n'apparaissent qu'une fois la session chargée et ouverte.
  const networks = getVisibleNetworks(status === 'authenticated');

  usePageRestore(
    useCallback(() => {
      directPending.current = false;
    }, []),
  );

  // « Retour » ou la sheet de saisie fermée sans s'être connecté (Umami, 02/11).
  const closeCard = () => {
    if (openCard) trackUmami(`onboarding_connect_${openCard.id}_cancel`);
    setOpenCard(null);
  };

  const select = async (network: OnboardingNetwork) => {
    trackUmami(`onboarding_network_${network.id}_click`);
    if (network.flow !== 'direct') {
      setOpenCard(network);
      return;
    }
    if (directPending.current) return;
    directPending.current = true;
    const result = await startConnection(network.id, { locale });
    if (result.status !== 'redirecting') directPending.current = false;
  };

  return (
    <>
      <OnboardingShell
        decorKind="text"
        sheetLabel={t('sheetLabel')}
        decor={
          <div style={{ paddingTop: HEADER_OFFSET }}>
            <OnboardingHeader title={t('title')} />
          </div>
        }
      >
        <div className="flex flex-col gap-7">
          <p className="font-body text-body font-bold leading-[normal] text-strong">{t('intro')}</p>
          <ul className="flex flex-col gap-2">
            {networks.map((network) => (
              <li key={network.id}>
                <NetworkCard
                  label={t(network.labelKey)}
                  icon={network.icon}
                  linked={linkedProviders.has(network.provider)}
                  linkedLabel={t('linked')}
                  onClick={() => void select(network)}
                />
              </li>
            ))}
          </ul>
          <BackToAppLink className="self-center" />
        </div>
      </OnboardingShell>

      <BottomSheet
        open={openCard !== null}
        onOpenChange={(open) => {
          if (!open) closeCard();
        }}
        label={openCard ? t(`cards.${openCard.id}.title`) : ''}
      >
        {openCard ? (
          <ConnectCard key={openCard.id} network={openCard} locale={locale} onBack={closeCard} />
        ) : null}
      </BottomSheet>
    </>
  );
}

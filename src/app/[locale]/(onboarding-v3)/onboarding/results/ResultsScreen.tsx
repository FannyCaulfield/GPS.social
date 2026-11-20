'use client';

import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import { AccountAvatar } from '@/components/v3/AccountAvatar';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { SupportAction } from '@/components/v3/SupportAction';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { SourceResultRow } from '@/components/v3/SourceResultRow';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useOnboardingResults } from '@/hooks/useOnboardingResults';
import { useRouter } from '@/i18n/navigation';
import type { OnboardingResultProvider } from '@/lib/types/onboarding';
import { sourceResultKind } from '@/lib/v3/onboardingResults';
import { V3_AUTO_RECONNECT_PATH, V3_NETWORK_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';
import { offersSupport } from '@/lib/v3/supportMessage';
import { AddNetworkCard } from '../upload/ConnectedScreen';
import { OnboardingShell, fluid } from '../../OnboardingShell';

// Même placement du header que les autres écrans : 52px du haut sur la maquette, 8px sur un petit écran.
const HEADER_OFFSET = fluid(8, 52);

/**
 * L'écran Résultat (voir page.tsx). Lit GET /api/onboarding/results au montage — plusieurs
 * secondes pour une archive X géante (CLAUDE.md, cache Redis 5 min) : état de chargement dans la
 * sheet. 401 → Landing ; aucune source → choix du réseau (router.replace : Retour ne ramène pas
 * sur un écran vide).
 *
 * Titre : « Votre compte {réseau} est connecté ✓ » pour une source, « Vos réseaux sont connectés ✓ »
 * au-delà. Une SourceResultRow par source, dans l'ordre de networks.ts — sauf à 0 % (décidé le
 * 22/09) : pas de ligne ; si plus aucune ligne ne reste, ni l'intro ni la liste. « Continuez » est toujours
 * actif : l'écran n'existe qu'avec au moins une source terminée, et une source en échec ne bloque
 * pas. Il ouvre « Reconnexion automatique ? ». Sous la carte « Ajouter un autre réseau », sauf
 * au-delà de 3 réseaux liés : au-dessus (`continueFirst`).
 *
 * Écarts assumés avec la maquette : pas de ✕ sur l'avatar (hors périmètre, comme /onboarding/upload) ;
 * photo lue dans la session, l'initiale sinon ; les lignes disent la part des contacts de CHAQUE
 * source déjà présents, et non la part de LA communauté présente sur chaque réseau d'arrivée.
 */
export function ResultsScreen({
  networkNames,
  accountName,
  accountImage,
  addNetworkDescription,
  continueFirst,
}: {
  /** Nom affiché de chaque source (Eurosky sous `bluesky` quand le handle l'est). */
  networkNames: Record<OnboardingResultProvider, string>;
  accountName: string;
  accountImage: string | null;
  /** « Connectez LinkedIn, YouTube ou X » — null : tout est lié, pas de carte. */
  addNetworkDescription: string | null;
  /**
   * Plus de 3 réseaux liés (décidé le 22/09) : « Continuez » passe AVANT « Ajouter un autre
   * réseau » — il y a déjà de quoi faire, l'étape suivante devient l'action principale.
   */
  continueFirst: boolean;
}) {
  const t = useTranslations('onboardingResults');
  const tError = useTranslations('landingUpload.error');
  const router = useRouter();
  const { state, reload: load } = useOnboardingResults();
  const viewTracked = useRef(false);

  // Aucune source terminée : rien à montrer, retour au choix du réseau (Retour ne ramène pas ici).
  const empty = state.status === 'ready' && state.sources.length === 0;
  useEffect(() => {
    if (empty) router.replace(V3_NETWORK_PATH);
  }, [empty, router]);

  const sourceCount = state.status === 'ready' ? state.sources.length : 0;
  useEffect(() => {
    if (sourceCount === 0 || viewTracked.current) return;
    viewTracked.current = true;
    trackUmami('onboarding_results_view', { sources: sourceCount });
  }, [sourceCount]);

  // L'écran illisible : une fois par erreur affichée.
  const loadError = state.status === 'error' ? state.code : null;
  useEffect(() => {
    if (loadError) trackUmami('onboarding_results_load_error', { code: loadError });
  }, [loadError]);

  const rows = state.status === 'ready' ? state.sources.filter((source) => sourceResultKind(source) !== 'hidden') : [];

  const addNetworkCard = addNetworkDescription ? (
    <AddNetworkCard description={addNetworkDescription} event="onboarding_results_add_network_click" />
  ) : null;
  const continueButton = (
    <PrimaryButton
      fullWidth
      onClick={() => {
        trackUmami('onboarding_results_continue_click');
        router.push(V3_AUTO_RECONNECT_PATH);
      }}
    >
      {t('continue')}
      <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
    </PrimaryButton>
  );

  let title = t('loading');
  if (state.status === 'ready' && !empty) {
    title = t('title', { count: state.sources.length, network: networkNames[state.sources[0].provider] });
  }

  return (
    <OnboardingShell
      decorKind="text"
      sheetLabel={t('sheetLabel')}
      decor={
        <div className="pb-6" style={{ paddingTop: HEADER_OFFSET }}>
          <OnboardingHeader title={title} />
        </div>
      }
    >
      {state.status === 'loading' || empty ? (
        <div role="status" className="flex flex-col items-center gap-4 py-12 text-title">
          <Spinner />
          <p className="font-body text-body leading-[normal]">{t('loading')}</p>
        </div>
      ) : state.status === 'error' ? (
        <div className="flex flex-col items-center gap-6 py-6 text-center">
          <p role="alert" className="font-body text-body font-bold leading-[normal] text-strong">
            {t('loadError')}
          </p>
          <ErrorReference code={state.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
          <PrimaryButton
            fullWidth
            onClick={() => {
              trackUmami('onboarding_results_load_retry');
              void load();
            }}
          >
            {t('reload')}
          </PrimaryButton>
          {offersSupport(state.code) ? <SupportAction context={{ code: state.code }} /> : null}
        </div>
      ) : (
        <div className="flex flex-col gap-7">
          <div className="flex flex-col items-center gap-8 py-6">
            <AccountAvatar name={accountName} image={accountImage} />
            <div className="flex w-full flex-col items-center gap-4">
              {rows.length > 0 ? (
                <>
                  <p className="text-center font-body text-body font-medium leading-[normal] text-strong">
                    {t('intro', { count: state.sources.length })}
                  </p>
                  <ul className="flex w-full flex-col gap-4">
                    {rows.map((source) => (
                      <li key={source.provider}>
                        <SourceResultRow
                          source={source}
                          network={networkNames[source.provider]}
                          onRetry={() => trackUmami('onboarding_results_source_retry_click', { network: source.provider })}
                        />
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {addNetworkCard && !continueFirst ? <div className="w-full pt-2">{addNetworkCard}</div> : null}
            </div>
          </div>
          {continueButton}
          {addNetworkCard && continueFirst ? addNetworkCard : null}
        </div>
      )}
    </OnboardingShell>
  );
}

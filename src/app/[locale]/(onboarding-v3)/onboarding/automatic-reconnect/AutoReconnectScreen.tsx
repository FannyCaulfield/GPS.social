'use client';

import { ArrowRight } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { SupportAction } from '@/components/v3/SupportAction';
import { ErrorModal } from '@/components/v3/ui/ErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useOnboardingResults } from '@/hooks/useOnboardingResults';
import { useRouter } from '@/i18n/navigation';
import type { ErrorCode } from '@/lib/client-errors';
import { fetchAutomaticReconnect, setAutomaticReconnect } from '@/lib/services/settingsService';
import { finishOnboarding } from '@/lib/onboarding/finishOnboarding';
import { xArchiveReconnectCount } from '@/lib/v3/onboardingResults';
import { startAutomaticFollow } from '@/lib/v3/automaticFollow';
import { offersSupport } from '@/lib/v3/supportMessage';
import { trackUmami } from '@/lib/v3/umami';
import { OnboardingShell, fluid } from '../../OnboardingShell';

// Même placement du header que les autres écrans : 52px du haut sur la maquette, 8px sur un petit écran.
const HEADER_OFFSET = fluid(8, 52);

/**
 * L'écran « Reconnexion automatique ? » (voir page.tsx).
 *
 * La reconnexion automatique va de l'archive X vers Bluesky / Mastodon, et de là seulement
 * (décidé le 22/09). L'écran ne s'affiche donc que si :
 * - une archive X a réussi avec des contacts retrouvés (`xArchiveReconnectCount` > 0) ;
 * - ET un compte Bluesky ou Mastodon est lié (`canFollow`) : sans lui, on ne peut suivre personne.
 * Sinon, rien ne s'affiche et on sort sans POST (le réglage reste à sa valeur, false par défaut).
 *
 * Au montage, en parallèle : GET du réglage et GET /api/onboarding/results. Réglage déjà à true
 * (retour après « Ajouter un autre réseau ») → « tout suivre » (POST /api/follow-jobs { automatic:
 * 'onboarding' }, 17/12 : les contacts de la nouvelle source n'étaient suivis par personne) puis sortie.
 * Sinon :
 * - le texte insiste sur les DEUX effets (22/09) : les {n} contacts retrouvés aujourd'hui, et
 *   chaque membre de l'archive qui rejoindra OpenPortability ensuite ;
 * - une ligne « Archive X — {n} contacts retrouvés aujourd'hui… + tous ceux qui s'inscriront
 *   ensuite », informative : le
 *   réglage est un booléen unique (les cases à cocher de la maquette ne sont pas implémentées) ;
 * - « Suivre {n} contacts » → POST true ; « Plus tard » → POST false (la valeur doit être
 *   explicite en base) ; puis finishOnboarding. Erreur → ErrorModal, famille retry : le même POST.
 * Un rechargement rejoue les GET ; un POST ne part que sur un clic, et un seul à la fois.
 *
 * ⚠️ Poser true ne suit personne sur le moment (voir la mémoire « refonte automatic-reconnect ») :
 * le libellé de la maquette est gardé en attendant la refonte (décidé le 22/09).
 * Écarts assumés avec la maquette : une ligne (l'archive X) et non une par réseau d'arrivée — la
 * route ne dit pas combien sont sur Bluesky et combien sur Mastodon, et le compte inclut les deux
 * même si un seul est lié ; la maquette déborde le bouton à droite, ici pleine largeur.
 */
export function AutoReconnectScreen({
  canFollow,
}: {
  /** Un compte Bluesky ou Mastodon est lié (lu côté serveur dans la session). */
  canFollow: boolean;
}) {
  const t = useTranslations('v3AutoReconnect');
  const tError = useTranslations('landingUpload.error');
  const router = useRouter();
  const { update } = useSession();
  const { state, reload } = useOnboardingResults();

  // `checking` tant que le GET du réglage n'a pas répondu ; `exiting` une fois la sortie lancée.
  const [phase, setPhase] = useState<'checking' | 'choosing' | 'exiting'>('checking');
  const [saving, setSaving] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<{ value: boolean; code: ErrorCode } | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const exitStarted = useRef(false);
  // Le nombre de sources, pour `onboarding_finished` (la sortie peut partir avant la réponse : absent).
  const sourcesRef = useRef<number | null>(null);
  useEffect(() => {
    sourcesRef.current = state.status === 'ready' ? state.sources.length : null;
  });

  const exit = useCallback(() => {
    if (exitStarted.current) return;
    exitStarted.current = true;
    // Umami (02/11) : la fin de l'onboarding, la seule sortie.
    trackUmami('onboarding_finished', sourcesRef.current !== null ? { sources: sourcesRef.current } : undefined);
    setPhase('exiting');
    // has_onboarded peut rester false (toutes les sources en échec) : finishOnboarding sort quand même.
    void finishOnboarding({ updateSession: update, replace: router.replace });
  }, [router, update]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Réglage illisible : on montre l'écran, le choix le posera.
      const current = await fetchAutomaticReconnect();
      if (cancelled) return;
      if (current.ok && current.data) {
        trackUmami('onboarding_autoreconnect_skipped_already_on');
        // Les contacts des sources de cet onboarding (17/12) : « tout suivre » avant de sortir. Le serveur
        // relit le réglage ; file fermée ou échec : rien, sans erreur (Relations rattrapera).
        await startAutomaticFollow('onboarding');
        if (cancelled) return;
        exit();
        return;
      }
      if (!cancelled) setPhase((current) => (current === 'checking' ? 'choosing' : current));
    })();
    return () => {
      cancelled = true;
    };
  }, [exit]);

  const save = useCallback(
    async (value: boolean) => {
      if (saving !== null || exitStarted.current) return;
      // `failure` est gardé pendant un nouvel essai : la modale reste ouverte, son bouton en chargement.
      setSaving(value);
      const result = await setAutomaticReconnect(value);
      if (!result.ok) {
        trackUmami('onboarding_autoreconnect_save_error', { code: result.code });
        setFailure({ value, code: result.code });
        setModalOpen(true);
        setSaving(null);
        return;
      }
      exit();
    },
    [exit, saving],
  );

  const total = state.status === 'ready' ? xArchiveReconnectCount(state.sources) : 0;
  // Rien à proposer (pas d'archive X retrouvée, ou ni Bluesky ni Mastodon lié) : sortie sans POST.
  const nothingToOffer = phase === 'choosing' && state.status === 'ready' && (!canFollow || total === 0);
  useEffect(() => {
    if (!nothingToOffer) return;
    trackUmami(canFollow ? 'onboarding_autoreconnect_skipped_no_match' : 'onboarding_autoreconnect_skipped_no_network');
    exit();
  }, [nothingToOffer, exit, canFollow]);
  // Les résultats illisibles : une fois par erreur affichée.
  const loadError = state.status === 'error' ? state.code : null;
  useEffect(() => {
    if (loadError) trackUmami('onboarding_autoreconnect_load_error', { code: loadError });
  }, [loadError]);
  const busy = phase !== 'choosing' || state.status === 'loading' || nothingToOffer;

  let content;
  if (busy) {
    content = (
      <div role="status" className="flex flex-col items-center gap-4 py-12 text-title">
        <Spinner />
        <p className="font-body text-body leading-[normal]">{t('loading')}</p>
      </div>
    );
  } else if (state.status === 'error') {
    content = (
      <div className="flex flex-col items-center gap-6 py-6 text-center">
        <p role="alert" className="font-body text-body font-bold leading-[normal] text-strong">
          {t('loadError')}
        </p>
        <ErrorReference code={state.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
        <PrimaryButton
          fullWidth
          onClick={() => {
            trackUmami('onboarding_autoreconnect_load_retry');
            void reload();
          }}
        >
          {t('reload')}
        </PrimaryButton>
        {offersSupport(state.code) ? <SupportAction context={{ code: state.code }} /> : null}
      </div>
    );
  } else {
    content = (
      <div className="flex flex-col gap-5">
        <p className="font-body text-body font-medium leading-[1.5] text-strong">{t('intro', { total })}</p>
        <div className="flex flex-col gap-1 rounded-card bg-interactive/8 px-4 py-3.5">
          <span className="font-display text-body leading-flat text-title">{t('rowTitle')}</span>
          <span className="font-body text-caption font-medium leading-flat text-subtle">{t('rowCount', { count: total })}</span>
          <span className="font-body text-caption font-medium leading-flat text-subtle">{t('rowFuture')}</span>
        </div>
        <p className="font-body text-caption font-medium leading-copy text-subtle">{t('settingsHint')}</p>
        <div className="flex flex-col items-center gap-6 pt-7">
          <PrimaryButton
            fullWidth
            loading={saving === true}
            loadingLabel={t('saving')}
            disabled={saving === false}
            onClick={() => {
              trackUmami('onboarding_autoreconnect_accept_click', { contacts: total });
              void save(true);
            }}
          >
            {t('accept', { total })}
            <ArrowRight aria-hidden="true" focusable="false" className="size-6" />
          </PrimaryButton>
          <SecondaryButton
            fullWidth
            loading={saving === false}
            loadingLabel={t('saving')}
            disabled={saving === true}
            onClick={() => {
              trackUmami('onboarding_autoreconnect_later_click');
              void save(false);
            }}
          >
            {t('later')}
          </SecondaryButton>
        </div>
      </div>
    );
  }

  return (
    <>
      <OnboardingShell
        decorKind="text"
        sheetLabel={t('sheetLabel')}
        decor={
          <div className="pb-6" style={{ paddingTop: HEADER_OFFSET }}>
            <OnboardingHeader title={t('title')} />
          </div>
        }
      >
        {content}
      </OnboardingShell>

      {failure ? (
        <ErrorModal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title={t('error.title')}
          closeLabel={t('error.close')}
          actions={
            // error.body renvoie au support quel que soit le code : l'action est toujours proposée.
            <>
              <PrimaryButton fullWidth loading={saving !== null} loadingLabel={t('saving')} onClick={() => {
                  trackUmami('onboarding_autoreconnect_save_retry');
                  void save(failure.value);
                }}
              >
                {t('error.retry')}
              </PrimaryButton>
              <SupportAction context={{ code: failure.code }} />
            </>
          }
        >
          <div className="flex flex-col items-center gap-4">
            <p>{t('error.body')}</p>
            <ErrorReference code={failure.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
          </div>
        </ErrorModal>
      ) : null}
    </>
  );
}

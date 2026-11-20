'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { FeedConsentAskContent, type FeedConsentAskState } from '@/components/v3/feed/FeedConsentContent';
import { useNewsletter } from '@/hooks/useNewsLetter';
import { feedSheetAudience, initialFeedToggle, shouldAskFeedConsent } from '@/lib/v3/feedConsent';
import { V3_FROM_ONBOARDING_PARAM, V3_FROM_ONBOARDING_VALUE } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';

/**
 * La sheet d'information du partage des posts (10/11/2026 : tout membre partage ses posts
 * publics par défaut ; prévenir les membres d'avant, « une sheet à la première ouverture de
 * l'app »). Posée par le layout de l'app, sur toutes ses pages, à qui ne l'a jamais vue et n'a
 * jamais répondu lui-même (`seenAt` null), et seulement avec un compte Bluesky ou Mastodon lié
 * (`hasPostingAccount`, depuis la session : sans lui, aucun post à partager). Remplace la sheet de
 * demande de /app/feed (F13).
 *
 * L'interrupteur est sur la valeur effective (oui). « Continuer » sans le toucher n'écrit AUCUN
 * consentement : seulement la date de vue (`markFeedNoticeSeen`, 131) — un oui par défaut reste
 * un oui par défaut (la recherche ne trouve pas la personne). Basculé sur « non », « Continuer »
 * écrit `false` d'origine `sheet` (un refus, retiré tout de suite). Fermée sans « Continuer » :
 * rien, elle revient à la visite suivante. Le choix se change ensuite dans les Réglages.
 *
 * Elle attend la fin de l'overlay « Calcul de votre position » (`?from=onboarding`, retiré de
 * l'URL par l'overlay) : jamais une sheet par-dessus.
 */
export function FeedConsentPrompt({ hasPostingAccount }: { hasPostingAccount: boolean }) {
  const t = useTranslations('v3App.feedConsent');
  const searchParams = useSearchParams();
  const { consents, feedState, isLoaded, setConsent, markFeedNoticeSeen } = useNewsletter();
  const [dismissed, setDismissed] = useState(false);
  const [state, setState] = useState<FeedConsentAskState>({ pending: false, code: null });
  // Position de l'interrupteur : posée une fois à l'ouverture, depuis la valeur lue en base.
  const [checked, setChecked] = useState<boolean | null>(null);
  const initial = initialFeedToggle({ value: consents.feed });
  const audience = feedSheetAudience({ origin: feedState.origin });
  const afterOnboarding = searchParams?.get(V3_FROM_ONBOARDING_PARAM) === V3_FROM_ONBOARDING_VALUE;

  // Une erreur garde la sheet ouverte : l'écriture a échoué, « vue » n'a pas bougé.
  const open = !afterOnboarding && shouldAskFeedConsent({ loaded: isLoaded, seenAt: feedState.seenAt, dismissed, hasPostingAccount });

  const viewed = useRef(false);
  useEffect(() => {
    if (!open || viewed.current) return;
    viewed.current = true;
    trackUmami('feed_consent_sheet_view', { member: audience });
  }, [open, audience]);

  const value = checked ?? initial;

  const submit = async (retry = false) => {
    if (state.pending) return;
    setState({ pending: true, code: null });
    if (retry) trackUmami('feed_consent_sheet_retry');
    else trackUmami('feed_consent_sheet_continue', { value, changed: value !== initial });
    // Interrupteur basculé : une réponse de la personne (ligne `sheet`) ; sinon la date de vue seule.
    const result = value !== initial ? await setConsent('feed', value, 'sheet') : await markFeedNoticeSeen();
    if (!result.ok) trackUmami('feed_consent_sheet_error', { code: result.code });
    // Succès : `seenAt` est posé par le hook, la sheet se ferme d'elle-même.
    setState({ pending: false, code: result.ok ? null : result.code });
  };

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        if (next || state.pending) return;
        // Fermée sans répondre ; après un échec (déjà mesuré), la fermeture ne compte pas.
        if (!state.code) trackUmami('feed_consent_sheet_dismiss');
        setDismissed(true);
      }}
      label={audience === 'new' ? t('titleNew') : t('title')}
    >
      <FeedConsentAskContent
        audience={audience}
        checked={value}
        onCheckedChange={setChecked}
        state={state}
        onContinue={() => void submit()}
        onRetry={() => void submit(true)}
        onClose={() => setDismissed(true)}
      />
    </BottomSheet>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BottomCard, type BottomCardSuggestion } from '@/components/v3/BottomCard';
import { useMastodonInstances } from '@/hooks/useMastodonInstances';
import type { OnboardingNetwork } from '@/lib/onboarding/networks';
import { startConnection, type StartConnectionError } from '@/lib/onboarding/startConnection';
import { trackUmami } from '@/lib/v3/umami';

/** Réseaux dont le clic ouvre une carte de saisie (instance ou identifiant). */
export type CardNetwork = Exclude<OnboardingNetwork, { flow: 'direct' }>;

// Clé de message de chaque erreur, dans networkSelect.errors.
const ERROR_KEYS = {
  instance_format: 'instanceFormat',
  instance_invalid: 'instanceInvalid',
  instance_unreachable: 'instanceUnreachable',
  instance_down: 'instanceDown',
  handle_invalid: 'handleInvalid',
  handle_incomplete: 'handleIncomplete',
  rate_limited: 'rateLimited',
  unknown: 'unknown',
} as const satisfies Record<StartConnectionError, string>;

const MAX_SUGGESTIONS = 5;

/**
 * Retour arrière depuis la page du fournisseur : le navigateur peut restaurer l'écran tel qu'on
 * l'a quitté (bfcache), bouton en chargement compris. On le remet au repos.
 */
export function usePageRestore(onRestore: () => void) {
  useEffect(() => {
    const handle = (event: PageTransitionEvent) => {
      if (event.persisted) onRestore();
    };
    window.addEventListener('pageshow', handle);
    return () => window.removeEventListener('pageshow', handle);
  }, [onRestore]);
}

/**
 * Carte de connexion d'un réseau à saisie, dans la BottomSheet de l'écran 2. Porte la saisie,
 * le chargement et l'erreur ; la connexion elle-même est dans `startConnection`.
 * Monter avec `key={network.id}` : changer de réseau repart d'un état vide.
 * Umami (02/11) : `onboarding_connect_<réseau>_submit` à l'envoi, `_error` `{error}` quand
 * la saisie n'aboutit pas (jamais la saisie elle-même) ; l'annulation est mesurée par l'écran.
 */
export function ConnectCard({ network, locale, onBack }: { network: CardNetwork; locale: string; onBack: () => void }) {
  const t = useTranslations('networkSelect');
  const [value, setValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<StartConnectionError | 'not_wired' | null>(null);
  const instances = useMastodonInstances();

  usePageRestore(useCallback(() => setLoading(false), []));

  // Suggestions : seulement pour Mastodon, parmi les instances connues de l'app.
  const needle = value.trim().toLowerCase();
  const suggestions: BottomCardSuggestion[] | undefined =
    network.id === 'mastodon'
      ? needle
        ? instances
            .filter((instance) => instance.includes(needle))
            .slice(0, MAX_SUGGESTIONS)
            .map((instance) => ({ value: instance }))
        : []
      : undefined;

  const submit = async () => {
    setError(null);
    setLoading(true);
    trackUmami(`onboarding_connect_${network.id}_submit`);
    const result = await startConnection(network.id, { locale, input: value });
    if (result.status === 'redirecting') return; // le chargement reste affiché jusqu'au départ
    setLoading(false);
    const failure = result.status === 'error' ? result.error : 'not_wired';
    trackUmami(`onboarding_connect_${network.id}_error`, { error: failure });
    setError(failure);
  };

  return (
    <BottomCard
      platform={network.id}
      title={t(`cards.${network.id}.title`)}
      fieldLabel={t(`cards.${network.id}.fieldLabel`)}
      placeholder={t(`cards.${network.id}.placeholder`)}
      hint={t.has(`cards.${network.id}.hint`) ? t(`cards.${network.id}.hint`) : undefined}
      error={error ? t(error === 'not_wired' ? 'errors.notWired' : `errors.${ERROR_KEYS[error]}`) : undefined}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        setError(null);
      }}
      suggestions={suggestions}
      suggestionsLabel={suggestions ? t('cards.suggestions', { count: suggestions.length }) : undefined}
      submitLabel={t('cards.submit')}
      submitDisabled={value.trim() === ''}
      loading={loading}
      loadingLabel={t('cards.loading')}
      onSubmit={() => void submit()}
      backLabel={t('cards.back')}
      onBack={onBack}
    />
  );
}

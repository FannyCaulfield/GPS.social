'use client';

import Image from 'next/image';
import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import blueskyLogo from '@/../public/v3/platforms/bluesky.svg';
import euroskyLogo from '@/../public/v3/platforms/eurosky.svg';
import { BottomCard, type BottomCardSuggestion } from '@/components/v3/BottomCard';
import { ServerListCard } from '@/components/v3/ServerListCard';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import { useMastodonInstances } from '@/hooks/useMastodonInstances';
import { MASTODON_TOP_SERVERS, parseInstanceInput, serverNeedle } from '@/lib/onboarding/connectInput';
import type { OnboardingNetwork } from '@/lib/onboarding/networks';
import { startConnection, type StartConnectionError } from '@/lib/onboarding/startConnection';
import { trackUmami } from '@/lib/v3/umami';

/** Réseaux dont le clic ouvre une carte de saisie (instance ou identifiant). */
export type CardNetwork = Exclude<OnboardingNetwork, { flow: 'direct' }>;

type ConnectError = StartConnectionError | 'not_wired';

// Clé de message de chaque erreur, dans networkSelect.errors. `empty` et `bluesky_account` se
// disent selon le réseau : voir `errorText`.
const ERROR_KEYS = {
  instance_missing: 'instanceMissing',
  instance_format: 'instanceFormat',
  instance_invalid: 'instanceInvalid',
  instance_unreachable: 'instanceUnreachable',
  instance_down: 'instanceDown',
  handle_invalid: 'handleInvalid',
  handle_not_bluesky: 'handleNotBluesky',
  handle_incomplete: 'handleIncomplete',
  rate_limited: 'rateLimited',
  not_wired: 'notWired',
  unknown: 'unknown',
} as const satisfies Record<Exclude<ConnectError, 'empty' | 'bluesky_account'>, string>;

const ACCOUNT_LOGOS = {
  bluesky: { src: blueskyLogo, width: 18, height: 16 },
  eurosky: { src: euroskyLogo, width: 17, height: 18 },
} as const;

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
 * Carte de connexion d'un réseau, dans la BottomSheet de l'écran 2 (version C, Fanny, 23/12 : fichier
 * « À voir avec David », 501:31). On part sans rien taper quand c'est possible :
 * - Mastodon : les grands serveurs à toucher ; le champ derrière « Mon serveur n'est pas dans la liste » ;
 * - Bluesky : un bouton vers bsky.social ; le champ derrière « Mon compte est sur un autre serveur » ;
 * - Eurosky : un bouton vers eurosky.social ;
 * - Fediverse : le champ.
 * La connexion elle-même est dans `startConnection`, la lecture de la saisie dans `connectInput`.
 * Monter avec `key={network.id}` : changer de réseau repart d'un état vide.
 * Umami (02/11) : `onboarding_connect_<réseau>_submit` à chaque départ demandé (serveur touché, bouton,
 * saisie envoyée), `_error` `{error}` quand il n'aboutit pas (jamais la saisie elle-même) ; un champ
 * vide n'est pas un départ : `_error` seul. L'annulation est mesurée par l'écran.
 */
export function ConnectCard({ network, locale, onBack }: { network: CardNetwork; locale: string; onBack: () => void }) {
  const t = useTranslations('networkSelect');
  const [writing, setWriting] = useState(network.id === 'fediverse');
  const [value, setValue] = useState('');
  // Le départ en cours : le serveur touché, ou `form` (le bouton de la carte), ou `account` (« Se connecter avec Bluesky »).
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<ConnectError | null>(null);
  const instances = useMastodonInstances();

  usePageRestore(useCallback(() => setPending(null), []));

  const fail = (failure: ConnectError, networkId: CardNetwork['id'] = network.id) => {
    trackUmami(`onboarding_connect_${networkId}_error`, { error: failure });
    setError(failure);
  };

  const leave = async (source: string, networkId: CardNetwork['id'], options: { input?: string; atServer?: boolean }) => {
    if (pending !== null) return;
    // « Se connecter avec Bluesky » vit sous l'erreur qui le propose : elle reste jusqu'au départ.
    if (source !== 'account') setError(null);
    setPending(source);
    trackUmami(`onboarding_connect_${networkId}_submit`);
    const result = await startConnection(networkId, { locale, ...options });
    if (result.status === 'redirecting') return; // le chargement reste affiché jusqu'au départ
    setPending(null);
    fail(result.status === 'error' ? result.error : 'not_wired', networkId);
  };

  const show = (field: boolean) => {
    if (pending !== null) return;
    setWriting(field);
    setValue('');
    setError(null);
  };

  const header = { title: t(`cards.${network.id}.title`), backLabel: t('cards.back'), onBack };

  if (network.id === 'mastodon' && !writing) {
    return (
      <ServerListCard
        {...header}
        platform="mastodon"
        listLabel={t('cards.mastodon.serversLabel')}
        servers={MASTODON_TOP_SERVERS}
        onSelect={(server) => void leave(server, 'mastodon', { input: server })}
        pendingServer={pending}
        loadingLabel={t('cards.loading')}
        error={error ? errorText(error) : undefined}
        footer={<TextLink onClick={() => show(true)}>{t('cards.mastodon.otherServer')}</TextLink>}
        legal={t('cards.mastodon.notice')}
      />
    );
  }

  if (network.id === 'eurosky' || (network.id === 'bluesky' && !writing)) {
    return (
      <BottomCard
        {...header}
        platform={network.id}
        submitLabel={t(`cards.${network.id}.direct`)}
        loading={pending !== null}
        loadingLabel={t('cards.loading')}
        onSubmit={() => void leave('form', network.id, { atServer: true })}
        legal={t(`cards.${network.id}.directNotice`)}
        footer={
          network.id === 'bluesky' ? <TextLink onClick={() => show(true)}>{t('cards.bluesky.otherServer')}</TextLink> : undefined
        }
      />
    );
  }

  const cardId = network.id;
  const parsed = network.flow === 'instance' ? parseInstanceInput(value) : null;
  const blueskyAccount = parsed?.kind === 'bluesky' ? parsed.account : null;

  // Suggestions : seulement pour Mastodon, parmi les instances connues de l'app ; plus rien une fois
  // le serveur écrit en entier.
  const needle = cardId === 'mastodon' ? serverNeedle(value) : '';
  const suggestions: BottomCardSuggestion[] | undefined =
    cardId !== 'mastodon'
      ? undefined
      : needle && !instances.includes(needle)
        ? instances
            .filter((instance) => instance.includes(needle))
            .slice(0, MAX_SUGGESTIONS)
            .map((instance) => ({ value: instance }))
        : [];

  const submit = () => {
    if (value.trim() === '') {
      fail('empty');
      return;
    }
    void leave('form', cardId, { input: value });
  };

  function errorText(failure: ConnectError): string {
    if (failure === 'empty') return t(network.flow === 'instance' ? 'errors.emptyInstance' : 'errors.emptyHandle');
    if (failure === 'bluesky_account') {
      const account = parseInstanceInput(value);
      return t('errors.blueskyAccount', { network: t(`networks.${account.kind === 'bluesky' ? account.account.networkId : 'bluesky'}`) });
    }
    const example = network.id === 'eurosky' ? '' : t(`cards.${network.id}.example`);
    return t(`errors.${ERROR_KEYS[failure]}`, { example });
  }

  return (
    <BottomCard
      {...header}
      platform={cardId}
      fieldLabel={t(`cards.${cardId}.fieldLabel`)}
      placeholder={t('cards.placeholder', { example: t(`cards.${cardId}.example`) })}
      hint={t(`cards.${cardId}.hint`)}
      success={parsed?.kind === 'host' && parsed.extracted ? t('cards.serverFound', { server: parsed.host }) : undefined}
      error={error ? errorText(error) : undefined}
      autoFocus={cardId !== 'fediverse'}
      value={value}
      onValueChange={(next) => {
        setValue(next);
        setError(null);
      }}
      fieldAction={
        error === 'bluesky_account' && blueskyAccount ? (
          <SecondaryButton
            fullWidth
            loading={pending === 'account'}
            loadingLabel={t('cards.loading')}
            onClick={() =>
              void leave(
                'account',
                blueskyAccount.networkId,
                blueskyAccount.handle ? { input: blueskyAccount.handle } : { atServer: true },
              )
            }
          >
            <Image {...ACCOUNT_LOGOS[blueskyAccount.networkId]} alt="" />
            {t('cards.switchNetwork', { network: t(`networks.${blueskyAccount.networkId}`) })}
          </SecondaryButton>
        ) : undefined
      }
      suggestions={suggestions}
      suggestionsLabel={suggestions ? t('cards.suggestions', { count: suggestions.length }) : undefined}
      submitLabel={t('cards.submit')}
      loading={pending === 'form'}
      loadingLabel={t('cards.loading')}
      onSubmit={submit}
      legal={t(`cards.${cardId}.notice`)}
      footer={cardId === 'fediverse' ? undefined : <TextLink onClick={() => show(false)}>{t(`cards.${cardId}.backToStart`)}</TextLink>}
    />
  );
}

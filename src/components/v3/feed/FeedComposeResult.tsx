'use client';

import { Butterfly, MastodonLogo, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { ComposeStatus } from '@/hooks/useFeedCompose';
import type { FeedPlatform } from '@/lib/types/feedActions';
import type { FeedComposeLimits, FeedPublishResponse } from '@/lib/v3/feedCompose';

/**
 * Le résultat d'une publication (04/11/2026) — NON DESSINÉ. Il prend la
 * place du formulaire dans la sheet de rédaction (`FeedComposeSheet`), sur le modèle de `FeedActionSheet` :
 *
 * - `done` : « Post publié », s'il apparaîtra dans les feeds (selon que la personne partage ses
 *   posts), un lien « Voir sur … » par réseau, « Fermer » (retour aux feeds) ;
 * - `failed` : le réseau publié s'il y en a un, puis l'erreur du premier réseau en échec avec son
 *   code ; « Réessayer » (famille `retry`, le seul réseau en échec), « Reconnecter … » (le texte
 *   est gardé), « Modifier le texte » (trop long pour l'instance), sinon « Fermer » — qui revient
 *   au formulaire. Accent de l'Error modal (bordure --color-error, posée par la sheet).
 */
export type FeedComposeResultProps = {
  status: ComposeStatus;
  limits: FeedComposeLimits;
  published: Partial<Record<FeedPlatform, FeedPublishResponse>>;
  reconnecting?: boolean;
  onRetry: () => void;
  onReconnect: (network: FeedPlatform) => void;
  onOpenPost: (network: FeedPlatform) => void;
  /** Publié : retour aux feeds. En échec : retour au formulaire. */
  onClose: () => void;
  /** Le bouton du résultat publié (partager une vidéo : « Fermer », retour à la carte). */
  doneLabel?: string;
  /** La phrase sous « Reconnecter … » (un contenu préparé : le texte n'est pas gardé). */
  reconnectNote?: string;
};

const NETWORK_ORDER: FeedPlatform[] = ['bluesky', 'mastodon'];

const GLYPHS: Record<FeedPlatform, { Glyph: Icon; bg: string }> = {
  bluesky: { Glyph: Butterfly, bg: 'bg-platform-bluesky' },
  mastodon: { Glyph: MastodonLogo, bg: 'bg-platform-mastodon' },
};

/** Le logo rond d'un réseau, à sa couleur (comme NetworkBadges). */
function NetworkDot({ network }: { network: FeedPlatform }) {
  const { Glyph, bg } = GLYPHS[network];
  return (
    <span aria-hidden="true" className={clsx('flex size-5 shrink-0 items-center justify-center rounded-full text-on-brand', bg)}>
      <Glyph size={11} weight="bold" focusable="false" />
    </span>
  );
}

function PublishedLinks({ published, onOpenPost }: Pick<FeedComposeResultProps, 'published' | 'onOpenPost'>) {
  const t = useTranslations('v3Feed');
  const entries = NETWORK_ORDER.flatMap((network) => (published[network]?.url ? [{ network, url: published[network]!.url! }] : []));
  if (entries.length === 0) return null;
  return (
    <ul className="flex flex-col items-start gap-1">
      {entries.map(({ network, url }) => (
        <li key={network}>
          <TextLink href={url} target="_blank" rel="noopener noreferrer" icon={<NetworkDot network={network} />} onClick={() => onOpenPost(network)}>
            {t('compose.view', { network: t(`networks.${network}`) })}
          </TextLink>
        </li>
      ))}
    </ul>
  );
}

export function FeedComposeResultContent({ status, limits, published, reconnecting = false, onRetry, onReconnect, onOpenPost, onClose, doneLabel, reconnectNote }: FeedComposeResultProps) {
  const t = useTranslations('v3Feed');
  const tError = useTranslations('landingUpload.error');
  const networkName = (network: FeedPlatform) => t(`networks.${network}`);

  if (status.kind === 'done') {
    return (
      <div className="flex flex-col gap-6">
        <div role="status" className="flex flex-col gap-3">
          <p className="font-display text-heading leading-[normal] text-title">{t('compose.doneTitle')}</p>
          {limits.sharesPosts === true ? <p className="font-body text-body leading-copy text-default">{t('compose.doneShared')}</p> : null}
          {limits.sharesPosts === false ? <p className="font-body text-body leading-copy text-default">{t('compose.doneNotShared')}</p> : null}
        </div>
        <PublishedLinks published={published} onOpenPost={onOpenPost} />
        <PrimaryButton fullWidth onClick={onClose}>
          {doneLabel ?? t('compose.backToFeeds')}
        </PrimaryButton>
      </div>
    );
  }

  if (status.kind !== 'failed') return null;

  const { failure } = status;
  const done = NETWORK_ORDER.filter((network) => published[network]);
  const network = networkName(failure.network);
  const editable = failure.code === 'ERR_FEED_POST_TOO_LONG';
  return (
    <div className="flex flex-col gap-6">
      {done.length > 0 ? (
        <div className="flex flex-col gap-2">
          {done.map((entry) => (
            <p key={entry} className="font-body text-body leading-copy text-default">
              {t('compose.publishedOn', { network: networkName(entry) })}
            </p>
          ))}
          <PublishedLinks published={published} onOpenPost={onOpenPost} />
        </div>
      ) : null}
      {failure.kind === 'unavailable' ? (
        <div role="alert" className="flex flex-col items-center gap-3 text-center">
          <p className="font-body text-body leading-[normal] font-bold text-error">{t('compose.unavailableTitle')}</p>
          <p className="font-body text-field leading-copy text-default">{t('compose.unavailableBody')}</p>
          <ErrorReference code={failure.code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
        </div>
      ) : (
        <SettingsErrorMessage code={failure.code} />
      )}
      {failure.kind === 'reconnect' ? <p className="text-center font-body text-caption leading-copy text-subtle">{reconnectNote ?? t('compose.reconnectNote')}</p> : null}
      <div className="flex flex-col gap-3">
        {failure.kind === 'retry' ? (
          <PrimaryButton fullWidth onClick={onRetry}>
            {t('compose.retry')}
          </PrimaryButton>
        ) : null}
        {failure.kind === 'reconnect' ? (
          <PrimaryButton fullWidth loading={reconnecting} loadingLabel={t('action.reconnect.action', { network })} onClick={() => onReconnect(failure.network)}>
            {t('compose.reconnect', { network })}
          </PrimaryButton>
        ) : null}
        {editable ? (
          <PrimaryButton fullWidth onClick={onClose}>
            {t('compose.edit')}
          </PrimaryButton>
        ) : null}
        {failure.kind === 'retry' || failure.kind === 'reconnect' || editable ? (
          <SecondaryButton fullWidth disabled={reconnecting} onClick={onClose}>
            {t('compose.close')}
          </SecondaryButton>
        ) : (
          <PrimaryButton fullWidth onClick={onClose}>
            {t('compose.close')}
          </PrimaryButton>
        )}
      </div>
    </div>
  );
}

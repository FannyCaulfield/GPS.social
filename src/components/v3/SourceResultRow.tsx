'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { ErrorReference } from '@/components/v3/BottomCardError';
import { SupportAction } from '@/components/v3/SupportAction';
import { TextLink } from '@/components/v3/ui/TextLink';
import { Link } from '@/i18n/navigation';
import type { OnboardingResultSource } from '@/lib/types/onboarding';
import { sourceResultKind, sourceResultPercent } from '@/lib/v3/onboardingResults';
import { V3_NETWORK_PATH } from '@/lib/v3/routes';
import { offersSupport } from '@/lib/v3/supportMessage';

/**
 * Une ligne de l'écran Résultat : ce que l'étude d'UNE source a trouvé. Figma
 * kJkLML7HU3it5iJ2aT2yQP : les « 16 % » de 1:3868 (dark) / 1:7446 (light) — chiffre en General
 * Sans semibold 40px (--text-figure) couleur interactive, phrase en 16px medium.
 *
 * La maquette dit « 16 % de votre communauté se trouve également sur Bluesky » (vu depuis UNE
 * archive X, par réseau d'arrivée) ; l'écran généralisé dit, par source, la part de ses contacts
 * déjà présents (matched / contacts, GET /api/onboarding/results). Cas (sourceResultKind) :
 * - `matched` : « 16 % » en grand, la phrase, « 16 sur 100 contacts » en petit ;
 * - `hidden`  : 0 % à l'arrondi — rien n'est rendu (décidé le 22/09) ;
 * - `empty`   : « Aucun contact trouvé sur X » — compte comme réussi ;
 * - `failed`  : failed / needs_reauth, en --color-error, avec le code et « Réessayer » (choix du
 *   réseau). Ne bloque rien : l'écran garde « Continuez ».
 * `partial` ajoute un badge « partiel » à côté du chiffre (ou de la phrase, sans chiffre).
 *
 * Non dessinés : `empty`, `failed`, le badge, le compteur en petit.
 */
export type SourceResultRowProps = {
  source: Pick<OnboardingResultSource, 'status' | 'contacts' | 'matched'>;
  /** Nom affiché du réseau (« X », « Eurosky », « Fediverse »). */
  network: string;
  /** « Réessayer » d'une source en échec (mesure Umami de l'écran). */
  onRetry?: () => void;
};

export function SourceResultRow({ source, network, onRetry }: SourceResultRowProps) {
  const t = useTranslations('onboardingResults');
  const tError = useTranslations('landingUpload.error');
  const kind = sourceResultKind(source);
  const bold = (chunks: ReactNode) => <b className="font-bold">{chunks}</b>;

  const badge =
    source.status === 'partial' ? (
      <span className="ml-2 inline-block rounded-pill bg-interactive-soft px-2 py-1 align-middle font-display text-micro uppercase leading-flat text-title">
        {t('partial')}
        <span className="sr-only"> — {t('partialHint', { network })}</span>
      </span>
    ) : null;

  if (kind === 'hidden') return null;

  if (kind === 'failed') {
    const code = source.status === 'needs_reauth' ? 'ERR_AUTH_REAUTH_REQUIRED' : 'ERR_JOB_FAILED';
    return (
      <div className="flex flex-col items-center gap-3 text-center">
        <p className="font-body text-body font-medium leading-[normal] text-error">{t('failed', { network })}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <ErrorReference code={code} codeLabel={tError('codeLabel')} copyLabel={tError('copy')} copiedLabel={tError('copied')} />
          <TextLink as={Link} href={V3_NETWORK_PATH} onClick={onRetry}>
            {t('retry')}
          </TextLink>
          {offersSupport(code) ? <SupportAction variant="link" context={{ code, network }} /> : null}
        </div>
      </div>
    );
  }

  if (kind === 'empty') {
    return (
      <p className="text-center font-body text-body font-medium leading-[normal] text-title">
        {t('empty', { network })}
        {badge}
      </p>
    );
  }

  const percent = t('percent', { pct: sourceResultPercent(source.matched, source.contacts) });
  const count = t('matchedCount', { matched: source.matched, contacts: source.contacts });

  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <p className="font-body text-body font-medium leading-[normal] text-title">
        <span className="mr-2 align-middle font-semibold text-figure leading-flat text-interactive">{percent}</span>
        {t.rich('matched', { network, b: bold })}
        {badge}
      </p>
      <p className="font-body text-caption leading-flat text-subtle">{count}</p>
    </div>
  );
}

'use client';

import clsx from 'clsx';
import { Plugs, PlugsConnected } from '@phosphor-icons/react';
import { useFormatter, useTranslations } from 'next-intl';
import type { CSSProperties, ReactNode } from 'react';
import { fluid } from '@/app/[locale]/(onboarding-v3)/OnboardingShell';
import { Link } from '@/i18n/navigation';
import { SubTooltip } from '@/components/v3/map/MapControls';

/**
 * En-tête de Relations — Figma « SubHeader-relations » 51:5842, variantes `auto` (51:5849) et
 * `Off` (51:5843) : bande pleine largeur (--color-interactive à 20 %), « 57,7 M de comptes
 * gérés », séparateur, « + 24 005 nouvelles relations en 24h », prise.
 *
 * Interprétation : la variante = l'état de la reconnexion
 * automatique. `auto` → prise branchée (verte) ; `Off` → prise débranchée (violette). La prise
 * mène au réglage : la section « Mes données » des Réglages, où est la Reconnexion automatique
 * (16/11 ; `settingsSectionLink('data')` : la section seule sur desktop, le défilement jusqu'à
 * elle sur mobile). Desktop : au survol et au focus du clavier, une infobulle dit l'état et le geste
 * (l'apparence de celle d'une bulle de la carte, `SubTooltip` ; non dessinée ; sans événement Umami) ;
 * mobile : pas d'infobulle, l'`aria-label` reste. Écart à la maquette (29/09) : « + N » s'affiche dans
 * les deux variantes dès que `newLast24h` est connu.
 * Chiffres indisponibles (route en échec, cas 10) : TOUTE la bande disparaît, sans message, prise
 * comprise (01/10 ; avant : la bande restait, vide, avec la prise seule — on croyait à un
 * chargement qui n'aboutit pas). Le réglage reste accessible par l'onglet Réglages.
 *
 * Petits écrans (iPhone SE, 29/09) : tailles et marges fluides comme la Landing (`fluid`, sur la
 * hauteur d'écran, bornées par les tokens) — chiffres de 16 à 20px, libellés de 12 à 14px, marge
 * de 16 à 32px ; les deux blocs se partagent la largeur, un libellé trop long passe sur deux
 * lignes équilibrées. Pas de seuil par appareil.
 */
const FLUID_VARS = {
  '--relations-stat-number': fluid(16, 20, { min: 'var(--text-body)', max: 'var(--text-number)' }),
  '--relations-stat-label': fluid(12, 14, { min: 'var(--text-micro)', max: 'var(--text-label)' }),
  '--relations-stat-px': fluid(16, 32),
  '--relations-stat-gap': fluid(12, 20),
} as CSSProperties;

export type RelationsSubHeaderProps = {
  /** followers + following de GET /api/stats/total ; null = inconnu (les chiffres disparaissent). */
  accounts: number | null;
  /** `connections.newLast24h` ; absent = champ omis par la route. */
  newLast24h?: number | null;
  autoReconnect: boolean;
  settingsHref: string;
  /** Le clic sur la prise, qui mène aux Réglages (mesure Umami de l'écran). */
  onSettingsClick?: () => void;
  className?: string;
};

export function RelationsSubHeader({ accounts, newLast24h, autoReconnect, settingsHref, onSettingsClick, className }: RelationsSubHeaderProps) {
  const t = useTranslations('v3Relations.header');
  const format = useFormatter();
  const bold = (chunks: ReactNode) => <b className="font-bold">{chunks}</b>;
  const compact = (value: number) => format.number(value, { notation: 'compact', maximumFractionDigits: 1 });
  const hasNew = accounts !== null && typeof newLast24h === 'number';
  const Plug = autoReconnect ? PlugsConnected : Plugs;
  if (accounts === null) return null;

  return (
    <section
      aria-label={t('label')}
      style={FLUID_VARS}
      className={clsx('flex min-h-[55px] items-center gap-(--relations-stat-gap) bg-interactive/20 px-(--relations-stat-px) py-1.5', className)}
    >
      {accounts !== null ? (
        <p className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-display text-(length:--relations-stat-number) leading-flat text-interactive [[data-theme=dark]_&]:text-on-bg">{compact(accounts)}</span>
          <span className="font-body text-(length:--relations-stat-label) leading-[normal] text-balance text-on-bg-muted">{t.rich('accounts', { b: bold })}</span>
        </p>
      ) : null}
      {hasNew ? (
        <>
          <span aria-hidden="true" className="w-px self-stretch bg-interactive/40" />
          <p className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="font-display text-(length:--relations-stat-number) leading-flat text-interactive [[data-theme=dark]_&]:text-on-bg">
              {t('newRelations', { count: format.number(newLast24h) })}
            </span>
            <span className="font-body text-(length:--relations-stat-label) leading-[normal] text-balance text-on-bg-muted">
              {t.rich('newRelationsLabel', { b: bold })}
            </span>
          </p>
        </>
      ) : (
        <span className="flex-1" />
      )}
      <span className="group relative inline-flex shrink-0">
        <Link
          href={settingsHref}
          onClick={onSettingsClick}
          aria-label={autoReconnect ? t('reconnectOn') : t('reconnectOff')}
          className="peer inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-pill transition-opacity duration-150 hover:opacity-70 active:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <Plug
            aria-hidden="true"
            focusable="false"
            size={autoReconnect ? 24 : 32}
            className={autoReconnect ? 'text-reconnect-on' : 'text-interactive [[data-theme=dark]_&]:text-on-bg'}
          />
        </Link>
        {/* L'infobulle (desktop seulement, au survol de la prise ou au focus du clavier) : sous la prise, calée
            à droite (la prise est au bord de la bande). Lue par l'`aria-label` du lien, cachée au lecteur d'écran. */}
        <span
          aria-hidden="true"
          data-relations-plug-tooltip=""
          className="pointer-events-none absolute top-full right-0 z-30 mt-1.5 hidden w-max opacity-0 transition-opacity duration-150 peer-hover:opacity-100 peer-focus-visible:opacity-100 motion-reduce:transition-none desktop:block"
        >
          <SubTooltip
            content={{
              title: t('tooltipTitle'),
              lines: autoReconnect ? [t('tooltipOn'), t('tooltipOnAction')] : [t('tooltipOff'), t('tooltipOffAction')],
            }}
          />
        </span>
      </span>
    </section>
  );
}

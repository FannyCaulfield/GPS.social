'use client';

import { ArrowRight, ChatCircleText, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { TOAST_BOX_SHAPE } from '@/components/v3/feed/FeedToast';
import { SettingsRow } from '@/components/v3/settings/SettingsRow';
import { Link, usePathname } from '@/i18n/navigation';
import { isSurveyPath } from '@/lib/v3/appTabs';
import {
  BETA_SURVEY_EVENTS,
  countSurveyVisit,
  isBetaSurveyEnabled,
  surveyBannerVisible,
  writeSurveyState,
  type SurveyDeviceState,
} from '@/lib/v3/betaSurvey';
import { V3_APP_SURVEY_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Les trois entrées du formulaire d'avis des beta testeurs (13/11 ; état :
 * `docs/etat/ETAT_avis_beta.md`), sur la beta seulement (`isBetaSurveyEnabled`) : la ligne en haut des
 * Réglages, l'entrée de la barre latérale desktop à côté de « Soutenir », le bandeau du haut de l'app.
 * Toutes mènent à `/app/avis` (une seule suite de parties depuis le 20/11, cinq depuis le 17/12 : plus de « Compléter
 * mon avis »).
 */

/** La ligne « Donner mon avis » en haut des Réglages (mobile et desktop). Umami : `beta_survey_open_settings`. `force` : la vitrine, sans la variable. */
export function SurveySettingsRow({ force = false }: { force?: boolean } = {}) {
  const t = useTranslations('v3Survey');
  if (!force && !isBetaSurveyEnabled()) return null;
  return (
    // Desktop (DK8) : hors des sections, au-dessus de la section choisie, dans sa propre carte.
    <div className="flex flex-col desktop:overflow-hidden desktop:rounded-card desktop:bg-surface-soft desktop:py-3">
      <SettingsRow
        kind="link"
        href={V3_APP_SURVEY_PATH}
        icon={<ChatCircleText size={24} />}
        label={t('settingsRow')}
        description={t('settingsRowHint')}
        onClick={() => trackUmami(BETA_SURVEY_EVENTS.openSettings)}
      />
    </div>
  );
}

/**
 * L'entrée « Mon avis » de la barre latérale desktop, de la forme des autres (`entryClassName`), à côté de
 * « Soutenir » ; allumée sur la page. Le nom lu (« Donner mon avis ») contient le libellé court. Umami : `beta_survey_open_rail`.
 */
export function SurveyRailEntry({
  entryClassName,
  force = false,
  onOpen,
}: {
  entryClassName: (active: boolean) => string;
  force?: boolean;
  /** La barre (17/11) : la vue d'avant part et le panneau se déplie, comme les autres entrées. */
  onOpen?: () => void;
}) {
  const t = useTranslations('v3Survey');
  const tNav = useTranslations('v3App.nav');
  const pathname = usePathname();
  if (!force && !isBetaSurveyEnabled()) return null;
  const active = isSurveyPath(pathname);
  return (
    <Link
      href={V3_APP_SURVEY_PATH}
      onClick={() => {
        trackUmami(BETA_SURVEY_EVENTS.openRail);
        onOpen?.();
      }}
      aria-current={active ? 'page' : undefined}
      aria-label={t('settingsRow')}
      className={entryClassName(active)}
    >
      <ChatCircleText aria-hidden="true" focusable="false" size={28} className="shrink-0" />
      {tNav('survey')}
    </Link>
  );
}

/** Le bandeau, dessiné à part pour la vitrine. */
export function SurveyBannerContent({ onOpen, onClose }: { onOpen: () => void; onClose: () => void }) {
  const t = useTranslations('v3Survey');
  return (
    <div className={clsx(TOAST_BOX_SHAPE, 'w-full bg-page shadow-sheet transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none', 'border-brand')}>
      <Link
        href={V3_APP_SURVEY_PATH}
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 text-left hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
      >
        <ChatCircleText aria-hidden="true" focusable="false" size={28} className="shrink-0 text-interactive" />
        <span className="min-w-0 flex-1 font-body text-body leading-[normal] font-semibold">{t('banner')}</span>
        <ArrowRight aria-hidden="true" focusable="false" size={18} className="shrink-0" />
      </Link>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('bannerClose')}
        className="-m-2 flex size-10 shrink-0 items-center justify-center rounded-pill text-on-bg-muted hover:text-on-bg focus-visible:outline-2 focus-visible:outline-interactive"
      >
        <X aria-hidden="true" focusable="false" size={20} />
      </button>
    </div>
  );
}

/** Ce qui occupe l'écran : l'overlay de position. Les autres bandeaux du haut ne le retiennent pas : ils s'empilent (11/12). */
const TOP_TAKEN = '[data-v3-blocking-overlay]';
const CHECK_MS = 1000;

/**
 * Le bandeau « Vous testez la beta : donnez-nous votre avis → » (13/11), posé par le layout de
 * `/app` : dès la 1ʳᵉ visite (un onglet ouvert sur `/app`), à chaque visite ; sa croix le cache
 * jusqu'à la visite suivante, la première partie (Contexte) envoyée le retire pour de bon (Fanny, 20/11),
 * retenu sur l'appareil. Il attend l'overlay de position,
 * se range sous le bandeau de la récupération s'il est là (la colonne des bandeaux du haut, layout de `/app`)
 * et ne s'affiche pas sur la page de l'avis. Umami : `beta_survey_banner_view` (une fois), `beta_survey_open_banner`, `beta_survey_banner_close`.
 */
export function SurveyBanner() {
  const pathname = usePathname();
  const [state, setState] = useState<SurveyDeviceState | null>(null);
  const [free, setFree] = useState(false);

  useEffect(() => {
    if (!isBetaSurveyEnabled()) return;
    setState(countSurveyVisit());
  }, []);

  const wanted = state !== null && surveyBannerVisible(state) && !isSurveyPath(pathname);

  useEffect(() => {
    setFree(false);
    if (!wanted) return;
    const isFree = () => !document.querySelector(TOP_TAKEN);
    if (isFree()) {
      setFree(true);
      return;
    }
    const interval = window.setInterval(() => {
      if (!isFree()) return;
      setFree(true);
      window.clearInterval(interval);
    }, CHECK_MS);
    return () => window.clearInterval(interval);
  }, [wanted]);

  const shown = wanted && free;
  useEffect(() => {
    if (!shown || !state || state.bannerSeen) return;
    setState(writeSurveyState({ bannerSeen: true }));
    trackUmami(BETA_SURVEY_EVENTS.bannerView);
  }, [shown, state]);

  if (!shown || !state) return null;
  return (
    // `data-v3-top-banner` (11/12) : marqué comme les autres bandeaux du haut, pour que la bulle d'une astuce se
    // pose sous lui au lieu de le couvrir.
    <div data-v3-top-banner="" className="pointer-events-auto w-full max-w-[380px]">
      <SurveyBannerContent
        onOpen={() => trackUmami(BETA_SURVEY_EVENTS.openBanner)}
        onClose={() => {
          trackUmami(BETA_SURVEY_EVENTS.bannerClose);
          setState(writeSurveyState({ closedVisit: state.visits }));
        }}
      />
    </div>
  );
}

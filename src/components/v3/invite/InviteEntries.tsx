'use client';

import { ArrowRight, UserPlus, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { TOAST_BOX_SHAPE } from '@/components/v3/feed/FeedToast';
import { SettingsRow } from '@/components/v3/settings/SettingsRow';
import { useDesktopLayout } from '@/hooks/useIsDesktop';
import { usePathname } from '@/i18n/navigation';
import { tabForPath } from '@/lib/v3/appTabs';
import { countSurveyVisit, isBetaSurveyEnabled, surveyBannerVisible } from '@/lib/v3/betaSurvey';
import {
  inviteBannerVisible,
  inviteTabsOf,
  parseInviteState,
  withInviteTabsSeen,
  type InviteDeviceState,
} from '@/lib/v3/invite';
import { trackUmami } from '@/lib/v3/umami';
import { useInvite } from './InviteProvider';

/**
 * Les entrées « Inviter mon réseau » (10/12/2026 ; `docs/etat/ETAT_invitation.md`) : le bandeau du haut
 * de l'app (une seule fois), la ligne des Réglages (section « À propos », au-dessus de « Soutenir
 * GPS.social »), l'entrée « Inviter » de la barre desktop (au-dessus de « Soutenir »). La carte « Vous
 * êtes ici » a la sienne (`MeCardSheet`, « Partager ma position »). Toutes ouvrent `openInvite`.
 */

const STORAGE_KEY = 'op.v3.invite';
const VISIT_KEY = 'op.v3.invite.visit';

function readInviteState(): InviteDeviceState {
  try {
    return parseInviteState(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return parseInviteState(null);
  }
}

function writeInviteState(next: InviteDeviceState): InviteDeviceState {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Stockage refusé : le bandeau pourra revenir, tant pis.
  }
  return next;
}

/** Une visite = un onglet ouvert sur `/app`, comptée une fois par onglet (comme l'avis beta). */
function countInviteVisit(): InviteDeviceState {
  const state = readInviteState();
  try {
    if (window.sessionStorage.getItem(VISIT_KEY)) return state;
    window.sessionStorage.setItem(VISIT_KEY, '1');
  } catch {
    return state;
  }
  return writeInviteState({ ...state, visits: state.visits + 1 });
}

/** Le bandeau, dessiné à part pour la vitrine : la forme de celui de l'avis beta, bordure gauche rose. */
export function InviteBannerContent({ onOpen, onClose }: { onOpen: () => void; onClose: () => void }) {
  const t = useTranslations('v3Invite.banner');
  return (
    <div className={clsx(TOAST_BOX_SHAPE, 'w-full border-brand bg-page shadow-sheet transition-opacity duration-150 starting:opacity-0 motion-reduce:transition-none')}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 text-left hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
      >
        <UserPlus aria-hidden="true" focusable="false" size={28} className="shrink-0 text-interactive" />
        <span className="min-w-0 flex-1 font-body text-body leading-[normal] font-semibold">{t('text')}</span>
        <ArrowRight aria-hidden="true" focusable="false" size={18} className="shrink-0" />
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label={t('close')}
        className="-m-2 flex size-10 shrink-0 items-center justify-center rounded-pill text-on-bg-muted hover:text-on-bg focus-visible:outline-2 focus-visible:outline-interactive"
      >
        <X aria-hidden="true" focusable="false" size={20} />
      </button>
    </div>
  );
}

/** Ce qui occupe déjà le haut de l'écran : une couche bloquante, ou un autre bandeau. */
const TOP_TAKEN = '[data-v3-blocking-overlay], [data-v3-top-banner]';
const CHECK_MS = 1000;

/**
 * « Vos contacts ne sont pas tous ici. Invitez-les » (G, `312:43`), posé par le layout de `/app` : une
 * fois Communauté, Feeds et Relations vus (sur desktop, l'accueil vaut Communauté et Feeds), il paraît
 * à la visite suivante, une seule fois — toucher ouvre la sheet, la croix le retire pour de bon. Il
 * attend que le haut de l'écran soit libre et ne paraît jamais à une visite où celui de l'avis beta est
 * dû (il attend une autre visite). Retenu sur l'appareil (`localStorage`), rien en base. Il se marque
 * `data-v3-top-banner` : celui de l'avis beta l'attend. Umami : `invite_banner_click`,
 * `invite_banner_dismiss`.
 */
export function InviteBanner() {
  const pathname = usePathname();
  const desktop = useDesktopLayout();
  const invite = useInvite();
  const [state, setState] = useState<InviteDeviceState | null>(null);
  const [surveyDue, setSurveyDue] = useState(true);
  const [free, setFree] = useState(false);

  useEffect(() => {
    setSurveyDue(isBetaSurveyEnabled() && surveyBannerVisible(countSurveyVisit()));
    setState(countInviteVisit());
  }, []);

  // Les onglets vus, retenus dès qu'on y passe (la mise en page connue, pour l'accueil desktop).
  useEffect(() => {
    if (!state || desktop === null) return;
    const next = withInviteTabsSeen(state, inviteTabsOf(tabForPath(pathname), desktop));
    if (next !== state) setState(writeInviteState(next));
  }, [desktop, pathname, state]);

  const wanted = state !== null && invite !== null && inviteBannerVisible(state, { surveyDue });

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
  // Montré : retenu tout de suite (une seule visite).
  useEffect(() => {
    if (!shown || !state || state.shownVisit !== undefined) return;
    setState(writeInviteState({ ...state, shownVisit: state.visits }));
  }, [shown, state]);

  if (!shown || !state || !invite) return null;
  const finish = () => setState(writeInviteState({ ...readInviteState(), done: true }));
  return (
    <div data-v3-top-banner="" className="pointer-events-none absolute inset-x-0 top-0 z-40 flex justify-center px-4 pt-[max(0.75rem,env(safe-area-inset-top))] desktop:left-[88px]">
      <div className="pointer-events-auto w-full max-w-[380px]">
        <InviteBannerContent
          onOpen={() => {
            trackUmami('invite_banner_click');
            finish();
            invite.openInvite({ from: 'banner' });
          }}
          onClose={() => {
            trackUmami('invite_banner_dismiss');
            finish();
          }}
        />
      </div>
    </div>
  );
}

/** La ligne « Inviter mon réseau » des Réglages (section « À propos », mobile et desktop). Umami : `invite_settings_click`. */
export function InviteSettingsRow({ onOpen }: { onOpen?: () => void } = {}) {
  const t = useTranslations('v3Invite');
  const invite = useInvite();
  return (
    <SettingsRow
      kind="button"
      chevron
      icon={<UserPlus size={24} />}
      label={t('settingsRow')}
      onClick={() => {
        trackUmami('invite_settings_click');
        if (onOpen) onOpen();
        else invite?.openInvite({ from: 'settings' });
      }}
    />
  );
}

/** L'entrée « Inviter » de la barre desktop, au-dessus de « Soutenir » (la forme des autres, jamais allumée). Umami : `rail_invite_click`. */
export function InviteRailEntry({ entryClassName, onOpen }: { entryClassName: (active: boolean) => string; onOpen?: () => void }) {
  const t = useTranslations('v3Invite');
  const invite = useInvite();
  return (
    <button
      type="button"
      onClick={() => {
        trackUmami('rail_invite_click');
        if (onOpen) onOpen();
        else invite?.openInvite({ from: 'rail' });
      }}
      aria-label={t('railLabel')}
      className={entryClassName(false)}
    >
      <UserPlus aria-hidden="true" focusable="false" size={28} className="shrink-0" />
      {t('rail')}
    </button>
  );
}

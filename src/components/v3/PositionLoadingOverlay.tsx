'use client';

import { ArrowsClockwise, Check } from '@phosphor-icons/react';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type CSSProperties } from 'react';
import { fluid } from '@/app/[locale]/(onboarding-v3)/OnboardingShell';
import { BottomSheetPanel } from '@/components/v3/BottomSheet';
import { GalaxyBackground } from '@/components/v3/GalaxyBackground';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { useDesktopLayout } from '@/hooks/useIsDesktop';
import { useMapLocalize } from '@/hooks/useMapActions';
import { useMapReady } from '@/hooks/useMapReady';
import { useOnboardingResults } from '@/hooks/useOnboardingResults';
import { ONBOARDING_NETWORKS, type OnboardingNetworkId } from '@/lib/onboarding/networks';
import {
  POSITION_OVERLAY_MAX_MS,
  calculatingProgress,
  positionOverlayStep,
  totalContacts,
  totalMatched,
  type ChecklistState,
} from '@/lib/v3/positionOverlay';
import { V3_FROM_ONBOARDING_PARAM, V3_FROM_ONBOARDING_VALUE } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Overlay d'arrivée sur la carte (/app) depuis l'onboarding — UN écran, deux temps (décidé le
 * 22/09), d'après la maquette (Figma kJkLML7HU3it5iJ2aT2yQP) :
 *
 * 1. Calcul — « Calcul de votre position en cours… » : LoadingPosition 1:2427 +
 *    LoadingPositionInfoProgressBar 1:2448 ; écrans dark 1:5500, light 1:10188. Fond galaxie (la
 *    maquette le pose sur le fond de la carte). Au moins 5 s ; barre et étapes avancent au temps.
 * 2. Trouvé — barre pleine, étapes cochées, « Objectif rempli ! ✓ » en haut, et la sheet de 1:7618
 *    (« Parfait ! nous avons localisé votre position », « Découvrir ma position ») monte en bas.
 *    Le radar « Vous » de 1:7618 n'est pas repris. Reste jusqu'au clic, qui découvre la carte.
 *
 * La scène est posée en haut dès le départ, la place de la sheet laissée libre : à l'arrivée de la
 * sheet, rien ne bouge. Petits écrans : la page défile.
 *
 * Règles (durées, passage de l'un à l'autre) : src/lib/v3/positionOverlay.ts.
 * - Monté par la page seulement si l'URL porte ?from=onboarding (posé par finishOnboarding), puis
 *   le paramètre est retiré de l'URL : un rechargement ou une visite directe n'affiche rien.
 * - « Connexions trouvées » = total `matched`, « relations directes » = total `contacts` de
 *   GET /api/onboarding/results ; masqués si la route n'a pas répondu ou a échoué.
 * - Badges autour de l'avatar : les réseaux liés dans la session.
 * - Animations CSS (pulse, rotation, entrée de la sheet), coupées par prefers-reduced-motion.
 *   aria-busy pendant le calcul ; aucun piège à focus.
 */

export type PositionLoadingSceneProps = {
  accountName: string;
  accountImage?: string | null;
  /** Réseaux liés, dans l'ordre de networks.ts (linkedBadgeNetworks). */
  networks: readonly OnboardingNetworkId[];
  /** null → ligne « Connexions trouvées » masquée. */
  matched: number | null;
  /** Temps écoulé depuis l'arrivée : fait avancer la barre et les étapes. */
  elapsedMs: number;
  /** Calcul fini : barre pleine, étapes cochées, titre au passé. */
  done?: boolean;
};

/**
 * Emplacements des badges, en % du cadre LoadingPosition (311 × 341) — relevés sur 1:2427. Le
 * dernier chevauche l'avatar, comme dans la maquette : il ne sert qu'au 8e réseau.
 */
const BADGE_SLOTS: ReadonlyArray<{ top: number; left: number; size: number }> = [
  { top: 29.4, left: 72.1, size: 19.4 },
  { top: 47.8, left: 0, size: 20 },
  { top: 6.3, left: 13.1, size: 20.5 },
  { top: 69.8, left: 83.5, size: 16.5 },
  { top: 69.2, left: 34.2, size: 13.5 },
  { top: 0, left: 59.8, size: 16.3 },
  { top: 89.5, left: 63, size: 11.6 },
  { top: 25.3, left: 40.9, size: 25.3 },
];

function NetworkBadge({ id, slot, index }: { id: OnboardingNetworkId; slot: (typeof BADGE_SLOTS)[number]; index: number }) {
  const network = ONBOARDING_NETWORKS.find((candidate) => candidate.id === id);
  if (!network) return null;
  const { icon } = network;

  return (
    <span
      className="absolute flex aspect-square items-center justify-center rounded-pill bg-interactive-soft animate-pulse motion-reduce:animate-none"
      // Décalage : les badges ne pulsent pas ensemble.
      style={{ top: `${slot.top}%`, left: `${slot.left}%`, width: `${slot.size}%`, animationDelay: `${index * 250}ms` }}
    >
      {icon.kind === 'image' ? (
        // Les exports de networks.ts sont teintés : on n'en garde que la forme (masque), remplie
        // en --color-surface-raised, blanc dans les deux thèmes comme la maquette.
        <span className="size-1/2 bg-surface-raised" style={maskStyle(icon.src.src)} />
      ) : (
        <span className="font-display text-label leading-flat font-bold text-surface-raised">{icon.text}</span>
      )}
    </span>
  );
}

function maskStyle(src: string): CSSProperties {
  const mask = `url(${src}) center / contain no-repeat`;
  return { mask, WebkitMask: mask };
}

const CHECKLIST_CLASSES: Record<ChecklistState, string> = {
  done: 'text-on-bg-accent',
  active: 'text-on-bg',
  pending: 'text-on-bg-subtle',
};

function ChecklistItem({ state, children }: { state: ChecklistState; children: string }) {
  return (
    <li className={`flex items-center gap-2 ${CHECKLIST_CLASSES[state]}`}>
      <span aria-hidden="true" className="flex size-3.5 shrink-0 items-center justify-center">
        {state === 'done' ? <Check size={14} /> : null}
        {state === 'active' ? <ArrowsClockwise size={14} className="animate-spin motion-reduce:animate-none" /> : null}
        {state === 'pending' ? '◦' : null}
      </span>
      {children}
    </li>
  );
}

// Scène plus petite que la maquette (311px) pour laisser la place de la sheet sous elle.
const CLUSTER_WIDTH = fluid(160, 280);
const SCENE_GAP = fluid(16, 40);

/** La scène (avatar, badges, barre, étapes), sans minuterie ni lecture de route — rendue telle quelle sur /dev/components. */
export function PositionLoadingScene({
  accountName,
  accountImage = null,
  networks,
  matched,
  elapsedMs,
  done = false,
}: PositionLoadingSceneProps) {
  const t = useTranslations('v3App.positionOverlay');
  const titleId = useId();
  const initial = accountName.replace(/^@/, '').charAt(0).toUpperCase();
  const progress = calculatingProgress(elapsedMs, done);

  return (
    <div className="flex w-full flex-col items-center" style={{ gap: SCENE_GAP }}>
      <div aria-hidden="true" className="relative aspect-[311/341] max-w-full" style={{ width: CLUSTER_WIDTH }}>
        <div className="absolute left-[15.9%] top-[27.6%] aspect-square w-[38.8%] rounded-pill border-4 border-on-bg bg-surface-raised shadow-sheet">
          {accountImage ? (
            // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, comme AccountAvatar.
            <img src={accountImage} alt="" referrerPolicy="no-referrer" className="size-full rounded-pill object-cover" />
          ) : (
            <span className="flex size-full items-center justify-center rounded-pill bg-interactive-soft font-display text-headline leading-flat text-title">
              {initial}
            </span>
          )}
        </div>
        {networks.slice(0, BADGE_SLOTS.length).map((id, index) => (
          <NetworkBadge key={id} id={id} slot={BADGE_SLOTS[index]} index={index} />
        ))}
      </div>

      <div className="flex w-full max-w-[382px] flex-col items-center gap-5 px-12">
        <p id={titleId} className="text-center font-display text-body leading-flat text-on-bg">
          {done ? t('titleDone') : t('title')}
        </p>
        {/* Largeur animée par l'avancement au temps : la transition de 300 ms de ProgressBar lisse les pas. */}
        <ProgressBar aria-labelledby={titleId} value={progress.percent} />
        <ul className="flex w-full flex-col items-start gap-2 font-display text-label leading-flat">
          {matched !== null ? <ChecklistItem state="done">{t('matched', { count: matched })}</ChecklistItem> : null}
          <ChecklistItem state={progress.analysing}>{t('analysing')}</ChecklistItem>
          <ChecklistItem state={progress.mapping}>{t('mapping')}</ChecklistItem>
        </ul>
      </div>
    </div>
  );
}

// Marge intérieure de la sheet : celle d'OnboardingShell (32px sur la maquette, 20px sur un petit écran).
const SHEET_PADDING = fluid(20, 32);

/** La sheet de 1:7618, « Parfait ! nous avons localisé votre position » — rendue telle quelle sur /dev/components. */
export function PositionFoundSheet({
  relations,
  onDiscover,
  className,
}: {
  /** Total des contacts ; null → pas de phrase chiffrée. */
  relations: number | null;
  onDiscover: () => void;
  className?: string;
}) {
  const t = useTranslations('v3App.positionFound');

  return (
    <BottomSheetPanel
      label={t('sheetLabel')}
      className={className}
      style={{ padding: SHEET_PADDING, paddingBottom: `max(${SHEET_PADDING}, env(safe-area-inset-bottom))` }}
    >
      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-4">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-interactive text-on-brand">
              <Check size={21} weight="bold" />
            </span>
            <p className="font-body text-body leading-[normal] font-semibold text-strong">{t('title')}</p>
          </div>
          <p className="text-center font-body text-body leading-[normal] font-medium text-strong">
            {relations !== null
              ? t.rich('relations', { count: relations, strong: (chunks) => <strong className="font-bold">{chunks}</strong> })
              : null}
            {relations !== null ? ' ' : null}
            {t('moreNetworks')}
          </p>
        </div>
        <PrimaryButton fullWidth onClick={onDiscover}>
          {t('discover')}
          <ArrowRight aria-hidden="true" focusable="false" className="size-6 shrink-0" />
        </PrimaryButton>
      </div>
    </BottomSheetPanel>
  );
}

const TOP_OFFSET = fluid(8, 52);

/** Pas de la minuterie : assez fin pour que la barre avance sans à-coups. */
const TICK_MS = 100;

export function PositionLoadingOverlay(props: Omit<PositionLoadingSceneProps, 'matched' | 'elapsedMs'>) {
  const t = useTranslations('v3App');
  const mapReady = useMapReady();
  // « Découvrir ma position » recentre la carte sur ma position (C2) ; sans position, l'overlay se
  // ferme sur la vue d'ensemble (14/10). Desktop (11/12) : le panneau du feed se déplie d'abord (la carte
  // seule reste la règle des autres arrivées), puis la carte se recentre, une fois sa marge à droite
  // connue — « Vous » n'est pas laissé sous le panneau.
  const localize = useMapLocalize();
  const desktop = useDesktopLayout();
  const { setCollapsed } = useHomePanel();
  const { state } = useOnboardingResults();
  const [elapsedMs, setElapsedMs] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  const resultsSettled = state.status !== 'loading';
  const { step, timedOut } = positionOverlayStep({ mapReady, resultsSettled, elapsedMs });
  const matched = state.status === 'ready' ? totalMatched(state.sources) : null;
  const contacts = state.status === 'ready' ? totalContacts(state.sources) : null;
  const found = step === 'found';

  // Le paramètre ne sert qu'une fois : retiré de l'URL sans navigation (l'historique du routeur
  // Next est conservé), un rechargement ne rejoue pas l'overlay.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(V3_FROM_ONBOARDING_PARAM) !== V3_FROM_ONBOARDING_VALUE) return;
    url.searchParams.delete(V3_FROM_ONBOARDING_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  // Horloge de l'écran de calcul, arrêtée dès l'écran suivant.
  useEffect(() => {
    if (step !== 'calculating') return;
    const start = performance.now() - elapsedMs;
    const timer = window.setInterval(() => setElapsedMs(performance.now() - start), TICK_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancée au changement d'écran seulement, pas à chaque pas.
  }, [step]);

  // Umami (02/11) : l'overlay vu, une fois ; le passage forcé au bout de 15 s.
  useEffect(() => {
    trackUmami('onboarding_position_overlay_view');
  }, []);
  useEffect(() => {
    if (timedOut) {
      trackUmami('onboarding_position_timeout');
      console.warn(
        `[PositionLoadingOverlay] carte ou résultats pas prêts après ${POSITION_OVERLAY_MAX_MS} ms : passage à l'écran suivant`,
      );
    }
  }, [timedOut]);

  if (dismissed) return null;

  return (
    <div aria-busy={!found} data-v3-blocking-overlay="" className="scrollbar-fine fixed inset-0 z-50 isolate overflow-y-auto bg-page text-on-bg">
      <GalaxyBackground />
      {/* Annonce du 2e temps : une région vivante présente dès le départ, dont le texte change. */}
      <p role="status" className="sr-only">
        {found ? t('positionFound.title') : ''}
      </p>
      <div className="mx-auto flex min-h-lvh w-full max-w-[412px] flex-col">
        <div className="flex min-h-svh flex-col">
          {/* Place réservée même pendant le calcul : son apparition ne décale rien. */}
          <p
            aria-hidden={!found}
            className={`px-6 pb-3 pt-5 font-display text-label uppercase leading-[normal] text-brand ${found ? '' : 'invisible'}`}
            style={{ marginTop: TOP_OFFSET }}
          >
            {t('positionFound.goalReached')}
          </p>
          <div className="flex flex-1 flex-col items-center px-4 pb-8">
            <PositionLoadingScene {...props} matched={matched} elapsedMs={elapsedMs} done={found} />
          </div>
          {found ? (
            <PositionFoundSheet
              relations={contacts}
              onDiscover={() => {
                setDismissed(true);
                if (!desktop) {
                  localize();
                  return;
                }
                setCollapsed(false);
                window.requestAnimationFrame(() => window.requestAnimationFrame(() => localize()));
              }}
              className="motion-safe:animate-[fadeInUp_0.4s_ease-out]"
            />
          ) : null}
        </div>
        {/* Sous la colonne, jusqu'à 100lvh : la sheet se prolonge quand la barre d'adresse se replie. */}
        {found ? <div aria-hidden="true" className="flex-1 bg-surface" /> : null}
      </div>
    </div>
  );
}

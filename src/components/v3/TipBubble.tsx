'use client';

import { Lightbulb, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useDesktopLayout } from '@/hooks/useIsDesktop';
import { usePathname, useRouter } from '@/i18n/navigation';
import {
  pendingTips,
  TIP_ACCOUNT_KEYS,
  readTipsState,
  TIP_LIST_VIEW_EVENT,
  TIPS_CHANGE_EVENT,
  TIPS_STORAGE_KEY,
  tipById,
  tipEvent,
  tipScreenForPath,
  tipSelector,
  tipSeries,
  tipHandoff,
  tipVariantOf,
  TIP_VARIANT_ATTRIBUTE,
  withDiscoverTipsSeen,
  withTipSeen,
  withTipsOff,
  writeTipsState,
  type TipId,
  type TipScreen,
  type TipsState,
  type TipVariant,
} from '@/lib/v3/tips';
import { rememberMapViewMode } from '@/lib/v3/map/view';
import { trackUmami } from '@/lib/v3/umami';

/**
 * Le tutoriel, la bulle d'une astuce (10/12/2026) : une à la fois, posée à côté de l'élément qu'elle montre
 * (`data-v3-tip`, table `TIPS`), un pointeur vers lui et un anneau rose autour. Non bloquante : pas de
 * voile, l'écran reste utilisable, toucher ailleurs ne la ferme pas ; aucun piège à focus (le focus ne
 * bouge pas), le texte annoncé par une région `status`.
 *
 * - « Compris » ou ✕ : vue, elle ne revient plus ; « Suivant » : vue, la suivante du même écran
 *   (« 1 / 2 ») ; « Passer les astuces » : plus aucune astuce sur l'appareil (l'interrupteur « Tutoriel
 *   d'utilisation » des Réglages s'éteint).
 * - Light : le fond des toasts ; dark : la surface violet nuit des sheets, avec une bordure
 *   (`--color-tip`, `--color-tip-border`). Apparition en fondu, coupée par `prefers-reduced-motion`.
 */

/** Le pointeur : en haut ou en bas de la bulle (à `x` px de son bord gauche), ou à droite (à `y` px de son haut). */
type Pointer = { side: 'top' | 'bottom'; x: number } | { side: 'right'; y: number };

export type TipBubbleCardProps = {
  title: string;
  text: string;
  /** « 1 / 2 » : la place dans la suite des astuces de l'écran ; absent pour une astuce seule. */
  counter?: { index: number; total: number } | null;
  /** Une suivante dans la suite : « Suivant » au lieu de « Compris ». */
  hasNext?: boolean;
  onDone: () => void;
  onNext?: () => void;
  onSkip: () => void;
  /** ✕, s'il ne fait pas comme « Compris » (`/discover` : il ferme toute la suite). */
  onClose?: () => void;
  /** Le mot du bouton à la place de « Compris ». */
  doneLabel?: string;
  /** `/discover` : sous un filet, ce qu'un compte permet à cet endroit. */
  account?: { intro: string; lines: readonly string[] } | null;
  /** Sans « Passer les astuces » (la dernière de `/discover`). */
  noSkip?: boolean;
  /** Le pointeur vers l'élément (au-dessus ou au-dessous de la bulle, à `x` px de son bord gauche ; à sa droite). */
  pointer?: Pointer | null;
  titleId?: string;
  className?: string;
  style?: CSSProperties;
};

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-text-on-inverse)';

/** La bulle elle-même, sans placement : la vitrine la montre telle quelle. */
export const TipBubbleCard = forwardRef<HTMLDivElement, TipBubbleCardProps>(function TipBubbleCard(
  { title, text, counter, hasNext = false, onDone, onNext, onSkip, onClose, doneLabel, account, noSkip = false, pointer, titleId, className, style },
  ref,
) {
  const t = useTranslations('v3Tips');
  return (
    <section
      ref={ref}
      aria-labelledby={titleId}
      style={style}
      className={clsx(
        // Sa position vient de `className` : `fixed` dans l'app, `relative` dans la vitrine (le pointeur s'y accroche).
        'flex flex-col gap-2 rounded-card border border-(--color-tip-border) bg-(--color-tip) px-4 pt-3 pb-4 text-on-inverse shadow-dropdown',
        className ?? 'relative',
      )}
    >
      {pointer ? (
        <span
          aria-hidden="true"
          style={pointer.side === 'right' ? { top: pointer.y } : { left: pointer.x }}
          className={clsx(
            'absolute size-3 rotate-45 border-(--color-tip-border) bg-(--color-tip)',
            pointer.side === 'right'
              ? '-right-[7px] -translate-y-1/2 border-t border-r'
              : clsx('-translate-x-1/2', pointer.side === 'top' ? '-top-[7px] border-t border-l' : '-bottom-[7px] border-r border-b'),
          )}
        />
      ) : null}
      <header className="flex items-center gap-2">
        <Lightbulb aria-hidden="true" focusable="false" size={16} className="shrink-0" />
        <span className="min-w-0 flex-1 font-display text-micro leading-flat tracking-wide uppercase">{t('label')}</span>
        {counter ? (
          <span className="font-display text-micro leading-flat">
            <span aria-hidden="true">{t('counter', { index: counter.index, total: counter.total })}</span>
            <span className="sr-only">{t('counterLabel', { index: counter.index, total: counter.total })}</span>
          </span>
        ) : null}
        <button
          type="button"
          onClick={onClose ?? onDone}
          aria-label={t('close')}
          className={clsx('-my-2 -mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-pill text-on-inverse-subtle hover:text-on-inverse', FOCUS)}
        >
          <X aria-hidden="true" focusable="false" size={16} weight="bold" />
        </button>
      </header>
      <h2 id={titleId} className="font-body text-body leading-flat font-semibold text-on-inverse">
        {title}
      </h2>
      <p className="font-body text-caption leading-copy text-on-inverse-subtle">{text}</p>
      {account ? (
        <div className="mt-1 flex flex-col gap-1.5 border-t border-current/20 pt-3 font-body text-caption leading-copy text-on-inverse">
          <p className="font-medium">{account.intro}</p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {account.lines.map((line) => (
              <li key={line} className="flex gap-2">
                <span aria-hidden="true">–</span>
                <span className="min-w-0">{line}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className={clsx('mt-1 flex items-center gap-3', noSkip ? 'justify-end' : 'justify-between')}>
        {noSkip ? null : (
        <button type="button" onClick={onSkip} className={clsx('rounded-tile font-display text-micro leading-flat text-on-inverse-subtle underline underline-offset-2 hover:text-on-inverse', FOCUS)}>
          {t('skip')}
        </button>
        )}
        <button
          type="button"
          onClick={hasNext && onNext ? onNext : onDone}
          className={clsx('min-h-9 shrink-0 rounded-pill bg-brand px-4 py-1.5 font-display text-label leading-flat text-on-brand hover:opacity-90', FOCUS)}
        >
          {hasNext ? t('next') : (doneLabel ?? t('done'))}
        </button>
      </div>
    </section>
  );
});

// ── Le placement ─────────────────────────────────────────────────────────────────────────────────

/**
 * Ce qui occupe l'écran : la bulle attend. L'overlay de position, une sheet ou une modale ouverte (dont la
 * carte de profil sur mobile), la carte de profil dans le panneau desktop (`data-v3-tip-wait`).
 *
 * Un bandeau du haut (récupération, invitation, avis beta : `data-v3-top-banner`) n'occupe pas l'écran
 * (11/12) : il ne retient que l'astuce dont l'élément est sous lui, et la bulle se pose sous lui
 * (`bannerRects`). Les bandeaux eux-mêmes n'en savent rien : la bulle ne fait que les lire.
 */
export const TIP_BUSY_SELECTOR =
  '[data-v3-blocking-overlay], [role="dialog"]:not([data-state="closed"]), [role="alertdialog"], [data-v3-tip-wait]';

/** Les bandeaux du haut affichés : le cadre de chacun (ils s'empilent dans une colonne du layout de l'app). */
function bannerRects(): DOMRect[] {
  const rects: DOMRect[] = [];
  document.querySelectorAll('[data-v3-top-banner]').forEach((banner) => {
    const rect = banner.getBoundingClientRect();
    if (rect.width >= 1 && rect.height >= 1) rects.push(rect);
  });
  return rects;
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * L'élément montré, s'il est à l'écran : posé, d'une taille, au moins en partie dans la fenêtre, pas sous un
 * bandeau du haut. Le premier qui l'est, si l'écran en marque plusieurs.
 */
function visibleAnchor(id: TipId): HTMLElement | null {
  const banners = bannerRects();
  for (const element of document.querySelectorAll<HTMLElement>(tipSelector(id))) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;
    if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= window.innerHeight || rect.left >= window.innerWidth) continue;
    if (typeof element.checkVisibility === 'function' && !element.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    if (banners.some((banner) => overlaps(rect, banner))) continue;
    return element;
  }
  return null;
}

const GAP = 12;
const MARGIN = 16;
const RING_PAD = 4;
const POINTER_INSET = 20;
const MAX_WIDTH = 320;

type Placement = {
  ring: { left: number; top: number; width: number; height: number; radius: number };
  bubble: { left: number; top: number; width: number };
  pointer: Pointer;
};

/**
 * La bulle sous l'élément si elle y tient, sinon au-dessus ; centrée sur lui, gardée dans la fenêtre ; sur
 * desktop, jamais sous le panneau quand l'élément est hors de lui (la carte) : elle reste de son côté. `beside`
 * (`/discover`, 22/12) : l'élément est dans le panneau, la bulle à sa gauche, sur la carte, sans couvrir le feed. `keepClear` (`/discover`, mobile) : le haut
 * de « Calculer ma position → » ; la bulle remonte pour ne pas le couvrir, tant qu'elle laisse voir l'élément.
 */
function placeBubble(anchor: DOMRect, radius: number, bubbleHeight: number, panel: DOMRect | null, topLimit = 0, beside = false, keepClear: number | null = null): Placement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const minTop = Math.max(MARGIN, topLimit + GAP);
  const ring = { left: anchor.left - RING_PAD, top: anchor.top - RING_PAD, width: anchor.width + RING_PAD * 2, height: anchor.height + RING_PAD * 2, radius: radius + RING_PAD };
  if (beside && panel) {
    const right = panel.left - GAP;
    const width = Math.max(Math.min(MAX_WIDTH, right - MARGIN), 200);
    const centerY = anchor.top + anchor.height / 2;
    const top = Math.min(Math.max(centerY - 28, minTop), Math.max(vh - MARGIN - bubbleHeight, minTop));
    const pointerY = Math.min(Math.max(centerY - top, POINTER_INSET), Math.max(bubbleHeight - POINTER_INSET, POINTER_INSET));
    return { ring, bubble: { left: right - width, top, width }, pointer: { side: 'right', y: pointerY } };
  }
  let minLeft = MARGIN;
  let maxRight = vw - MARGIN;
  const centerX = anchor.left + anchor.width / 2;
  if (panel && (centerX < panel.left || centerX > panel.right)) {
    if (centerX < panel.left) maxRight = Math.min(maxRight, panel.left - GAP);
    else minLeft = Math.max(minLeft, panel.right + GAP);
  }
  const width = Math.max(Math.min(MAX_WIDTH, maxRight - minLeft), 200);
  const below = ring.top + ring.height + GAP;
  const above = ring.top - GAP - bubbleHeight;
  const fitsBelow = below + bubbleHeight <= vh - MARGIN;
  const side: 'top' | 'bottom' = fitsBelow || (above < minTop && vh - below >= ring.top - minTop) ? 'top' : 'bottom';
  const rawTop = side === 'top' ? below : above;
  const kept = Math.min(Math.max(rawTop, minTop), Math.max(vh - MARGIN - bubbleHeight, minTop));
  const lifted = keepClear === null ? kept : Math.min(kept, keepClear - GAP - bubbleHeight);
  const top = side === 'top' && lifted >= anchor.top + anchor.height / 2 ? lifted : kept;
  const left = Math.min(Math.max(centerX - width / 2, minLeft), Math.max(maxRight - width, minLeft));
  const pointerX = Math.min(Math.max(centerX - left, POINTER_INSET), width - POINTER_INSET);
  return { ring, bubble: { left, top, width }, pointer: { side, x: pointerX } };
}

function anchorRadius(element: HTMLElement, rect: DOMRect): number {
  const radius = Number.parseFloat(window.getComputedStyle(element).borderTopLeftRadius);
  if (!Number.isFinite(radius)) return 0;
  return Math.min(radius, Math.min(rect.width, rect.height) / 2);
}

// ── La bulle de l'app ────────────────────────────────────────────────────────────────────────────

/**
 * Le temps laissé à un écran pour se poser avant une astuce : court, la bulle s'ouvre avec l'écran (10/12) ; un overlay, un bandeau ou une sheet arrivés ensuite la cachent jusqu'à leur départ.
 */
const SETTLE_MS = 400;
const CHECK_MS = 800;
/** `/discover` : la carte se charge après la page ; sa bulle d'abord, les autres sans elle passé ce délai (carte en panne, vue Liste). */
const DISCOVER_MAP_WAIT_MS = 8000;

type Current = { id: TipId; series: TipId[] };

/**
 * Montée une fois par le layout de l'app (jamais pendant l'onboarding). Elle lit l'écran (`tipScreenForPath`),
 * cherche la première astuce non vue dont l'élément est à l'écran, attend que l'écran soit libre
 * (`TIP_BUSY_SELECTOR`), puis se pose à côté de l'élément et le suit (défilement, carte qui bouge,
 * redimensionnement) ; l'élément sorti de l'écran, elle se cache et l'attend. Umami : `tip_<id>_shown`
 * (une fois par visite), `tip_<id>_done`, `tip_<id>_skip`.
 *
 * `/discover` (22/12) monte la sienne : trois bulles, avec ce qu'un compte permet ; « Passer les astuces » et ✕ n'y
 * ferment que celles-là (`withDiscoverTipsSeen`).
 *
 * `screen` : l'écran imposé, pour une page d'essai hors de l'app (`/dev/…`) et pour `/discover` ; dans l'app, jamais.
 */
export function TipBubble({ screen: forcedScreen }: { screen?: TipScreen } = {}) {
  const t = useTranslations('v3Tips');
  const pathname = usePathname();
  const router = useRouter();
  const desktop = useDesktopLayout();
  const screen = forcedScreen ?? tipScreenForPath(pathname);
  const [state, setState] = useState<TipsState | null>(null);
  const [current, setCurrent] = useState<Current | null>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [theme, setTheme] = useState<string | null>(null);
  const probeRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef(new Set<TipId>());

  // La mémoire, lue après le montage ; tenue à jour par l'interrupteur des Réglages et les autres onglets.
  useEffect(() => {
    setState(readTipsState());
    const sync = () => setState(readTipsState());
    const onStorage = (event: StorageEvent) => {
      if (event.key === TIPS_STORAGE_KEY) sync();
    };
    window.addEventListener(TIPS_CHANGE_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(TIPS_CHANGE_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Un autre écran : la bulle part, l'écran a le temps de se poser.
  const [settled, setSettled] = useState(false);
  const settledAtRef = useRef(0);
  useEffect(() => {
    setCurrent(null);
    setSettled(false);
    const timer = window.setTimeout(() => {
      settledAtRef.current = performance.now();
      setSettled(true);
    }, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [pathname, screen]);

  // Le tutoriel éteint, ou l'astuce montrée vue ailleurs : la bulle part.
  useEffect(() => {
    if (!current || !state) return;
    if (state.off || state.seen.includes(current.id)) setCurrent(null);
  }, [state, current]);

  // Chercher une astuce à montrer : l'écran posé et libre, son élément à l'écran.
  const pending = state && desktop !== null ? pendingTips(state, screen, desktop) : [];
  const pendingKey = pending.map((tip) => tip.id).join(',');
  useEffect(() => {
    if (current || !settled || !state || pendingKey === '') return;
    const look = () => {
      if (document.hidden || document.querySelector(TIP_BUSY_SELECTOR)) return false;
      const tip = pendingTips(state, screen, desktop === true).find((candidate) => visibleAnchor(candidate.id));
      if (!tip) return false;
      if (screen === 'discover' && !pendingKey.startsWith(tip.id) && performance.now() - settledAtRef.current < DISCOVER_MAP_WAIT_MS) return false;
      // La suite (« 1 / 2 », « Suivant ») : les astuces de l'écran dont l'élément est déjà là ; une autre
      // (le « @ » avant le zoom) viendra seule quand son élément paraîtra.
      setCurrent({ id: tip.id, series: tipSeries(state, tip, desktop === true).filter((id) => id === tip.id || visibleAnchor(id) !== null) });
      return true;
    };
    if (look()) return;
    const interval = window.setInterval(() => {
      if (look()) window.clearInterval(interval);
    }, CHECK_MS);
    return () => window.clearInterval(interval);
  }, [current, settled, state, screen, pendingKey, desktop]);

  // La bulle suit son élément, image par image, tant qu'elle est là ; cachée si l'écran est occupé ou
  // l'élément hors de l'écran.
  const [variant, setVariant] = useState<TipVariant | null>(null);
  useLayoutEffect(() => {
    if (!current) {
      setPlacement(null);
      return;
    }
    setTheme(probeRef.current?.closest('[data-theme]')?.getAttribute('data-theme') ?? null);
    let frame = 0;
    let last = '';
    const tick = () => {
      frame = window.requestAnimationFrame(tick);
      const anchor = document.querySelector(TIP_BUSY_SELECTOR) ? null : visibleAnchor(current.id);
      if (!anchor) {
        if (last !== 'none') {
          last = 'none';
          setPlacement(null);
        }
        return;
      }
      // La variante du texte posée par l'écran sur l'élément (17/12) ; React ignore une valeur inchangée.
      setVariant(tipVariantOf(anchor.getAttribute(TIP_VARIANT_ATTRIBUTE)));
      const rect = anchor.getBoundingClientRect();
      const panelElement = document.querySelector(screen === 'discover' ? '[data-v3-tip-panel]' : '[data-v3-panel]');
      const panel = panelElement && desktop ? panelElement.getBoundingClientRect() : null;
      const height = bubbleRef.current?.getBoundingClientRect().height ?? 180;
      // Sous les bandeaux du haut qui sont au-dessus de l'élément (la bulle ne les couvre jamais).
      const centerX = rect.left + rect.width / 2;
      const topLimit = bannerRects()
        .filter((banner) => banner.left < centerX + MAX_WIDTH / 2 && banner.right > centerX - MAX_WIDTH / 2)
        .reduce((bottom, banner) => Math.max(bottom, banner.bottom), 0);
      const join = screen === 'discover' && !desktop && current.id !== 'discover_join' ? visibleAnchor('discover_join') : null;
      const next = placeBubble(rect, anchorRadius(anchor, rect), height, panel && panel.width > 0 ? panel : null, topLimit, screen === 'discover' && panelElement?.contains(anchor), join?.getBoundingClientRect().top ?? null);
      const key = [next.ring.left, next.ring.top, next.ring.width, next.ring.height, next.bubble.left, next.bubble.top, next.bubble.width, height].map(Math.round).join('|');
      if (key === last) return;
      last = key;
      setPlacement(next);
    };
    tick();
    return () => window.cancelAnimationFrame(frame);
  }, [current, desktop, screen]);

  // « La carte ou la liste » (11/12) : la carte passe en vue Liste pour que la bulle la montre.
  const currentId = current?.id ?? null;
  useEffect(() => {
    if (currentId && tipById(currentId).opensList) window.dispatchEvent(new CustomEvent(TIP_LIST_VIEW_EVENT));
  }, [currentId]);

  // Affichée : comptée une fois par visite.
  const shown = current !== null && placement !== null;
  useEffect(() => {
    if (!shown || !current || shownRef.current.has(current.id)) return;
    shownRef.current.add(current.id);
    trackUmami(tipEvent(current.id, 'shown'));
  }, [shown, current]);

  const markSeen = useCallback((id: TipId) => {
    const next = writeTipsState(withTipSeen(readTipsState(), id));
    setState(next);
    return next;
  }, []);

  const done = useCallback(() => {
    if (!current) return;
    trackUmami(tipEvent(current.id, 'done'));
    markSeen(current.id);
    setCurrent(null);
  }, [current, markSeen]);

  const next = useCallback(() => {
    if (!current) return;
    trackUmami(tipEvent(current.id, 'done'));
    const nextState = markSeen(current.id);
    const following = current.series[current.series.indexOf(current.id) + 1];
    // La suivante seulement si son élément est à l'écran maintenant ; sinon la bulle se ferme et la suivante
    // attend son élément, sans retenir les autres astuces de l'écran (vu sur la beta, 10/12 : sur l'accueil
    // desktop, le « @ », absent avant le zoom, restait l'astuce en cours et celles du feed ne venaient pas).
    // 11/12 : la dernière astuce de l'écran mène à l'écran suivant (carte → Feed → Relations → carte → Recherche),
    // où une astuce attend (`tipHandoff`).
    const handoff = following ? null : tipHandoff(nextState, current.id, desktop !== false);
    if (handoff) {
      trackUmami(handoff.event);
      setCurrent(null);
      // Rien sur l'écran qu'on quitte pendant que le suivant se charge : sinon une astuce encore à voir ici
      // (« À suivre », son onglet paru entre-temps) s'affichait un instant (vu sur desktop, 11/12). Le
      // changement d'adresse relance la recherche.
      setSettled(false);
      // Retour à la carte en vue Liste (après la Recherche) : la carte du layout desktop l'entend tout de suite ;
      // sur mobile, la page remontée reprend la vue gardée.
      if (handoff.opensList) {
        rememberMapViewMode('list');
        window.dispatchEvent(new CustomEvent(TIP_LIST_VIEW_EVENT));
      }
      router.push(handoff.path);
      return;
    }
    const ready = following && !nextState.seen.includes(following) && !nextState.off && visibleAnchor(following);
    setCurrent(ready ? { id: following, series: current.series } : null);
  }, [current, markSeen, desktop, router]);

  const skip = useCallback(() => {
    if (!current) return;
    trackUmami(tipEvent(current.id, 'skip'));
    const stored = readTipsState();
    setState(writeTipsState(screen === 'discover' ? withDiscoverTipsSeen(stored) : withTipsOff(stored)));
    setCurrent(null);
  }, [current, screen]);

  const tip = current ? tipById(current.id) : null;
  const title = tip ? t(`tips.${tip.id}.title`) : '';
  // `auto` (17/12) : `textAuto`, s'il existe pour cette astuce ; sinon le texte habituel.
  const variantKey = tip && variant === 'auto' ? `tips.${tip.id}.textAuto` : null;
  const text = tip ? t(variantKey && t.has(variantKey) ? variantKey : desktop && tip.pointer ? `tips.${tip.id}.textDesktop` : `tips.${tip.id}.text`) : '';
  const index = current ? current.series.indexOf(current.id) : -1;
  const counter = current && current.series.length > 1 ? { index: index + 1, total: current.series.length } : null;
  // La dernière de l'écran dit « Suivant » quand elle mène à l'onglet suivant (elle-même comptée comme vue).
  const handsOff =
    current !== null && state !== null && index === current.series.length - 1 && tipHandoff(withTipSeen(state, current.id), current.id, desktop !== false) !== null;
  const hasNext = current !== null && (index < current.series.length - 1 || handsOff);
  const account = tip?.account ? { intro: t(`tips.${tip.id}.accountIntro`), lines: TIP_ACCOUNT_KEYS.map((key) => t(`tips.${tip.id}.${key}`)) } : null;
  const onDiscover = tip?.group === 'discover';
  const last = tip?.id === 'discover_join';
  const spoken = account ? `${text} ${account.intro} ${account.lines.join(', ')}.` : text;
  const titleId = 'v3-tip-title';

  return (
    <>
      <span ref={probeRef} hidden />
      {/* Le texte de l'astuce, annoncé au lecteur d'écran quand la bulle paraît (le focus ne bouge pas). */}
      <div role="status" className="sr-only">
        {shown ? `${t('label')} : ${title}. ${spoken}` : ''}
      </div>
      {current && typeof document !== 'undefined'
        ? createPortal(
            <div data-theme={theme ?? undefined} className="contents">
              {placement ? (
                <div
                  aria-hidden="true"
                  style={{ left: placement.ring.left, top: placement.ring.top, width: placement.ring.width, height: placement.ring.height, borderRadius: placement.ring.radius }}
                  className="pointer-events-none fixed z-[45] border-2 border-brand shadow-[0_0_0_4px_var(--color-reading-glow)]"
                />
              ) : null}
              <TipBubbleCard
                ref={bubbleRef}
                title={title}
                text={text}
                counter={counter}
                hasNext={hasNext}
                onDone={done}
                onNext={next}
                onSkip={skip}
                onClose={onDiscover && !last ? skip : undefined}
                doneLabel={last ? t('exploreFirst') : undefined}
                account={account}
                noSkip={last}
                pointer={placement?.pointer ?? null}
                titleId={titleId}
                style={placement ? { left: placement.bubble.left, top: placement.bubble.top, width: placement.bubble.width } : { left: 0, top: 0, width: MAX_WIDTH }}
                className={clsx(
                  'fixed z-[46] transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none',
                  // Pas encore placée (la première mesure) ou son élément hors de l'écran : cachée, toujours mesurable.
                  !placement && 'invisible opacity-0',
                )}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

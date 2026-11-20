'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useId, useRef, type KeyboardEvent, type PointerEvent } from 'react';

/** Le demi-pouce (px) : la piste dessinée commence et finit au centre du pouce, comme celle de l'`input`. */
const THUMB_HALF = 12;

/** La position d'une valeur sur la piste, de 0 à 1. */
const fraction = (value: number, min: number, max: number) => (max === min ? 0 : (value - min) / (max - min));

/** Le centre d'une valeur, dans la largeur du curseur (le pouce ne dépasse pas des bords). */
const centerAt = (frac: number) => `calc(${THUMB_HALF}px + (100% - ${2 * THUMB_HALF}px) * ${frac})`;

/** Un mouvement du doigt plus long que ça, à l'horizontale : on fait glisser le curseur. */
const DRAG_PX = 6;

/**
 * Un curseur gradué de l'avis des beta testeurs (20/11 ; état : `docs/etat/ETAT_avis_beta.md`). Aucun dans
 * l'app ni dans la maquette : dessiné ici, avec les couleurs d'aujourd'hui (piste du toggle désactivé,
 * remplissage et pouce `--color-interactive`), graduations et chiffres visibles, les deux libellés aux bouts.
 *
 * **Sans valeur au départ** (choix de la session, 20/11) : pas de pouce, piste vide, « Pas de réponse »,
 * lu « Non répondu ». Non touché, rien ne part.
 *
 * - Clavier et lecteurs d'écran : un vrai `input type="range"` (invisible, par-dessus), `aria-valuetext`
 *   avec le libellé du bout. Sans valeur, une flèche pose le milieu, Début / Fin les bouts.
 * - Souris et doigt : gérés ici (Safari iOS ne déplace pas le pouce d'un `range` au toucher de la piste).
 *   Au doigt, `touch-action: pan-y` : un glissement vertical fait défiler la page sans rien toucher ; un
 *   appui ou un glissement horizontal pose la valeur. Les chiffres se touchent aussi.
 * - « Effacer » revient à « pas de réponse ».
 */
export function SurveyScale({
  label,
  minLabel,
  maxLabel,
  min,
  max,
  value,
  disabled,
  standalone = false,
  onChange,
}: {
  label: string;
  minLabel: string;
  maxLabel: string;
  min: number;
  max: number;
  value: number | undefined;
  disabled?: boolean;
  /** Un curseur seul (la confiance, la recommandation) : son libellé est une question, dans la police des questions. */
  standalone?: boolean;
  onChange: (value: number | undefined) => void;
}) {
  const t = useTranslations('v3Survey');
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const touch = useRef<{ id: number; x: number; y: number; dragging: boolean } | null>(null);
  const steps = Array.from({ length: max - min + 1 }, (_, index) => min + index);
  const middle = Math.round((min + max) / 2);
  const empty = value === undefined;

  const valueText = (current: number | undefined) => {
    if (current === undefined) return t('scaleUnanswered');
    const end = current === min ? minLabel : current === max ? maxLabel : null;
    return end ? t('scaleValueEnd', { value: current, max, label: end }) : t('scaleValue', { value: current, max });
  };

  /** La valeur sous le pointeur (mesure au moment du geste, pas de mise en page). */
  const valueAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 2 * THUMB_HALF) return min;
    const frac = Math.min(1, Math.max(0, (clientX - rect.left - THUMB_HALF) / (rect.width - 2 * THUMB_HALF)));
    return Math.round(min + frac * (max - min));
  };

  const set = (next: number) => {
    if (next !== value) onChange(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled || event.button !== 0) return;
    inputRef.current?.focus({ preventScroll: true });
    if (event.pointerType === 'touch') {
      // Au doigt, on attend de savoir si c'est un appui, un glissement horizontal, ou un défilement.
      touch.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    set(valueAt(event.clientX));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const current = touch.current;
    if (current && current.id === event.pointerId) {
      if (!current.dragging && Math.abs(event.clientX - current.x) > DRAG_PX && Math.abs(event.clientX - current.x) > Math.abs(event.clientY - current.y)) {
        current.dragging = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (current.dragging) set(valueAt(event.clientX));
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) set(valueAt(event.clientX));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const current = touch.current;
    if (current && current.id === event.pointerId) {
      touch.current = null;
      if (!disabled) set(valueAt(event.clientX));
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!empty || disabled) return;
    const keys: Record<string, number> = {
      ArrowLeft: middle,
      ArrowRight: middle,
      ArrowUp: middle,
      ArrowDown: middle,
      PageUp: middle,
      PageDown: middle,
      Home: min,
      End: max,
    };
    if (!(event.key in keys)) return;
    event.preventDefault();
    onChange(keys[event.key]);
  };

  const frac = empty ? 0 : fraction(value, min, max);

  return (
    <div className={clsx('flex flex-col gap-1.5', disabled && 'opacity-50')}>
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className={clsx('min-w-0 text-label text-on-bg', standalone ? 'font-display leading-flat' : 'font-body leading-copy')}
        >
          {label}
        </label>
        <span aria-hidden="true" className={clsx('shrink-0 font-display text-label leading-flat tabular-nums', empty ? 'text-on-bg-muted' : 'font-semibold text-on-bg')}>
          {empty ? t('scaleEmpty') : `${value}/${max}`}
        </span>
      </div>
      <div
        className={clsx('relative touch-pan-y select-none', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          touch.current = null;
        }}
      >
        <div ref={trackRef} className="relative h-11">
          <input
            ref={inputRef}
            id={id}
            type="range"
            min={min}
            max={max}
            step={1}
            value={value ?? middle}
            disabled={disabled}
            aria-valuetext={valueText(value)}
            onKeyDown={onKeyDown}
            onChange={(event) => onChange(Number(event.target.value))}
            // Invisible et sans pointeur : le clavier et les lecteurs d'écran passent par lui, la souris et le doigt par le cadre.
            className="peer pointer-events-none absolute inset-0 m-0 size-full appearance-none opacity-0"
          />
          {/* La piste : vide, la couleur du toggle désactivé ; remplie jusqu'au pouce. */}
          <div
            aria-hidden="true"
            className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-pill bg-switch-off peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-interactive"
            style={{ left: THUMB_HALF, right: THUMB_HALF }}
          >
            {!empty ? <div className="absolute inset-y-0 left-0 rounded-pill bg-interactive" style={{ width: `${frac * 100}%` }} /> : null}
          </div>
          {/* Les graduations. */}
          {steps.map((step) => (
            <span
              key={step}
              aria-hidden="true"
              className={clsx(
                'absolute top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full',
                !empty && step <= value ? 'bg-surface' : 'bg-interactive/70',
              )}
              style={{ left: centerAt(fraction(step, min, max)) }}
            />
          ))}
          {!empty ? (
            <span
              aria-hidden="true"
              className="absolute top-1/2 size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface bg-interactive shadow-sheet transition-[left] duration-100 motion-reduce:transition-none"
              style={{ left: centerAt(frac) }}
            />
          ) : null}
        </div>
        {/* Les chiffres, sous leur graduation. */}
        <div aria-hidden="true" className="relative h-5">
          {steps.map((step) => (
            <span
              key={step}
              className={clsx(
                'absolute top-0 -translate-x-1/2 font-display text-caption leading-flat tabular-nums',
                step === value ? 'font-semibold text-on-bg' : 'text-on-bg-muted',
              )}
              style={{ left: centerAt(fraction(step, min, max)) }}
            >
              {step}
            </span>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="flex items-start justify-between gap-4 font-body text-caption leading-copy text-on-bg-muted">
        <span className="min-w-0">{minLabel}</span>
        <span className="min-w-0 text-right">{maxLabel}</span>
      </div>
      {!empty && !disabled ? (
        <button
          type="button"
          onClick={() => {
            onChange(undefined);
            inputRef.current?.focus({ preventScroll: true });
          }}
          aria-label={t('scaleClearLabel', { label })}
          className="self-start rounded-pill font-body text-caption leading-copy text-interactive underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive [[data-theme=dark]_&]:text-on-bg"
        >
          {t('scaleClear')}
        </button>
      ) : null}
    </div>
  );
}

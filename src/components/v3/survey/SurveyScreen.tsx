'use client';

import { Check, CheckCircle, X } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { SettingsErrorModal, type SettingsFailure } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { SurveyScale } from '@/components/v3/survey/SurveyScale';
import { Field } from '@/components/v3/ui/Field';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { TextAreaField } from '@/components/v3/ui/TextAreaField';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useRouter } from '@/i18n/navigation';
import {
  BETA_SURVEY_EVENTS,
  SURVEY_EMAIL_MAX,
  SURVEY_OTHER_OPTION,
  SURVEY_STEPS,
  SURVEY_TEXT_MAX,
  UMAMI_RELAY_SEND_URL,
  missingRequired,
  otherTextKey,
  questionVisible,
  rememberSentStep,
  sendSurveyStep,
  stepQuestions,
  surveyEmailInvalid,
  surveyStepData,
  type SurveyAnswers,
  type SurveyQuestion,
  type SurveySendResult,
  type SurveyStep,
} from '@/lib/v3/betaSurvey';
import { V3_APP_COMMUNITY_PATH, V3_APP_SETTINGS_PATH } from '@/lib/v3/routes';
import { rememberFailedRoute, trackUmami } from '@/lib/v3/umami';

/** Où l'on en est : une partie (son rang dans `SURVEY_STEPS`), ou l'écran « Merci » de la fin. */
export type SurveyPhase = { kind: 'step'; index: number } | { kind: 'thanks' };

/** Une pastille de choix (radio ou case), le dessin des motifs du signalement (`FeedReportSheet`) ; choisie, pleine (lisible sur la page sombre). */
function ChoicePill({
  type,
  name,
  checked,
  disabled,
  onChange,
  children,
}: {
  type: 'radio' | 'checkbox';
  name: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label
      className={clsx(
        'inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-pill border-control px-3.5 py-2 font-body text-label leading-flat',
        'transition-colors duration-150 motion-reduce:transition-none',
        // Choisie : fond plein (13/11 : en dark, le fond pâle du signalement laissait le texte foncé sur la page sombre).
        checked ? 'border-interactive bg-interactive font-semibold text-on-brand' : 'border-default bg-field font-medium text-default',
        'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-interactive',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      <input type={type} name={name} checked={checked} disabled={disabled} onChange={onChange} className="sr-only" />
      <span>{children}</span>
      {checked ? <Check size={14} weight="bold" aria-hidden focusable="false" className="shrink-0" /> : null}
    </label>
  );
}

function Question({ legend, hint, children }: { legend: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2.5 font-display text-label leading-flat text-on-bg">{legend}</legend>
      {hint ? <p className="-mt-1.5 font-body text-caption leading-copy text-on-bg-muted">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

/** Une question ouverte par une autre (20/11) : elle apparaît sous celle qui l'ouvre, en fondu, sans déplacer ce qui est au-dessus. */
function Revealed({ children }: { children: ReactNode }) {
  return <div className="transition-opacity duration-200 starting:opacity-0 motion-reduce:transition-none">{children}</div>;
}

type ScaleQuestion = Extract<SurveyQuestion, { kind: 'scale' }>;
type QuestionBlock = { kind: 'question'; question: SurveyQuestion } | { kind: 'group'; group: string; scales: ScaleQuestion[] };

/** Les questions d'une partie, regroupées : les curseurs qui partagent un `group` sous un même intitulé. */
function questionBlocks(questions: readonly SurveyQuestion[]): QuestionBlock[] {
  const blocks: QuestionBlock[] = [];
  for (const question of questions) {
    const last = blocks[blocks.length - 1];
    if (question.kind === 'scale' && question.group) {
      if (last?.kind === 'group' && last.group === question.group) last.scales.push(question);
      else blocks.push({ kind: 'group', group: question.group, scales: [question] });
    } else blocks.push({ kind: 'question', question });
  }
  return blocks;
}

/** Les questions d'une partie. `onAnswer(key, value)` : la réponse d'une question. */
function StepQuestions({
  step,
  answers,
  disabled,
  emailError,
  emailRef,
  justAnswered,
  onAnswer,
}: {
  step: SurveyStep;
  answers: SurveyAnswers;
  disabled: boolean;
  /** L'e-mail saisi n'est pas une adresse : l'erreur sous le champ. */
  emailError: boolean;
  emailRef: RefObject<HTMLInputElement | null>;
  /** La dernière question touchée : « Précisez » ne prend le curseur que si l'on vient de cocher « Autre ». */
  justAnswered: string | null;
  onAnswer: (key: string, value: SurveyAnswers[string]) => void;
}) {
  const t = useTranslations('v3Survey');
  const groupId = useId();

  /** « Autre » choisi : le champ « Précisez » sous la question (13/11), ouvert le curseur dedans. */
  const otherField = (key: string, chosen: boolean) => {
    if (!chosen) return null;
    const textKey = otherTextKey(key);
    const value = typeof answers[textKey] === 'string' ? (answers[textKey] as string) : '';
    return (
      <TextAreaField
        label={t('otherLabel')}
        backdrop="page"
        rows={2}
        autoFocus={justAnswered === key}
        maxLength={SURVEY_TEXT_MAX}
        value={value}
        disabled={disabled}
        hint={t('textCounter', { count: value.length, max: SURVEY_TEXT_MAX })}
        onChange={(event) => onAnswer(textKey, event.target.value)}
      />
    );
  };

  const scale = (question: ScaleQuestion) => (
    <SurveyScale
      key={question.key}
      standalone={!question.group}
      label={t(`questions.${question.key}`)}
      minLabel={t(`scales.${question.key}.min`)}
      maxLabel={t(`scales.${question.key}.max`)}
      min={question.min}
      max={question.max}
      value={typeof answers[question.key] === 'number' ? (answers[question.key] as number) : undefined}
      disabled={disabled}
      onChange={(value) => onAnswer(question.key, value)}
    />
  );

  const render = (question: SurveyQuestion): ReactNode => {
    if (question.kind === 'single') {
      return (
        <Question key={question.key} legend={t(`questions.${question.key}`)} hint={question.required ? t('requiredHint') : undefined}>
          <div className="flex flex-wrap gap-2">
            {question.options.map((option) => (
              <ChoicePill
                key={option}
                type="radio"
                name={`${groupId}-${question.key}`}
                checked={answers[question.key] === option}
                disabled={disabled}
                onChange={() => onAnswer(question.key, option)}
              >
                {t(`options.${question.key}.${option}`)}
              </ChoicePill>
            ))}
          </div>
          {otherField(question.key, answers[question.key] === SURVEY_OTHER_OPTION)}
        </Question>
      );
    }
    if (question.kind === 'multi') {
      const chosen = (answers[question.key] as readonly string[] | undefined) ?? [];
      const full = question.max !== undefined && chosen.length >= question.max;
      const hint = [question.required ? t('requiredHint') : null, question.max ? t('maxHint', { max: question.max }) : t('multiHint')]
        .filter(Boolean)
        .join(' · ');
      return (
        <Question key={question.key} legend={t(`questions.${question.key}`)} hint={hint}>
          <div className="flex flex-wrap gap-2">
            {question.options.map((option) => {
              const checked = chosen.includes(option);
              return (
                <ChoicePill
                  key={option}
                  type="checkbox"
                  name={`${groupId}-${question.key}`}
                  checked={checked}
                  disabled={disabled || (full && !checked)}
                  onChange={() => onAnswer(question.key, checked ? chosen.filter((value) => value !== option) : [...chosen, option])}
                >
                  {/* « Découvrir les nouveautés de cette nouvelle version » en gras (David, 20/11). */}
                  {question.key === 'reason' && option === 'news' ? <strong className="font-bold">{t(`options.${question.key}.${option}`)}</strong> : t(`options.${question.key}.${option}`)}
                </ChoicePill>
              );
            })}
          </div>
          {otherField(question.key, chosen.includes(SURVEY_OTHER_OPTION))}
        </Question>
      );
    }
    if (question.kind === 'scale') return scale(question);
    if (question.kind === 'email') {
      const value = typeof answers[question.key] === 'string' ? (answers[question.key] as string) : '';
      return (
        <Field
          key={question.key}
          ref={emailRef}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          label={t(`questions.${question.key}`)}
          backdrop="page"
          maxLength={SURVEY_EMAIL_MAX}
          placeholder={t('emailPlaceholder')}
          value={value}
          disabled={disabled}
          hint={t('emailHint')}
          error={emailError ? t('emailError') : undefined}
          onChange={(event) => onAnswer(question.key, event.target.value)}
        />
      );
    }
    const value = typeof answers[question.key] === 'string' ? (answers[question.key] as string) : '';
    return (
      <TextAreaField
        key={question.key}
        label={t(`questions.${question.key}`)}
        backdrop="page"
        rows={3}
        maxLength={SURVEY_TEXT_MAX}
        value={value}
        disabled={disabled}
        hint={t('textCounter', { count: value.length, max: SURVEY_TEXT_MAX })}
        onChange={(event) => onAnswer(question.key, event.target.value)}
      />
    );
  };

  return (
    <div className="flex flex-col gap-7">
      {questionBlocks(stepQuestions(step)).map((block) => {
        if (block.kind === 'group') {
          return (
            <Question key={block.group} legend={t(`groups.${block.group}`)}>
              <div className="flex flex-col gap-5">{block.scales.map(scale)}</div>
            </Question>
          );
        }
        const { question } = block;
        if (!questionVisible(question, answers)) return null;
        return question.showIf ? <Revealed key={question.key}>{render(question)}</Revealed> : render(question);
      })}
    </div>
  );
}

/**
 * La page « Votre avis sur la beta » (`/app/avis`, 13/11, questionnaire du designer le 20/11 ; état :
 * `docs/etat/ETAT_avis_beta.md`) — le modèle de la page du don (`DonateScreen`) : plein écran sous l'en-tête
 * d'une sous-page des Réglages sur mobile ; sur desktop, dans le panneau, la carte seule derrière, un titre
 * et une ✕ (Échap aussi).
 *
 * Une seule suite de quatre parties (Contexte, Expérience, Confiance, Pour la suite), « Étape n sur 4 », puis
 * « Merci ». Une partie = un événement Umami (`SURVEY_STEPS[].event`, réponses en codes, curseurs en
 * nombres, `version`), envoyé par nous au « Suivant » / « Envoyer » : on attend le 200 du relais avant de
 * passer à la suite, sinon la modale d'erreur des Réglages et son « Réessayer ». Une partie envoyée reste
 * acquise (pas de retour en arrière). Obligatoires : `reason` et `success` (« Suivant » grisé, une phrase
 * dessous). L'e-mail de l'entretien, rempli mais pas une adresse : l'erreur sous le champ, rien ne part.
 *
 * Quitter la page avant l'envoi d'une partie (✕, Échap, flèche, une autre page, l'onglet fermé) :
 * `beta_survey_close` `{step, last_answered}` ; les réponses de la partie ne partent pas. Fermer « Merci »
 * n'envoie rien.
 *
 * Non dessinée (choix de la session, 13/11 et 20/11) : les pastilles du signalement, la barre de
 * progression de l'onboarding, le curseur (`SurveyScale`).
 * `send`, `start`, `initial` : remplaçables pour la vitrine /dev/components et `/admin/textes` (aucun envoi).
 */
export function SurveyScreen({
  send = sendSurveyStep,
  start,
  initial,
}: {
  send?: (step: SurveyStep, data: ReturnType<typeof surveyStepData>) => Promise<SurveySendResult>;
  start?: SurveyPhase;
  /** Des réponses déjà là (la vitrine : une condition ouverte, un curseur touché, un e-mail invalide). */
  initial?: SurveyAnswers;
} = {}) {
  const t = useTranslations('v3Survey');
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const { setCollapsed } = useHomePanel();
  const [phase, setPhase] = useState<SurveyPhase>(start ?? { kind: 'step', index: 0 });
  const [answers, setAnswers] = useState<SurveyAnswers>(initial ?? {});
  const [lastAnswered, setLastAnswered] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<SettingsFailure | null>(null);
  // L'e-mail se vérifie en quittant la partie (ou tout de suite dans la vitrine, s'il est déjà rempli).
  const [emailChecked, setEmailChecked] = useState(Boolean(initial?.interview_email));
  const topRef = useRef<HTMLHeadingElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  // La page quittée avant l'envoi de la partie affichée : `beta_survey_close`, une fois.
  const pending = useRef<{ step: SurveyStep; last: string | null } | null>(null);
  useEffect(() => {
    pending.current = phase.kind === 'step' ? { step: SURVEY_STEPS[phase.index], last: lastAnswered } : null;
  }, [phase, lastAnswered]);
  useEffect(() => {
    // La vitrine (`start` posé) ne mesure rien.
    if (start) return;
    const report = () => {
      const left = pending.current;
      if (!left) return;
      pending.current = null;
      trackUmami(BETA_SURVEY_EVENTS.close, { step: left.step.id, last_answered: left.last ?? 'none' });
    };
    window.addEventListener('pagehide', report);
    return () => {
      window.removeEventListener('pagehide', report);
      report();
    };
  }, [start]);

  const close = useCallback(() => {
    setCollapsed(true);
    router.push(V3_APP_COMMUNITY_PATH);
  }, [router, setCollapsed]);
  useEffect(() => {
    if (!isDesktop) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDesktop, close]);

  /** « Terminer » : desktop, la carte seule (comme la ✕) ; mobile, la page d'avant, sinon les Réglages. */
  const finish = () => {
    if (isDesktop) close();
    else if (window.history.length > 1) router.back();
    else router.push(V3_APP_SETTINGS_PATH);
  };

  const goTo = (next: SurveyPhase) => {
    setPhase(next);
    setLastAnswered(null);
    requestAnimationFrame(() => {
      topRef.current?.scrollIntoView({ block: 'start' });
      topRef.current?.focus({ preventScroll: true });
    });
  };

  const onAnswer = (key: string, value: SurveyAnswers[string]) => {
    setAnswers((previous) => ({ ...previous, [key]: value }));
    setLastAnswered(value === undefined ? lastAnswered : key);
  };

  const submit = async () => {
    if (phase.kind !== 'step' || sending) return;
    const step = SURVEY_STEPS[phase.index];
    if (missingRequired(step, answers)) return;
    if (surveyEmailInvalid(step, answers)) {
      setEmailChecked(true);
      emailRef.current?.focus();
      return;
    }
    setSending(true);
    const result = await send(step, surveyStepData(step, answers));
    setSending(false);
    if (!result.ok) {
      rememberFailedRoute(result.code, UMAMI_RELAY_SEND_URL);
      setFailure({ code: result.code, retry: () => void submit() });
      return;
    }
    // Envoyée : plus rien à signaler en quittant, la partie est acquise.
    pending.current = null;
    rememberSentStep(step);
    goTo(phase.index + 1 < SURVEY_STEPS.length ? { kind: 'step', index: phase.index + 1 } : { kind: 'thanks' });
  };

  const header = (
    <>
      <div className="desktop:hidden">
        <SettingsSubHeader title={t('title')} />
      </div>
      <div className="hidden items-center gap-3 py-4 pr-3 pl-6 desktop:flex">
        <h1 className="min-w-0 flex-1 font-display text-heading leading-[normal] text-on-bg">{t('title')}</h1>
        <button
          type="button"
          onClick={close}
          aria-label={t('close')}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
        >
          <X aria-hidden="true" focusable="false" size={24} />
        </button>
      </div>
    </>
  );

  let body: ReactNode;
  if (phase.kind === 'thanks') {
    body = (
      <div role="status" className="flex flex-col items-center gap-4 pt-6 text-center">
        <CheckCircle aria-hidden="true" focusable="false" size={48} weight="fill" className="text-success" />
        <h2 ref={topRef} tabIndex={-1} className="font-display text-heading leading-[normal] text-on-bg outline-none">
          {t('thanksTitle')}
        </h2>
        <p className="font-body text-body leading-copy text-on-bg-muted">{t('thanksBody')}</p>
        <div className="flex w-full flex-col gap-3 pt-2">
          <PrimaryButton fullWidth onClick={finish}>
            {t('thanksDone')}
          </PrimaryButton>
        </div>
      </div>
    );
  } else {
    const step = SURVEY_STEPS[phase.index];
    const rank = phase.index + 1;
    const total = SURVEY_STEPS.length;
    const missing = missingRequired(step, answers);
    const emailError = emailChecked && surveyEmailInvalid(step, answers);
    body = (
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="flex flex-col gap-6"
        aria-busy={sending}
      >
        {rank === 1 ? <p className="font-body text-body leading-copy text-on-bg">{t('intro')}</p> : null}
        <div className="flex flex-col gap-2">
          <p className="font-body text-caption leading-copy text-on-bg-muted">{t('progress', { step: rank, total })}</p>
          <ProgressBar value={(rank / total) * 100} label={t('progressLabel')} />
        </div>
        <h2 ref={topRef} tabIndex={-1} className="font-display text-heading leading-[normal] text-on-bg outline-none">
          {t(`steps.${step.id}`)}
        </h2>
        <StepQuestions
          step={step}
          answers={answers}
          disabled={sending}
          emailError={emailError}
          emailRef={emailRef}
          justAnswered={lastAnswered}
          // Après un envoi refusé, l'erreur suit la saisie : elle part dès que l'adresse est bonne.
          onAnswer={onAnswer}
        />
        <div className="flex flex-col items-center gap-2 pt-2">
          <PrimaryButton type="submit" fullWidth disabled={missing !== null} loading={sending} loadingLabel={t('sending')}>
            {t(rank === total ? 'send' : 'next')}
          </PrimaryButton>
          {missing ? <p className="font-body text-caption leading-copy text-on-bg-muted">{t(`requiredMissing.${missing}`)}</p> : null}
        </div>
      </form>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      {header}
      <div className="flex flex-col gap-6 px-6 pb-8">{body}</div>
      <SettingsErrorModal failure={failure} onClose={() => setFailure(null)} />
    </div>
  );
}

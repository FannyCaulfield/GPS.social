'use client';

import clsx from 'clsx';
import type { ReactNode } from 'react';
import { SurveyBannerContent, SurveyRailEntry, SurveySettingsRow } from '@/components/v3/survey/SurveyEntries';
import { SurveyScreen, type SurveyPhase } from '@/components/v3/survey/SurveyScreen';
import type { SurveyAnswers, SurveySendResult } from '@/lib/v3/betaSurvey';

/*
 * L'avis des beta testeurs (13/11, questionnaire du designer le 20/11, cinq parties le 17/12 ; état : docs/etat/ETAT_avis_beta.md) :
 * la page à chaque partie, les deux questions conditionnelles ouvertes, le curseur non touché et touché,
 * l'e-mail invalide, « Merci », l'erreur d'envoi, le bandeau, la ligne des Réglages, l'entrée de la barre.
 * Non dessinés. Aucun envoi : l'envoi est simulé.
 */

const noop = () => undefined;
const fakeSend = async (): Promise<SurveySendResult> => {
  await new Promise((resolve) => setTimeout(resolve, 600));
  return { ok: true };
};
const failingSend = async (): Promise<SurveySendResult> => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  return { ok: false, code: 'ERR_SRV_UNAVAILABLE' };
};

/** Les mêmes classes que la barre (`railEntryClasses`), pour l'entrée seule. */
const railEntry = (active: boolean) =>
  clsx(
    'flex h-[62px] w-[72px] flex-col items-center justify-start gap-1 rounded-field pt-2 font-body text-micro leading-[normal] whitespace-nowrap',
    active ? 'bg-brand text-on-brand' : 'text-on-bg hover:bg-interactive/8 [[data-theme=dark]_&]:text-nav-active',
  );

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

const SCREENS: { label: string; note?: string; start: SurveyPhase; initial?: SurveyAnswers; fail?: boolean }[] = [
  {
    label: 'Étape 1 — Contexte',
    note: '« Pourquoi êtes-vous venu·e » obligatoire, deux choix au plus : « Suivant » grisé sans elle, les autres pastilles grisées à deux.',
    start: { kind: 'step', index: 0 },
  },
  {
    label: 'Étape 1 — deux raisons, dont « Autre » et son « Précisez »',
    start: { kind: 'step', index: 0 },
    initial: { reason: ['news', 'other'], reason_other: 'Voir la carte', networks: ['bluesky', 'linkedin'] },
  },
  {
    label: 'Étape 2 — Expérience',
    note: '« Avez-vous réussi » obligatoire ; les blocages restent cachés tant qu’elle n’a pas de réponse autre que « Oui, complètement ».',
    start: { kind: 'step', index: 1 },
  },
  {
    label: 'Étape 2 — « En partie » : les blocages ouverts',
    note: 'Les blocages apparaissent sous la réussite si elle n’est pas « Oui, complètement ».',
    start: { kind: 'step', index: 1 },
    initial: { success: 'partly', blockers: ['long'] },
  },
  {
    label: 'Étape 3 — Vos notes, curseurs non touchés',
    note: 'Les quatre curseurs dans une partie à eux (17/12), aucun obligatoire ; ils commencent sans valeur (pas de pouce, « Pas de réponse ») ; « hésité, perdu·e ou frustré·e » reste caché tant qu’aucune note n’est à 3 ou moins.',
    start: { kind: 'step', index: 2 },
  },
  {
    label: 'Étape 3 — deux curseurs touchés, dont un à 1',
    note: '« hésité, perdu·e ou frustré·e » sous les notes dès que l’une est à 3 ou moins. « Effacer » revient à « Pas de réponse ».',
    start: { kind: 'step', index: 2 },
    initial: { scale_interface: 4, scale_navigation: 1 },
  },
  {
    label: 'Étape 4 — Confiance, non touchée',
    start: { kind: 'step', index: 3 },
  },
  {
    label: 'Étape 4 — confiance à 2 : « Qu’est-ce qui vous aurait rassuré·e ? » ouverte ; recommandation à 9',
    start: { kind: 'step', index: 3 },
    initial: { trust: 2, nps: 9 },
  },
  { label: 'Étape 5 — Pour la suite', note: '« Envoyer » : la dernière partie.', start: { kind: 'step', index: 4 } },
  {
    label: 'Étape 5 — e-mail invalide',
    note: 'Rempli mais pas une adresse : l’erreur sous le champ, « Envoyer » n’envoie rien.',
    start: { kind: 'step', index: 4 },
    initial: { interview_email: 'prenom@exemple' },
  },
  { label: 'Merci', start: { kind: 'thanks' } },
  { label: 'Envoi en échec', note: '« Suivant » : la modale d’erreur des Réglages, son code et « Réessayer ».', start: { kind: 'step', index: 3 }, fail: true },
];

export function SurveyParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo label="SurveyBannerContent — le bandeau du haut de l’app" note="À chaque visite dès la 1ʳᵉ ; sa croix le cache jusqu’à la visite suivante, la première partie (Contexte) envoyée le retire.">
        <div className="w-full max-w-[380px]">
          <SurveyBannerContent onOpen={noop} onClose={noop} />
        </div>
      </Demo>
      <Demo label="SurveySettingsRow — la ligne en haut des Réglages">
        <div className="w-full max-w-[412px] bg-page py-2">
          <SurveySettingsRow force />
        </div>
      </Demo>
      <Demo label="SurveyRailEntry — l’entrée de la barre desktop, au repos et allumée">
        <div className="flex gap-3 bg-rail p-3">
          <SurveyRailEntry force entryClassName={() => railEntry(false)} />
          <SurveyRailEntry force entryClassName={() => railEntry(true)} />
        </div>
      </Demo>
      {SCREENS.map((screen) => (
        <Demo key={screen.label} label={`SurveyScreen — ${screen.label}`} note={screen.note}>
          <div className="w-full max-w-[412px] rounded-tile border border-nav bg-page">
            <SurveyScreen start={screen.start} initial={screen.initial} send={screen.fail ? failingSend : fakeSend} />
          </div>
        </Demo>
      ))}
    </div>
  );
}

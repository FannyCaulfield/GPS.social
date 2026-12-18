import type { UmamiEvent } from './umami'

/**
 * Le formulaire d'avis des beta testeurs (13/11, questionnaire du designer le 20/11 ; état :
 * `docs/etat/ETAT_avis_beta.md`, questionnaire et codes : `docs/notes/cadrages/CADRAGE_avis_beta_2026-11-20.md`).
 * Les réponses partent **comme des événements Umami** (une partie = un événement, réponses en codes),
 * jamais avec l'identifiant du compte. Cinq parties depuis le 17/12 (les curseurs dans une partie à eux).
 *
 * Ce module est lu par le navigateur (la page, les entrées) ET par le relais d'Umami
 * (`/api/op/api/send`), qui laisse passer les textes libres et l'e-mail de chaque partie et rien
 * d'autre : rien ici ne touche au navigateur au chargement.
 */

/** Sur la beta seulement (choix de la session, 13/11) : variable lue au build ; absente, ni page, ni ligne, ni entrée, ni bandeau. */
export function isBetaSurveyEnabled(): boolean {
  return process.env.NEXT_PUBLIC_BETA_SURVEY === 'true'
}

/** La version de l'app, jointe à chaque partie envoyée (13/11) : le commit court lu au build, sinon la date du build (`next.build-version.js`). */
export function buildVersion(): string {
  return process.env.NEXT_PUBLIC_BUILD_VERSION?.trim() || 'unknown'
}

// ── Le questionnaire ─────────────────────────────────────────────────────────────────────────

/**
 * Une question affichée sous condition (20/11) : `notEquals`, si la question `key` a une réponse autre que
 * ce code ; `atMost`, si le curseur `key` est touché et vaut au plus ce nombre ; `anyAtMost`, si l'un au
 * moins des curseurs `keys` est touché et vaut au plus ce nombre. Cachée, elle n'envoie rien.
 */
export type SurveyCondition =
  | { key: string; notEquals: string }
  | { key: string; atMost: number }
  | { keys: readonly string[]; anyAtMost: number }

type Shown = { showIf?: SurveyCondition }

export type SurveyQuestion =
  | ({ key: string; kind: 'single'; options: readonly string[]; required?: boolean } & Shown)
  | ({ key: string; kind: 'multi'; options: readonly string[]; max?: number; required?: boolean } & Shown)
  /** Un curseur gradué : sans valeur au départ ; non touché, rien ne part ; `group` : plusieurs curseurs sous un même intitulé. */
  | ({ key: string; kind: 'scale'; min: number; max: number; group?: string } & Shown)
  | ({ key: string; kind: 'text' } & Shown)
  /** L'e-mail de l'entretien : facultatif, vérifié avant l'envoi (`isSurveyEmail`). */
  | ({ key: string; kind: 'email' } & Shown)

export const SURVEY_STEPS = [
  {
    id: 'context',
    event: 'beta_survey_context_sent',
    questions: [
      { key: 'reason', kind: 'multi', options: ['migrate', 'follows', 'discover', 'map', 'research', 'news', 'other'], max: 2, required: true },
      { key: 'networks', kind: 'multi', options: ['x', 'bluesky', 'mastodon', 'linkedin', 'meta', 'youtube', 'other'] },
    ],
  },
  {
    id: 'experience',
    event: 'beta_survey_experience_sent',
    questions: [
      { key: 'success', kind: 'single', options: ['yes', 'partly', 'no', 'unfinished'], required: true },
      {
        key: 'blockers',
        kind: 'multi',
        options: ['unclear', 'failed', 'choice', 'long', 'consent', 'results', 'other'],
        showIf: { key: 'success', notEquals: 'yes' },
      },
    ],
  },
  // Les quatre curseurs dans une partie à eux (Fanny, 17/12 : un quart des personnes s'arrêtait après la
  // première partie, la deuxième était la plus longue) ; `friction` les suit, avec sa condition (Fanny, 17/12).
  // Mêmes clés qu'avant : les avis d'avant et d'après restent comparables.
  {
    id: 'rating',
    event: 'beta_survey_rating_sent',
    questions: [
      { key: 'scale_interface', kind: 'scale', min: 1, max: 5, group: 'rating' },
      { key: 'scale_content', kind: 'scale', min: 1, max: 5, group: 'rating' },
      { key: 'scale_navigation', kind: 'scale', min: 1, max: 5, group: 'rating' },
      { key: 'scale_reliability', kind: 'scale', min: 1, max: 5, group: 'rating' },
      // Seulement si l'une des quatre notes est à 3 ou moins (Fanny, 20/11).
      {
        key: 'friction',
        kind: 'text',
        showIf: { keys: ['scale_interface', 'scale_content', 'scale_navigation', 'scale_reliability'], anyAtMost: 3 },
      },
    ],
  },
  {
    id: 'trust',
    event: 'beta_survey_trust_sent',
    questions: [
      { key: 'trust', kind: 'scale', min: 1, max: 5 },
      { key: 'reassure', kind: 'text', showIf: { key: 'trust', atMost: 3 } },
      { key: 'nps', kind: 'scale', min: 0, max: 10 },
      { key: 'nps_why', kind: 'text' },
    ],
  },
  {
    id: 'future',
    event: 'beta_survey_future_sent',
    questions: [
      { key: 'future_use', kind: 'text' },
      { key: 'wanted', kind: 'multi', options: ['instagram', 'facebook', 'threads', 'tiktok', 'other'] },
      { key: 'one_thing', kind: 'text' },
      { key: 'other_feedback', kind: 'text' },
      { key: 'interview_email', kind: 'email' },
    ],
  },
] as const satisfies readonly { id: string; event: UmamiEvent; questions: readonly SurveyQuestion[] }[]

export type SurveyStep = (typeof SURVEY_STEPS)[number]
export type SurveyStepId = SurveyStep['id']
export const SURVEY_STEP_IDS = SURVEY_STEPS.map((step) => step.id)

/** Les questions d'une partie, typées largement (les `as const` ne se parcourent pas autrement). */
export function stepQuestions(step: SurveyStep): readonly SurveyQuestion[] {
  return step.questions as readonly SurveyQuestion[]
}

/** Toutes les questions, toutes parties confondues. */
export const SURVEY_QUESTIONS: readonly SurveyQuestion[] = SURVEY_STEPS.flatMap((step) => stepQuestions(step))

/** Les curseurs (leur clé → leurs bornes) : l'envoi, le relais et `/admin` les lisent. */
export const SURVEY_SCALES: ReadonlyMap<string, { min: number; max: number }> = new Map(
  SURVEY_QUESTIONS.flatMap((question) => (question.kind === 'scale' ? [[question.key, { min: question.min, max: question.max }] as const] : [])),
)

/** La valeur d'un curseur : un entier dans ses bornes. */
export function isScaleValue(key: string, value: unknown): value is number {
  const scale = SURVEY_SCALES.get(key)
  return scale !== undefined && typeof value === 'number' && Number.isInteger(value) && value >= scale.min && value <= scale.max
}

/**
 * L'ancien format (quatre parties, 20/11 → 17/12) : les curseurs et `friction` partaient avec
 * `beta_survey_experience_sent`. Une page ouverte avant le déploiement des cinq parties l'envoie encore : le
 * relais les accepte aussi sur cet événement. **À retirer un mois après la mise en prod des cinq parties**
 * (au plus tôt le 01/02/2027 ; `docs/etat/ETAT_avis_beta.md`).
 */
export const SURVEY_LEGACY_KEY_EVENTS: ReadonlyMap<string, string> = new Map(
  ['scale_interface', 'scale_content', 'scale_navigation', 'scale_reliability', 'friction'].map((key) => [key, 'beta_survey_experience_sent'] as const),
)

/** Les événements qui peuvent porter chaque clé (curseurs compris) : celui de sa partie, plus l'ancien format. */
const KEY_EVENTS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  SURVEY_STEPS.flatMap((step) =>
    stepQuestions(step).map((question) => {
      const legacy = SURVEY_LEGACY_KEY_EVENTS.get(question.key)
      return [question.key, new Set(legacy ? [step.event, legacy] : [step.event])] as const
    }),
  ),
)

/** Le relais : une valeur de curseur est un entier dans ses bornes, sur l'événement de sa partie seulement (ou l'ancien, `SURVEY_LEGACY_KEY_EVENTS`). */
export function isSurveyScaleOnEvent(event: string | undefined, key: string, value: unknown): boolean {
  return event !== undefined && KEY_EVENTS.get(key)?.has(event) === true && isScaleValue(key, value)
}

/** La question est-elle affichée, d'après les réponses de la page ? */
export function questionVisible(question: SurveyQuestion, answers: SurveyAnswers): boolean {
  const condition = question.showIf
  if (!condition) return true
  if ('anyAtMost' in condition) {
    return condition.keys.some((key) => {
      const value = answers[key]
      return isScaleValue(key, value) && value <= condition.anyAtMost
    })
  }
  const value = answers[condition.key]
  if ('notEquals' in condition) return typeof value === 'string' && value !== '' && value !== condition.notEquals
  return isScaleValue(condition.key, value) && value <= condition.atMost
}

/** Une question obligatoire sans réponse (affichée, pas encore répondue), dans l'ordre de la page ; `null` si rien ne manque. */
export function missingRequired(step: SurveyStep, answers: SurveyAnswers): string | null {
  for (const question of stepQuestions(step)) {
    if ((question.kind !== 'single' && question.kind !== 'multi') || !question.required || !questionVisible(question, answers)) continue
    const value = answers[question.key]
    const answered =
      question.kind === 'single'
        ? typeof value === 'string' && question.options.includes(value)
        : Array.isArray(value) && value.some((option) => question.options.includes(option))
    if (!answered) return question.key
  }
  return null
}

/** « Suivant » / « Envoyer » : toutes les questions obligatoires affichées ont une réponse (20/11 : `reason`, `success`). */
export function stepIsComplete(step: SurveyStep, answers: SurveyAnswers): boolean {
  return missingRequired(step, answers) === null
}

// ── Les textes libres, l'e-mail et le relais ─────────────────────────────────────────────────

/** Textes libres : 500 caractères au plus chacun (la limite d'une valeur dans Umami, `string_value`). */
export const SURVEY_TEXT_MAX = 500

/** L'e-mail de l'entretien : 254 caractères au plus (la longueur d'une adresse). */
export const SURVEY_EMAIL_MAX = 254

/** La clé de l'e-mail, et l'événement qui seul peut la porter. */
export const SURVEY_EMAIL_KEY = 'interview_email'
export const SURVEY_EMAIL_EVENT: UmamiEvent = 'beta_survey_future_sent'

/** Le choix « Autre » : coché, il ouvre un champ « Précisez » (13/11), envoyé sous `<clé>_other`. */
export const SURVEY_OTHER_OPTION = 'other'

/** La clé du texte « Précisez » d'une question qui propose « Autre ». */
export function otherTextKey(questionKey: string): string {
  return `${questionKey}_${SURVEY_OTHER_OPTION}`
}

function hasOther(question: SurveyQuestion): question is Extract<SurveyQuestion, { options: readonly string[] }> {
  return (question.kind === 'single' || question.kind === 'multi') && question.options.includes(SURVEY_OTHER_OPTION)
}

/**
 * Les textes libres que le relais laisse passer, événement par événement (cadrage du 20/11) : les textes
 * de chaque partie et le « Précisez » de chaque question qui propose « Autre », chacun sur l'événement
 * de sa partie seulement — et `friction` aussi sur `beta_survey_experience_sent`, l'ancien format
 * (`SURVEY_LEGACY_KEY_EVENTS`, à retirer avec lui). L'e-mail est à part (`SURVEY_EMAIL_KEY`, une adresse valide seulement).
 */
export const SURVEY_FREE_TEXT_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  SURVEY_STEPS.map((step) => {
    const keys = stepQuestions(step).flatMap((question) =>
      question.kind === 'text' ? [question.key] : hasOther(question) ? [otherTextKey(question.key)] : [],
    )
    const textKeys = new Set(SURVEY_QUESTIONS.filter((question) => question.kind === 'text').map((question) => question.key))
    const legacy = [...SURVEY_LEGACY_KEY_EVENTS].filter(([key, event]) => event === step.event && textKeys.has(key)).map(([key]) => key)
    return [step.event, new Set([...keys, ...legacy])]
  }),
)

/** Le relais : cette clé de cet événement peut-elle porter un texte libre ? */
export function isSurveyFreeTextKey(event: string | undefined, key: string): boolean {
  return event !== undefined && SURVEY_FREE_TEXT_KEYS.get(event)?.has(key) === true
}

/** Un caractère de contrôle (retour à la ligne compris) ou une moitié de caractère : refusés par le relais. */
const CONTROL = /[\p{Cc}\p{Cs}]/u

/** Le relais : un texte libre accepté (accents, ponctuation, emoji ; ni contrôle, ni plus de 500). */
export function isSurveyFreeText(value: string): boolean {
  return value.length <= SURVEY_TEXT_MAX && !CONTROL.test(value)
}

/**
 * Une adresse e-mail : un `@`, une partie locale, un domaine à point, ni espace ni contrôle, 254 caractères
 * au plus. Volontairement simple : la page le dit sous le champ, le relais refuse le reste.
 */
const EMAIL = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/u
export function isSurveyEmail(value: string): boolean {
  return value.length <= SURVEY_EMAIL_MAX && !CONTROL.test(value) && EMAIL.test(value)
}

/** Un e-mail saisi : sans espaces autour ; vide, rien. */
export function cleanSurveyEmail(value: string): string {
  return value.trim()
}

/** Un texte saisi, prêt à partir : retours à la ligne et espaces répétés → une espace, coupé à 500. */
export function cleanSurveyText(value: string): string {
  return value
    .replace(/[\p{Cc}\p{Cs}\s]+/gu, ' ')
    .trim()
    .slice(0, SURVEY_TEXT_MAX)
    .replace(/[\uD800-\uDBFF]$/, '')
}

// ── Les réponses → les données de l'événement ────────────────────────────────────────────────

/** Les réponses de la page : un code, des codes, un nombre (curseur), un texte. */
export type SurveyAnswers = Record<string, string | readonly string[] | number | undefined>

export type SurveyEventData = Record<string, string | number>

/**
 * Les données d'une partie (cadrage du 20/11) : un code ; plusieurs codes joints par `_`, dans l'ordre de la
 * liste (au plus `max`) ; un curseur touché, en nombre ; un texte nettoyé ; « Autre » choisi, son
 * « Précisez » sous `<clé>_other` ; l'e-mail s'il est valide. Une question sans réponse n'est pas jointe ;
 * une question cachée (`showIf`) non plus, même remplie avant. Puis `version`.
 */
export function surveyStepData(step: SurveyStep, answers: SurveyAnswers, version = buildVersion()): SurveyEventData {
  const data: SurveyEventData = {}
  for (const question of stepQuestions(step)) {
    if (!questionVisible(question, answers)) continue
    const value = answers[question.key]
    if (question.kind === 'single') {
      if (typeof value === 'string' && question.options.includes(value)) data[question.key] = value
    } else if (question.kind === 'multi') {
      const chosen = Array.isArray(value) ? question.options.filter((option) => value.includes(option)) : []
      const kept = question.max ? chosen.slice(0, question.max) : chosen
      if (kept.length > 0) data[question.key] = kept.join('_')
    } else if (question.kind === 'scale') {
      if (isScaleValue(question.key, value)) data[question.key] = value
    } else if (question.kind === 'email') {
      const email = typeof value === 'string' ? cleanSurveyEmail(value) : ''
      if (email && isSurveyEmail(email)) data[question.key] = email
    } else {
      const text = typeof value === 'string' ? cleanSurveyText(value) : ''
      if (text) data[question.key] = text
    }
    if (hasOther(question)) {
      // « Précisez » : seulement si « Autre » est choisi (et gardé, pour un choix multiple limité).
      const chosen = data[question.key] === SURVEY_OTHER_OPTION || String(data[question.key] ?? '').split('_').includes(SURVEY_OTHER_OPTION)
      const other = answers[otherTextKey(question.key)]
      const text = chosen && typeof other === 'string' ? cleanSurveyText(other) : ''
      if (text) data[otherTextKey(question.key)] = text
    }
  }
  data.version = version
  return data
}

/** L'e-mail saisi est-il refusé (rempli mais pas une adresse) ? La page le dit sous le champ et n'envoie pas. */
export function surveyEmailInvalid(step: SurveyStep, answers: SurveyAnswers): boolean {
  return stepQuestions(step).some((question) => {
    if (question.kind !== 'email' || !questionVisible(question, answers)) return false
    const value = answers[question.key]
    const email = typeof value === 'string' ? cleanSurveyEmail(value) : ''
    return email !== '' && !isSurveyEmail(email)
  })
}

/** Les clés d'une partie, dans l'ordre de la page (« Précisez » après sa question). */
export function stepAnswerKeys(step: SurveyStep): string[] {
  return stepQuestions(step).flatMap((question) => (hasOther(question) ? [question.key, otherTextKey(question.key)] : [question.key]))
}

// ── Umami ────────────────────────────────────────────────────────────────────────────────────

/** Les événements (liste validée le 13/11, parties renommées le 20/11). Les `_sent` : `SURVEY_STEPS[].event`. */
export const BETA_SURVEY_EVENTS = {
  openSettings: 'beta_survey_open_settings',
  openRail: 'beta_survey_open_rail',
  openBanner: 'beta_survey_open_banner',
  bannerView: 'beta_survey_banner_view',
  bannerClose: 'beta_survey_banner_close',
  close: 'beta_survey_close',
} as const satisfies Record<string, UmamiEvent>

export type SurveySendResult = { ok: true } | { ok: false; code: 'ERR_NET_OFFLINE' | 'ERR_SRV_VALIDATION' | 'ERR_SRV_RATE_LIMITED' | 'ERR_SRV_UNAVAILABLE' }

/** Le relais d'Umami (même adresse que le script : `data-host-url` + `/api/send`). */
export const UMAMI_RELAY_SEND_URL = '/api/op/api/send'

/**
 * La charge d'un envoi : celle que construirait le script (site, écran, langue, titre, adresse sans le
 * `?`), lue auprès du script lui-même sans rien envoyer (`umami.track(fn)` : une fonction qui rend
 * `null` n'envoie rien) ; script absent, reconstruite d'après sa balise.
 */
function scriptPayload(): Record<string, unknown> | null {
  let defaults: Record<string, unknown> | null = null
  try {
    window.umami?.track((payload) => {
      defaults = payload
      return null as unknown as Record<string, unknown>
    })
  } catch {
    defaults = null
  }
  if (defaults) return defaults
  const website = document.querySelector('script[data-website-id]')?.getAttribute('data-website-id')
  if (!website) return null
  const url = new URL(window.location.href)
  url.search = ''
  return {
    website,
    screen: `${window.screen.width}x${window.screen.height}`,
    language: navigator.language,
    title: document.title,
    hostname: window.location.hostname,
    url: url.toString(),
  }
}

/**
 * Une partie envoyée **par nous**, pas par `umami.track`, qui ne dit pas si l'envoi a échoué : on attend
 * le 200 du relais avant de passer à la suite (« Réessayer » sinon). Même session d'Umami que le script :
 * Umami 3.4.1 la calcule d'après le site, l'adresse, le navigateur et le mois (`src/app/api/send/route.ts`),
 * les mêmes ici ; la session déjà connue est reprise (`on conflict do nothing`).
 */
export async function sendSurveyStep(step: SurveyStep, data: SurveyEventData): Promise<SurveySendResult> {
  const payload = scriptPayload()
  if (!payload) return { ok: false, code: 'ERR_SRV_UNAVAILABLE' }
  const body = JSON.stringify({ type: 'event', payload: { ...payload, name: step.event, data } })
  let response: Response
  try {
    response = await fetch(UMAMI_RELAY_SEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-umami-website-id': String(payload.website) },
      body,
      credentials: 'omit',
      cache: 'no-store',
    })
  } catch {
    return { ok: false, code: 'ERR_NET_OFFLINE' }
  }
  if (response.ok) return { ok: true }
  if (response.status === 400) return { ok: false, code: 'ERR_SRV_VALIDATION' }
  if (response.status === 429) return { ok: false, code: 'ERR_SRV_RATE_LIMITED' }
  return { ok: false, code: 'ERR_SRV_UNAVAILABLE' }
}

// ── Ce que l'appareil retient ────────────────────────────────────────────────────────────────

/**
 * Retenu sur l'appareil (`localStorage`), jamais en base (choix de la session, 13/11) :
 * - `visits` : les onglets ouverts sur `/app` (une fois par `sessionStorage`) ;
 * - `bannerSeen` : le bandeau déjà vu une fois sur l'appareil (pour `beta_survey_banner_view`, une fois) ;
 * - `closedVisit` : la visite où sa croix a été touchée (il revient à la visite suivante, Fanny, 20/11) ;
 * - `answered` : la première partie (`context`) envoyée : le bandeau ne revient plus.
 * L'ancien `bannerDone` (croix ou réponse, 13/11) n'est plus lu : on ne sait plus lequel des deux.
 */
export type SurveyDeviceState = {
  visits: number
  bannerSeen?: boolean
  closedVisit?: number
  answered?: boolean
}

const STORAGE_KEY = 'op.v3.betaSurvey'
const VISIT_KEY = 'op.v3.betaSurvey.visit'
/** Le bandeau, dès la 1ʳᵉ visite (Fanny, 20/11 ; la 3ᵉ depuis le 13/11). */
export const SURVEY_BANNER_FROM_VISIT = 1

export function readSurveyState(): SurveyDeviceState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? (JSON.parse(raw) as Partial<SurveyDeviceState>) : {}
    return {
      visits: typeof parsed.visits === 'number' && parsed.visits >= 0 ? parsed.visits : 0,
      bannerSeen: parsed.bannerSeen === true,
      closedVisit: typeof parsed.closedVisit === 'number' ? parsed.closedVisit : undefined,
      answered: parsed.answered === true,
    }
  } catch {
    return { visits: 0 }
  }
}

export function writeSurveyState(patch: Partial<SurveyDeviceState>): SurveyDeviceState {
  const next = { ...readSurveyState(), ...patch }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Stockage refusé (navigation privée) : on fait sans.
  }
  return next
}

/** Une visite = un onglet ouvert sur `/app` : comptée une fois par onglet. Rend l'état à jour. */
export function countSurveyVisit(): SurveyDeviceState {
  try {
    if (window.sessionStorage.getItem(VISIT_KEY)) return readSurveyState()
    window.sessionStorage.setItem(VISIT_KEY, '1')
  } catch {
    return readSurveyState()
  }
  return writeSurveyState({ visits: readSurveyState().visits + 1 })
}

/**
 * Le bandeau : dès la 1ʳᵉ visite, à chaque visite tant que la première partie n'est pas
 * envoyée ; sa croix le cache jusqu'à la visite suivante (Fanny, 20/11).
 */
export function surveyBannerVisible(state: SurveyDeviceState): boolean {
  if (state.answered) return false
  if (state.visits < SURVEY_BANNER_FROM_VISIT) return false
  return state.closedVisit !== state.visits
}

/** Une partie envoyée : la première (`context`) retire le bandeau pour de bon. */
export function rememberSentStep(step: SurveyStep): void {
  if (step.id === 'context') writeSurveyState({ answered: true })
}

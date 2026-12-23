import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { visitorCountry } from '@/lib/services/visitorCountry';
import { clientIp, UNKNOWN_CLIENT_IP } from '@/lib/clientIp';
import { checkRateLimit, rateLimitResponse, RATE_LIMIT_CONFIGS } from '@/lib/validation/rate-limit';
import {
  SURVEY_EMAIL_EVENT,
  SURVEY_EMAIL_KEY,
  SURVEY_SCALES,
  SURVEY_TEXT_MAX,
  isSurveyEmail,
  isSurveyFreeText,
  isSurveyFreeTextKey,
  isSurveyScaleOnEvent,
} from '@/lib/v3/betaSurvey';
import { isUmamiEventName } from '@/lib/v3/umami';
import { umamiWebsiteId } from '@/lib/v3/umamiSite';

/**
 * Relais de l'envoi des événements Umami (`/api/op/api/send` → Umami) : le script, chargé
 * par l'app (`next.analytics-proxy.js`), envoie ici ; on transmet à la passerelle d'Umami.
 *
 * Une route plutôt qu'une redirection de Next (02/11) : la redirection recopiait TOUS les en-têtes
 * du navigateur, cookies de session compris, vers Umami ; ici, seuls partent le corps, le
 * `User-Agent`, l'adresse du visiteur et les en-têtes `x-umami-*` du script (méthode de la doc
 * d'Umami : https://docs.umami.is/docs/bypass-ad-blockers).
 *
 * L'adresse du visiteur : `clientIp` (`X-Real-IP` posé par nginx, sinon la dernière entrée de
 * `X-Forwarded-For`). Rien n'est journalisé : ni l'adresse, ni le corps.
 *
 * Garde-fous (V3-14) : sans compte, la route est ouverte à tous. La taille est lue sur
 * `Content-Length` AVANT le corps ; une limite par adresse (300 / 5 min) ; le corps suit un schéma
 * strict — un envoi `event` du script d'Umami (les champs de sa charge, rien d'autre), pour le site
 * de l'app, un nom de la liste fermée (`isUmamiEventName`), des données plates et bornées. Un
 * corps refusé : 400, rien ne part vers Umami.
 *
 * L'avis des beta testeurs (13/11, questionnaire du designer le 20/11 ; `docs/etat/ETAT_avis_beta.md`) :
 * la seule exception au schéma. Un texte libre de 500 caractères au plus (accents, ponctuation, emoji ;
 * aucun caractère de contrôle — `isSurveyFreeText`) passe seulement sur les clés listées pour sa partie
 * (`isSurveyFreeTextKey`) : `reason_other`, `networks_other` pour `beta_survey_context_sent` ;
 * `blockers_other` pour `beta_survey_experience_sent` ; `friction` pour `beta_survey_rating_sent` ;
 * `reassure`, `nps_why` pour `beta_survey_trust_sent` ; `future_use`, `wanted_other`, `one_thing`,
 * `other_feedback` pour `beta_survey_future_sent`. `interview_email` : une adresse e-mail valide (254
 * caractères au plus), sur `beta_survey_future_sent` seulement, refusée partout ailleurs. Les curseurs
 * (`scale_*`, `trust`, `nps`) : un entier dans leurs bornes, sur l'événement de leur partie. **L'ancien
 * format** (quatre parties, jusqu'au 17/12) : les quatre `scale_*` et `friction` restent acceptés sur
 * `beta_survey_experience_sent`, pour une page ouverte avant le déploiement des cinq parties
 * (`SURVEY_LEGACY_KEY_EVENTS` ; à retirer un mois après leur mise en prod, au plus tôt le 01/02/2027). Tout
 * le reste garde le schéma.
 *
 * Le pays (02/11) : Umami Cloud localise d'après qui se connecte à lui — notre serveur,
 * donc « France » pour tous. L'événement `visit_country` (une fois par visite, VisitCountryPing)
 * reçoit ici le pays du visiteur, calculé par l'app (`visitorCountry`) : `{ country: 'LT' }`. Ce
 * que le navigateur y aurait mis est remplacé.
 *
 * Sans attendre Umami (charge, 15/12/2026) : un envoi qui porte déjà le jeton de visite du script
 * (`x-umami-cache`) reçoit 202 et ce même jeton tout de suite ; la transmission à Umami part derrière. Seul le
 * premier envoi d'une page attend Umami, qui donne le jeton. Conséquence : une visite de plus de 30 min sans
 * recharger la page n'est plus coupée par Umami à 30 min (le jeton neuf ne revient plus au script) ; Umami
 * la coupe alors à l'heure pleine.
 *
 * La performance (02/12, `data-performance` du script ; `docs/etat/ETAT_shell_app.md` §5) : un envoi
 * `performance` par page vue — la charge d'une vue de page, sans nom ni données, plus les mesures du
 * navigateur (`ttfb`, `fcp`, `lcp`, `inp` en ms, `cls` en score ; `duration`, le temps sur la page, que
 * les versions récentes du script ajoutent), bornées comme Umami les borne. Rien d'autre ne passe.
 */
export const dynamic = 'force-dynamic';

const RATE_LIMIT_ENDPOINT = '/api/op/api/send';

/**
 * Où part l'envoi : l'Umami installé à côté de l'app si `UMAMI_HOST` est posée (la beta, depuis le
 * 02/11 : `http://127.0.0.1:3007`), sinon Umami Cloud. Lue à chaque envoi, côté serveur.
 */
function umamiSendUrl(): string {
  const host = process.env.UMAMI_HOST?.trim().replace(/\/+$/, '');
  return host ? `${host}/api/send` : 'https://gateway.umami.is/api/send';
}
/** Un envoi du script fait moins de 2 Ko (adresse, titre et provenance compris) ; au-delà, ce n'est pas le script. */
export const MAX_BODY_BYTES = 16 * 1024;
const UMAMI_HEADERS = ['x-umami-website-id', 'x-umami-hostname', 'x-umami-cache'] as const;
const TIMEOUT_MS = 5000;
/**
 * Le jeton de visite qu'Umami a rendu au script (`{ cache }`), renvoyé par lui dans `x-umami-cache` : un jeton
 * signé, en base64url avec des points. Au-delà, ou d'une autre forme, le relais attend la réponse d'Umami.
 */
const VISIT_TOKEN = /^[A-Za-z0-9._-]{1,2048}$/;

/** Une valeur de `data` : nombre, booléen, ou texte court sans balisage (codes, routes, tranches). */
const DataValue = z.union([
  z.number().finite(),
  z.boolean(),
  z.string().max(200).regex(/^[A-Za-z0-9_.:/+@ -]*$/),
]);
/** Un texte libre de l'avis des beta testeurs : seulement là où `dataFitsEvent` l'accepte. */
const FreeText = z.string().max(SURVEY_TEXT_MAX).refine(isSurveyFreeText);
const EventData = z
  .record(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), z.union([DataValue, FreeText]))
  .refine((data) => Object.keys(data).length <= 20);

/**
 * La saisie d'une recherche qui ne trouve rien du tout : seulement sur `search_no_result` (la recherche de l'app ;
 * Fanny, 18/12) et `discover_search_no_result` (la recherche sans compte de `/discover` ; Fanny, 22/12),
 * 64 caractères au plus (la saisie en a 64 au plus dans les deux recherches), sans caractère de contrôle ;
 * accents et apostrophes passent (c'est souvent un nom).
 */
const SEARCH_QUERY_KEY = 'query';
const SEARCH_QUERY_EVENTS: ReadonlySet<string> = new Set(['search_no_result', 'discover_search_no_result']);
const SEARCH_QUERY_CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
function isSearchQueryValue(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && [...value].length <= 64 && !SEARCH_QUERY_CONTROL.test(value);
}

/**
 * Chaque valeur suit le schéma strict, sauf les textes libres de l'avis, chacun sur l'événement de sa
 * partie ; l'e-mail de l'entretien, une adresse valide sur son seul événement ; un curseur de l'avis, un
 * entier dans ses bornes sur l'événement de sa partie.
 */
function dataFitsEvent(name: string | undefined, data: Record<string, unknown> | undefined): boolean {
  if (!data) return true;
  return Object.entries(data).every(([key, value]) => {
    if (key === SEARCH_QUERY_KEY) return name !== undefined && SEARCH_QUERY_EVENTS.has(name) && isSearchQueryValue(value);
    if (key === SURVEY_EMAIL_KEY) return name === SURVEY_EMAIL_EVENT && typeof value === 'string' && isSurveyEmail(value);
    if (SURVEY_SCALES.has(key) && name?.startsWith('beta_survey_')) return isSurveyScaleOnEvent(name, key, value);
    return DataValue.safeParse(value).success || isSurveyFreeTextKey(name, key);
  });
}

/** La charge commune aux envois du script d'Umami (v3 : `getPayload`). */
const BasePayload = z.object({
  website: z.string().max(64),
  hostname: z.string().max(253).optional(),
  screen: z.string().max(32).optional(),
  language: z.string().max(35).optional(),
  title: z.string().max(500).optional(),
  url: z.string().max(2048).optional(),
  referrer: z.string().max(2048).optional(),
  tag: z.string().max(64).optional(),
  id: z.string().max(64).optional(),
  salt: z.string().max(32).optional(),
});

/** Un événement ou une vue de page : la charge commune, plus `name` et `data` pour un événement. */
const Payload = BasePayload.extend({
  name: z.string().max(50).refine(isUmamiEventName).optional(),
  data: EventData.optional(),
})
  .strict()
  .refine((payload) => payload.data === undefined || payload.name !== undefined)
  .refine((payload) => dataFitsEvent(payload.name, payload.data));

/** Un temps du navigateur, en ms, borné comme Umami le borne (`/api/send` d'Umami v3). */
const VitalMs = z.number().finite().nonnegative().max(60_000).optional();

/** Les mesures d'une page vue (`data-performance`) : ni nom ni données. */
const PerformancePayload = BasePayload.extend({
  ttfb: VitalMs,
  fcp: VitalMs,
  lcp: VitalMs,
  inp: VitalMs,
  cls: z.number().finite().nonnegative().max(100).optional(),
  duration: z.number().finite().nonnegative().optional(),
}).strict();

const SendBody = z.union([
  z.object({ type: z.literal('event'), payload: Payload }).strict(),
  z.object({ type: z.literal('performance'), payload: PerformancePayload }).strict(),
]);
type SendBody = z.infer<typeof SendBody>;

/** Le corps lu et validé, ou null (refusé). */
function parseBody(raw: string): SendBody | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = SendBody.safeParse(json);
  if (!parsed.success) return null;
  if (parsed.data.payload.website !== umamiWebsiteId()) return null;
  return parsed.data;
}

const rejected = () => new Response(null, { status: 400 });

export async function POST(request: NextRequest) {
  // 1. La taille, avant de lire le corps (Node ne lit jamais plus que la longueur déclarée).
  const lengthHeader = request.headers.get('content-length');
  const declared = lengthHeader !== null && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : NaN;
  if (!Number.isFinite(declared) || declared === 0 || declared > MAX_BODY_BYTES) return rejected();

  // 2. Une limite par adresse.
  const address = clientIp(request);
  const rateLimitResult = await checkRateLimit(RATE_LIMIT_ENDPOINT, address);
  if (!rateLimitResult.allowed) {
    return rateLimitResponse(rateLimitResult, RATE_LIMIT_CONFIGS[RATE_LIMIT_ENDPOINT]);
  }

  // 3. Le schéma.
  const raw = await request.text();
  if (raw.length === 0 || raw.length > MAX_BODY_BYTES) return rejected();
  const body = parseBody(raw);
  if (!body) return rejected();
  const siteHeader = request.headers.get('x-umami-website-id');
  if (siteHeader !== null && siteHeader !== body.payload.website) return rejected();

  const visitor = address === UNKNOWN_CLIENT_IP ? null : address;
  // `visit_country` : les données remplacées par le pays du visiteur ; tout autre envoi passe tel quel.
  if (body.type === 'event' && body.payload.name === 'visit_country') {
    body.payload.data = { country: await visitorCountry(visitor) };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': request.headers.get('user-agent') ?? '',
  };
  if (visitor) headers['X-Forwarded-For'] = visitor;
  for (const name of UMAMI_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers[name] = value;
  }

  const forward = () =>
    fetch(umamiSendUrl(), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

  // 4. Sans attendre Umami quand le navigateur a déjà son jeton de visite (charge, 15/12/2026) : 202 tout de
  // suite, avec ce même jeton, et l'envoi part derrière. Le script garde ainsi sa visite, Umami ne refait
  // pas la session ; un envoi qu'Umami refuse ou n'entend pas se perd, comme avant.
  const visitToken = request.headers.get('x-umami-cache');
  if (visitToken !== null && VISIT_TOKEN.test(visitToken)) {
    void forward()
      .then((response) => response.body?.cancel())
      .catch(() => undefined);
    return Response.json({ cache: visitToken }, { status: 202 });
  }

  // Le premier envoi d'une page (le script n'a pas encore de jeton) : on attend Umami, qui le donne.
  try {
    const response = await forward();
    return new Response(await response.text(), {
      status: response.status,
      headers: { 'Content-Type': response.headers.get('content-type') ?? 'application/json' },
    });
  } catch {
    // Umami injoignable : la mesure se perd, l'écran n'en dépend jamais.
    return new Response(null, { status: 502 });
  }
}

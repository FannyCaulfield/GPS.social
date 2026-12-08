/**
 * Consentement `feed` — la POLITIQUE, en un seul endroit, partagée par la route des consentements,
 * la sheet d'information de l'app, les Réglages, l'adapter NextAuth (ligne semée à la création du
 * compte) et le notifier vers le service feed.
 *
 * **Partage par défaut (10/11/2026 ; remplace l'opt-in et le « sheet vue » de F13)** : tout
 * membre partage ses posts publics (Mes abonnements et Global), anciens membres compris, sauf un
 * « non » explicite — la ligne `feed` active à `false`. Le feed d'une communauté exige en plus
 * d'être visible sur le graphe (worker, `community: null` sinon).
 *
 * La même table de cas est appliquée, à l'identique, par le worker
 * (`openportability-worker/src/feedIngest/payload.ts`, `effectiveFeedConsent`) et par la base
 * (`network.feed_consent_effective`, migration 131) : ne jamais changer l'un sans les autres.
 *
 * Trois origines (colonne `consent.newsletter_consents.consent_origin`, migration 060) :
 * - `default`  — semée à la création du compte d'un nouveau membre (FEED_CONSENT_DEFAULT_SINCE),
 *                sans ip ni user agent. Depuis le 10/11 elle ne change plus la valeur effective
 *                (pas de ligne = oui aussi) ; gardée : elle date l'inscription ;
 * - `sheet`    — la sheet d'information, quand la personne y bascule l'interrupteur ;
 * - `settings` — l'interrupteur des Réglages ;
 * - `transfer` — l'écran « reprendre vos choix » d'un rattachement de compte (178), quand la personne
 *                y approuve un choix de son ancien profil.
 * `sheet`, `settings` et `transfer` sont des réponses de la personne : un « oui » de l'une d'elles la rend
 * trouvable dans la recherche (`network.showable_identities`, 131) ; le oui par défaut, non.
 *
 * La sheet d'information (`FeedConsentPrompt`, layout de l'app) n'est pas un consentement :
 * « Continuer » sans toucher l'interrupteur n'écrit aucune ligne `feed`, seulement
 * `"next-auth".users.feed_notice_seen_at` (131).
 */

/** Origine d'une ligne de consentement, telle qu'écrite en base (060). */
export type ConsentOriginStored = 'default' | 'sheet' | 'settings' | 'transfer'

/** Ce que la base dit du consentement `feed` d'une personne. */
export type FeedConsentState = {
  /** Valeur de la ligne active ; `undefined` sans ligne (ancien membre qui n'a jamais répondu). */
  value: boolean | undefined
  /** Origine de la ligne active ; `undefined` sans ligne. */
  origin: ConsentOriginStored | undefined
  /**
   * Date (ISO) à laquelle la personne a vu la sheet d'information ou répondu elle-même (première
   * ligne `sheet` ou `settings`, active ou non) — la plus ancienne des deux ; `null` sinon : la
   * sheet s'ouvre.
   */
  seenAt: string | null
}

/**
 * Valeur de la ligne `feed` semée à la création du compte d'un nouveau membre (`true`). Depuis le
 * partage par défaut (10/11/2026), la mettre à `false` ne suffirait plus à changer le défaut :
 * `effectiveFeedConsent` vaut `true` sans ligne.
 */
export const FEED_CONSENT_DEFAULT_FOR_NEW_MEMBERS = true

/**
 * « Nouveau membre » = `users.created_at` postérieur à cette date (ISO 8601, avec fuseau), celle du
 * déploiement de la 060 et de l'app de F13. **Variable d'environnement serveur
 * `FEED_CONSENT_DEFAULT_SINCE`** (décidé le 08/10 : une valeur par environnement, beta et prod
 * n'ont pas la même date, sans toucher au code). Absente ou vide : personne n'est nouveau, aucune
 * ligne `default` n'est semée, l'app se comporte comme avant F13 sur ce point. Lue à chaque appel.
 *
 * Exemple : `FEED_CONSENT_DEFAULT_SINCE=2026-10-09T00:00:00+02:00`.
 */
export function feedConsentDefaultSince(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.FEED_CONSENT_DEFAULT_SINCE ?? '').trim()
  if (!raw) return null
  if (Number.isNaN(Date.parse(raw))) return null
  return raw
}

/** Le compte est-il « nouveau » au sens de la règle 3 ? `createdAt` illisible ou `since` absent → non. */
export function isNewMember(createdAt: Date | string | null | undefined, since: string | null = feedConsentDefaultSince()): boolean {
  if (!since || createdAt == null) return false
  const created = createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt)
  const threshold = Date.parse(since)
  if (Number.isNaN(created) || Number.isNaN(threshold)) return false
  return created > threshold
}

/** La sheet d'information a-t-elle été vue (ou la personne a-t-elle déjà répondu elle-même) ? */
export function feedSheetSeen(state: Pick<FeedConsentState, 'seenAt'>): boolean {
  return state.seenAt !== null
}

/**
 * La valeur que reçoit le service, et que montre l'interrupteur des Réglages : vrai sauf un « non »
 * sur la ligne active (partage par défaut, 10/11/2026). Même table de cas côté worker
 * (`effectiveFeedConsent`) et en base (`network.feed_consent_effective`, 131) :
 *   aucune ligne                      → true
 *   default true                      → true
 *   sheet true                        → true
 *   sheet false                       → false
 *   sheet true puis settings false    → false (la ligne active est à false)
 *   sheet false puis settings true    → true
 *   settings true                     → true
 *   settings false                    → false
 */
export function effectiveFeedConsent(state: Pick<FeedConsentState, 'value'>): boolean {
  return state.value !== false
}

/**
 * La sheet d'information s'ouvre tant que la personne ne l'a pas vue et n'a jamais répondu
 * elle-même (`seenAt` null) : anciens membres sans ligne et nouveaux membres à `default`.
 */
export function shouldShowFeedConsentSheet(state: Pick<FeedConsentState, 'seenAt'>): boolean {
  return !feedSheetSeen(state)
}

/** Position de l'interrupteur à l'ouverture de la sheet : la valeur effective. */
export function initialFeedToggle(state: Pick<FeedConsentState, 'value'>): boolean {
  return effectiveFeedConsent(state)
}

/**
 * Quel texte montrer : « nouveau membre » (ligne `default` : ses posts apparaissent depuis son
 * inscription) ou « ancien membre » (pas de ligne : on lui dit que ça change pour lui).
 */
export function feedSheetAudience(state: Pick<FeedConsentState, 'origin'>): 'new' | 'existing' {
  return state.origin === 'default' ? 'new' : 'existing'
}

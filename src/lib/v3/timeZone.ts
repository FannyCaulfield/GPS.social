/**
 * Le fuseau horaire dans lequel l'app affiche les heures (« reprise à 10:30 », dates des posts…).
 *
 * Les serveurs tournent en UTC : sans fuseau donné, next-intl formatait en UTC, une heure de moins que
 * l'heure de Paris en hiver (18/12/2026). Le navigateur dépose son fuseau dans un cookie
 * (`TimeZoneCookie`), `src/i18n/request.ts` le lit pour le rendu serveur et le transmet aux composants
 * client : la même heure des deux côtés, pas d'écart à l'hydratation. Sans cookie (première visite,
 * cookie refusé) : l'heure de Paris.
 */
export const TIME_ZONE_COOKIE = 'op_tz'
export const DEFAULT_TIME_ZONE = 'Europe/Paris'

/** Un nom de fuseau IANA (« Europe/Paris », « America/Argentina/Buenos_Aires », « Etc/GMT+1 », « UTC »). */
const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+-]{0,40}(\/[A-Za-z0-9_+-]{1,40}){0,2}$/

/** Le fuseau s'il est valide (forme sûre ET connu du moteur), sinon null. */
export function validTimeZone(value: string | null | undefined): string | null {
  if (!value || !TIME_ZONE_PATTERN.test(value)) return null
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return value
  } catch {
    return null
  }
}

/** Le fuseau à utiliser pour une requête, d'après le cookie. */
export function requestTimeZone(cookieValue: string | null | undefined): string {
  return validTimeZone(cookieValue) ?? DEFAULT_TIME_ZONE
}

import { createHash } from 'crypto';

/**
 * Le mail que `POST /api/support` envoie à l'équipe.
 *
 * Plafond par adresse saisie (`SUPPORT_MAIL_ENDPOINT`, `RATE_LIMIT_CONFIGS`) : la limite par IP de la
 * route ne tient pas contre un envoi qui change d'IP à chaque requête. Le compteur est pris juste
 * avant l'envoi, donc seuls les messages qui partent vraiment comptent (pas ceux refusés par les
 * filtres). L'adresse n'est jamais écrite en clair dans Redis : son empreinte seulement.
 */
export const SUPPORT_MAIL_ENDPOINT = '/api/support/mail-per-email';

/** L'identifiant du compteur pour une adresse : empreinte de l'adresse en minuscules. */
export function supportMailKey(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
}

/**
 * Le site qui envoie (prod ou beta : les deux écrivent à la même boîte), lu dans `NEXTAUTH_URL`.
 * Null si l'adresse est absente ou illisible.
 */
export function supportSiteLabel(url: string | undefined = process.env.NEXTAUTH_URL): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

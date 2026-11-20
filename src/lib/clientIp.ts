/**
 * L'adresse du client, une seule façon de la lire pour toute l'app (limites de débit, journaux,
 * preuve d'un consentement, relais d'Umami).
 *
 * Le nginx devant l'app pose `X-Real-IP $remote_addr` : l'adresse qui s'est connectée à lui, que le
 * navigateur ne peut pas écrire. Il pose aussi `X-Forwarded-For $proxy_add_x_forwarded_for`, dont le
 * DÉBUT est écrit par le client (il recopie ce que le navigateur envoie, puis ajoute l'adresse vue) :
 * seule la DERNIÈRE valeur est sûre. D'où, dans l'ordre : `x-real-ip`, sinon la dernière valeur de
 * `x-forwarded-for`, sinon `'unknown'`. Une valeur qui n'a pas la forme d'une adresse est ignorée.
 */
export const UNKNOWN_CLIENT_IP = 'unknown';

/** IPv4 ou IPv6 (chiffres hexadécimaux, `.` et `:`) ; pas une validation complète, une borne. */
const ADDRESS_SHAPE = /^[0-9a-fA-F:.]{2,45}$/;

function asAddress(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && ADDRESS_SHAPE.test(trimmed) ? trimmed : null;
}

export function clientIp(request: { headers: Headers }): string {
  const realIp = asAddress(request.headers.get('x-real-ip'));
  if (realIp) return realIp;
  const forwarded = request.headers.get('x-forwarded-for');
  const last = forwarded?.split(',').map((entry) => entry.trim()).filter(Boolean).pop();
  return asAddress(last) ?? UNKNOWN_CLIENT_IP;
}

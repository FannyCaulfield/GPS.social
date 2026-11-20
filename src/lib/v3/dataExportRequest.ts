import type { ApiResult } from './apiRequest';
import { postSupportRequest } from './supportMessage';

/**
 * Demande de copie de ses données depuis les Réglages (F15 C3, 09/10) : droit d'accès et
 * portabilité. Pas de route nouvelle — c'est un message au support (`POST /api/support`), envoyé
 * session ouverte : le serveur pose l'identifiant de la personne dans l'objet du mail, ce qui vaut
 * preuve d'identité (cas B de `docs/app/PROCEDURE_droit_acces.md`). L'équipe lance les requêtes et
 * répond par mail : **une adresse est donc obligatoire**.
 *
 * Le message est fixe, en français (il est lu par l'équipe, pas affiché), et commence par un
 * repère qui se filtre dans la boîte du support. Ni `--`, ni `#`, ni `;`, ni guillemet ni
 * apostrophe : voir `supportMessage.ts` (filtre anti-injection de la route).
 */
export const DATA_EXPORT_REQUEST_MESSAGE =
  '[DEMANDE DE DONNEES] Je demande une copie des données que GPS.social détient sur moi, au titre des articles 15 et 20 du RGPD (accès et portabilité). Demande envoyée depuis les Réglages, session ouverte.';

/** L'envoi : la réponse part à `email`. Réseau coupé → ERR_NET_OFFLINE (apiRequest). */
export function postDataExportRequest(email: string): Promise<ApiResult<unknown>> {
  return postSupportRequest(email, DATA_EXPORT_REQUEST_MESSAGE, {});
}

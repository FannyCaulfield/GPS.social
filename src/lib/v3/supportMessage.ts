import type { ErrorCode } from '@/lib/client-errors';
import type { ApiResult } from './apiRequest';
import { apiRequest } from './apiRequest';

/**
 * Message envoyé au support depuis le front v3 (`POST /api/support`, SupportRequestSchema :
 * `{ email, message ≤ 2000 }`, rate limit actif, session facultative ; la route envoie un mail à
 * l'équipe).
 *
 * Le contexte (code d'erreur, réseau) est joint au message par le front, sans que la personne ait
 * à le recopier. Il est destiné à l'équipe, pas à l'écran : ses libellés sont fixes, en français.
 * Il n'utilise ni `--`, ni `#`, ni `;`, ni guillemets : la route rejette un message qui ressemble
 * à une injection SQL (`detectSqlInjectionPatterns`) et un pied qui déclencherait ces motifs
 * ferait échouer tous les envois.
 */

/**
 * Les codes dont le texte (apiErrors.<code>.body) renvoie au support : les écrans v3 qui les
 * affichent proposent « Contacter le support » (SupportAction). Un code ajouté ici doit avoir un
 * texte qui en parle, et inversement.
 */
export const SUPPORT_ERROR_CODES = [
  'ERR_AUTH_ACCOUNT_ALREADY_LINKED',
  'ERR_SRV_INTERNAL',
  'ERR_SRV_SECURITY_REJECTED',
  'ERR_UPLOAD_CONTENT_REJECTED',
  'ERR_JOB_FAILED',
] as const satisfies readonly ErrorCode[];

/** L'écran qui affiche ce code doit-il proposer d'écrire au support ? */
export function offersSupport(code: ErrorCode | null | undefined): boolean {
  return code != null && (SUPPORT_ERROR_CODES as readonly ErrorCode[]).includes(code);
}

/** Plafond de `message` dans SupportRequestSchema (src/lib/validation/schemas.ts). */
export const SUPPORT_MESSAGE_MAX = 2000;

export type SupportContext = {
  /** Le code d'erreur qui a mené au support. */
  code?: ErrorCode | null;
  /** Le réseau concerné (id de `networks.ts`), s'il est connu. */
  network?: string | null;
};

/** Le pied joint au message : vide sans contexte. */
export function supportContextFooter({ code, network }: SupportContext): string {
  const lines = [code ? `Code : ${code}` : null, network ? `Réseau : ${network}` : null].filter(Boolean);
  return lines.length > 0 ? `\n\n${lines.join('\n')}` : '';
}

/** Longueur maximale de la saisie, pour que saisie + pied tiennent dans le plafond de la route. */
export function supportMessageMaxLength(context: SupportContext): number {
  return SUPPORT_MESSAGE_MAX - supportContextFooter(context).length;
}

/** Le message envoyé : la saisie, sans espaces de bord, suivie du contexte. */
export function buildSupportMessage(message: string, context: SupportContext): string {
  return `${message.trim()}${supportContextFooter(context)}`;
}

/**
 * Contrôle côté client, avant l'envoi : la route valide pour de bon (EmailSchema). Assez large pour
 * ne jamais refuser une adresse valide, assez strict pour attraper une faute de frappe évidente.
 */
export function isPlausibleEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** L'envoi. Réseau coupé → ERR_NET_OFFLINE (apiRequest). */
export function postSupportRequest(email: string, message: string, context: SupportContext): Promise<ApiResult<unknown>> {
  return apiRequest('/api/support', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), message: buildSupportMessage(message, context) }),
  });
}

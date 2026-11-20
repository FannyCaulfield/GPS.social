import { NextResponse } from 'next/server';
import { ApiError, isUnavailableError } from '@/lib/api-errors';
import { isOnboardingCallbackPath } from '@/lib/onboarding/callback';
import { authErrorToCode } from '@/lib/onboarding/pendingConnection';

/**
 * Réponse d'un échec sur une route OAuth maison atteinte par NAVIGATION (départ Bluesky, retours
 * Bluesky et Fediverse) : une réponse JSON s'y afficherait telle quelle à la place de l'écran.
 * Quand la connexion vient de l'onboarding v3 — sa page de retour est
 * `/[locale]/onboarding/upload?network=…` —, l'échec est renvoyé sur cette page avec `&error=ERR_…`,
 * comme le font /auth/error et /auth/signin pour les réseaux NextAuth (pendingConnection.ts).
 * Seul ce chemin-là est honoré (pas de redirection ouverte) ; sans lui, la réponse JSON.
 */
export function onboardingErrorResponse(error: ApiError, redirectPath: unknown, origin: string): NextResponse {
  if (!isOnboardingCallbackPath(redirectPath)) return error.toResponse();
  const separator = redirectPath.includes('?') ? '&' : '?';
  // Même base que les renvois « déjà lié » des callbacks : derrière le proxy, l'origine de la
  // requête peut être l'hôte interne.
  return NextResponse.redirect(new URL(`${redirectPath}${separator}error=${error.code}`, process.env.NEXTAUTH_URL || origin));
}

/** Une erreur non classée : la même correspondance que `internalErrorResponse`, en ApiError. */
export function unexpectedApiError(err: unknown, message: string): ApiError {
  if (err instanceof ApiError) return err;
  if (isUnavailableError(err)) return new ApiError(503, 'ERR_SRV_UNAVAILABLE', 'Service temporarily unavailable');
  return new ApiError(500, 'ERR_SRV_INTERNAL', message);
}

/**
 * La page de retour de l'onboarding que porte une adresse — absolue (`https://hôte/fr/onboarding/upload?network=x`,
 * la forme du cookie `next-auth.callback-url`) ou relative (le `state` Bluesky, le cookie Fediverse) —,
 * ou null si ce n'en est pas une. Seule l'adresse exacte de `isOnboardingCallbackPath` passe : pas de
 * redirection ouverte (l'hôte d'une adresse absolue est ignoré, on ne garde que le chemin).
 */
export function onboardingReturnPath(url: unknown): string | null {
  if (typeof url !== 'string' || url === '') return null;
  let path: string;
  try {
    // Une valeur de cookie peut arriver encodée (`https%3A%2F%2F…`).
    const raw = /^(https?%3A|%2F)/i.test(url) ? decodeURIComponent(url) : url;
    const parsed = new URL(raw, 'http://relatif.invalid');
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
  return isOnboardingCallbackPath(path) ? path : null;
}

/**
 * Où envoyer un échec de connexion que le serveur connaît (compte déjà lié à un autre membre, YouTube ou
 * LinkedIn sans session) : **directement sur la page de retour de la connexion**, avec le réseau qu'elle
 * porte (Eurosky compris, que le fournisseur ne distingue pas de Bluesky) et `&error=ERR_…` ;
 * `ConnectionErrorGate` y montre l'écran d'erreur de l'onboarding, ou part sur `/app/error` si la
 * connexion venait de l'app. Sans page de retour valable : `/auth/error?error=<code NextAuth>`,
 * l'aiguillage, qui s'en remet au marqueur de `pendingConnection` (src/lib/onboarding/authReturn.ts).
 * Chemin relatif dans les deux cas.
 */
export function connectionErrorPath(authError: string, returnUrl: unknown): string {
  const path = onboardingReturnPath(returnUrl);
  if (!path) return `/auth/error?error=${encodeURIComponent(authError)}`;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}error=${authErrorToCode(authError)}`;
}

import { getSession } from '@/lib/auth/session';

export function firstParam(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

/**
 * Ce que l'aiguillage doit savoir de la session : seulement `has_onboarded` (rien d'autre ne part
 * au navigateur).
 */
export async function authReturnUser(): Promise<{ has_onboarded: boolean } | null> {
  const session = await getSession();
  return session?.user ? { has_onboarded: Boolean(session.user.has_onboarded) } : null;
}

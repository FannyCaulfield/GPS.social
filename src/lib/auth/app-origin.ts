/**
 * L'adresse publique de l'app, tirée de `NEXTAUTH_URL` (sinon de l'origine donnée en repli) : le
 * domaine n'est écrit nulle part ailleurs. Sert au champ `website` des applications OAuth que nous
 * enregistrons sur les instances Mastodon et Fediverse (passage à gps.social, 20/11/2026).
 */
export function appOrigin(fallback?: string | null): string | null {
  const raw = process.env.NEXTAUTH_URL || fallback
  if (!raw) return null
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
}

/** `website` d'une application enregistrée : l'origine suivie d'un `/`, ou rien. */
export function appWebsite(fallback?: string | null): string | undefined {
  const origin = appOrigin(fallback)
  return origin ? `${origin}/` : undefined
}

/**
 * Le code d'erreur PostgreSQL « colonne inconnue » (42703) : la migration qui ajoute la colonne
 * n'est pas encore passée sur cette base.
 */
export function isUndefinedColumnError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '42703')
}

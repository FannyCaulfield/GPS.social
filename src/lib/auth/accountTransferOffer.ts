import type { NextResponse } from 'next/server'
import {
  ACCOUNT_TRANSFER_COOKIE,
  createTransferProof,
  transferCookieOptions,
  type TransferProofInput,
} from './accountTransferProof'

/**
 * Au refus « compte déjà lié à un autre profil » : la preuve est posée (accountTransferProof.ts) et
 * son cookie part avec la redirection vers l'écran de la connexion. L'adresse de la redirection ne
 * change pas (`…&error=ERR_AUTH_ACCOUNT_ALREADY_LINKED`) : l'écran demande la proposition au serveur
 * (GET /api/auth/transfer) et retombe sur l'erreur d'avant s'il n'y en a pas.
 * Jamais bloquant : une preuve qui ne s'écrit pas laisse l'erreur seule.
 */

const secureCookies = () => process.env.NODE_ENV === 'production'

/** Callback `signIn` de NextAuth (X, Mastodon, YouTube, LinkedIn, Bluesky par l'adapter) : le cookie passe par `next/headers`. */
export async function offerTransferFromSignIn(input: TransferProofInput): Promise<void> {
  try {
    const value = await createTransferProof(input)
    if (!value) return
    const { cookies } = await import('next/headers')
    ;(await cookies()).set(ACCOUNT_TRANSFER_COOKIE, value, transferCookieOptions(secureCookies()))
  } catch {
    // Hors d'une requête (tests) ou Redis absent : l'erreur seule, comme avant.
  }
}

/** Routes maison (retours Bluesky et Fediverse) : le cookie est posé sur la redirection elle-même. */
export async function withTransferOffer(response: NextResponse, input: TransferProofInput): Promise<NextResponse> {
  try {
    const value = await createTransferProof(input)
    if (value) response.cookies.set(ACCOUNT_TRANSFER_COOKIE, value, transferCookieOptions(secureCookies()))
  } catch {
    // Voir plus haut.
  }
  return response
}

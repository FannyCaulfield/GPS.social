import { AuthReturnGate } from '../AuthReturnGate';
import { authReturnUser, firstParam } from '../authReturnProps';

export const dynamic = 'force-dynamic';

/**
 * `/auth/error` — `pages.error` de NextAuth (src/app/auth.config.ts), et les renvois « déjà lié » du
 * callback `signIn` et des routes de callback Bluesky / Fediverse. Pas un écran : un aiguillage vers
 * l'écran d'erreur v3 (src/lib/onboarding/authReturn.ts).
 */
export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <AuthReturnGate
      page="error"
      authError={firstParam(params.error)}
      user={await authReturnUser()}
    />
  );
}

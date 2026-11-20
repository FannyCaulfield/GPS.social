import { AuthReturnGate } from '../AuthReturnGate';
import { authReturnUser, firstParam } from '../authReturnProps';

export const dynamic = 'force-dynamic';

/**
 * `/auth/signin` — `pages.signIn` de NextAuth (src/app/auth.config.ts) : un refus d'autorisation chez
 * le fournisseur (`?error=OAuthCallbackError`), ou une personne sans session. Pas un écran : un
 * aiguillage (src/lib/onboarding/authReturn.ts) — vers l'écran d'erreur v3, ou sans `error` vers
 * `v3EntryTarget`.
 */
export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <AuthReturnGate
      page="signin"
      authError={firstParam(params.error)}
      user={await authReturnUser()}
    />
  );
}

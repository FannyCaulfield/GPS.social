import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { getSession } from '@/lib/auth/session';
import { ZoneIntl } from '@/i18n/ZoneIntl';
import { v3EntryTarget } from '@/lib/v3/entry';

export const dynamic = 'force-dynamic';

/**
 * Garde d'entrée du parcours v3 — ici et nulle part ailleurs (pas dans le
 * middleware global) :
 * - pas de session → l'écran demandé (Landing) ;
 * - session → v3EntryTarget : l'app v3 (/app) si has_onboarded, le choix du réseau sinon.
 *
 * C'est un aiguillage, pas une protection : un layout n'est pas réexécuté lors
 * d'une navigation client.
 */
export default async function OnboardingEntryLayout({ children }: { children: ReactNode }) {
  const session = await getSession();

  if (session?.user) {
    const locale = await getLocale();
    redirect(`/${locale}${v3EntryTarget(session.user)}`);
  }

  // La Landing n'envoie que ses textes (charge, piste 12 : ≈ 2 % du dictionnaire).
  return <ZoneIntl zone="entry">{children}</ZoneIntl>;
}

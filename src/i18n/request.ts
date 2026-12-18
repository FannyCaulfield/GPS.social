import { getRequestConfig } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import { requestTimeZone, TIME_ZONE_COOKIE } from '@/lib/v3/timeZone';
import { builtOverrides, composeMessages, type Messages } from './textOverrides';

/**
 * Les textes d'une requête : `messages/en.json` sous la langue demandée (repli), et par-dessus les
 * textes retouchés dans `/admin/textes` (`docs/etat/ETAT_admin_textes.md`), tels que le build les a
 * écrits (`messages/overrides/`) — jamais lus en base, ni pour un membre ni pour le compte admin.
 */

/** Les textes de chaque langue : fichiers + surcharge du build, calculés une fois par processus. */
const composed = new Map<string, Promise<Messages>>();

export function messagesOf(locale: string): Promise<Messages> {
  let pending = composed.get(locale);
  if (!pending) {
    pending = (async () => {
      const english = (await import(`../../messages/en.json`)).default as Messages;
      const englishOverrides = (await builtOverrides('en')).texts;
      if (locale === 'en') return composeMessages(english, englishOverrides);
      const own = (await import(`../../messages/${locale}.json`)).default as Messages;
      return composeMessages(english, englishOverrides, { messages: own, overrides: (await builtOverrides(locale)).texts });
    })();
    // Une langue sans fichier : pas gardée (le repli se refait, comme avant).
    pending.catch(() => composed.delete(locale));
    composed.set(locale, pending);
  }
  return pending;
}

export default getRequestConfig(async () => {
  const headersList = await headers();
  const locale = headersList.get('X-NEXT-INTL-LOCALE') || 'fr';
  // Le fuseau du navigateur (cookie posé par TimeZoneCookie), sinon l'heure de Paris : les serveurs
  // tournent en UTC (src/lib/v3/timeZone.ts). Transmis aux composants client par NextIntlClientProvider.
  const timeZone = requestTimeZone((await cookies()).get(TIME_ZONE_COOKIE)?.value);

  if (locale === 'en') return { messages: await messagesOf('en'), locale: 'en', timeZone };
  try {
    return { messages: await messagesOf(locale), locale, timeZone };
  } catch (error) {
    console.error(`Failed to load translations for locale ${locale}:`, error);
    // En cas d'erreur, les textes anglais (la langue demandée reste celle de l'interface).
    return { messages: await messagesOf('en'), locale, timeZone };
  }
});

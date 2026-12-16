import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import zoneNamespaces from './zoneNamespaces.generated.json';
import { pickMessages, type MessageTree } from './pickMessages';

export type IntlZone = keyof typeof zoneNamespaces;

/**
 * Le dictionnaire d'une zone de l'app pour ses composants client (charge, piste 12, 16/12/2026). Avant,
 * le layout de `[locale]` envoyait tout `messages/<langue>.json` (≈ 114 ko en français) dans chaque page
 * complète, Landing comprise ; chaque zone n'envoie plus que les namespaces que lit son code client
 * (`src/i18n/clientNamespaces.mjs`, liste régénérée à chaque build). Le layout d'une zone enveloppe TOUT
 * ce qu'il rend : un composant client posé hors de `<ZoneIntl>` n'aurait que le dictionnaire du parent.
 * Les composants serveur (`getTranslations`, `useTranslations` d'un composant serveur) lisent toujours
 * le dictionnaire complet de la requête.
 */
export async function ZoneIntl({ zone, children }: { zone: IntlZone; children: ReactNode }) {
  const [messages, locale] = await Promise.all([getMessages(), getLocale()]);
  return (
    <NextIntlClientProvider locale={locale} messages={pickMessages(messages as MessageTree, zoneNamespaces[zone])}>
      {children}
    </NextIntlClientProvider>
  );
}

/**
 * Le site Umami de l'app : `UMAMI_WEBSITE_ID` (l'Umami installé à côté de l'app, avec `UMAMI_HOST`),
 * sinon le site d'Umami Cloud. Lu par la balise du script (`src/app/[locale]/layout.tsx`) et par le
 * relais (`/api/op/api/send`), qui refuse tout envoi pour un autre site.
 */
const UMAMI_CLOUD_WEBSITE_ID = '7cf60f23-a610-4b31-839f-418e1ea9516f';

export function umamiWebsiteId(): string {
  return process.env.UMAMI_WEBSITE_ID?.trim() || UMAMI_CLOUD_WEBSITE_ID;
}

/**
 * Accompagnement personnalisé : les comptes du bot que le membre suit pour recevoir ses messages
 * privés, nommés et liés sur l'écran. Lus sur le serveur : `BLUESKY_BOT_USERNAME` (déjà lue par
 * l'app, `blueskyServices.followBot`) et `MASTODON_BOT_ACCT` (`compte@instance`). Absente : l'écran
 * dit « le compte GPS.social », sans lien.
 */

export type BotAccount = { label: string; href: string };

export function blueskyBotAccount(handle = process.env.BLUESKY_BOT_USERNAME): BotAccount | null {
  const clean = handle?.trim().replace(/^@/, '');
  if (!clean || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean)) return null;
  return { label: `@${clean}`, href: `https://bsky.app/profile/${clean}` };
}

export function mastodonBotAccount(acct = process.env.MASTODON_BOT_ACCT): BotAccount | null {
  const match = acct?.trim().replace(/^@/, '').match(/^([a-z0-9_]+)@([a-z0-9.-]+\.[a-z]{2,})$/i);
  if (!match) return null;
  const [, user, host] = match;
  return { label: `@${user}@${host}`, href: `https://${host}/@${user}` };
}

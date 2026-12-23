/**
 * Ce que la personne écrit dans la carte de connexion, compris le plus largement possible : du 20/11
 * au 23/12/2026, une saisie refusée était la première cause de départ avant la connexion
 * (« @marie@mastodon.social » donné pour une adresse mal écrite). Fonctions pures, testées dans
 * unit/onboarding/connect-input.test.ts.
 */

/** Serveurs proposés sans rien taper : les plus présents chez les membres (relevé du 23/12/2026). */
export const MASTODON_TOP_SERVERS = ['mastodon.social', 'piaille.fr', 'mamot.fr', 'framapiaf.org'] as const;

// Un nom d'hôte, au moins un point, rien d'autre.
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

// Un pseudo sans son serveur (« marie », « marie_d »).
const BARE_NAME_PATTERN = /^[\p{L}\p{N}_.-]*$/u;

// Un pseudo copié depuis un réseau emporte souvent des marques de direction, invisibles.
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

const PROFILE_LINK = /^(?:https?:\/\/)?(?:www\.)?bsky\.app(?:\/profile\/([^/?#]+))?(?:[/?#].*)?$/;

const HOSTED_BLUESKY = /(?:^|\.)(bsky|eurosky)\.social$/;

/** Sans espaces autour ni caractères invisibles, en minuscules. */
function clean(raw: string): string {
  return raw.replace(INVISIBLE, '').trim().toLowerCase();
}

/** « https://exemple.fr/@marie?x » → « exemple.fr ». */
function withoutLink(value: string): string {
  return value.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
}

/** Un compte Bluesky écrit dans une carte Mastodon ou Fediverse. `handle` null : le serveur seul (« bsky.social »). */
export type BlueskyAccount = { networkId: 'bluesky' | 'eurosky'; handle: string | null };

export type InstanceInput =
  | { kind: 'host'; host: string; /** Lu dans un pseudo complet ou un lien, pas donné tel quel. */ extracted: boolean }
  | { kind: 'empty' }
  /** Un pseudo sans son serveur. */
  | { kind: 'missing_server' }
  | { kind: 'bluesky'; account: BlueskyAccount }
  | { kind: 'invalid' };

/** Pseudo complet, serveur ou lien de profil → le serveur Mastodon / Fediverse. */
export function parseInstanceInput(raw: string): InstanceInput {
  const value = clean(raw);
  if (value === '') return { kind: 'empty' };

  const link = PROFILE_LINK.exec(value);
  if (link) return { kind: 'bluesky', account: { networkId: 'bluesky', handle: link[1]?.includes('.') ? link[1] : null } };

  const account = withoutLink(value).replace(/^@/, '');
  const at = account.lastIndexOf('@');
  const host = account.slice(at + 1);

  if (!host.includes('.')) return BARE_NAME_PATTERN.test(host) ? { kind: 'missing_server' } : { kind: 'invalid' };
  if (!HOST_PATTERN.test(host)) return { kind: 'invalid' };

  const hosted = HOSTED_BLUESKY.exec(host);
  if (hosted) {
    const networkId = hosted[1] === 'eurosky' ? 'eurosky' : 'bluesky';
    return { kind: 'bluesky', account: { networkId, handle: host === hosted[0] ? null : host } };
  }
  return { kind: 'host', host, extracted: host !== value };
}

/**
 * Ce que l'on cherche dans la liste des serveurs pendant la saisie. Rien dès qu'il y a un « @ » : la
 * personne écrit son pseudo, le serveur s'y lit tout seul, la liste ne ferait que gêner (Fanny, 23/12).
 */
export function serverNeedle(raw: string): string {
  const value = withoutLink(clean(raw));
  return value.includes('@') ? '' : value;
}

/** Pseudo Bluesky ou lien de profil → le pseudo. Null : vide. Un « @ » restant = un e-mail ou un pseudo Mastodon. */
export function cleanBlueskyHandle(raw: string): string | null {
  const value = clean(raw);
  const link = PROFILE_LINK.exec(value);
  const handle = (link ? (link[1] ?? '') : withoutLink(value)).replace(/^@/, '');
  return handle === '' ? null : handle;
}

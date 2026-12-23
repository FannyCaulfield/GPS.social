/**
 * Les serveurs chez qui une connexion Bluesky peut partir SANS pseudo : la personne l'écrit là-bas
 * (`client.authorize` accepte l'adresse d'un serveur à la place d'un pseudo). Liste fermée, désignée
 * par un nom : l'adresse n'est jamais lue dans l'URL.
 */
export const BLUESKY_LOGIN_SERVERS = {
  bluesky: 'https://bsky.social',
  eurosky: 'https://eurosky.social',
} as const;

export type BlueskyLoginServer = keyof typeof BLUESKY_LOGIN_SERVERS;

export const BLUESKY_LOGIN_SERVER_IDS = ['bluesky', 'eurosky'] as const satisfies readonly BlueskyLoginServer[];

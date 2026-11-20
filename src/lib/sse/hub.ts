import type Redis from 'ioredis';
import logger from '@/lib/log_utils';
import type { SSEEvent } from './constants';

/**
 * Le registre des flux SSE d'un processus (V3-09) : UN seul abonné Redis par processus, qui
 * distribue chaque message aux flux ouverts — avant, chaque flux (anonyme compris) ouvrait sa propre
 * connexion Redis, sans plafond.
 *
 * Plafond de flux ouverts en même temps, par client : `MAX_STREAMS_PER_PERSON` pour une personne
 * connectée (plusieurs onglets, plusieurs appareils ; un onglet en ouvre jusqu'à 5 quand tout tourne
 * à la fois), `MAX_STREAMS_PER_ANONYMOUS` par adresse pour un anonyme. Au-delà, la route refuse
 * (429) ; les écrans ont tous une relecture régulière en repli.
 */
export const MAX_STREAMS_PER_PERSON = 10;
export const MAX_STREAMS_PER_ANONYMOUS = 5;

/** La clé du plafond : la personne, sinon l'adresse (`clientIp`). */
export function sseClientKey(userId: string | null, ip: string): { key: string; max: number } {
  return userId
    ? { key: `user:${userId}`, max: MAX_STREAMS_PER_PERSON }
    : { key: `ip:${ip}`, max: MAX_STREAMS_PER_ANONYMOUS };
}

/**
 * Ce qu'un flux reçoit (filtre par destinataire, inchangé) : un événement adressé à une autre
 * personne, un job de follow ou de retrait sans destinataire, un événement personnel pour un anonyme
 * ne partent pas.
 */
export function sseDeliverable(event: SSEEvent, userId: string | null): boolean {
  // If event has userId and it doesn't match current user, skip
  if (event.userId && event.userId !== userId) return false;
  // Un job de follow ou de retrait appartient à une personne : sans destinataire, l'événement n'est remis à personne.
  if ((event.type === 'followJob' || event.type === 'unfollowJob') && !event.userId) return false;
  // For user-specific event types, only send to authenticated users
  if ((event.type === 'followers' || event.type === 'followings' || event.type === 'stats:user' || event.type === 'followJob' || event.type === 'unfollowJob') && !userId) {
    return false;
  }
  return true;
}

/** Ce que le registre attend de l'abonné Redis (un client ioredis, ou un faux dans les tests). */
export type SseSubscriber = Pick<Redis, 'subscribe' | 'on'>;

export interface SseStream {
  /** Libère la place ; sans effet au deuxième appel. */
  close(): void;
}

export interface SseHub {
  /** Ouvre un flux (null si le plafond de ce client est atteint) ; `deliver` reçoit les événements qui lui sont destinés. */
  open(client: { key: string; max: number }, userId: string | null, deliver: (event: SSEEvent) => void): SseStream | null;
  /** L'abonnement au canal, fait une fois par processus (refait après un échec). */
  ready(): Promise<void>;
  /** Flux ouverts : au total, et pour un client. */
  size(key?: string): number;
}

export function createSseHub(createSubscriber: () => SseSubscriber, channel: string): SseHub {
  const streams = new Map<number, { userId: string | null; deliver: (event: SSEEvent) => void }>();
  const perClient = new Map<string, number>();
  let nextId = 1;
  let subscriber: SseSubscriber | null = null;
  let subscribed: Promise<void> | null = null;

  function dispatch(message: string) {
    let event: SSEEvent;
    try {
      event = JSON.parse(message);
    } catch (parseError) {
      logger.logError('SSE', 'Failed to parse message', parseError instanceof Error ? parseError.message : String(parseError), 'system');
      return;
    }
    for (const stream of streams.values()) {
      if (!sseDeliverable(event, stream.userId)) continue;
      try {
        stream.deliver(event);
      } catch {
        // Un flux fermé entre-temps : sa fermeture le retire du registre.
      }
    }
  }

  function ready(): Promise<void> {
    if (!subscriber) {
      subscriber = createSubscriber();
      subscriber.on('message', (_channel: string, message: string) => dispatch(message));
      // ioredis se reconnecte et se réabonne seul : les flux restent ouverts.
      subscriber.on('error', (error: Error) => {
        logger.logError('SSE', 'Redis subscriber error', error.message, 'system');
      });
    }
    if (!subscribed) {
      subscribed = Promise.resolve(subscriber.subscribe(channel)).then(
        () => undefined,
        (error) => {
          subscribed = null;
          throw error;
        },
      );
    }
    return subscribed;
  }

  function open(client: { key: string; max: number }, userId: string | null, deliver: (event: SSEEvent) => void): SseStream | null {
    const count = perClient.get(client.key) ?? 0;
    if (count >= client.max) return null;
    perClient.set(client.key, count + 1);
    const id = nextId++;
    streams.set(id, { userId, deliver });
    let closed = false;
    return {
      close() {
        if (closed) return;
        closed = true;
        streams.delete(id);
        const left = (perClient.get(client.key) ?? 1) - 1;
        if (left > 0) perClient.set(client.key, left);
        else perClient.delete(client.key);
      },
    };
  }

  return {
    open,
    ready,
    size: (key) => (key === undefined ? streams.size : perClient.get(key) ?? 0),
  };
}

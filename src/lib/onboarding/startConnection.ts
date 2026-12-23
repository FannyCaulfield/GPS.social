import { signIn } from 'next-auth/react';
import type { BlueskyLoginServer } from '@/lib/auth/bluesky-login-servers';
import { onboardingCallbackUrl } from './callback';
import { cleanBlueskyHandle, parseInstanceInput } from './connectInput';
import type { OnboardingNetworkId } from './networks';
import { markPendingConnection } from './pendingConnection';

export type StartConnectionOptions = {
  /** Locale courante : sert à construire le `callbackUrl` par défaut. */
  locale: string;
  /** Où revenir une fois la connexion faite. Défaut : `/[locale]/onboarding/upload?network=<id>`. */
  callbackUrl?: string;
  /** Saisie du BottomCard : instance (flow `instance`) ou identifiant (flow `handle`). Absent en flow `direct`. */
  input?: string;
  /**
   * Bluesky et Eurosky : partir chez le serveur du réseau sans pseudo, la personne l'écrit là-bas.
   * `input` est alors ignoré.
   */
  atServer?: boolean;
};

/**
 * Erreurs détectées AVANT de quitter l'écran. Celles du fournisseur, après redirection, arrivent
 * sur /auth/error ou /auth/signin, qui les renvoient vers la page de retour (pendingConnection.ts).
 */
export type StartConnectionError =
  /** Rien d'écrit. */
  | 'empty'
  /** Un pseudo sans son serveur (« marie »). */
  | 'instance_missing'
  /** Un compte Bluesky ou Eurosky dans une carte Mastodon ou Fediverse. */
  | 'bluesky_account'
  | 'instance_format'
  | 'instance_invalid'
  | 'instance_unreachable'
  /** Instance déjà connue de l'app qui ne répond pas : l'adresse est bonne, c'est une panne. */
  | 'instance_down'
  | 'handle_invalid'
  /** Un e-mail ou un pseudo Mastodon à la place du pseudo Bluesky. */
  | 'handle_not_bluesky'
  | 'handle_incomplete'
  | 'rate_limited'
  | 'unknown';

export type StartConnectionResult =
  /** Le navigateur part chez le fournisseur : l'écran n'a plus rien à faire. */
  | { status: 'redirecting' }
  | { status: 'error'; error: StartConnectionError }
  /** Réseau pas encore branché. Plus aucun depuis le 21/09/2026 (Fediverse branché) ; gardé pour le prochain. */
  | { status: 'not_wired' };

/**
 * Point d'entrée unique d'une connexion depuis l'écran « choix du réseau ». Reprend les flux du
 * front actuel (src/app/_components/logins/), sans leurs composants :
 * - twitter  : signIn NextAuth (OAuth) ;
 * - mastodon : vérification de l'instance, puis signIn NextAuth avec l'instance en paramètre
 *   (src/app/auth.ts reconfigure le provider pour cette instance) ;
 * - bluesky, eurosky : route OAuth atproto maison, le handle désigne le serveur — Eurosky est le
 *   même flux avec un handle hébergé chez Eurosky ; avec `atServer`, on part chez le serveur du
 *   réseau sans handle ;
 * - youtube, linkedin : signIn NextAuth (OAuth), liaison à une session ouverte SEULEMENT. L'écran
 *   ne montre ces cartes que session ouverte (`linkOnly`) ; src/app/auth.config.ts refuse de toute
 *   façon une connexion sans session (`LinkRequiresAccount`) ;
 * - fediverse : route OAuth maison (`/api/auth/fediverse/init`), l'instance désigne le serveur ;
 *   compte enregistré en `mastodon` (même protocole).
 * Liaison à une session ouverte (« Ajouter un autre réseau ») : faite côté serveur à partir du
 * cookie de session, rien à transmettre d'ici.
 *
 * Tout départ vers le fournisseur pose le marqueur de `pendingConnection` : c'est lui qui ramène
 * une erreur de retour sur la page de l'onboarding. Le poser sur un départ qui échoue ensuite
 * (saisie refusée, instance muette) est sans effet : il expire au bout de 15 minutes, et l'écran
 * « compte connecté » l'efface.
 */
export async function startConnection(
  networkId: OnboardingNetworkId,
  { locale, callbackUrl = onboardingCallbackUrl(locale, networkId), input = '', atServer = false }: StartConnectionOptions,
): Promise<StartConnectionResult> {
  markPendingConnection(networkId);
  switch (networkId) {
    case 'twitter':
      return startOAuth('twitter', { locale, callbackUrl });
    case 'mastodon':
      return startMastodon(input, { locale, callbackUrl });
    case 'bluesky':
    case 'eurosky':
      return atServer ? startBlueskyAtServer(networkId, callbackUrl) : startBluesky(networkId, input, callbackUrl);
    case 'youtube':
    case 'linkedin':
      return startOAuth(networkId, { locale, callbackUrl });
    case 'fediverse':
      return startFediverse(input, callbackUrl);
  }
}

/* ── OAuth NextAuth (Twitter, Mastodon, YouTube, LinkedIn) ───────────────── */

async function startOAuth(
  provider: 'twitter' | 'mastodon' | 'youtube' | 'linkedin',
  { locale, callbackUrl }: { locale: string; callbackUrl: string },
  authorizationParams?: Record<string, string>,
): Promise<StartConnectionResult> {
  try {
    const result = await signIn(provider, { redirect: false, callbackUrl }, authorizationParams);
    if (result?.url) {
      window.location.assign(result.url);
      return { status: 'redirecting' };
    }
    // Refus de NextAuth avant tout départ (configuration, provider mal réglé) : même page
    // d'erreur que les échecs survenus chez le fournisseur, comme le front actuel.
    const error = result?.error ?? 'Default';
    window.location.assign(`/${locale}/auth/error?error=${encodeURIComponent(error)}`);
    return { status: 'redirecting' };
  } catch (error) {
    console.error(`[onboarding] signIn ${provider} a échoué`, error);
    return { status: 'error', error: 'unknown' };
  }
}

/* ── Mastodon ────────────────────────────────────────────────────────────── */

/** Le serveur lu dans la saisie (Mastodon, Fediverse), ou pourquoi on ne le trouve pas. */
function readInstance(input: string): { host: string } | { error: StartConnectionError } {
  const parsed = parseInstanceInput(input);
  switch (parsed.kind) {
    case 'host':
      return { host: parsed.host };
    case 'empty':
      return { error: 'empty' };
    case 'missing_server':
      return { error: 'instance_missing' };
    case 'bluesky':
      return { error: 'bluesky_account' };
    case 'invalid':
      return { error: 'instance_format' };
  }
}

// Codes de /api/auth/mastodon/verify.
const VERIFY_ERRORS: Record<string, StartConnectionError> = {
  INVALID_INPUT: 'instance_format',
  INSTANCE_INVALID: 'instance_invalid',
  INSTANCE_ERROR: 'instance_unreachable',
  INSTANCE_UNREACHABLE: 'instance_unreachable',
};

async function startMastodon(
  input: string,
  options: { locale: string; callbackUrl: string },
): Promise<StartConnectionResult> {
  const read = readInstance(input);
  if ('error' in read) return { status: 'error', error: read.error };
  const instance = read.host;

  // Vérifier l'instance AVANT l'OAuth : sinon une faute de frappe part vers un flux cassé.
  try {
    const response = await fetch('/api/auth/mastodon/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instance }),
    });
    if (response.status === 429) return { status: 'error', error: 'rate_limited' };
    const verdict: { valid?: boolean; error?: string; known?: boolean } = await response.json();
    if (!verdict.valid) {
      const error = VERIFY_ERRORS[verdict.error ?? ''] ?? 'unknown';
      return { status: 'error', error: error === 'instance_unreachable' && verdict.known ? 'instance_down' : error };
    }
  } catch (error) {
    console.error('[onboarding] vérification de l\'instance Mastodon impossible', error);
    return { status: 'error', error: 'unknown' };
  }

  return startOAuth('mastodon', options, { instance });
}

/* ── Bluesky, Eurosky ────────────────────────────────────────────────────── */

// Même règle que /api/auth/bluesky/oauth : vérifiée ici pour afficher l'erreur sous le champ,
// plutôt que de laisser la route répondre une 400 en JSON à la place de l'écran.
const HANDLE_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i;

function startBluesky(networkId: 'bluesky' | 'eurosky', input: string, callbackUrl: string): StartConnectionResult {
  let handle = cleanBlueskyHandle(input);
  if (handle === null) return { status: 'error', error: 'empty' };
  if (handle.includes('@')) return { status: 'error', error: 'handle_not_bluesky' };
  if (!handle.includes('.')) {
    // La route complète un pseudo nu en « .bsky.social » : juste pour Bluesky, faux pour Eurosky.
    if (networkId === 'eurosky') return { status: 'error', error: 'handle_incomplete' };
    handle = `${handle}.bsky.social`;
  }
  if (handle.length > 253 || !HANDLE_PATTERN.test(handle)) return { status: 'error', error: 'handle_invalid' };

  return leaveForBluesky({ handle }, callbackUrl);
}

/** Sans pseudo : le serveur du réseau le demande lui-même (ou l'e-mail). La route tient la liste des serveurs. */
function startBlueskyAtServer(networkId: BlueskyLoginServer, callbackUrl: string): StartConnectionResult {
  return leaveForBluesky({ server: networkId }, callbackUrl);
}

function leaveForBluesky(target: { handle: string } | { server: BlueskyLoginServer }, callbackUrl: string): StartConnectionResult {
  // Le state ne porte QUE la page de retour. Surtout pas d'identifiant utilisateur : la route
  // callback lie le compte à la session ouverte d'après le cookie.
  const state = btoa(JSON.stringify({ redirect: callbackUrl }));
  window.location.assign(`/api/auth/bluesky/oauth?${new URLSearchParams({ ...target, state })}`);
  return { status: 'redirecting' };
}

/* ── Fediverse (Pixelfed, Misskey, Pleroma…) ─────────────────────────────── */

// Codes de POST /api/auth/fediverse/init.
const FEDIVERSE_INIT_ERRORS: Record<string, StartConnectionError> = {
  ERR_FEDI_HANDLE_INVALID: 'instance_format',
  ERR_FEDI_UNREACHABLE: 'instance_unreachable',
  ERR_SRV_RATE_LIMITED: 'rate_limited',
};

/**
 * Route OAuth maison (`/api/auth/fediverse/init`) : elle résout l'instance, y enregistre
 * l'application si besoin, pose le cookie PKCE et rend l'URL d'autorisation. Le champ s'appelle
 * `handle` mais une instance seule convient. Le compte est ensuite enregistré en `mastodon` (voir
 * networks.ts) ; la liaison se fait côté serveur, à la session ouverte.
 */
async function startFediverse(input: string, callbackUrl: string): Promise<StartConnectionResult> {
  const read = readInstance(input);
  if ('error' in read) return { status: 'error', error: read.error };
  const instance = read.host;

  try {
    const response = await fetch('/api/auth/fediverse/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: instance, redirect: false, redirectTo: callbackUrl }),
    });
    const body: { authorizationUrl?: string; code?: string; known?: boolean } = await response.json().catch(() => ({}));
    if (!response.ok || !body.authorizationUrl) {
      if (response.status === 429) return { status: 'error', error: 'rate_limited' };
      const error = FEDIVERSE_INIT_ERRORS[body.code ?? ''] ?? 'unknown';
      return { status: 'error', error: error === 'instance_unreachable' && body.known ? 'instance_down' : error };
    }
    window.location.assign(body.authorizationUrl);
    return { status: 'redirecting' };
  } catch (error) {
    console.error('[onboarding] init Fediverse impossible', error);
    return { status: 'error', error: 'unknown' };
  }
}

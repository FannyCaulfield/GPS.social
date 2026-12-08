#!/usr/bin/env node
/**
 * Badge « Certifié » / « Vérifié » (07/12) : relit les preuves des comptes Bluesky et Mastodon LIÉS
 * de tous les membres, par les API publiques, sans jeton ni connexion des membres — le rattrapage des
 * membres déjà inscrits, puis, chaque nuit, ce qui change (une certification retirée ou nouvelle, un
 * lien vérifié en plus). Ce que l'app fait à chaque connexion (`recordAccountProfile`), pour tous.
 *
 * - Bluesky : `app.bsky.actor.getProfiles` sur public.api.bsky.app, 25 comptes par appel
 *   (`verification`, qui nomme d'ordinaire le certificateur ; le pseudo) ; un certificateur sans nom
 *   l'est par son profil, une fois.
 * - Mastodon : `GET https://<instance>/api/v1/accounts/lookup?acct=<pseudo>` (`fields[].verified_at`),
 *   un appel par compte ; une instance à la fois reçoit au plus un appel par seconde, plusieurs
 *   instances en parallèle ; l'instance passe la garde SSRF de l'app ; l'id rendu doit être celui du
 *   compte lié.
 * - Écrit SEULEMENT `metadata.profile.proofs` (le nom et la photo ne sont pas touchés), et seulement
 *   si elles changent. Un compte qui ne se lit pas (instance en panne, compte disparu, lecture refusée)
 *   garde ses preuves.
 * - Règles : celles de l'app (`src/lib/v3/memberBadge.ts`, importé tel quel : Node ≥ 22.18, qui lit
 *   le TypeScript sans compilation).
 * - Aucune donnée personnelle dans la sortie : des comptes, par réseau.
 * - Les personnes morales (`consent.public_accounts`, 08/12) : les mêmes lectures, par leurs colonnes
 *   (`bluesky_id`, sinon `bluesky_username` ; `mastodon_username` sur `mastodon_instance`, le pseudo
 *   rendu vérifié) ; les preuves vont dans
 *   `network.public_account_proofs` (migration 179 : sans elle, cette passe est sautée, le reste tourne).
 *
 * Usage (sur le serveur de l'app, depuis son dossier ; `env -u POSTGRES_PASSWORD` : voir MCO §2.1) :
 *   env -u POSTGRES_PASSWORD node --env-file=.env.local src/scripts/badges-rattrapage.mjs --dry-run
 *   env -u POSTGRES_PASSWORD node --env-file=.env.local src/scripts/badges-rattrapage.mjs
 * Options : --dry-run (lit et compte, n'écrit rien) ; --network=bluesky|mastodon (un seul réseau) ;
 * --who=members|public (les membres seuls, ou les personnes morales seules ; par défaut les deux) ;
 * --limit=N (les N premiers comptes de chaque passe, pour un essai).
 */

import pg from 'pg';

let rules;
let guard;
try {
  rules = await import('../lib/v3/memberBadge.ts');
  guard = await import('../lib/validation/mastodon-host.ts');
} catch (error) {
  console.error(`✗ Les règles de l'app ne se chargent pas (Node ≥ 22.18 requis, ici ${process.version}) : ${error.message}`);
  process.exit(2);
}
const { blueskyActor, blueskyCertifications, blueskyHandleDomain, mastodonAccountMatches, mastodonVerifiedDomains, proofsToStore } = rules;
const { assertSafeInstanceUrl } = guard;

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value] = arg.replace(/^--/, '').split('=');
  return [key, value ?? true];
}));
const DRY_RUN = args.has('dry-run');
const ONLY = args.get('network') ?? null;
const LIMIT = args.has('limit') ? Number(args.get('limit')) : null;
const WHO = args.get('who') ?? null;
if (ONLY && ONLY !== 'bluesky' && ONLY !== 'mastodon') { console.error('✗ --network=bluesky|mastodon'); process.exit(2); }
if (WHO && WHO !== 'members' && WHO !== 'public') { console.error('✗ --who=members|public'); process.exit(2); }
if (LIMIT !== null && !(LIMIT > 0)) { console.error('✗ --limit=N, N > 0'); process.exit(2); }

const PUBLIC_API = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles';
const USER_AGENT = 'GPS.social badges';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const client = new pg.Client({
  host: process.env.PGBOUNCER_HOST || process.env.POSTGRES_HOST || 'pgbouncer',
  port: parseInt(process.env.PGBOUNCER_PORT || process.env.POSTGRES_PORT || '6432', 10),
  database: process.env.POSTGRES_DB || 'nexus',
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  connectionTimeoutMillis: 30000,
});

/** Les comptes liés (présents dans social_accounts du membre), comme network.member_identity_accounts. */
async function linkedAccounts(network) {
  const result = await client.query(
    `SELECT a.id, a.platform_account_id AS account_id, a.platform_account_id AS actor, s.username, coalesce(s.instance, '') AS instance,
            a.metadata -> 'profile' -> 'proofs' AS proofs
     FROM identity.platform_accounts a
     JOIN identity.identities i ON i.id = a.identity_id AND i.app_user_id IS NOT NULL
     JOIN LATERAL (
       SELECT sa.username, sa.instance FROM "next-auth".social_accounts sa
       WHERE sa.user_id = i.app_user_id AND sa.provider = a.platform AND sa.provider_account_id = a.platform_account_id
         AND (a.platform <> 'mastodon' OR coalesce(sa.instance, '') = a.platform_instance)
       ORDER BY sa.created_at LIMIT 1
     ) s ON true
     WHERE a.platform = $1
     ORDER BY a.id
     ${LIMIT ? 'LIMIT ' + LIMIT : ''}`,
    [network],
  );
  return result.rows;
}

/**
 * Les personnes morales qui ont un compte sur ce réseau, avec leurs preuves gardées (179).
 * `actor` : le DID, sinon le pseudo Bluesky. Mastodon : pas d'`account_id` — un id Mastodon ne vaut que sur
 * l'instance qui l'a donné, et `mastodon_id` peut venir d'une autre ; le pseudo rendu par sa propre
 * instance suffit à dire que c'est le bon compte.
 */
async function publicAccounts(network) {
  const result = network === 'bluesky'
    ? await client.query(
      `SELECT pa.id, NULL::text AS account_id,
              coalesce(nullif(btrim(pa.bluesky_id), ''), nullif(ltrim(btrim(pa.bluesky_username), '@'), '')) AS actor,
              NULL::text AS username, '' AS instance, p.proofs
       FROM consent.public_accounts pa
       LEFT JOIN network.public_account_proofs p ON p.public_account_id = pa.id AND p.network = 'bluesky'
       WHERE coalesce(nullif(btrim(pa.bluesky_id), ''), nullif(btrim(pa.bluesky_username), '')) IS NOT NULL
       ORDER BY pa.id
       ${LIMIT ? 'LIMIT ' + LIMIT : ''}`)
    : await client.query(
      `SELECT pa.id, NULL::text AS account_id, NULL::text AS actor,
              btrim(pa.mastodon_username) AS username, lower(btrim(pa.mastodon_instance)) AS instance, p.proofs
       FROM consent.public_accounts pa
       LEFT JOIN network.public_account_proofs p ON p.public_account_id = pa.id AND p.network = 'mastodon'
       WHERE nullif(btrim(pa.mastodon_username), '') IS NOT NULL AND nullif(btrim(pa.mastodon_instance), '') IS NOT NULL
       ORDER BY pa.id
       ${LIMIT ? 'LIMIT ' + LIMIT : ''}`);
  return result.rows;
}

function outcome(row, proofs) {
  const before = row.proofs ? JSON.stringify(row.proofs) : null;
  const after = proofs ? JSON.stringify(proofs) : null;
  if (before === after) return { result: 'same', after };
  return { result: !before ? 'added' : !after ? 'removed' : 'changed', after };
}

/** Écrit les preuves d'une personne morale si elles changent (une ligne de 179 par réseau). */
function savePublic(network) {
  return async (row, proofs) => {
    const { result, after } = outcome(row, proofs);
    if (result !== 'same' && !DRY_RUN) {
      if (after) {
        await client.query(
          `INSERT INTO network.public_account_proofs (public_account_id, network, proofs, checked_at)
           VALUES ($1, $2, $3::jsonb, now())
           ON CONFLICT (public_account_id, network) DO UPDATE SET proofs = EXCLUDED.proofs, checked_at = now()`,
          [row.id, network, after],
        );
      } else {
        await client.query('DELETE FROM network.public_account_proofs WHERE public_account_id = $1 AND network = $2', [row.id, network]);
      }
    }
    return result;
  };
}

/** Écrit les preuves d'un compte de membre si elles changent ; rend l'issue pour le compte rendu. */
async function save(row, proofs) {
  const { result, after } = outcome(row, proofs);
  if (result === 'same') return 'same';
  if (!DRY_RUN) {
    await client.query(
      `UPDATE identity.platform_accounts
       SET metadata = jsonb_set(coalesce(metadata, '{}'::jsonb), '{profile}',
         (coalesce(metadata -> 'profile', '{}'::jsonb) - 'proofs')
           || CASE WHEN $2::jsonb IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('proofs', $2::jsonb) END)
       WHERE id = $1`,
      [row.id, after],
    );
  }
  return result;
}

function tally() {
  return { accounts: 0, read: 0, unread: 0, same: 0, added: 0, changed: 0, removed: 0, certified: 0, verified: 0 };
}
function count(stats, outcome, proofs) {
  stats.read += 1;
  stats[outcome] += 1;
  if (proofs?.certifications?.length) stats.certified += 1;
  else if (proofs?.domains?.length) stats.verified += 1;
}

async function getProfiles(actors) {
  const url = new URL(PUBLIC_API);
  for (const actor of actors) url.searchParams.append('actors', actor);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: 'error', headers: { 'User-Agent': USER_AGENT } });
      if (response.status === 429) { await sleep(Number(response.headers.get('retry-after') ?? 30) * 1000); continue; }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()).profiles ?? [];
    } catch {
      await sleep(2000 * (attempt + 1));
    }
  }
  return null;
}

async function runBluesky(rows, write) {
  const stats = tally();
  stats.accounts = rows.length;
  const found = new Map(); // par DID et par pseudo (une personne morale sans DID connu)
  const readable = rows.map((row) => ({ row, actor: blueskyActor(row.actor) }));
  const actors = [...new Set(readable.map((r) => r.actor).filter(Boolean))];
  for (let start = 0; start < actors.length; start += 25) {
    const profiles = await getProfiles(actors.slice(start, start + 25));
    if (profiles) {
      for (const profile of profiles) {
        if (typeof profile?.did !== 'string') continue;
        found.set(profile.did, profile);
        if (typeof profile.handle === 'string') found.set(profile.handle.toLowerCase(), profile);
      }
    }
    await sleep(200); // 5 appels par seconde au plus : loin des limites de l'API publique
  }
  // Les certificateurs que la réponse ne nomme pas, nommés une fois pour tous.
  const issuers = new Map();
  const issuerDids = [...new Set([...found.values()].flatMap((p) => blueskyCertifications(p.verification ?? null).filter((c) => !c.issuer).map((c) => c.issuerDid)))];
  for (let start = 0; start < issuerDids.length; start += 25) {
    for (const p of (await getProfiles(issuerDids.slice(start, start + 25))) ?? []) {
      if (typeof p?.did === 'string') issuers.set(p.did, { name: typeof p.displayName === 'string' ? p.displayName : null, handle: typeof p.handle === 'string' ? p.handle : null });
    }
  }
  for (const { row, actor } of readable) {
    const profile = actor ? found.get(actor) : null;
    if (!profile) { stats.unread += 1; continue; } // compte supprimé, suspendu, ou appel en échec : rien ne change
    const proofs = proofsToStore({
      certifications: blueskyCertifications(profile.verification ?? null).map((c) => ({ ...c, issuer: c.issuer ?? issuers.get(c.issuerDid) ?? null })),
      handleDomain: blueskyHandleDomain(profile.handle),
    });
    count(stats, await write(row, proofs), proofs);
  }
  return stats;
}

/**
 * Le compte du pseudo sur son instance, seulement si c'est bien lui : même id quand il est connu
 * (un membre), sinon même pseudo, local à l'instance (une personne morale).
 */
async function lookupMastodon(host, row) {
  const username = String(row.username ?? '').replace(/^@/, '').split('@')[0];
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(username)) return null;
  const url = `https://${host}/api/v1/accounts/lookup?acct=${encodeURIComponent(username)}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } });
      if (response.status === 429) {
        const reset = Date.parse(response.headers.get('x-ratelimit-reset') ?? '');
        await sleep(Math.min(Math.max(Number.isNaN(reset) ? 60000 : reset - Date.now(), 1000), 5 * 60000));
        continue;
      }
      if (!response.ok) return null; // 401 (lecture publique fermée), 404, 410, 5xx : on ne sait pas
      const account = await response.json();
      // Un autre compte au même pseudo (membre : l'id change) : rien.
      return mastodonAccountMatches(account, { username, accountId: row.account_id }) ? account : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function runMastodon(rows, write) {
  const stats = tally();
  stats.accounts = rows.length;
  const byInstance = new Map();
  for (const row of rows) {
    const list = byInstance.get(row.instance) ?? [];
    list.push(row);
    byInstance.set(row.instance, list);
  }
  let skippedInstances = 0;
  const queue = [...byInstance.entries()].sort((a, b) => b[1].length - a[1].length); // les grosses d'abord
  async function worker() {
    for (;;) {
      const next = queue.shift();
      if (!next) return;
      const [instance, list] = next;
      let host;
      try {
        host = await assertSafeInstanceUrl(instance);
      } catch {
        skippedInstances += 1;
        stats.unread += list.length;
        continue;
      }
      let failuresInARow = 0;
      for (const row of list) {
        if (failuresInARow >= 5) { stats.unread += 1; continue; } // instance en panne : on ne l'insiste pas
        const account = await lookupMastodon(host, row);
        if (!account) { failuresInARow += 1; stats.unread += 1; await sleep(1000); continue; }
        failuresInARow = 0;
        const proofs = proofsToStore({ linkDomains: mastodonVerifiedDomains(account.fields) });
        count(stats, await write(row, proofs), proofs);
        await sleep(1000); // une instance : un appel par seconde au plus
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  return { ...stats, instances: byInstance.size, skippedInstances };
}

const started = Date.now();
await client.connect();
try {
  const report = {};
  const wants = (network) => !ONLY || ONLY === network;
  if (WHO !== 'public') {
    if (wants('bluesky')) report.bluesky = await runBluesky(await linkedAccounts('bluesky'), save);
    if (wants('mastodon')) report.mastodon = await runMastodon(await linkedAccounts('mastodon'), save);
  }
  if (WHO !== 'members') {
    const table = (await client.query("SELECT to_regclass('network.public_account_proofs') IS NOT NULL AS ok")).rows[0].ok;
    if (!table) {
      report.public = 'sautées : network.public_account_proofs absente (migration 179)';
    } else {
      if (wants('bluesky')) report.publicBluesky = await runBluesky(await publicAccounts('bluesky'), savePublic('bluesky'));
      if (wants('mastodon')) report.publicMastodon = await runMastodon(await publicAccounts('mastodon'), savePublic('mastodon'));
    }
  }
  console.log(JSON.stringify({ dryRun: DRY_RUN, seconds: Math.round((Date.now() - started) / 1000), ...report }, null, 2));
} finally {
  await client.end();
}

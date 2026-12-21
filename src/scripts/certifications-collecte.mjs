#!/usr/bin/env node
/**
 * Les certificateurs (Fanny, 17/12 et 21/12 ; migration 200 ; `docs/etat/ETAT_identite.md` §1) : collecte,
 * chaque nuit, les certifications Bluesky de TOUS les émetteurs vers nos comptes — Bluesky ne renvoie dans
 * un profil que celles des émetteurs qu'il reconnaît (26 au 21/12), celles des autres ne se lisent que
 * dans le dépôt de chaque émetteur.
 *
 * 1. Les émetteurs : `com.atproto.sync.listReposByCollection` du relais de Bluesky (les comptes qui ont au
 *    moins un enregistrement `app.bsky.graph.verification` ; 1 633 au 21/12).
 * 2. Leurs certifications : le document DID (plc.directory, ou `/.well-known/did.json` d'un did:web) donne
 *    le PDS de chacun, puis `com.atproto.repo.listRecords` ; plusieurs émetteurs en parallèle, chaque hôte
 *    passe la garde SSRF de l'app.
 * 3. Seules celles qui visent nos comptes Bluesky (comptes liés des membres, personnes morales par DID ou
 *    par pseudo), contrôlées comme Bluesky le fait : le pseudo et le nom de la certification doivent être
 *    ceux du profil d'aujourd'hui (`getProfiles` public, 25 par appel) ; jamais une auto-certification.
 * 4. Les émetteurs retenus : nom, pseudo, reconnu ou non par Bluesky (`trustedVerifierStatus`).
 * 5. Écrit `network.bluesky_certifiers` et `network.bluesky_certifications` (migration 200 : sans elle, rien
 *    n'est écrit). Un émetteur illisible cette nuit garde ses certifications ; un émetteur lu les voit
 *    remplacées. Une certification d'un compte qui n'est plus à nous part.
 *
 * Règles : `src/lib/v3/certificationCollect.ts` (importé tel quel : Node ≥ 22.18, qui lit le TypeScript
 * sans compilation). Aucune donnée personnelle dans la sortie : des nombres.
 *
 * Usage (sur le serveur de l'app, depuis son dossier ; `env -u POSTGRES_PASSWORD` : voir MCO §2.1), après
 * `badges-rattrapage.mjs` dans la même ligne de cron :
 *   env -u POSTGRES_PASSWORD node --env-file=.env.local src/scripts/certifications-collecte.mjs --dry-run
 *   env -u POSTGRES_PASSWORD node --env-file=.env.local src/scripts/certifications-collecte.mjs
 * Options : --dry-run (lit et compte, n'écrit rien) ; --limit=N (les N premiers émetteurs, pour un essai ;
 * rien n'est alors retiré des émetteurs non lus).
 */

import pg from 'pg';

let rules;
let guard;
try {
  rules = await import('../lib/v3/certificationCollect.ts');
  guard = await import('../lib/validation/mastodon-host.ts');
} catch (error) {
  console.error(`✗ Les règles de l'app ne se chargent pas (Node ≥ 22.18 requis, ici ${process.version}) : ${error.message}`);
  process.exit(2);
}
const { concernsUs, isTrustedVerifier, keepCertification, normalizeHandle, pdsEndpoint, toCertificationRecord, toSubjectProfile } = rules;
const { assertSafeInstanceUrl } = guard;

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value] = arg.replace(/^--/, '').split('=');
  return [key, value ?? true];
}));
const DRY_RUN = args.has('dry-run');
const LIMIT = args.has('limit') ? Number(args.get('limit')) : null;
if (LIMIT !== null && !(LIMIT > 0)) { console.error('✗ --limit=N, N > 0'); process.exit(2); }

const RELAY = 'https://bsky.network/xrpc/com.atproto.sync.listReposByCollection';
const PUBLIC_API = 'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfiles';
const COLLECTION = 'app.bsky.graph.verification';
const USER_AGENT = 'GPS.social certifications';
const PARALLEL = 8;
/** Pages de 100 certifications au plus par émetteur (Bluesky lui-même en a plusieurs milliers). */
const MAX_PAGES = 300;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const client = new pg.Client({
  host: process.env.PGBOUNCER_HOST || process.env.POSTGRES_HOST || 'pgbouncer',
  port: parseInt(process.env.PGBOUNCER_PORT || process.env.POSTGRES_PORT || '6432', 10),
  database: process.env.POSTGRES_DB || 'nexus',
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  connectionTimeoutMillis: 30000,
});

/** Un GET JSON, avec trois essais et la pause d'un 429 ; null en échec. Jamais de redirection suivie. */
async function getJson(url, timeoutMs = 15000) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error', headers: { Accept: 'application/json', 'User-Agent': USER_AGENT } });
      if (response.status === 429) { await sleep(Math.min(Number(response.headers.get('retry-after') ?? 30), 120) * 1000); continue; }
      if (response.status === 400 || response.status === 404) return null; // dépôt disparu, collection absente
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch {
      await sleep(1500 * (attempt + 1));
    }
  }
  return null;
}

/** Nos comptes Bluesky : les comptes liés des membres (DID), les personnes morales par DID ou par pseudo. */
async function ourSubjects() {
  const members = await client.query(
    `SELECT DISTINCT a.platform_account_id AS did
     FROM identity.platform_accounts a
     JOIN identity.identities i ON i.id = a.identity_id AND i.app_user_id IS NOT NULL
     WHERE a.platform = 'bluesky' AND a.platform_account_id LIKE 'did:%'`,
  );
  const publics = await client.query(
    `SELECT pa.id::text AS id, nullif(btrim(pa.bluesky_id), '') AS did, nullif(ltrim(btrim(pa.bluesky_username), '@'), '') AS handle
     FROM consent.public_accounts pa
     WHERE coalesce(nullif(btrim(pa.bluesky_id), ''), nullif(btrim(pa.bluesky_username), '')) IS NOT NULL`,
  );
  const publicByDid = new Map();
  const publicByHandle = new Map();
  for (const row of publics.rows) {
    if (row.did && row.did.startsWith('did:')) publicByDid.set(row.did, row.id);
    else if (row.handle) publicByHandle.set(normalizeHandle(row.handle), row.id);
  }
  return { memberDids: new Set(members.rows.map((r) => r.did)), publicByDid, publicByHandle };
}

/** Les émetteurs : tous les dépôts qui ont la collection, d'après le relais. Null si le relais ne répond pas. */
async function issuers() {
  const out = new Set();
  let cursor = null;
  for (let page = 0; page < 100; page += 1) {
    const url = new URL(RELAY);
    url.searchParams.set('collection', COLLECTION);
    url.searchParams.set('limit', '2000');
    if (cursor) url.searchParams.set('cursor', cursor);
    const body = await getJson(url, 30000);
    if (!body || !Array.isArray(body.repos)) return page === 0 ? null : out;
    for (const repo of body.repos) if (typeof repo?.did === 'string' && repo.did.startsWith('did:')) out.add(repo.did);
    cursor = typeof body.cursor === 'string' && body.cursor ? body.cursor : null;
    if (!cursor) break;
  }
  return out;
}

/** Le PDS d'un émetteur (document DID), passé par la garde SSRF ; null s'il ne se lit pas. */
async function pdsOf(did) {
  let documentUrl;
  if (did.startsWith('did:plc:')) documentUrl = `https://plc.directory/${encodeURIComponent(did)}`;
  else if (did.startsWith('did:web:')) {
    const host = decodeURIComponent(did.slice('did:web:'.length));
    if (host.includes(':') || host.includes('/')) return null; // port ou chemin : non pris
    try { await assertSafeInstanceUrl(host); } catch { return null; }
    documentUrl = `https://${host}/.well-known/did.json`;
  } else return null;
  const endpoint = pdsEndpoint(await getJson(documentUrl));
  if (!endpoint) return null;
  try { await assertSafeInstanceUrl(endpoint); } catch { return null; }
  return endpoint;
}

/** Les certifications publiées par un émetteur ; null s'il ne se lit pas (il garde alors les siennes). */
async function recordsOf(did) {
  const pds = await pdsOf(did);
  if (!pds) return null;
  const records = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(`${pds}/xrpc/com.atproto.repo.listRecords`);
    url.searchParams.set('repo', did);
    url.searchParams.set('collection', COLLECTION);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);
    const body = await getJson(url);
    if (!body || !Array.isArray(body.records)) return page === 0 ? null : records;
    for (const item of body.records) {
      const record = toCertificationRecord(item?.value);
      if (record) records.push(record);
    }
    cursor = typeof body.cursor === 'string' && body.cursor ? body.cursor : null;
    if (!cursor || body.records.length < 100) break;
  }
  return records;
}

/** Les profils publics de ces comptes, par DID (25 par appel) ; ceux qui ne se lisent pas manquent. */
async function profilesOf(actors) {
  const out = new Map();
  const list = [...new Set(actors)];
  for (let start = 0; start < list.length; start += 25) {
    const url = new URL(PUBLIC_API);
    for (const actor of list.slice(start, start + 25)) url.searchParams.append('actors', actor);
    const body = await getJson(url, 10000);
    for (const profile of body?.profiles ?? []) if (typeof profile?.did === 'string') out.set(profile.did, profile);
  }
  return out;
}

async function migrationApplied() {
  const result = await client.query(
    "SELECT to_regclass('network.bluesky_certifiers') IS NOT NULL AND to_regclass('network.bluesky_certifications') IS NOT NULL AS ok",
  );
  return result.rows[0].ok === true;
}

const started = Date.now();
await client.connect();
try {
  const report = { dryRun: DRY_RUN };
  const applied = await migrationApplied();
  if (!applied && !DRY_RUN) {
    console.error('✗ network.bluesky_certifiers absente (migration 200) : rien à écrire. --dry-run pour compter quand même.');
    process.exitCode = 2;
  } else {
    const ours = await ourSubjects();
    report.ourAccounts = { members: ours.memberDids.size, publicAccounts: ours.publicByDid.size + ours.publicByHandle.size };

    const all = await issuers();
    if (!all) throw new Error('Le relais ne répond pas (listReposByCollection) : rien n’est changé');
    const issuerList = [...all].sort();
    const toRead = LIMIT ? issuerList.slice(0, LIMIT) : issuerList;
    report.issuers = { listed: all.size, read: 0, unreadable: 0, records: 0 };

    // 2. Les certifications de chaque émetteur, celles qui nous concernent.
    const candidates = new Map(); // émetteur → certifications qui visent nos comptes
    const readOk = new Set();
    let next = 0;
    async function worker() {
      while (next < toRead.length) {
        const did = toRead[next++];
        const records = await recordsOf(did);
        if (records === null) { report.issuers.unreadable += 1; continue; }
        readOk.add(did);
        report.issuers.read += 1;
        report.issuers.records += records.length;
        const mine = records.filter((record) => record.subject !== did && concernsUs(record, ours));
        if (mine.length) candidates.set(did, mine);
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    // 3. Contrôle : le profil d'aujourd'hui de chaque compte visé (DID ; une personne morale par pseudo).
    const subjects = new Set();
    for (const records of candidates.values()) for (const record of records) subjects.add(record.subject);
    const subjectProfiles = await profilesOf([...subjects]);
    const kept = [];
    for (const [issuerDid, records] of candidates) {
      for (const record of records) {
        const profile = toSubjectProfile(subjectProfiles.get(record.subject)) ?? undefined;
        const certification = keepCertification(issuerDid, record, profile, ours);
        if (certification) kept.push(certification);
      }
    }
    // Un même émetteur, un même compte : la plus récente.
    const byPair = new Map();
    for (const c of kept) {
      const key = `${c.issuerDid} ${c.subjectDid}`;
      const previous = byPair.get(key);
      if (!previous || (c.certifiedAt ?? '') > (previous.certifiedAt ?? '')) byPair.set(key, c);
    }
    const certifications = [...byPair.values()];

    // 4. Les émetteurs retenus.
    const keptIssuers = [...new Set(certifications.map((c) => c.issuerDid))];
    const issuerProfiles = await profilesOf(keptIssuers);
    const certifiers = keptIssuers.map((did) => {
      const profile = issuerProfiles.get(did);
      const handle = normalizeHandle(profile?.handle);
      return {
        did,
        handle: handle && handle !== 'handle.invalid' ? handle : null,
        name: typeof profile?.displayName === 'string' && profile.displayName.trim() ? profile.displayName.trim().slice(0, 200) : null,
        trusted: isTrustedVerifier(profile),
      };
    });
    report.kept = {
      certifiers: certifiers.length,
      trustedCertifiers: certifiers.filter((c) => c.trusted).length,
      certifications: certifications.length,
      certifiedAccounts: new Set(certifications.map((c) => c.subjectDid)).size,
      fromOtherCertifiers: certifications.filter((c) => !certifiers.find((f) => f.did === c.issuerDid)?.trusted).length,
    };

    // 5. L'écriture : une transaction.
    if (!DRY_RUN) {
      const readList = [...readOk];
      await client.query('BEGIN');
      try {
        for (const c of certifiers) {
          await client.query(
            `INSERT INTO network.bluesky_certifiers (issuer_did, handle, display_name, trusted, checked_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (issuer_did) DO UPDATE SET handle = EXCLUDED.handle, display_name = EXCLUDED.display_name,
               trusted = EXCLUDED.trusted, checked_at = now()`,
            [c.did, c.handle, c.name, c.trusted],
          );
        }
        // Les émetteurs lus cette nuit : leurs certifications remplacées.
        await client.query('DELETE FROM network.bluesky_certifications WHERE issuer_did = ANY ($1::text[])', [readList]);
        for (let start = 0; start < certifications.length; start += 500) {
          const slice = certifications.slice(start, start + 500);
          await client.query(
            `INSERT INTO network.bluesky_certifications (issuer_did, subject_did, public_account_id, certified_at, checked_at)
             SELECT i, s, p::uuid, a::timestamptz, now()
             FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS t(i, s, p, a)
             ON CONFLICT (issuer_did, subject_did) DO UPDATE SET public_account_id = EXCLUDED.public_account_id,
               certified_at = EXCLUDED.certified_at, checked_at = now()`,
            [slice.map((c) => c.issuerDid), slice.map((c) => c.subjectDid), slice.map((c) => c.publicAccountId), slice.map((c) => c.certifiedAt)],
          );
        }
        // Un compte qui n'est plus à nous (membre parti, personne morale retirée) : ses certifications partent.
        if (!LIMIT) {
          await client.query(
            `DELETE FROM network.bluesky_certifications
             WHERE NOT (subject_did = ANY ($1::text[])) AND public_account_id IS NULL`,
            [[...ours.memberDids]],
          );
        }
        // Le nombre de nos comptes de chaque émetteur ; un émetteur sans plus aucune certification part
        // (ses certifications avec lui ; le choix d'un membre sur lui reste, sans effet).
        await client.query(
          `UPDATE network.bluesky_certifiers f
           SET certified_accounts = (SELECT count(*) FROM network.bluesky_certifications c WHERE c.issuer_did = f.issuer_did)`,
        );
        const removed = await client.query('DELETE FROM network.bluesky_certifiers WHERE certified_accounts = 0');
        report.removedCertifiers = removed.rowCount;
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  }
  console.log(JSON.stringify({ seconds: Math.round((Date.now() - started) / 1000), ...report }, null, 2));
} finally {
  await client.end();
}

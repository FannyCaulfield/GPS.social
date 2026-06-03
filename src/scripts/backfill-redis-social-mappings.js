/**
 * Backfill script: populate Redis social mappings (twitter_to_bluesky, twitter_to_mastodon)
 * from identity.platform_accounts.
 *
 * Usage:
 *   node src/scripts/backfill-redis-social-mappings.js
 *
 * Requires pg and ioredis to be available (they are in node_modules).
 */
const { Pool } = require('pg');
const Redis = require('ioredis');

try {
  require('dotenv').config({ path: '.env.local' });
} catch {
  // dotenv not available; env vars must already be set
}

const pgConfig = {
  host: process.env.PGBOUNCER_HOST || process.env.POSTGRES_HOST || 'pgbouncer',
  port: parseInt(process.env.PGBOUNCER_PORT || process.env.POSTGRES_PORT || '6432'),
  database: process.env.POSTGRES_DB || 'nexus',
  user: process.env.POSTGRES_USER || 'postgres',
  password: process.env.POSTGRES_PASSWORD || 'mysecretpassword',
  max: 2,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 30000,
};

const redisConfig = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379'),
  password: process.env.REDIS_PASSWORD,
  db: parseInt(process.env.REDIS_DB || '0'),
  connectTimeout: 30000,
  maxRetriesPerRequest: 3,
};

async function main() {
  const pool = new Pool(pgConfig);
  const redis = new Redis(redisConfig);

  console.log('[backfill] Fetching mappings from identity.platform_accounts...');

  const { rows } = await pool.query(`
    SELECT
      t.platform_account_id as twitter_id,
      b.platform_username as bluesky_username,
      m.platform_username as mastodon_username,
      m.platform_account_id as mastodon_id,
      m.platform_instance as mastodon_instance
    FROM identity.platform_accounts t
    LEFT JOIN identity.platform_accounts b
      ON b.identity_id = t.identity_id AND b.platform = 'bluesky'
    LEFT JOIN identity.platform_accounts m
      ON m.identity_id = t.identity_id AND m.platform = 'mastodon'
    WHERE t.platform = 'twitter'
      AND (b.id IS NOT NULL OR m.id IS NOT NULL)
  `);

  console.log(`[backfill] Found ${rows.length} Twitter identities with at least one alt-platform account.`);

  let blueskyCount = 0;
  let mastodonCount = 0;
  const pipeline = redis.pipeline();

  for (const row of rows) {
    if (row.bluesky_username) {
      pipeline.set(`twitter_to_bluesky:${row.twitter_id}`, row.bluesky_username);
      blueskyCount++;
    }
    if (row.mastodon_username && row.mastodon_instance) {
      const value = JSON.stringify({
        id: String(row.mastodon_id),
        username: row.mastodon_username,
        instance: row.mastodon_instance,
      });
      pipeline.set(`twitter_to_mastodon:${row.twitter_id}`, value);
      mastodonCount++;
    }
  }

  if (blueskyCount + mastodonCount > 0) {
    await pipeline.exec();
  }

  console.log('[backfill] Complete.');
  console.log(`  twitter_to_bluesky keys set : ${blueskyCount}`);
  console.log(`  twitter_to_mastodon keys set: ${mastodonCount}`);

  await pool.end();
  await redis.quit();
  process.exit(0);
}

main().catch((err) => {
  console.error('[backfill] Failed:', err);
  process.exit(1);
});

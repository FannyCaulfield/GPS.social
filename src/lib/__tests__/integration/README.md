# Integration Tests Inventory

This folder contains integration-style tests for repository, service, route, cache invalidation, and worker-adjacent flows.

The tests are not all the same kind of integration test:

- **Real DB**: uses a real PostgreSQL database through `pg` or the project database helpers.
- **Real Redis**: uses a real Redis instance through `ioredis` or project Redis helpers.
- **Mocked dependencies**: mocks external services, route middleware, OAuth clients, follow APIs, rate limits, or Redis clients.
- **No external provider calls**: current tests should not call Bluesky, Mastodon, YouTube, or Google directly unless explicitly changed.

## Environment assumptions

Most DB-backed tests assume a local/dev PostgreSQL database with the current schema migrations applied.

Common environment variables:

- **PostgreSQL**: `POSTGRES_HOST`, `POSTGRES_DIRECT_PORT`, `POSTGRES_PORT`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`
- **Redis**: `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`
- **App/test config**: `.env.local` is loaded by Vitest in this repo.

Tests using PostgreSQL `LISTEN/NOTIFY` usually bypass PgBouncer and use `POSTGRES_DIRECT_PORT` because PgBouncer transaction pooling is not suitable for long-lived listeners.

## Current test coverage

| Test file | Area tested | Dependencies | Mock vs real | Notes |
| --- | --- | --- | --- | --- |
| `account-service-social-accounts.test.ts` | Account lookup through `social_accounts`, `accounts`, `AccountService`, and user resolution by provider ID. | PostgreSQL via repositories. | Real DB, no external provider. | Inserts synthetic users/accounts and verifies Bluesky/Mastodon account resolution. Cleanup is limited; watch for accumulated rows if failures interrupt. |
| `account-service-token-refresh.test.ts` | `AccountService.verifyAndRefreshBlueskyToken` behavior around Redis OAuth session token synchronization. | Repository, Redis client, Bluesky OAuth client. | Fully mocked repository, Redis, OAuth client, logger. | Despite living in `integration`, this is closer to a service unit/integration test. Covers happy path where Redis tokens differ or match DB tokens. |
| `global-stats-cache-notify.test.ts` | `cache.global_stats_cache` trigger -> `pg_notify` -> Node listener -> Redis `stats:global`. | PostgreSQL, real Redis, in-process `pg-notify-listener`. | Real DB + real Redis. | Verifies data propagation plus trigger/function existence. Requires `REDIS_PASSWORD`. |
| `mastodon-instances-cache.test.ts` | `instances.mastodon_instances` changes refresh Redis `mastodon:instances`. | PostgreSQL, real Redis, in-process `pg-notify-listener`. | Real DB + real Redis. | Tests insert/delete propagation to Redis. Requires `REDIS_PASSWORD`. |
| `matching-found-route.test.ts` | `GET /api/migrate/matching_found` using identity/network/graph schema data. | PostgreSQL and route handler. | Real DB, mocked validation middleware/session. | Builds a substantial synthetic identity/network fixture. Covers matching results across Bluesky/Mastodon/synced targets and user/session contexts. |
| `network-sync-jobs-notify.test.ts` | `jobs.network_sync_jobs` trigger -> `pg_notify` -> Node listener -> Redis worker queue. | PostgreSQL, real Redis, in-process `pg-notify-listener`. | Real DB + real Redis. | Cleans the network worker pending Redis key before/after. Verifies payload shape and trigger/function existence. |
| `pg-matching-hash-repository.test.ts` | `pgMatchingHashRepository` with identity platform accounts and graph coordinates. | PostgreSQL direct client + repository. | Real DB, no external provider. | Verifies hash generation and community stats after legacy twitter mapping decommission. |
| `pg-notify-sse.test.ts` | Raw `pg_notify` behavior, Redis pub/sub, and SSE-like notification plumbing. | PostgreSQL direct clients, real Redis pub/sub. | Real DB + real Redis. | Lower-level infrastructure test. Tests notification payloads and special characters. |
| `provider-account-sync-job-consumer.test.ts` | Provider account sync job claiming/consuming for Bluesky, then DB token synchronization from Redis OAuth session. | PostgreSQL via project helpers, mocked Redis client, mocked Bluesky OAuth client. | Real DB + mocked Redis/OAuth. | Should consume a specific job via `consumeProviderAccountSyncJob(jobId)`, not global `consumeNextProviderAccountSyncJob()`, to avoid pre-existing queue/job pollution. Temporary debug logs should be removed after validation. |
| `provider-account-sync-service.test.ts` | User presence touch and provider account sync job enqueue/dedupe. | PostgreSQL via project helpers, project Redis enqueue path. | Real DB; Redis path appears real through `@/lib/redis`. | Creates stale Bluesky accounts and verifies eligibility, dedupe, `last_seen_at`, and job rows. Can leave Redis queue entries unless cleaned externally. |
| `send-follow-lasso-route.test.ts` | `POST /api/migrate/send_follow_lasso` route behavior. | Route handler, account service, follow services, graph nodes, lasso repository, rate limiter. | Mostly mocked. | Tests request/session-level route logic without real DB or provider calls. |
| `send-follow-route.test.ts` | `POST /api/migrate/send_follow` route behavior. | Route handler, account service, follow services, matching repo, SSE publisher, rate limiter. | Mostly mocked. | Covers route orchestration, partial success/failure status behavior, and provider branching without real provider calls. |
| `sync-redis-mapping-notify.test.ts` | Triggers syncing `next-auth.social_accounts` into `identity.identities`, `identity.platform_accounts`, and `network.nodes`. | PostgreSQL direct client. | Real DB, no Redis despite historical file name. | Covers Bluesky and Mastodon social account insert/delete synchronization around canonical identity schema. |
| `user-stats-cache-notify.test.ts` | `cache.user_stats_cache` trigger -> `pg_notify` -> Node listener -> Redis `user:stats:<user_id>`. | PostgreSQL, real Redis, in-process `pg-notify-listener`. | Real DB + real Redis. | Verifies insert/update propagation plus trigger/function existence. Requires `REDIS_PASSWORD`. |

## Existing coverage by subsystem

### Provider account sync

Covered:

- **Eligibility and enqueue**: stale account with refresh token creates a pending `jobs.provider_account_sync_jobs` row.
- **Presence touch**: `last_seen_at` is updated and throttling avoids duplicate enqueue during the throttle window.
- **Bluesky consumer happy path**: mocked Redis OAuth session and mocked OAuth `restore().dpopFetch()` produce `success` for a targeted job.
- **Bluesky token sync service behavior**: mocked DB/Redis token mismatch updates DB tokens.

Gaps:

- **Consumer negative paths**: missing Redis session, invalid scope, failed `dpopFetch`, missing refresh token, and invalid refresh token classification.
- **YouTube provider path in app runtime**: root app consumer currently only implements Bluesky; YouTube refresh is mainly covered in `worker_runtime`, not here.
- **Redis queue isolation**: service enqueue pushes to a real Redis queue but tests mostly assert DB rows; queue cleanup is not consistently explicit.

### Auth/social account identity model

Covered:

- **Provider lookup**: Bluesky and Mastodon account lookup through `social_accounts` and `accounts`.
- **Identity sync triggers**: social account insert/delete creates/removes identity platform accounts for Bluesky/Mastodon while preserving Twitter pivot.
- **Post-legacy matching hash reads**: repository reads from identity/network/graph schemas instead of removed legacy mapping tables.

Gaps:

- **YouTube social account identity semantics**: no test verifies Google OAuth subject vs YouTube channel ID/username mapping.
- **LinkedIn identity mapping**: no integration coverage for LinkedIn `social_accounts` -> identity platform accounts.
- **Provider account uniqueness conflicts**: limited direct coverage for duplicate social account/account upserts across users.

### Matching and route orchestration

Covered:

- **Matching found route**: realistic DB fixture for identities, network edges, graph nodes, and route response composition.
- **Follow send routes**: route-level behavior is covered with mocked services and rate limiter.

Gaps:

- **Real repository + route boundary for follow status updates**: send-follow tests mock persistence, so DB batch updates and partial failures are not validated end-to-end.
- **Concurrent send-follow behavior**: no integration test for duplicate requests/race conditions.
- **Rate-limit persistence**: rate limiter is mocked in route tests, so Redis-backed counters are not covered here.

### Cache invalidation and notifications

Covered:

- **Global stats cache**: DB trigger to Redis cache.
- **User stats cache**: DB trigger to Redis cache.
- **Mastodon instances cache**: DB trigger/listener to Redis list key.
- **Network sync queue notify**: DB trigger/listener to Redis queue.
- **Raw pg_notify + Redis pub/sub**: lower-level infra coverage.

Gaps:

- **Listener restart/idempotence**: no test verifies repeated `startPgNotifyListener()`/`stopPgNotifyListener()` cycles beyond basic startup.
- **Malformed notification payloads**: no explicit test for listener behavior on invalid JSON payloads.
- **Redis unavailable behavior**: no coverage for graceful degradation when Redis is down or rejects writes.

## Recommended tests to add

### High priority

1. **Provider sync consumer: missing Redis session**
   - **Type**: Real DB + mocked Redis/OAuth.
   - **Expected**: targeted Bluesky job becomes `needs_reauth` with `Missing OAuth session in Redis`.
   - **Why**: This is the failure mode recently observed and should be explicit.

2. **Provider sync consumer: invalid OAuth scope**
   - **Type**: Real DB + mocked Redis/OAuth.
   - **Expected**: job becomes `needs_reauth`; DB tokens are not updated.
   - **Why**: Scope correctness is a security invariant.

3. **Provider sync consumer: `dpopFetch` non-OK retry/failure classification**
   - **Type**: Real DB + mocked OAuth response.
   - **Expected**: invalid-token messages -> `needs_reauth`; generic 5xx or unknown error -> `failed` or retry path if implemented.
   - **Why**: Prevents accidental reauth loops or false success.

4. **Provider account sync service: Redis queue cleanup/isolation**
   - **Type**: Real DB + real Redis or mocked `@/lib/redis`.
   - **Expected**: enqueue writes exactly the created `job_id`, and cleanup removes test queue entries.
   - **Why**: Avoids global queue pollution causing nondeterministic tests.

5. **YouTube account semantics test**
   - **Type**: Mock Google/YouTube API, real DB repositories.
   - **Expected**: Google OAuth `sub` remains `provider_account_id`, and YouTube channel ID/title/handle are stored in the intended network/identity tables if implemented.
   - **Why**: Prevents confusion between Google account identity and YouTube channel identity.

### Medium priority

6. **LinkedIn social account identity sync**
   - **Type**: Real DB.
   - **Expected**: LinkedIn `social_accounts` row maps to `identity.platform_accounts` if schema/function supports it.
   - **Why**: LinkedIn OAuth work is planned/ongoing and should not regress identity unification.

7. **Send-follow partial failure with real persistence**
   - **Type**: Real DB repositories + mocked provider APIs.
   - **Expected**: successful targets and failed targets get distinct persisted statuses.
   - **Why**: The previous batch-level `hasSuccess` logic risked masking partial failures.

8. **Duplicate provider account linking across users**
   - **Type**: Real DB repositories.
   - **Expected**: duplicate provider account IDs are blocked or reassigned only according to the intended business rule.
   - **Why**: Protects account takeover/linking invariants.

9. **Pg notify listener malformed payload resilience**
   - **Type**: Real DB + real Redis + listener.
   - **Expected**: invalid JSON notification is logged/skipped; listener continues processing later valid events.
   - **Why**: Improves ops robustness.

10. **Cache invalidation delete behavior**
    - **Type**: Real DB + real Redis.
    - **Expected**: cache keys are deleted or rebuilt correctly after source row deletion where applicable.
    - **Why**: Current tests focus mostly on insert/update flows.

### Lower priority

11. **Concurrent provider sync job claim**
    - **Type**: Real DB.
    - **Expected**: two simultaneous claims for the same job result in one runner and one skipped claim.
    - **Why**: Validates atomic claim invariants.

12. **Presence job dedupe after terminal statuses**
    - **Type**: Real DB.
    - **Expected**: after `success`/`needs_reauth`/`failed`, new enqueue behavior matches policy.
    - **Why**: Clarifies lifecycle semantics.

13. **Redis unavailable during notification handling**
    - **Type**: Mocked Redis client around listener or controlled bad Redis config.
    - **Expected**: listener does not crash permanently.
    - **Why**: Operational resilience.

14. **Mastodon token validation edge cases**
    - **Type**: Mocked Mastodon API fetch + real account repository.
    - **Expected**: 401/403/429 classification is correct.
    - **Why**: Current Mastodon refresh validation is lightly covered compared with Bluesky.

## Test hygiene recommendations

- **Prefer targeted consumers in tests**: use `consumeProviderAccountSyncJob(jobId)` instead of global `consumeNextProviderAccountSyncJob()` unless the test specifically covers global worker ordering.
- **Isolate Redis queue keys**: set a test-specific queue name through env or mock `@/lib/redis` when testing enqueue behavior.
- **Remove temporary debug logs**: debug `console.log` blocks should not remain after diagnosing failures.
- **Clean DB rows by generated IDs**: store created row IDs and delete by exact IDs, not broad provider/status filters.
- **Mark live-infra tests clearly**: tests requiring real Redis/PostgreSQL should fail fast with explicit env messages.
- **Avoid real external API calls**: keep provider APIs mocked unless a test file is explicitly named and documented as a live-provider test.

## How to run

Run all integration tests in this folder:

```bash
npx vitest run src/lib/__tests__/integration
```

Run a single test file:

```bash
npx vitest run src/lib/__tests__/integration/provider-account-sync-job-consumer.test.ts
```

For tests requiring Redis and direct PostgreSQL notifications, ensure PostgreSQL and Redis are reachable and the schema migrations are applied.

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
| `fediverse-init-route.test.ts` | `POST /api/auth/fediverse/init`: host normalisation, PKCE + state cookie, unknown-instance registration, and the 502 `ERR_FEDI_UNREACHABLE` path. | Route handler, fediverse instance repository. | Fully mocked (`fetch`, repository, middleware). | No real instance is contacted. Also asserts that a repository failure returns 500, not 502 — the instance must not be blamed for our own outage. |
| `fediverse-callback-route.test.ts` | `GET /api/auth/fediverse/callback`: state/cookie checks, account creation, existing-account relink, and the `FediverseAccountAlreadyLinked` redirect. | Route handler, user/social-account/account repositories, `auth()`/`signIn`. | Fully mocked. | Freezes the asymmetry where `init` stores a bare host and the callback stores a full origin (`https://piaille.fr`). |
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
| `validation-middleware-errors.test.ts` | `withValidation`: the errors the shared middleware emits before any handler runs (401, schema/JSON/query validation, content type, security rejections, 429 with `retryAfter`, terminal 500 vs 503). | Middleware only. | Fully mocked (`auth()`, presence side effect, logger). Real `Request` objects. | Freezes the `{ error, code }` contract for all routes at once. `TEST_SKIP_DB=1`. |
| `bluesky-oauth-route.test.ts` | `GET /api/auth/bluesky/oauth`: handle normalisation, redirect, and the classification of `client.authorize()` failures into 404 / 502 / 503 / 500 by error class. | Route handler, Bluesky OAuth client. | Fully mocked (OAuth client, middleware). Real `@atproto` error classes are constructed. | No PDS is contacted. Asserts the library message never leaks. `TEST_SKIP_DB=1`. |
| `upload-large-files-route.test.ts` | `POST /api/upload/large-files`: one code per refusal (onboarded, job in progress, no file, invalid format, too large, content rejected) plus 500/503 paths. | Route handler, import jobs repository, Redis queue, filesystem, security analysis. | Fully mocked. Real `FormData`/`File`. | `MAX_UPLOAD_FILE_SIZE` is mocked low to trigger the size check without allocating 1 GB. `TEST_SKIP_DB=1`. |
| `import-status-route.test.ts` | `GET /api/import-status/[jobId]`: Redis-first read with DB fallback, `ERR_JOB_FAILED` without leaking `error_log`, isolation (another user's job → 404), 503 vs 500. | Route handler, Redis, import jobs repository. | Fully mocked. | Asserts the worker log is journaled but absent from the response. `TEST_SKIP_DB=1`. |
| `auth-unlink-route.test.ts` | `POST /api/auth/unlink`: nominal unlink with network cleanup, `ERR_AUTH_NOT_LINKED`, `ERR_AUTH_LAST_ACCOUNT`, cleanup failure before any deletion, 503 ; F13 : le service feed est prévenu (`false`, le seul compte délié) avant la suppression, pas pour X, lecture en échec non bloquante. | Route handler, social account / account repositories, network cleanup repository. | Fully mocked. | Codes renamed to the `ERR_*` convention on 2026-09-15; `ProfileCard` follows. `TEST_SKIP_DB=1`. |
| `mastodon-instances-route.test.ts` | `GET /api/auth/mastodon`: Redis cache hit, DB fallback with cache fill, Redis down absorbed, Redis + DB down → 503 `ERR_SRV_UNAVAILABLE`. | Route handler, Redis, Mastodon instance repository. | Fully mocked. | `TEST_SKIP_DB=1`. |
| `onboarding-results-route.test.ts` | `GET /api/onboarding/results` (écran Résultat v3) : contrat `{ sources }`, failed/needs_reauth à 0 sans erreur HTTP, Eurosky sous `bluesky`, compte Fediverse renommé `fediverse`, cache Redis 5 min sous une clé par personne et par empreinte des jobs, Redis absent absorbé, 401 / 500 / 503, rate limit. | Route handler, service, repository, Redis, instances Fediverse. | Fully mocked. | `TEST_SKIP_DB=1`. Le calcul SQL est dans le fichier suivant. |
| `pg-onboarding-results-repository.test.ts` | `network.get_onboarding_results` (migration 039) : dédoublonnage abonnés/abonnements, correspondance par identité (X, Bluesky, Mastodon avec « https:// » ignoré), dernier job seul, source en cours absente, failed à 0, isolation entre deux personnes, empreinte des jobs. | PostgreSQL, deux rôles. | Real DB. | Lectures par le rôle de l'app (vérifie aussi ses droits sur la fonction), écritures du jeu de données par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD` (tables du worker interdites à nexus_app). Sauté sans ce rôle ou sans 039. Jobs créés hors `pending`/`retrying` (pas de notification au worker). Tout est supprimé en fin de fichier. |
| `my-network-route.test.ts` | `GET /api/my_network` (écran Relations v3) : contrat `{ tab, items, nextCursor, linked, unlinked? }`, blocs des réseaux non liés sur la première page d'À suivre seulement (un bloc par réseau, nombre + 3 lignes d'aperçu, aucun appel quand tout est lié), `limit + 1` pour savoir s'il y a une suite, curseur opaque par onglet (segment + clé, ou date + id X pour À suivre), curseur d'un autre onglet ou refusé par le SQL → 400, mapping camelCase sans fuite, `linked` depuis la session, 401 / 500 / 503, rate limit. | Route handler, service, repository. | Fully mocked. | `TEST_SKIP_DB=1`. Le calcul SQL est dans le fichier suivant. |
| `pg-my-network-repository.test.ts` | `network.my_network_page` (migration 041), `my_network_to_follow` et `my_network_to_follow_unlinked` (migrations 045 et 048 : curseur par identité, « déjà suivi » lu aussi sur les arêtes des syncs) : À suivre selon les réseaux liés (liste principale, blocs Bluesky / Mastodon, ligne grisée jamais dans un bloc, liste et blocs sans recoupement), une ligne par personne entre X, Bluesky et Mastodon, lien mutuel toutes sources, pagination keyset sur plusieurs segments, À suivre des plus récents en haut avec statuts par cible (`followed`, `failed_retry`, `unavailable`), compte modéré suivable comme les autres (093), lignes sans nom masquées, isolation entre deux personnes. | PostgreSQL, deux rôles. | Real DB. | Lectures par le rôle de l'app (vérifie aussi ses droits sur les fonctions), écritures du jeu de données par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD`. Sauté sans ce rôle, sans 041 ou sans 045. Tout est supprimé en fin de fichier. |
| `pg-common-relations.test.ts` | `network.common_relations` (migration 062), derrière `GET /api/my_network` (`commonRelations`) : intersection des suivis par identité toutes sources (archive X, arêtes Bluesky / Mastodon actives, `identity_follows`), une personne comptée une fois, soi-même jamais dans son ensemble, `null` quand les suivis de l'un des deux sont inconnus, ensemble refait seulement quand l'empreinte des jobs change, identité supprimée retirée par la clé étrangère, plus de 200 identités refusées. | PostgreSQL, deux rôles. | Real DB. | Lectures par le rôle de l'app (vérifie qu'il n'a que la fonction, pas les tables), écritures du jeu de données par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD`. Sauté sans ce rôle ou sans 062. Tout est supprimé en fin de fichier. |
| `pg-search-accounts.test.ts` | Migrations 064 à 070 (Recherche v3 ; saute sans 070 — 070 : une personne au compte modéré reste trouvable et a sa carte, pas de dernier post ; 093 : elle est suivable ; un pseudo Mastodon se cherche sans son instance) : `network.showable_identities` (niveaux `graph` / `legal` / `feed`, personne morale montrable sans consentement, inscrite ou non, ses posts non repris ; feed par les Réglages sans sheet = non), `network.search_accounts` — « Tous » (montrables seulement, jamais soi, ni X seul, ni déjà suivi ; ordre stable par graine) les personnes morales sans identité de `consent.public_accounts` en complément de « Tous », après les suivables, sans rien à suivre ; « Lié » (relations montrables ou non, tri par relations en commun) ; saisie sans casse ni accents dans les pseudos et le nom, pseudo rendu = celui qui a matché, `%` et `_` neutres ; communauté rendue seulement pour une personne visible sur le graphe ou une personne morale ; retrait de consentement vu à la requête suivante ; le chemin de la route de S3 (`pgSearchRepository`, mise en forme d'une ligne, personne sans identité, saisie avec apostrophe / tirets / guillemets, `enqueueSearchAccount`, tailles des communautés lues par le rôle de l'app) ; 059 alignée (`feed_identity_owner` en valeur effective, communauté de `feed_author_profile`, garde du suivi élargie) ; 22023 ; droits du rôle de l'app. | PostgreSQL, deux rôles. | Real DB. | Appels par le rôle de l'app (`queryNetwork`, repositories) ; jeu de données par `TEST_DB_FIXTURE_USER`. Les consentements `feed` de test déclenchent le `pg_notify` de 057 (sans effet). Sauté sans le rôle ou sans 068 (le repository appelle `network.search_accounts_page` ; les appels directs gardent la signature de 064, dont la graine est ignorée). S6 : trois cas pour 068 — la graine est celle du serveur (`md5(personne:jour UTC)`), celle de l'appelant est ignorée ; « Tous » à champ vide par pages, sans doublon ni trou, rien au-delà de 100 ; un curseur fabriqué ne mène pas plus loin, refusé (22023) hors de « Tous » à champ vide. Tout est supprimé en fin de fichier. S8 : deux cas pour 069 — l'avatar d'une ligne est celui du compte affiché (jamais la photo Bluesky sous un pseudo Mastodon) ; la carte d'une personne (liste `card` : montrable, relation non montrable, sans relation, modérée, moi, personne morale, une clé exactement). Saute sans 069. Vert sur nexus le 13/10 sur 068 (dit) ; jamais lancé sur 069. |
| `pg-member-linkedin.test.ts` | Migration 101 (le LinkedIn d’un membre sur ses cartes de profil) : `pgMemberLinkedinRepository.recordName` écrit le nom de la connexion dans `identity.platform_accounts.metadata` par le rôle de l’app (`username` reste l’e-mail, le compte d’un autre membre n’est pas touché) ; `network.member_linkedin` rend le nom et la page quand une seule relation de `linkedin_unique_nodes` porte ce prénom + nom (casse et accents à part), le nom seul pour des homonymes ou personne, rien sans nom gardé, pour une identité sans membre, pour un nom en forme d’e-mail ni après le retrait du compte LinkedIn ; jamais d’e-mail ; droits du rôle de l’app (EXECUTE, pas de lecture de la table). | PostgreSQL, deux rôles. | Real DB. | Jeu de données par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD` (comptes LinkedIn écrits dans `social_accounts`, le déclencheur crée les lignes d’identité), noms étiquetés au hasard. Sauté sans le rôle ou sans 101. Tout est supprimé en fin de fichier. |
| `pg-search-ranking.test.ts` | Migration 066 (Recherche v3, S4 ; saute sans 070 — 070 : la tête de « Populaire », suivables d'abord puis personnes morales sans identité) : `network.search_ranking` — « Pertinent pour vous » (suivis par les comptes que je suis, pas par moi, montrables, par nombre de comptes que je suis qui les suivent) et la tête de « Populaire » (100 clés au plus, chiffre décroissant, la même pour tout le monde) ; `network.search_accounts` à six paramètres : les lignes d'un classement dans son ordre, droits relus à chaque appel (non montrable, clé inconnue ou mal formée, moi : jamais), « Populaire » sans les déjà suivis à champ vide et avec eux sur une saisie, personnes morales sans identité mêlées par l'ordre des clés ; un retrait de consentement ou un suivi tout neuf font disparaître la personne avec le classement d'avant ; `search_following_known` ; 22023 ; droits du rôle de l'app. | PostgreSQL, deux rôles. | Real DB. | Comme `pg-search-accounts.test.ts`. Sauté sans le rôle ou sans 066 ; depuis S6 le repository exige 068. Le jeu de données n'entre pas dans la tête réelle de « Populaire » : sa forme seule est vérifiée. Tout est supprimé en fin de fichier. |
| `followers-community-stats-route.test.ts` | `GET /api/graph/followers-community-stats` (« Communautés de vos followers », Relations v3 et /reconnect mobile) : forme inchangée (label, color, meta), état vide sans erreur, cache Redis 10 min sous une clé par personne et par empreinte des jobs (personne onboardée seulement), repli sans cache, 401 / 500, rate limit. | Route handler, repository, empreinte, Redis. | Fully mocked. | `TEST_SKIP_DB=1`. Le calcul SQL est dans le fichier suivant. |
| `pg-follower-community-stats.test.ts` | `network.get_follower_community_stats` (migration 046) : archive X + abonnés Bluesky / Mastodon retrouvés par identité (compte twitter), une personne comptée une fois, abonné sans compte X / arête inactive ignorés, compte modéré compté (093), instance Mastodon avec « https:// », liste vide sans erreur. | PostgreSQL, deux rôles. | Real DB. | Lecture par le rôle de l'app (vérifie EXECUTE), écritures par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD`. Sauté sans ce rôle ou sans 046. Tout est supprimé en fin de fichier. |
| `relations-counts-route.test.ts` | `GET /api/stats/relations` (« Mes relations (133/332) », Relations v3) : contrat `{ reconnected, reconnectable }`, cache Redis 10 min sous une clé par personne et par empreinte (jobs d'import / de sync + dernier job de follow : id, état, avancement), repli sans cache, calcul trop long (57014) → 503, 047 absente → 500, 401, isolation des clés, rate limit. | Route handler, service, repositories, Redis. | Fully mocked. | `TEST_SKIP_DB=1`. Le calcul SQL est dans le fichier suivant. |
| `pg-relations-counts-repository.test.ts` | `network.my_relations_counts` (migration 047) : reconnexions effectives / possibles, une personne par suivi X, cible introuvable exclue du max sauf déjà suivie, compte au nom vide exclu, compte modéré compté (093), suivi compté seulement sur un réseau où la cible a un compte, isolation entre deux personnes, 0 / 0 sans archive. | PostgreSQL, deux rôles. | Real DB. | Lecture par le rôle de l'app (vérifie EXECUTE et le `SET LOCAL statement_timeout`), écritures par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD`. Sauté sans ce rôle ou sans 047. Tout est supprimé en fin de fichier. |
| `follow-jobs-route.test.ts` | `POST /api/follow-jobs`, `GET /api/follow-jobs/status` et `POST /api/users/automatic-reconnect` (job de follow de Relations v3) : seules des identités partent à la base (048 ; l'ancien corps `nodeIds` est refusé) (handles refusés), dédoublonnage, réveil du worker par Redis et panne de Redis absorbée, « tout suivre », rien à suivre, les six états de la sheet, 404 identique pour un job inconnu ou d'autrui, file fermée (`FOLLOW_JOBS_ENABLED`) → 503 sans job, 400 / 401 / 500 / 503, rate limit. | Route handlers, service, repository, Redis. | Fully mocked. | `TEST_SKIP_DB=1`. Le SQL est dans le fichier suivant. |
| `pg-follow-jobs-repository.test.ts` | `jobs.enqueue_follow_job`, `get_follow_job_status`, `resolve_follow_job` (migrations 043 et 048) : cibles résolues en base depuis des identités, contact venu d'un sync proposé sur l'autre réseau seulement (ligne sans id X), règle des arêtes, exclusions (déjà suivi, introuvable, réseau non lié, id hors des suivis), compte modéré suivable (093), ajout au job en cours, « Réessayer », « tout suivre » résolu par le worker, isolation, 22023, et aucun droit de l'app sur les tables de la file. | PostgreSQL, deux rôles. | Real DB. | Appels par le rôle de l'app, jeu de données et lecture des tables par `TEST_DB_FIXTURE_USER`. Rien n'est poussé dans Redis ; ne pas lancer sur une base dont le worker lit la file des follows. Sauté sans le rôle ou sans 043. Tout est supprimé en fin de fichier. |
| `pg-feed-consent-notify.test.ts` | Migration 057 : `public.handle_newsletter_consent_update()` publie les changements du consentement `feed` sur `pg_notify('consent_processing')` (accorder, retirer, ancienne ligne archivée inactive), et un type non notifié ne publie toujours rien. Bloc 060 (F13, sauté sans la colonne `consent_origin`) : ligne `default` notifiée sans poser `have_seen_newsletter`, ligne `sheet` à valeur égale notifiée, `getFeedConsentState`, `settings` après `sheet` garde « vue », contrainte d'origine. | PostgreSQL, deux rôles, connexion directe (LISTEN). | Real DB. | Écriture par le rôle de l'app (`pgConsentRepository.updateConsent`, le chemin de la route) ; personne de test, écoute et nettoyage par `TEST_DB_FIXTURE_USER` / `TEST_DB_FIXTURE_PASSWORD`. La personne n'a aucun compte lié : une app qui écoute la base envoie au service feed une liste vide, sans effet. Sauté sans le rôle ou sans 057 (lue sur le corps de la fonction). Tout est supprimé en fin de fichier. |
| `feed-actions-route.test.ts` | `POST /api/contents/like` et `/repost` (F10) : 401, validation, Bluesky (cid lu sur le réseau, like / repost, déjà fait, double clic, annulation, réseau non lié, reconnexion, post introuvable, quota partagé, 429, panne), Mastodon (statut retrouvé sur l'instance de la personne, favourite / reblog et leurs annulations, droit manquant, compte Fediverse, 429 jamais une reconnexion, statut introuvable : supprimé / injoignable / instance qui ne sert plus), la trace jamais bloquante, `statesFor`. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Routes et service réels ; middleware, repositories, client OAuth Bluesky, agent atproto, quota, résolution d'hôte et `fetch` mockés. Rien ne parle à Bluesky ni à une instance Mastodon. |
| `mastodon-app-registration.test.ts` | `createMastodonApp` (F10) : instance inconnue enregistrée avec `write:favourites`, droits suffisants → rien, droits insuffisants → nouvelle application et ligne remplacée, refus de l'instance ou écriture en échec → ancienne application, migration 058 absente → aucun enregistrement. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Repository, résolution d'hôte et `fetch` mockés. Le maintien des jetons de l'ancienne application n'est pas testable ici : à prouver sur une vraie instance. |
| `pg-feed-actions-repository.test.ts` | Migration 058 : `network.feed_actions` (noter, relire, une seule ligne par action, page de feed limitée à la personne, annulation, CHECK, suppression avec le compte) et `instances.mastodon_instances.scopes` (valeur par défaut d'une ligne écrite sans la colonne, remplacement de la ligne). | PostgreSQL, deux rôles. | Real DB. | Lectures et écritures par le rôle de l'app (ses droits sur la table sont ainsi vérifiés) ; personnes de test et nettoyage par `TEST_DB_FIXTURE_USER`. Sauté sans le rôle ou sans 058 (lue sur la table). Tout est supprimé en fin de fichier. |
| `feed-route.test.ts` | `GET /api/contents/feed`, `/community` et `/communities` (F6) : 401, `viewer` imposé par la session et refusé en paramètre, les trois modes, replis et leurs raisons, communauté sans post récent, aucun numéro de communauté en dur, état des actions (posts et jumeaux) jamais bloquant, texte Mastodon nettoyé, service injoignable / mal configuré, caches Redis, limites de débit. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Routes, service et client du service réels ; middleware, lecture du graphe, Redis, `feedActionService` et `fetch` mockés. Rien ne parle au service feed. |
| `newsletter-request-route.test.ts` | `GET` et `POST /api/newsletter/request` (F13) : `feedOrigin` / `feedSeenAt` avec ligne `sheet`, ligne `default`, sans ligne ; `origin` passé au service avec ip et user agent, `settings` par défaut dans les deux formats. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Route réelle ; `UserService` et le middleware mockés. Le schéma Zod (`origin` accepté / refusé) est dans `unit/v3/feed-consent.test.ts`. |
| `delete-route.test.ts` | `DELETE /api/delete` (F13) : le service feed est prévenu (`notifyFeedConsentChange(userId, false)`) avant tout effacement ; 401 sans appel. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Redis, base, repositories, SSE et notifier mockés. |
| `search-profile-route.test.ts` | `GET /api/search/profile` (Recherche v3, S8) : la carte d'une personne, la seule lecture de la recherche qui rend ses comptes — 401, validation de la clé (`i:<uuid>` ou `x:<id X>`, paramètre inconnu) sans compter dans le quota, carte complète, personne morale sans identité, `profile: null`, quota de 500 cartes par jour (429 `ERR_SEARCH_PROFILE_QUOTA`, compteur à part, alerte, Redis en panne), 22023 → 400, 57014 → 503, 500, limite de débit 60 / 5 min. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Route, service et quota réels ; middleware, repository, Redis et logger mockés. La liste `card` de la migration 069 est dans `pg-search-accounts.test.ts`. |
| `search-route.test.ts` | `GET /api/search` (Recherche v3, S3, S4, S6 et S8) : S8 — une ligne ne rend que ce qu'elle affiche (ni comptes, ni cibles de suivi, ni « Communs », ni l'avatar d'un autre compte) ; S6 — `seed` refusé (400), `cursor` (pages de « Tous » à champ vide, `nextCursor`, dernière page, personne morale en fin de page, refus hors de « Tous » à champ vide), quota de 100 recherches avec saisie par jour (429 `ERR_SEARCH_DAILY_QUOTA`, alerte, champ vide non compté, Redis en panne) ; `popular` et `relevant` (classement lu en cache 5 minutes ou calculé, tête de `popular` retirée de `relevant` à chaque requête, lignes remises dans l'ordre des clés, `followingKnown`, 503 si le classement est trop long) ; 401, validation (liste, saisie de 1 ou 2 caractères ou de plus de 64, caractère de contrôle, limite, paramètre inconnu), champ vide, saisie nettoyée (bords, `@` initial), apostrophe / tirets / `=` acceptés, forme d'une ligne, personne morale sans identité, `relevant` / `popular` vides sans appel à la base, communautés par libellé fr ou en avec leur taille (cache Redis 1 h, `size: null` si indisponible), 22023 → 400, 57014 → 503, 500, saisie jamais journalisée, limite de débit. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Route et service réels ; middleware, repository, Redis et logger mockés. L'entrée `searchAccount` de `POST /api/follow-jobs` est dans `follow-jobs-route.test.ts`. |
| `feed-author-route.test.ts` | `POST /api/contents/author` et `GET /api/contents/author-post` (F8) : 401, validation (uri d'un autre réseau, pseudo mal formé, identité injectée), auteur désigné par le DID de l'uri ou par pseudo + instance, profil dans la forme d'une ligne de Relations, auteur inconnu ou non consentant → `profile: null`, soi-même ; dernier post : personne jamais rendue, texte Mastodon nettoyé, non-membre sans appel au service, service en panne / mal configuré ; limites de débit. | Aucun. | Mocké (`TEST_SKIP_DB=1`). | Routes et service réels ; middleware, repositories et client du service mockés. L'entrée `feedAuthor` de `POST /api/follow-jobs` est dans `follow-jobs-route.test.ts`. |
| `pg-feed-author.test.ts` | Migration 059 (saute sans 070, dont le repository lit `network.last_post_owner`) : `network.feed_author_profile` (par DID, par pseudo + instance, compte X non montré, `follows_you`, non consentant / inconnu → rien, soi-même), `network.feed_identity_owner`, `jobs.enqueue_feed_author_follow` (rien pour un non-consentant, soi-même ou sans réseau lié ; ligne sans id X ; auteur de l'archive X avec son id X ; même job ; un réseau choisi ; 22023), segment `gps` de Suivi (auteur suivi sans arête, une seule ligne, quitte le segment quand un sync voit le suivi). | PostgreSQL, deux rôles. | Real DB. | Appels par le rôle de l'app (repositories) ; jeu de données par `TEST_DB_FIXTURE_USER`. Les consentements `feed` de test déclenchent le `pg_notify` de 057 (une app qui écoute envoie au service des personnes qu'il ne connaît pas, sans effet). Sauté sans le rôle ou sans 059. Tout est supprimé en fin de fichier. Vert sur nexus le 07/10 et le 12/10 (après 064). |
| `pg-member-place.test.ts` | « Ma communauté » (185) : `network.member_place` — compte X lié → son nœud ; X resté dans l'identité sans compte lié → d'après l'archive ; Bluesky + Mastodon seuls → les deux comptent ; rien de placé → aucune ligne ; personne morale inscrite → son nœud ; `map_me`, `resolveViewerCommunity`, `member_places` ; catalogue des communautés lu par le rôle de l'app. | 185 (sauté sans elle). | Vraie base, deux rôles (`TEST_DB_FIXTURE_USER`). | Écrit des nœuds hors du carré de la carte dans la table de la version en cours, `social_accounts`, le dictionnaire, des arêtes, `sources_targets`, une fiche de `consent.public_accounts` ; tout est supprimé en fin de fichier. S'appuie sur le trigger de `social_accounts`. |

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

Fully mocked route tests (marked `TEST_SKIP_DB=1` in the table above, plus `unit/api-errors.test.ts`) run without any database:

```bash
TEST_SKIP_DB=1 npx vitest run src/lib/__tests__/integration/validation-middleware-errors.test.ts
```

`TEST_SKIP_DB=1` makes `setup.ts` skip the Postgres connection and the per-test transaction. Real-DB tests fail in that mode, by design.

Run a single test file:

```bash
npx vitest run src/lib/__tests__/integration/provider-account-sync-job-consumer.test.ts
```

For tests requiring Redis and direct PostgreSQL notifications, ensure PostgreSQL and Redis are reachable and the schema migrations are applied.

<p align="center">
  <a href="https://gps.social"><img src=".gitlab/readme/gps-social.svg" alt="GPS.social" width="280"></a>
</p>

<h3 align="center">Retrouvez votre réseau sur Bluesky, Mastodon et le Fediverse<br>
<sub>Find your network on Bluesky, Mastodon and the Fediverse</sub></h3>

<p align="center">
  <a href="https://gps.social"><b>gps.social</b></a> ·
  <a href="https://gps.social/discover">explorer la carte sans compte / explore without an account</a>
</p>

<p align="center"><a href="#français">Français</a> · <a href="#english">English</a></p>

---

<p align="center">
  <img src=".gitlab/readme/helloquittex.svg" alt="HelloQuitteX" height="64">
  &nbsp;&nbsp;➜&nbsp;&nbsp;
  <img src=".gitlab/readme/openportability.svg" alt="OpenPortability" height="72">
  &nbsp;&nbsp;➜&nbsp;&nbsp;
  <img src=".gitlab/readme/gps-social.svg" alt="GPS.social" height="64">
</p>

<p align="center">
  <i>La même équipe, le même projet, un nouveau nom.</i><br>
  <i>Same team, same project, a new name.</i>
</p>

---

## Français

**GPS.social** aide chacun à retrouver son réseau sur les réseaux
sociaux ouverts — Bluesky, Mastodon et le Fediverse — et à s'y repérer : reconnexion de ses
relations, carte des communautés, fil d'actualité multi-réseaux.

Le service est en ligne sur **https://gps.social**.

### D'où on vient

Tout a commencé avec **HelloQuitteX**, pour aider à quitter X sans perdre ses contacts. Le projet
est devenu **OpenPortability** — la portabilité de son réseau d'un réseau social à l'autre — puis
**GPS.social** : retrouver ses contacts, et surtout s'orienter dans les communautés de Bluesky et
de Mastodon. Vous aviez un compte ? Connectez-vous comme avant : rien n'est perdu.

C'est un projet de recherche de l'**Institut des Systèmes Complexes de Paris Île-de-France
(CNRS, ISC-PIF)**, qui étudie la migration des réseaux sociaux fermés vers les écosystèmes ouverts
(AT Protocol, ActivityPub).

### Ce que fait l'application

- **Connexion** avec un compte Bluesky, Mastodon (ou toute instance du Fediverse), X, LinkedIn ou
  YouTube, et liaison de plusieurs comptes à une même personne.
- **Import d'archive** (X, LinkedIn) pour retrouver ses relations.
- **Relations** : qui, parmi les personnes suivies ailleurs, est déjà sur Bluesky ou Mastodon, et
  reconnexion en un geste (ou automatiquement).
- **Carte des communautés** : le graphe des comptes, ses communautés et sous-communautés, et sa
  propre position dedans. Une version sans compte est accessible sur `/discover`.
- **Feeds** : un fil multi-réseaux, avec like, partage et signalement.
- **Recherche** de personnes et de communautés.
- Interface en 7 langues (fr, en, de, es, it, pt, sv).

### Ce dépôt

Ce dépôt contient l'application web (Next.js). Elle s'appuie sur d'autres composants, maintenus
à part par l'équipe :

- un **worker** qui exécute les tâches longues (synchronisation des réseaux, suivis, imports
  d'archives) ;
- un **service de feed** qui collecte et classe les posts publics des membres consentants ;
- les **calculs du graphe** (plongements, communautés, nommage), lancés hors ligne.


### Pile technique

- Next.js 16 (App Router), React 19, TypeScript
- Auth.js (`next-auth` v5) ; OAuth AT Protocol (`@atproto/oauth-client-node`)
- PostgreSQL (via PgBouncer), Redis
- deck.gl pour la carte, Tailwind CSS 4, `next-intl`
- Vitest (tests unitaires et d'intégration)

### Développement

Prérequis : Node.js `^20.19` ou `>=22.12`, une base PostgreSQL et un Redis.

```bash
npm install
cp .example.env.local .env.local   # puis renseigner les variables
npm run dev
```

Build de production :

```bash
npm run build
```

#### Tests

Les tests utilisent Vitest. Ceux qui sont entièrement simulés tournent sans base de données :

```bash
TEST_SKIP_DB=1 npm run test:unit
```

Les tests des dépôts PostgreSQL (`src/lib/__tests__/unit/repositories/pg-*`, `pg-adapter`) et ceux
de `src/lib/__tests__/integration/` ont besoin d'une base avec le schéma de l'application : sans
elle, ils échouent.

### Contribuer

Les issues et les pull requests sont les bienvenues sur le miroir GitHub,
[`FannyCaulfield/GPS.social`](https://github.com/FannyCaulfield/GPS.social), vers la branche `main` :
voir [`CONTRIBUTING.md`](CONTRIBUTING.md). L'ancien dépôt GitHub (`ISCPIF/OpenPortability`) est archivé.

### Licence

© 2024-présent CNRS ISC-PIF — https://iscpif.fr

Distribué sous licence **GNU AGPLv3** et une variante **CeCILL** compatible Affero. Voir
[`LICENSE`](LICENSE).

---

## English

**GPS.social** helps people find their network again on open social
networks — Bluesky, Mastodon and the Fediverse — and find their way around: reconnecting with
their contacts, a map of communities, a cross-network feed.

The service is live at **https://gps.social**.

### Where we come from

It all started with **HelloQuitteX**, to help people leave X without losing their contacts. The
project became **OpenPortability** — carrying your network from one social network to another —
then **GPS.social**: finding your contacts, and above all finding your way around the communities
of Bluesky and Mastodon. Had an account? Sign in as before: nothing is lost.

It is a research project of the **Complex Systems Institute of Paris Île-de-France (CNRS,
ISC-PIF)**, studying the migration from closed social networks to open ecosystems (AT Protocol,
ActivityPub).

### What the app does

- **Sign in** with a Bluesky, Mastodon (or any Fediverse instance), X, LinkedIn or YouTube
  account, and link several accounts to one person.
- **Archive import** (X, LinkedIn) to recover one's connections.
- **Connections**: who, among the people you follow elsewhere, is already on Bluesky or Mastodon,
  and reconnect in one click (or automatically).
- **Community map**: the account graph, its communities and sub-communities, and your own position
  in it. A no-account version is available at `/discover`.
- **Feeds**: a cross-network feed, with like, share and report.
- **Search** for people and communities.
- Interface in 7 languages (fr, en, de, es, it, pt, sv).

### This repository

This repository holds the web application (Next.js). It relies on other components, maintained
separately by the team:

- a **worker** running long tasks (network sync, follows, archive imports);
- a **feed service** collecting and ranking public posts of consenting members;
- the **graph computations** (embeddings, communities, naming), run offline.


### Tech stack

- Next.js 16 (App Router), React 19, TypeScript
- Auth.js (`next-auth` v5); AT Protocol OAuth (`@atproto/oauth-client-node`)
- PostgreSQL (through PgBouncer), Redis
- deck.gl for the map, Tailwind CSS 4, `next-intl`
- Vitest (unit and integration tests)

### Development

Requirements: Node.js `^20.19` or `>=22.12`, a PostgreSQL database and a Redis instance.

```bash
npm install
cp .example.env.local .env.local   # then fill in the variables
npm run dev
```

Production build:

```bash
npm run build
```

#### Tests

Tests use Vitest. The fully mocked ones run without a database:

```bash
TEST_SKIP_DB=1 npm run test:unit
```

The PostgreSQL repository tests (`src/lib/__tests__/unit/repositories/pg-*`, `pg-adapter`) and
those in `src/lib/__tests__/integration/` need a database with the application schema: without
it, they fail.

### Contributing

Issues and pull requests are welcome on the GitHub mirror,
[`FannyCaulfield/GPS.social`](https://github.com/FannyCaulfield/GPS.social), against the `main` branch:
see [`CONTRIBUTING.md`](CONTRIBUTING.md). The former GitHub repository (`ISCPIF/OpenPortability`) is archived.

### License

© 2024-present CNRS ISC-PIF — https://iscpif.fr

Released under the **GNU AGPLv3** and an Affero-compatible **CeCILL** variant. See
[`LICENSE`](LICENSE).

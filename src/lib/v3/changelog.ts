/**
 * L'historique des versions (11/12) : Réglages › Historique des
 * versions, ouvert par « À propos » (la section des Réglages, la carte de la barre desktop).
 *
 * Une entrée par version publiée sur le `main` du GitLab public (le tag `v<version>`, le titre du
 * commit), depuis la 3.0, la plus récente en tête. Le texte, écrit pour les membres et pas pour les
 * développeurs, est dans les messages : `v3Settings.changelogPage.versions.<clé>.<item>` (fr et en ;
 * `<clé>` : `changelogKey`). Les correctifs sans effet visible ne s'y écrivent pas.
 *
 * **À chaque version** : ajouter son entrée ici et ses textes, dans le même commit que le numéro de
 * `package.json` — un test vérifie que la version de `package.json` a son entrée.
 */
export type ChangelogEntry = {
  /** Le numéro, sans « v » (`3.1.6`). */
  version: string
  /** Le jour de la version sur le GitLab public (`AAAA-MM-JJ`). */
  date: string
  /** Les nouveautés, dans l'ordre d'affichage : les clés de leurs textes. */
  items: readonly string[]
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '3.1.13',
    date: '2026-12-28',
    items: ['followOrganisations', 'organisationPosts', 'followAtOnce', 'newPosts', 'networkRefresh', 'findMe'],
  },
  { version: '3.1.12', date: '2026-12-23', items: ['connect', 'discoverFeed', 'discoverTips'] },
  { version: '3.1.11', date: '2026-12-21', items: ['platformFilter', 'organisationTag', 'botWelcome'] },
  { version: '3.1.10', date: '2026-12-18', items: ['autoFollow', 'followPace', 'unlink', 'searchWords', 'localTime'] },
  { version: '3.1.9', date: '2026-12-16', items: ['lighter'] },
  { version: '3.1.8', date: '2026-12-14', items: ['speed'] },
  {
    version: '3.1.7',
    date: '2026-12-11',
    items: ['tutorial', 'changelog', 'postPage', 'videos', 'onboardingDesktop', 'blueskyLogin'],
  },
  { version: '3.1.6', date: '2026-12-10', items: ['invite', 'youtubeShare', 'searchEngines', 'verifiedIcon'] },
  {
    version: '3.1.5',
    date: '2026-12-08',
    items: ['badges', 'verifiedFilter', 'accountTransfer', 'archiveDelete', 'organizations', 'myCommunity', 'searchDiscovery'],
  },
  { version: '3.1.4', date: '2026-12-05', items: ['hiddenCommunity'] },
  { version: '3.1.3', date: '2026-12-04', items: ['panelOpen', 'postBack'] },
  { version: '3.1.2', date: '2026-12-04', items: ['navigation', 'communityFeedAddress', 'youAreHere', 'botMessages'] },
  { version: '3.1.1', date: '2026-11-27', items: ['repliesLive', 'postPage', 'emoji', 'profileCard', 'viewChoice', 'bookmarkThumbnails', 'consentErrors'] },
  { version: '3.1.0', date: '2026-11-26', items: ['bookmarks', 'replies', 'discoverMembers', 'quotedPost', 'publicPages', 'privacyPolicy'] },
  { version: '3.0', date: '2026-11-20', items: ['newApp', 'desktop', 'discover', 'connections', 'archiveImport'] },
]

/** La clé des textes d'une version (un point ne peut pas être dans une clé de message) : `3.1.6` → `v3_1_6`. */
export function changelogKey(version: string): string {
  return `v${version.replaceAll('.', '_')}`
}

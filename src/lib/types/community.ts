/**
 * Contrat de GET /api/communities/card — la fiche d'une communauté du graphe
 * (`/app/communaute?community=<id>`, Figma Cluster_Sheet 93:11255). Partagé entre la route et le front.
 */
import type { FeedNetworkPost } from './feed'
import type { SearchAccount } from './search'

/**
 * Un compte influent : une ligne de la recherche (la carte de profil sait l'afficher, et la
 * suivre par `searchAccount`), plus le nombre de membres de GPS.social qui la suivent.
 */
export type CommunityInfluencer = SearchAccount & { followers: number }

export type CommunityCardResponse = {
  /** `community` du graphe en service (`graph.graph_current`) : un numéro du catalogue de la version. */
  community: number
  /**
   * La fiche d'une sous-communauté (C5, `?sub=<C.k>`) : sa clé ; absente pour la fiche d'une
   * communauté. Les chiffres sont alors ceux de la sous-communauté, et `post` vaut null (le post
   * d'une sous-communauté : un prochain chantier, 19/10).
   */
  sub?: string
  /** Comptes du graphe dans la communauté. null : comptage indisponible. */
  size: number | null
  /**
   * Part de MES abonnés qui sont dans cette communauté, en pour cent (0..100) — le chiffre du bloc
   * « Communautés de vos followers » de Relations. null : aucun abonné connu dans le graphe, ou
   * lecture en échec.
   */
  share: number | null
  /**
   * Le post le plus populaire (♡ + ↻) du feed de la communauté sur les 48 dernières heures, parmi
   * ceux que PERSONNE n'a signalés ; à défaut, le plus populaire du feed servi. Le même pour tout
   * le monde (cache de 5 minutes), sans l'état de la lectrice (`actions` à faux). null : feed
   * vide, tous signalés, ou service indisponible. Jamais une vidéo YouTube (Y3) : elle n'a ni ♡ ni ↻.
   */
  post: FeedNetworkPost | null
  /**
   * Les comptes montrables de la communauté les plus suivis par les membres (migration 067), 3 au
   * plus, ceux que je suis déjà compris. `[]` : aucun, lecture en échec, ou 067 pas appliquée.
   */
  influencers: CommunityInfluencer[]
}

/**
 * Contrat de GET /api/communities/cards — la vue Liste de la carte (C4) : une carte par
 * communauté de la version en cours du graphe, quel que soit leur nombre, déjà triée.
 */
export type CommunityListCard = CommunityCardResponse & {
  /**
   * Rang par part de mon réseau (1 = « 1er »). null : part inconnue (aucun abonné dans le
   * graphe, ou lecture en échec) — la liste est alors rangée par taille, sans rang.
   */
  rank: number | null
}

export type CommunityCardsResponse = {
  /** Version du graphe des communautés listées (`graph.versions.id`). */
  version: { id: number }
  cards: CommunityListCard[]
}

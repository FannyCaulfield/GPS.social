import type { ProfileItem } from '@/lib/types/feedAuthor'

/**
 * La liste des relations en commun (16/11/2026) : règles pures de l'écran. La case
 * « Communs » de la carte de profil est un bouton quand la liste peut exister ; il ouvre la liste à
 * la place du contenu de la carte.
 */

const IDENTITY_KEY = /^i:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

/** L'identité de la personne d'une carte : sa clé `i:<identité>`, sinon celle de son suivi ; null sinon. */
export function profileIdentityId(item: Pick<ProfileItem, 'id' | 'follow'>): string | null {
  return IDENTITY_KEY.exec(item.id)?.[1] ?? item.follow?.identityId ?? null
}

/** La case « Communs » ouvre-t-elle la liste ? 0 s'affiche sans bouton ; inconnu : pas de case. */
export function opensCommonRelations(item: Pick<ProfileItem, 'id' | 'follow' | 'commonRelations'>): boolean {
  return item.commonRelations !== null && item.commonRelations > 0 && profileIdentityId(item) !== null
}

/** GET /api/my_network/common : l'identité, la suite, la preuve d'une carte d'auteur du feed. */
export function commonRelationsUrl(identityId: string, cursor: string | null, proof: string | null | undefined): string {
  const params = new URLSearchParams({ identity: identityId })
  if (cursor) params.set('cursor', cursor)
  if (proof) params.set('proof', proof)
  return `/api/my_network/common?${params.toString()}`
}

/**
 * Ce que la carte de profil montre à la place de son contenu : rien (la carte), la liste des
 * relations en commun d'une personne, ou la carte d'une ligne de cette liste. Une pile : le retour
 * enlève le haut ; la carte d'une ligne peut ouvrir sa propre liste.
 */
export type ProfileStackEntry =
  | { kind: 'common'; of: ProfileItem }
  | { kind: 'profile'; item: ProfileItem }

/** La pile, pour la carte de `rootId` seulement : une autre carte repart de la carte elle-même. */
export type ProfileStack = { rootId: string; entries: ProfileStackEntry[] }

export function stackFor(stack: ProfileStack | null, rootId: string | null): ProfileStackEntry[] {
  return stack && rootId !== null && stack.rootId === rootId ? stack.entries : []
}

export function pushStack(stack: ProfileStack | null, rootId: string, entry: ProfileStackEntry): ProfileStack {
  return { rootId, entries: [...stackFor(stack, rootId), entry] }
}

export function popStack(stack: ProfileStack | null, rootId: string): ProfileStack {
  return { rootId, entries: stackFor(stack, rootId).slice(0, -1) }
}

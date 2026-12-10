import logger from '@/lib/log_utils'
import { graphMapService } from '@/lib/services/graphMapService'
import { memberIdentitiesOf } from '@/lib/services/memberIdentityService'
import { onboardingResultsService } from '@/lib/services/onboardingResultsService'
import { isSafeImageUrl } from '@/lib/security/safeImageFetch'
import { pickInviteSubs, type InviteData, type InviteSubPlace } from '@/lib/v3/invite'

/**
 * Inviter son réseau (10/12/2026 ; `docs/etat/ETAT_invitation.md`) : de quoi écrire le texte et
 * dessiner l'image, pour `GET /api/invite` et `GET /api/invite/image`. Rien n'est gardé ici : chaque
 * morceau vient d'un service qui a déjà son cache.
 * - `found` : la somme des `matched` de l'écran Résultat (`onboardingResultsService`, même cache) ;
 *   un contact retrouvé par deux sources compte deux fois (accepté, c'est le chiffre déjà montré) ;
 * - `community`, `sub` : ceux de `map/me` (`sub` seulement en `source: node`) ;
 * - `subs`, `siblings` : les sous-communautés de ma communauté dans la version en cours, par taille
 *   (le rayon de `graphMapService.clusters()` : le disque du calcul, 085, sinon son estimation) ;
 * - `photo` : l'adresse de la photo de l'identité (102), jamais envoyée au navigateur (`hasPhoto`).
 * Chaque lecture en échec est ignorée (le texte et l'image ont leurs variantes) ; aucune n'arrête la route.
 */
export type InviteSource = Omit<InviteData, 'subs' | 'siblings'> & {
  subs: InviteSubPlace[]
  siblings: InviteSubPlace[]
  photo: string | null
  /** Ma place sur la carte (coordonnées du graphe), pour poser la photo dans l'image ; jamais envoyée. */
  me: { x: number; y: number } | null
}

/** Les comptes liés de la session (le réseau Fediverse se lit à partir d'eux, comme l'écran Résultat). */
type LinkedAccount = { provider: string; username?: string | null; instance?: string | null }

async function settle<T>(label: string, userId: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work()
  } catch (error) {
    logger.logWarning('Service', `inviteService.${label}`, 'Invite data partly unavailable', userId, {
      reason: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

export const inviteService = {
  async source(userId: string, accounts: readonly LinkedAccount[] | undefined): Promise<InviteSource> {
    const [results, me, identities] = await Promise.all([
      settle('results', userId, () => onboardingResultsService.getResults(userId, accounts)),
      settle('me', userId, () => graphMapService.me(userId)),
      settle('identity', userId, () => memberIdentitiesOf(userId, [userId], 'inviteService.source', { badges: false })),
    ])
    const found = results ? results.sources.reduce((sum, source) => sum + (Number.isFinite(source.matched) ? source.matched : 0), 0) : null
    const community = me?.position?.community ?? null
    const sub = community !== null && me?.position?.source === 'node' && typeof me.sub === 'string' && me.sub ? me.sub : null

    let all: InviteSubPlace[] = []
    if (community !== null) {
      const clusters = await settle('clusters', userId, () => graphMapService.clusters())
      all = (clusters?.clusters ?? [])
        .filter((cluster) => cluster.community === community)
        .map((cluster) => ({
          key: cluster.key,
          size: Math.round((cluster.r > 0 ? cluster.r : cluster.size) * 1000) / 1000,
          x: cluster.cx,
          y: cluster.cy,
          r: cluster.r,
        }))
    }
    const { subs, siblings } = pickInviteSubs(all, sub)
    const avatar = identities?.get(userId)?.avatarUrl ?? null
    const photo = isSafeImageUrl(avatar) ? avatar : null
    const position = me?.position
    const place = community !== null && position && Number.isFinite(position.x) && Number.isFinite(position.y) ? { x: position.x, y: position.y } : null
    return { found, community, sub, subs, siblings, hasPhoto: photo !== null, photo, me: place }
  },

  /** Ce que le navigateur reçoit : sans l'adresse de la photo. */
  async data(userId: string, accounts: readonly LinkedAccount[] | undefined): Promise<InviteData> {
    const { photo: _photo, me: _me, subs, siblings, ...data } = await this.source(userId, accounts)
    const bare = ({ key, size }: { key: string; size: number }) => ({ key, size })
    return { ...data, subs: subs.map(bare), siblings: siblings.map(bare) }
  },
}

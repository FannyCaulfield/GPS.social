/**
 * Consentement `feed` (Feeds v3, F1) : « mes posts publics peuvent apparaître dans le feed des
 * autres membres ». Il porte sur MES posts, pas sur ma lecture. Règles pures, partagées par les
 * Réglages (interrupteur + sheet de retrait) et par la sheet de demande de /app/feed.
 */

import { shouldShowFeedConsentSheet } from '@/lib/consent/feedConsentPolicy'

export { effectiveFeedConsent, feedSheetAudience, initialFeedToggle } from '@/lib/consent/feedConsentPolicy'

/** Activer est direct ; retirer passe par une confirmation (les posts sont supprimés côté service). */
export function feedConsentStep(next: boolean): 'apply' | 'confirm' {
  return next ? 'apply' : 'confirm'
}

/**
 * Faut-il ouvrir la sheet d'information du partage des posts ? Seulement quand les consentements
 * sont lus, que la personne ne l'a jamais vue et n'a jamais répondu (`seenAt` null, 131), et
 * qu'elle a un compte Bluesky ou Mastodon lié (`hasPostingAccount`, 10/11 : sans lui, elle
 * n'a aucun post à partager — archive X seule, par exemple). `dismissed` : sheet fermée sans
 * « Continuer » pendant cette visite — rien n'est enregistré, elle revient à la visite suivante.
 */
export function shouldAskFeedConsent(state: {
  loaded: boolean
  seenAt: string | null
  dismissed: boolean
  hasPostingAccount: boolean
}): boolean {
  return state.loaded && state.hasPostingAccount && shouldShowFeedConsentSheet(state) && !state.dismissed
}

/** Valeur à afficher après une écriture : celle demandée si la route a accepté, sinon l'ancienne. */
export function consentAfterWrite<T extends boolean | undefined>(previous: T, attempted: boolean, ok: boolean): T | boolean {
  return ok ? attempted : previous
}

import { cache } from 'react'
import { auth } from '@/app/auth'

/**
 * La session d'une page, lue une fois par rendu (charge, 15/12/2026 ; piste 6 de
 * `PROMPT_charge_optimisations_app.md`) : le layout racine, celui de `/app` et la page demandaient
 * chacun `auth()` — trois déchiffrements du jeton et trois lectures en base de l'utilisateur et de ses
 * comptes pour la même requête. `cache` de React la garde le temps d'un rendu serveur, pour tous les
 * layouts et la page ; la requête suivante relit tout (rien n'est gardé d'une requête à l'autre).
 *
 * Pour les layouts, les pages et ce qu'ils appellent. Une route d'API ou une action serveur garde
 * `auth()` : hors d'un rendu, `cache` ne garde rien.
 */
export const getSession = cache(() => auth())

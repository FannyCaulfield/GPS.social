/**
 * La zone qui défile d'un écran de l'app v3. Sur mobile, c'est le `<main>` du shell
 * (`AppScrollShell`) ; sur l'accueil desktop (DK1), le feed défile dans le panneau de droite, pas
 * dans `<main>`. Les deux portent `data-v3-scroll-root` : tout ce qui suit le défilement (capsule
 * de temps, profondeur lue pour Umami, position gardée par F12, « Revenir en haut », suite chargée
 * au défilement) cherche la plus proche, jamais `closest('main')`.
 */
export const SCROLL_ROOT_ATTRIBUTE = 'data-v3-scroll-root'

export function scrollRootOf(node: Element | null | undefined): HTMLElement | null {
  return (node?.closest(`[${SCROLL_ROOT_ATTRIBUTE}]`) as HTMLElement | null) ?? null
}

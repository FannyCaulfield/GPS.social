/**
 * Les pages de travail (`/dev/tokens`, `/dev/components`, `/dev/carte-formes`, `/dev/umap`) : fermées
 * par défaut (V3-15). Ouvertes par `DEV_PAGES=on` (la beta, si l'on veut la vitrine) ou par `next dev`
 * sur le poste (la vitrine locale et Playwright). Jamais en prod : la variable n'y est pas posée.
 * Lue à chaque requête (les pages sont `force-dynamic`) : pas besoin de reconstruire pour l'ouvrir.
 */
export function devPagesEnabled(): boolean {
  return process.env.DEV_PAGES === 'on' || process.env.NODE_ENV === 'development';
}

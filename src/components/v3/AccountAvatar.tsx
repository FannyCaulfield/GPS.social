import { Check } from 'lucide-react';

/**
 * Avatar du compte connecté, badge « connecté » en bas à droite — Figma kJkLML7HU3it5iJ2aT2yQP :
 * 1:3574 / 1:7107 (compte connecté), 1:3868 / 1:7446 (Résultat). Cercle de 140px, liseré blanc,
 * badge de 48px à la couleur de marque.
 *
 * `image` : photo de profil lue dans la session (twitter_image, bluesky_image, mastodon_image) ;
 * absente, l'initiale du nom. Balise <img> et non next/image : l'URL vient de n'importe quelle
 * instance, aucune liste de domaines ne peut la couvrir. Décorative : le nom du compte est écrit
 * à côté par l'écran.
 * Le ✕ de la maquette (déliaison) n'est pas implémenté : voir CLAUDE.md du dossier de travail.
 */
export function AccountAvatar({ name, image = null }: { name: string; image?: string | null }) {
  const initial = name.replace(/^@/, '').charAt(0).toUpperCase();

  return (
    <div className="relative size-35 shrink-0">
      <div className="flex size-full items-center justify-center rounded-pill bg-surface-raised p-1.5 shadow-sheet">
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- URL d'instance arbitraire, voir plus haut.
          <img src={image} alt="" referrerPolicy="no-referrer" className="size-full rounded-pill object-cover" />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-full items-center justify-center rounded-pill bg-interactive-soft font-display text-display text-title"
          >
            {initial}
          </span>
        )}
      </div>
      <span className="absolute bottom-0 right-0 flex size-12 items-center justify-center rounded-pill border-4 border-surface-raised bg-brand">
        <Check aria-hidden="true" focusable="false" className="size-6 text-on-brand" />
      </span>
    </div>
  );
}

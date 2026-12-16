import { getSession } from '@/lib/auth/session';
import { GalaxyBackground } from '@/components/v3/GalaxyBackground';
import { ThemeRoot } from '@/components/v3/ThemeRoot';
import { backToAppPath } from '@/lib/v3/routes';
import { NotFoundContent } from './NotFoundContent';

/**
 * La page 404, au dessin du v3 (non dessinée) : le fond galaxie, le logo, et la carte de la sheet
 * (surface, coins, ombre de la modale) au centre de l'écran, mobile comme desktop — sans « 404 » en
 * grand (13/11). Atteinte connecté ou non, depuis n'importe quelle adresse inconnue
 * (`[...not_found]`) : d'où sa propre racine de thème. « Revenir à l'appli » mène à l'app avec une
 * session, à la landing sinon (13/11). Pas d'événement Umami : le pageview de l'adresse suffit.
 */
export default async function NotFound() {
  const session = await getSession();
  const backPath = backToAppPath(Boolean(session?.user));

  return (
    <ThemeRoot className="relative isolate min-h-svh bg-page text-on-bg">
      <GalaxyBackground />
      <NotFoundContent backPath={backPath} />
    </ThemeRoot>
  );
}

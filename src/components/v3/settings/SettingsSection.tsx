import clsx from 'clsx';
import { createContext, useContext, useId, type ReactNode } from 'react';

/**
 * La section choisie dans le menu des Réglages desktop (DK8), posée par `SettingsDesktopFrame` ;
 * null hors du cadre (vitrine).
 */
export const SettingsActiveSectionContext = createContext<string | null>(null);

/**
 * Section des Réglages v3 — Figma « Section_Header » (36:8577) : titre en petites capitales
 * (General Sans gras 14, --color-text-on-bg-muted), puis ses lignes. Le « ⓘ » de « Mes données »
 * n'est pas rendu : aucun contenu derrière.
 *
 * Desktop (DK8, esquisse D10 `146:10274`), à partir de 1024px seulement :
 * - `desktopCard` : la section devient une carte (fond et coins de `SettingsCard`) ;
 * - `navKey` : l'entrée du menu à laquelle elle appartient ; quand une autre est choisie, la
 *   section est cachée (`desktop:hidden` : en dessous, toutes les sections restent affichées).
 * - `anchorId` : l'ancre de la section (`settingsSectionLink`) — un lien d'ailleurs fait défiler jusqu'à
 *   elle sur mobile (16/11 : la prise de Relations arrive sur « Mes données »).
 */
export function SettingsSection({
  title,
  children,
  navKey,
  desktopCard = false,
  anchorId,
}: {
  title: string;
  children: ReactNode;
  navKey?: string;
  desktopCard?: boolean;
  anchorId?: string;
}) {
  const titleId = useId();
  const active = useContext(SettingsActiveSectionContext);
  const hiddenOnDesktop = navKey !== undefined && active !== null && navKey !== active;
  return (
    <section
      id={anchorId}
      data-settings-section={navKey}
      aria-labelledby={titleId}
      className={clsx(
        'flex flex-col',
        anchorId && 'scroll-mt-4',
        desktopCard && 'desktop:overflow-hidden desktop:rounded-card desktop:bg-surface-soft desktop:py-3',
        hiddenOnDesktop && 'desktop:hidden',
      )}
    >
      <h2 id={titleId} className="px-6 py-2 font-body text-label leading-[normal] font-bold uppercase text-on-bg-muted">
        {title}
      </h2>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

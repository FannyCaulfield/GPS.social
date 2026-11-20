'use client';

import { MigrationBanner, MigrationBannerView } from '@/components/v3/MigrationBanner';
import { MigrationSheetContent } from '@/components/v3/MigrationSheet';

/*
 * Le bandeau « migration » de la landing (20/11, retours du designer ; la proposition C, `MigrationBanner`) :
 * une petite carte, « En savoir plus » ouvre la sheet (`MigrationSheet` : la frise de B, les textes de A).
 */
export function MigrationParts() {
  const noop = () => undefined;
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-2">
        <code className="font-display text-micro leading-flat uppercase">MigrationBanner — en haut de /landing, toujours</code>
        <div className="w-full max-w-[412px] overflow-hidden rounded-tile border border-dashed border-strong bg-page pb-16">
          <MigrationBanner />
        </div>
        <p className="max-w-[760px] font-body text-caption leading-copy">
          Par-dessus le haut du décor de la landing (aucune hauteur en plus : la page ne défile pas pour elle sur un iPhone SE). Deux rangées : HelloQuitteX → OpenPortability → gps.social, puis « En savoir plus ». « En savoir plus » ouvre la sheet ; pas de croix, il reste. Pour le retirer : MIGRATION_BANNER_ENABLED à false (src/lib/v3/migrationBanner.ts).
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <code className="font-display text-micro leading-flat uppercase">MigrationBannerView et MigrationSheetContent, figés</code>
        <div className="flex flex-wrap items-start gap-6">
          <MigrationBannerView onWhy={noop} />
          <div className="v3-sheet w-full max-w-[412px] rounded-t-sheet bg-surface p-8 shadow-sheet">
            <MigrationSheetContent onClose={noop} />
          </div>
        </div>
      </div>
    </div>
  );
}

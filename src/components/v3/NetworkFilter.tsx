'use client';

import { FunnelSimple } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SubTooltip } from '@/components/v3/map/MapControls';
import { NETWORK_GLYPHS } from '@/components/v3/relations/NetworkBadges';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SHEET_PRIMARY_CLASSES, SheetActions, SheetHeader } from '@/components/v3/ui/SheetHeader';
import { isLastChecked, networkShown, type NetworkSelection } from '@/lib/v3/networkFilter';

/**
 * Filtrer par plateforme (réunion du 17/12 ; Fanny, 18/12) — esquisse de la session, fichier « À voir avec
 * David », page « Feeds - A voir avec David », cas 18 (`379:175`) ; non dessiné par David.
 *
 * - `NetworkFilterButton` : un rond de la famille de l'interrupteur « Vérifiés » (36 px, contour de 0,5 px),
 *   icône Phosphor `FunnelSimple` ; éteint (toutes les plateformes), contour ; allumé (une plateforme au
 *   moins décochée), fond de la marque. Il ouvre la sheet (`aria-haspopup="dialog"`). Le lecteur d'écran lit
 *   « Plateformes : Mastodon » ou « Plateformes : toutes ». Desktop : la bulle de 🌐 Global au survol.
 * - `NetworkFilterSheet` : la famille des sheets (`BottomSheet dialog` : par le bas sur mobile, centrée sur
 *   desktop) ; une case par plateforme (logo rond à la couleur du réseau, nom), qui s'applique tout de
 *   suite ; la dernière cochée ne se décoche pas (grisée) ; « Terminé » ferme.
 */

export type FilterNetwork = 'twitter' | 'bluesky' | 'mastodon' | 'youtube';

export function NetworkFilterButton({
  selection,
  onOpen,
  tooltipSide = 'left',
  className,
}: {
  selection: NetworkSelection<FilterNetwork>;
  onOpen: () => void;
  /** Le bord du rond où la bulle s'aligne : `right` quand il est au bout d'une ligne (`/discover`). */
  tooltipSide?: 'left' | 'right';
  className?: string;
}) {
  const t = useTranslations('v3NetworkFilter');
  const format = useFormatter();
  const on = selection !== null;
  const names = on ? format.list(selection.map((network) => t(`networks.${network}`)), { type: 'conjunction' }) : t('all');
  return (
    <span className={clsx('group/networks relative flex shrink-0 items-center', className)}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t('buttonLabel', { networks: names })}
        onClick={onOpen}
        data-network-filter-button=""
        data-on={on ? '' : undefined}
        className={clsx(
          'inline-flex size-9 shrink-0 items-center justify-center rounded-pill border-[0.5px] border-tab',
          'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
          on ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
        )}
      >
        <FunnelSimple aria-hidden="true" focusable="false" size={20} weight={on ? 'bold' : 'regular'} />
      </button>
      <span
        aria-hidden="true"
        className={clsx(
          'pointer-events-none absolute top-full z-30 mt-1.5 hidden w-max opacity-0 transition-opacity duration-150 group-has-[[data-network-filter-button]:hover]/networks:opacity-100 group-has-[[data-network-filter-button]:focus-visible]/networks:opacity-100 motion-reduce:transition-none desktop:block',
          tooltipSide === 'right' ? 'right-0' : 'left-0',
        )}
      >
        <SubTooltip content={{ title: t('title'), lines: [on ? t('tooltipOn', { networks: names }) : t('tooltip')] }} />
      </span>
    </span>
  );
}

export function NetworkFilterSheet<N extends FilterNetwork>({
  open,
  onOpenChange,
  networks,
  selection,
  onToggle,
  intro,
  note,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Les plateformes de l'écran, dans l'ordre des cases. */
  networks: readonly N[];
  selection: NetworkSelection<N>;
  onToggle: (network: N) => void;
  /** « Montrer les posts de : » (feed), « Montrer les personnes présentes sur : » (Relations). */
  intro: string;
  /** Une phrase sous les cases (Relations, « À suivre » : on ne suit pas sur X). */
  note?: string;
}) {
  const t = useTranslations('v3NetworkFilter');
  const close = () => onOpenChange(false);
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} label={t('title')} dialog>
      <div className="flex flex-col gap-5">
        <SheetHeader icon={FunnelSimple} title={t('title')} intro={intro} closeLabel={t('close')} onClose={close} />
        <ul className="flex flex-col">
          {networks.map((network) => {
            const checked = networkShown(selection, network);
            const last = checked && isLastChecked(selection, network, networks);
            const { Glyph, bg } = NETWORK_GLYPHS[network];
            return (
              <li key={network}>
                <label
                  className={clsx(
                    'flex min-h-12 items-center gap-3 py-2',
                    last ? 'cursor-not-allowed' : 'cursor-pointer',
                  )}
                >
                  <span aria-hidden="true" className={clsx('flex size-8 shrink-0 items-center justify-center rounded-pill text-on-brand', bg)}>
                    <Glyph focusable="false" size={16} weight="bold" />
                  </span>
                  <span className={clsx('min-w-0 flex-1 font-body text-body font-medium', last ? 'text-on-bg-muted' : 'text-title')}>
                    {t(`networks.${network as FilterNetwork}`)}
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={last}
                    aria-describedby={last ? 'network-filter-last' : undefined}
                    onChange={() => onToggle(network)}
                    data-network-filter-checkbox={network}
                    className="size-5 shrink-0 accent-[var(--color-brand)] disabled:opacity-60"
                  />
                </label>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-col gap-1.5">
          <p id="network-filter-last" className="font-body text-label leading-copy text-on-bg-muted">
            {t('lastChecked')}
          </p>
          {note ? <p className="font-body text-label leading-copy text-on-bg-muted">{note}</p> : null}
        </div>
        <SheetActions>
          <PrimaryButton fullWidth className={SHEET_PRIMARY_CLASSES} onClick={close}>
            {t('done')}
          </PrimaryButton>
        </SheetActions>
      </div>
    </BottomSheet>
  );
}

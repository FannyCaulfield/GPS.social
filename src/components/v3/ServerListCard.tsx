'use client';

import clsx from 'clsx';
import { ArrowRight, CircleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { PlatformTile, type BottomCardPlatform } from './BottomCard';
import { BottomCardHeader } from './BottomCardHeader';
import { Spinner } from './ui/Spinner';

/**
 * ServerListCard — les grands serveurs d'un réseau, à toucher : on part tout de suite chez celui
 * qu'on choisit, sans rien taper. Même en-tête que BottomCard, dans la même sheet.
 * Fichier « À voir avec David », 501:107 (version C, choisie par Fanny le 23/12/2026). Dessiné :
 * le repos. Conçus ici : hover, focus, départ en cours, erreur.
 *
 * Pendant un départ, les lignes restent focusables (`aria-disabled`, pas `disabled`) et leurs clics
 * sont ignorés : la flèche de la ligne choisie laisse la place au spinner.
 */
export type ServerListCardProps = {
  platform: BottomCardPlatform;
  title: string;
  /** Au-dessus de la liste (« Où est votre compte ? »), et son nom accessible. */
  listLabel: string;
  servers: readonly string[];
  onSelect: (server: string) => void;
  /** Le serveur chez qui on est en train de partir. */
  pendingServer?: string | null;
  loadingLabel: string;
  error?: string;
  /** Le lien sous la liste (« Mon serveur n’est pas dans la liste »). */
  footer?: ReactNode;
  legal?: ReactNode;
  backLabel: string;
  onBack: () => void;
};

export function ServerListCard({
  platform,
  title,
  listLabel,
  servers,
  onSelect,
  pendingServer = null,
  loadingLabel,
  error,
  footer,
  legal,
  backLabel,
  onBack,
}: ServerListCardProps) {
  const labelId = useId();
  const busy = pendingServer !== null;

  return (
    <div className="flex flex-col gap-6">
      <BottomCardHeader backLabel={backLabel} onBack={onBack}>
        <PlatformTile platform={platform} />
        <h2 className="text-center font-body text-stat font-bold leading-flat text-strong">{title}</h2>
      </BottomCardHeader>

      <div className="flex flex-col gap-2">
        <p id={labelId} className="font-display text-label leading-flat text-strong">
          {listLabel}
        </p>
        <ul aria-labelledby={labelId} className="flex flex-col gap-2">
          {servers.map((server) => {
            const pending = server === pendingServer;
            return (
              <li key={server}>
                <button
                  type="button"
                  aria-disabled={busy || undefined}
                  aria-busy={pending || undefined}
                  onClick={() => {
                    if (!busy) onSelect(server);
                  }}
                  className={clsx(
                    'flex min-h-[52px] w-full items-center justify-between gap-3 rounded-field border-control border-interactive bg-surface-raised px-4 py-2 text-left',
                    'transition-opacity duration-150 motion-reduce:transition-none',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive',
                    busy ? 'cursor-wait' : 'cursor-pointer hover:opacity-80 active:opacity-70',
                    busy && !pending && 'opacity-50',
                  )}
                >
                  <span className="min-w-0 break-words font-display text-field leading-flat text-title">{server}</span>
                  {pending ? (
                    <span className="inline-flex shrink-0 text-interactive">
                      <Spinner size="sm" />
                      <span className="sr-only">{loadingLabel}</span>
                    </span>
                  ) : (
                    <ArrowRight aria-hidden="true" focusable="false" className="size-5 shrink-0 text-interactive" />
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {error ? (
          <p role="alert" className="flex items-start gap-1.5 font-body text-caption leading-copy text-error">
            <CircleAlert aria-hidden="true" focusable="false" className="mt-0.5 size-3.5 shrink-0" />
            <span>{error}</span>
          </p>
        ) : null}

        {footer ? <div className="flex justify-center text-center">{footer}</div> : null}
      </div>

      {legal ? <p className="whitespace-pre-line text-balance text-center font-body text-caption leading-copy text-default">{legal}</p> : null}
    </div>
  );
}

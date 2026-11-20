import Image from 'next/image';
import type { ReactNode } from 'react';
// Importée et non désignée par URL : voir la note sur les logos dans BottomCard.
import keyReturnIcon from '@/../public/v3/icons/key-return.svg';

/**
 * En-tête commun à BottomCard et BottomCardError : la flèche de retour (icône
 * Figma KeyReturn, node 1:59) en haut à gauche et, centré sur la carte, ce que
 * l'appelant passe en `children` (tuile + titre pour BottomCard, rien pour
 * BottomCardError).
 */
export type BottomCardHeaderProps = {
  /** Nom accessible de la flèche de retour. */
  backLabel: string;
  onBack: () => void;
  children?: ReactNode;
};

export function BottomCardHeader({ backLabel, onBack, children }: BottomCardHeaderProps) {
  return (
    // pr-8 : la flèche occupe 32px à gauche, la même réserve à droite garde le
    // bloc central centré sur la carte et non sur l'espace restant (maquette : 316px sur 348).
    <div className="flex items-start pr-8">
      <button
        type="button"
        aria-label={backLabel}
        onClick={onBack}
        // Cible de 44px autour d'une icône de 32px ; la marge négative la laisse à sa place dessinée.
        className="-m-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-tile transition-opacity duration-150 hover:opacity-70 active:opacity-50 focus-visible:outline-2 focus-visible:outline-interactive motion-reduce:transition-none"
      >
        <Image src={keyReturnIcon} alt="" width={32} height={32} />
      </button>
      {children ? <div className="flex min-w-0 flex-1 flex-col items-center gap-3">{children}</div> : null}
    </div>
  );
}

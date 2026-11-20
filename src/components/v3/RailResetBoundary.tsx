'use client';

import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { scrollRootOf } from '@/lib/v3/scrollRoot';

/**
 * Desktop (13/11 ; changer d'onglet remet la vue à zéro, Relations compris) :
 * une entrée de la barre latérale touchée (`resetView`, `resetToken`) remonte l'écran posé dedans — son
 * état repart de zéro (onglet, filtre, sélection, carte de profil) — et ramène sa zone qui défile en haut,
 * même quand on reclique l'entrée de la page où l'on est (l'adresse ne change pas). Sur mobile, personne
 * ne touche `resetToken` : rien ne change.
 */
export function RailResetBoundary({ children }: { children: ReactNode }) {
  const { resetToken } = useHomePanel();
  const markRef = useRef<HTMLSpanElement>(null);
  const lastRef = useRef(resetToken);
  useEffect(() => {
    if (resetToken === lastRef.current) return;
    lastRef.current = resetToken;
    scrollRootOf(markRef.current)?.scrollTo({ top: 0 });
  }, [resetToken]);
  return (
    <>
      <span ref={markRef} hidden />
      <Fragment key={resetToken}>{children}</Fragment>
    </>
  );
}

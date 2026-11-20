'use client';

import { Info } from '@phosphor-icons/react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SupportSheet } from '@/components/v3/SupportSheet';
import { usePathname } from '@/i18n/navigation';
import { trackUmami } from '@/lib/v3/umami';
import { AboutRailCard } from './AboutRailCard';

/**
 * « À propos » en bas de la barre latérale desktop (10/11 ; esquisse F1 `173:8909`) : une
 * entrée comme les autres (icône Info, libellé), allumée tant que sa carte est ouverte. La carte se
 * pose contre la barre, en bas (`fixed`, en portail, avec le `data-theme` de la barre : rien de `position: fixed` sous le
 * `backdrop-filter` de la barre) ; elle ne bloque rien (pas de voile, pas de piège à focus).
 *
 * - Ouverte : le focus va sur son premier lien ; **Échap** la ferme et rend le focus à l'entrée (sans
 *   aller plus loin : la communauté choisie de l'accueil reste) ; **un clic ailleurs** la ferme ;
 *   un changement de page aussi.
 * - « Contacter l'équipe » : la carte se ferme, la SupportSheet du v3 s'ouvre (sans code d'erreur
 *   joint ; l'email de la session prérempli).
 * - Umami : `rail_about_click` à l'ouverture (rien à la fermeture) ; les liens, `rail_about_<lien>_click` ;
 *   le contact compte aussi `support_open`, comme tout « Contacter le support ».
 */
export function DesktopRailAbout({ entryClassName }: { entryClassName: (active: boolean) => string }) {
  const t = useTranslations('v3About');
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  // Le thème de la barre, reporté sur la carte : en portail, elle sort de la racine qui porte data-theme
  // (sans lui, les tokens sont ceux du clair, même en dark). Même principe que BottomSheet.
  const [theme, setTheme] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const cardId = useId();
  const titleId = useId();
  const pathname = usePathname();

  // Une autre page : la carte se ferme.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    cardRef.current?.querySelector<HTMLElement>('li a, li button')?.focus();
    // Échap en capture, arrêté ici : la carte se ferme seule (la fiche ou la Recherche de l'accueil restent).
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (cardRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? cardId : undefined}
        onClick={() => {
          if (!open) {
            trackUmami('rail_about_click');
            setTheme(buttonRef.current?.closest('[data-theme]')?.getAttribute('data-theme') ?? null);
          }
          setOpen(!open);
        }}
        className={entryClassName(open)}
      >
        <Info aria-hidden="true" focusable="false" size={28} className="shrink-0" />
        {t('rail')}
      </button>
      {open
        ? createPortal(
            // 100px = la barre (88px) + 12px ; en bas, comme l'entrée.
            <div data-theme={theme ?? undefined} className="fixed bottom-4 left-[100px] z-40">
              <AboutRailCard
                ref={cardRef}
                id={cardId}
                titleId={titleId}
                onNavigate={() => setOpen(false)}
                onClose={() => {
                  setOpen(false);
                  buttonRef.current?.focus();
                }}
                onContact={() => {
                  trackUmami('support_open');
                  setOpen(false);
                  setSupportOpen(true);
                }}
              />
            </div>,
            document.body,
          )
        : null}
      <SupportSheet open={supportOpen} onOpenChange={setSupportOpen} origin="about" defaultEmail={session?.user?.email} />
    </>
  );
}

'use client';

import { Heart, X } from '@phosphor-icons/react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { DonateSheet } from '@/components/v3/donate/DonateSheet';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { SupportSheet, type SupportSheetProps } from '@/components/v3/SupportSheet';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { useRouter } from '@/i18n/navigation';
import { DONATE_EVENTS } from '@/lib/v3/donate';
import { V3_APP_COMMUNITY_PATH } from '@/lib/v3/routes';
import { trackUmami } from '@/lib/v3/umami';

const FUNDED = ['for1', 'for2', 'for3'] as const;

/**
 * « Soutenir GPS.social » (10/11 ; état : `docs/etat/ETAT_don.md`) — la page d'explication du
 * don : pourquoi donner, à qui va le don, ce qu'il finance, puis « Faire un don », qui ouvre la sheet
 * « Autre → ISCPIF » (`DonateSheet`) avant la Fondation CNRS ; en bas, le badge « Soutien » et comment
 * le demander (« écrivez-nous » ouvre la SupportSheet : la liste des donateurs est tenue à la main).
 *
 * Non dessinée (texte et mise en page de la session, 13/11) : le modèle de Mentions légales (titres
 * de section, texte en `caption`). Mobile : ouverte par la ligne des Réglages, l'en-tête d'une
 * sous-page (retour aux Réglages). Desktop : ouverte par l'entrée « Soutenir » de la barre, dans le
 * panneau, la carte seule derrière (`plain`) ; un titre sans flèche de retour, et une ✕ à sa droite
 * (13/11 ; sans elle, il fallait cliquer sur un autre onglet) qui ferme la page comme celle de la
 * Recherche — la carte seule, comme l'entrée Accueil ; Échap aussi (pas tant qu'une sheet est ouverte).
 * Umami (13/11) : `donate_close_click` (la ✕), `donate_close_escape` (Échap).
 *
 * `variant="public"` (26/11) : la page sans compte (`PUBLIC_DONATE_PATH`), dans le cadre des pages
 * publiques qui porte le titre et le retour — ici le texte seul, ni en-tête des Réglages, ni ✕, ni Échap.
 * Mêmes événements (`donate_*` : la page d'où ils partent les distingue).
 *
 * `sendSupport` / `openPlatform` : remplaçables pour la vitrine /dev/components (aucun envoi).
 */
export function DonateScreen({
  variant = 'app',
  sendSupport,
  openPlatform,
}: {
  variant?: 'app' | 'public';
  sendSupport?: SupportSheetProps['send'];
  openPlatform?: () => void;
} = {}) {
  const inApp = variant === 'app';
  const t = useTranslations('v3Donate');
  const { data: session } = useSession();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const { setCollapsed } = useHomePanel();
  const close = useCallback((how: 'click' | 'escape') => {
    trackUmami(how === 'click' ? DONATE_EVENTS.closeClick : DONATE_EVENTS.closeEscape);
    setCollapsed(true);
    router.push(V3_APP_COMMUNITY_PATH);
  }, [router, setCollapsed]);
  useEffect(() => {
    if (!isDesktop || !inApp) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      close('escape');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDesktop, inApp, close]);

  const openSheet = () => {
    trackUmami(DONATE_EVENTS.sheetOpen);
    setSheetOpen(true);
  };
  const contact = (chunks: ReactNode) => (
    <button
      type="button"
      onClick={() => {
        trackUmami(DONATE_EVENTS.badgeContact);
        trackUmami('support_open');
        setSupportOpen(true);
      }}
      className="font-medium text-interactive underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
    >
      {chunks}
    </button>
  );
  const section = (key: string, title: string, body: ReactNode) => (
    <section key={key} className="flex flex-col gap-2">
      <h2 className="font-display text-body leading-[normal] text-on-bg">{title}</h2>
      {body}
    </section>
  );
  // Le corps : `caption` dans l'app (les sous-pages des Réglages) ; `field` sur la page publique, comme la
  // politique de confidentialité et les Mentions légales (26/11).
  const bodySize = inApp ? 'text-caption' : 'text-field';
  const paragraph = (text: ReactNode) => <p className={`font-body ${bodySize} leading-copy text-on-bg-muted`}>{text}</p>;

  return (
    <div className="flex flex-1 flex-col">
      {inApp ? (
        <>
          <div className="desktop:hidden">
            <SettingsSubHeader title={t('title')} />
          </div>
          <div className="hidden items-center gap-3 py-4 pr-3 pl-6 desktop:flex">
            <h1 className="min-w-0 flex-1 font-display text-heading leading-[normal] text-on-bg">{t('title')}</h1>
            <button
              type="button"
              onClick={() => close('click')}
              aria-label={t('close')}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
            >
              <X aria-hidden="true" focusable="false" size={24} />
            </button>
          </div>
        </>
      ) : null}
      <div className={inApp ? 'flex flex-col gap-6 px-6 pb-8' : 'flex flex-col gap-6'}>
        <p className="font-body text-body leading-copy text-on-bg">{t('intro')}</p>
        {section('why', t('whyTitle'), paragraph(t('why')))}
        {section('who', t('whoTitle'), paragraph(t('who')))}
        {section(
          'for',
          t('forTitle'),
          <ul className={`flex list-disc flex-col gap-1 pl-5 font-body ${bodySize} leading-copy text-on-bg-muted`}>
            {FUNDED.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>,
        )}
        <div className="flex flex-col items-center gap-2">
          <PrimaryButton fullWidth onClick={openSheet}>
            <span className="inline-flex items-center gap-2">
              <Heart aria-hidden="true" focusable="false" size={20} weight="fill" className="shrink-0" />
              {t('cta')}
            </span>
          </PrimaryButton>
          <p className="font-body text-caption leading-copy text-on-bg-muted">{t('ctaHint')}</p>
        </div>
        {paragraph(t('tax'))}
        {section('badge', t('badgeTitle'), paragraph(t.rich('badge', { link: contact })))}
      </div>
      <DonateSheet open={sheetOpen} onOpenChange={setSheetOpen} openPlatform={openPlatform} />
      <SupportSheet open={supportOpen} onOpenChange={setSupportOpen} origin="contact" defaultEmail={session?.user?.email} send={sendSupport} />
    </div>
  );
}

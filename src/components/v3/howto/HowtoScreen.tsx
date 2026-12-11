'use client';

import { ArrowRight, Graph, MagnifyingGlass, Megaphone, Plugs, ShieldCheck, UsersFour, X, type Icon } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useHomePanel } from '@/components/v3/HomePanelState';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { SupportSheet, type SupportSheetProps } from '@/components/v3/SupportSheet';
import { primaryButtonClasses } from '@/components/v3/ui/primaryButtonClasses';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { Link, useRouter } from '@/i18n/navigation';
import { HOWTO_SECTIONS, HOWTO_TARGETS, howtoSectionEvent, type HowtoSection } from '@/lib/v3/howto';
import { V3_APP_COMMUNITY_PATH, V3_NETWORK_PATH } from '@/lib/v3/routes';
import { withTipsOn, writeTipsState } from '@/lib/v3/tips';
import { trackUmami } from '@/lib/v3/umami';

const SECTION_ICONS: Record<HowtoSection, Icon> = {
  contacts: Plugs,
  map: Graph,
  follow: UsersFour,
  feed: Megaphone,
  search: MagnifyingGlass,
  data: ShieldCheck,
};

const LINK_CLASSES =
  'self-start rounded-tag font-display text-label leading-flat text-interactive hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';

/**
 * « Comment ça marche » (le tutoriel, 10/12/2026) :
 * ce que fait GPS.social en six sections (retrouver ses contacts, la carte, suivre, les feeds, chercher, vos
 * données), une carte par section ; « Revoir les astuces » ; « Une question ? Contacter l'équipe ».
 *
 * - `variant="app"` (`V3_APP_HOWTO_PATH`) : chaque section a son lien « → » vers son écran
 *   (`HOWTO_TARGETS`, Umami `howto_<section>_click`) ; « Revoir les astuces » rallume le tutoriel et oublie
 *   les astuces vues (`howto_replay_tips_click`). Mobile : une sous-page des Réglages (« ← »). Desktop : dans
 *   le panneau, comme la page du don — un titre et une ✕ qui ferme la page (la carte seule), Échap aussi
 *   (pas tant qu'une sheet est ouverte) ; sans événement (pas dans la liste validée).
 * - `variant="public"` (`PUBLIC_HOWTO_PATH`, la page est publique) : dans le cadre des pages
 *   publiques (titre, retour), le texte seul — ni liens « → », ni « Revoir les astuces » ; en bas,
 *   « Calculer ma position → » vers le choix du réseau, comme sur la carte sans compte (sans événement : la suite se
 *   lit par `onboarding_*`).
 *
 * Le contact compte `support_open`, comme tout « Contacter le support ». `sendSupport` : remplaçable pour la
 * vitrine /dev/components (aucun envoi). `initialReplayed` : pour l'aperçu des textes de `/admin` seulement
 * (« Revoir les astuces » déjà touché) ; l'app ne le passe jamais.
 */
export function HowtoScreen({
  variant = 'app',
  sendSupport,
  initialReplayed = false,
}: { variant?: 'app' | 'public'; sendSupport?: SupportSheetProps['send']; initialReplayed?: boolean } = {}) {
  const inApp = variant === 'app';
  const t = useTranslations('v3Howto');
  const { data: session } = useSession();
  const [supportOpen, setSupportOpen] = useState(false);
  const [replayed, setReplayed] = useState(initialReplayed);
  const router = useRouter();
  const isDesktop = useIsDesktop();
  const { setCollapsed } = useHomePanel();

  const close = useCallback(() => {
    setCollapsed(true);
    router.push(V3_APP_COMMUNITY_PATH);
  }, [router, setCollapsed]);
  useEffect(() => {
    if (!isDesktop || !inApp) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][data-state="open"]')) return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isDesktop, inApp, close]);

  const contact = (chunks: ReactNode) => (
    <button
      type="button"
      onClick={() => {
        trackUmami('support_open');
        setSupportOpen(true);
      }}
      className="font-medium text-interactive underline underline-offset-2 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
    >
      {chunks}
    </button>
  );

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
              onClick={close}
              aria-label={t('close')}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-pill text-on-bg transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
            >
              <X aria-hidden="true" focusable="false" size={24} />
            </button>
          </div>
        </>
      ) : null}
      <div className={inApp ? 'flex flex-col gap-4 px-6 pb-8' : 'flex flex-col gap-4'}>
        <p className={clsx('font-body leading-copy text-on-bg-muted', inApp ? 'text-caption' : 'text-field')}>{t('intro')}</p>
        <ul className={clsx('grid gap-3', !inApp && 'desktop:grid-cols-2')}>
          {HOWTO_SECTIONS.map((section) => {
            const SectionIcon = SECTION_ICONS[section];
            return (
              <li key={section} className="flex flex-col gap-2 rounded-card border border-nav bg-surface-raised p-4">
                <h2 className="flex items-center gap-3 font-display text-body leading-[normal] text-title">
                  <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-tile bg-surface-soft text-interactive">
                    <SectionIcon focusable="false" size={18} />
                  </span>
                  {t(`sections.${section}.title`)}
                </h2>
                <p className="font-body text-caption leading-copy text-subtle">{t(`sections.${section}.text`)}</p>
                {inApp ? (
                  <Link href={HOWTO_TARGETS[section]} onClick={() => trackUmami(howtoSectionEvent(section))} className={clsx(LINK_CLASSES, 'inline-flex items-center gap-1')}>
                    {t(`sections.${section}.link`)}
                    <ArrowRight aria-hidden="true" focusable="false" size={14} />
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
        {inApp ? (
          <div className="flex flex-col gap-2 pt-2">
            <SecondaryButton
              fullWidth
              backdrop="page"
              onClick={() => {
                trackUmami('howto_replay_tips_click');
                writeTipsState(withTipsOn());
                setReplayed(true);
              }}
            >
              {t('replay')}
            </SecondaryButton>
            <p role="status" className={clsx('text-center font-body text-caption leading-copy text-on-bg-muted', !replayed && 'sr-only')}>
              {replayed ? t('replayDone') : ''}
            </p>
          </div>
        ) : (
          <div className="flex justify-center pt-2">
            <Link href={V3_NETWORK_PATH} className={`${primaryButtonClasses(true)} whitespace-nowrap hover:opacity-90 active:opacity-80 desktop:w-auto desktop:px-10`}>
              {t('position')}
            </Link>
          </div>
        )}
        <p className="font-body text-caption leading-copy text-on-bg-muted">{t.rich('contact', { link: contact })}</p>
      </div>
      <SupportSheet open={supportOpen} onOpenChange={setSupportOpen} origin="contact" defaultEmail={session?.user?.email} send={sendSupport} />
    </div>
  );
}

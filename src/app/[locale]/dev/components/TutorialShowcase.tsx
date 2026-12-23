'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { HowtoScreen } from '@/components/v3/howto/HowtoScreen';
import { TutorialSettingsRow } from '@/components/v3/settings/TutorialSettingsRow';
import { TipBubbleCard } from '@/components/v3/TipBubble';
import type { ApiResult } from '@/lib/v3/apiRequest';
import { TIP_ACCOUNT_KEYS, TIPS, type TipId } from '@/lib/v3/tips';

/*
 * Le tutoriel (10/12 ) : la bulle d'une astuce et ses états, les neuf astuces, l'interrupteur des Réglages, la page
 * « Comment ça marche ». Les boutons de la vitrine ne font rien ; l'interrupteur écrit vraiment la mémoire
 * de ce navigateur (op.v3.tips).
 */

const noop = () => undefined;
const fakeSend = async (): Promise<ApiResult<unknown>> => ({ ok: true, data: null });

function Demo({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

function Bubble({ id, desktop = false, counter, hasNext, pointer = { side: 'top', x: 40 } }: {
  id: TipId;
  desktop?: boolean;
  counter?: { index: number; total: number };
  hasNext?: boolean;
  pointer?: { side: 'top' | 'bottom'; x: number } | null;
}) {
  const t = useTranslations('v3Tips');
  const tip = TIPS.find((candidate) => candidate.id === id);
  const last = id === 'discover_join';
  return (
    <TipBubbleCard
      title={t(`tips.${id}.title`)}
      text={t(desktop && tip?.pointer ? `tips.${id}.textDesktop` : `tips.${id}.text`)}
      counter={counter ?? null}
      hasNext={hasNext}
      onDone={noop}
      onNext={noop}
      onSkip={noop}
      account={tip?.account ? { intro: t(`tips.${id}.accountIntro`), lines: TIP_ACCOUNT_KEYS.map((key) => t(`tips.${id}.${key}`)) } : null}
      noSkip={last}
      doneLabel={last ? t('exploreFirst') : undefined}
      pointer={pointer}
      className="relative w-[300px] max-w-full"
    />
  );
}

export function TutorialParts() {
  return (
    <div className="flex flex-col gap-8">
      <Demo
        label="TipBubbleCard — une astuce seule (A)"
        note="« Compris » ou ✕ : vue. « Passer les astuces » : plus aucune astuce sur l’appareil. Light : le fond des toasts ; dark : la surface violet nuit des sheets, avec une bordure (--color-tip)."
      >
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="search_field" />
          <Bubble id="relations_to_follow" pointer={{ side: 'bottom', x: 150 }} />
        </div>
      </Demo>
      <Demo label="TipBubbleCard — deux astuces sur le même écran : « 1 / 2 », « Suivant », puis « 2 / 2 », « Compris »">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="map_you" counter={{ index: 1, total: 2 }} hasNext />
          <Bubble id="map_lasso" counter={{ index: 2, total: 2 }} pointer={{ side: 'bottom', x: 260 }} />
        </div>
      </Demo>
      <Demo label="Mobile : le « @ » mène au Feed (« Suivant » ouvre l’onglet), où « Ici, vos feeds » montre l’onglet de la barre du bas, puis les astuces du feed (11/12)">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="map_lasso" counter={{ index: 2, total: 2 }} hasNext pointer={{ side: 'bottom', x: 260 }} />
          <Bubble id="feed_here" counter={{ index: 1, total: 3 }} hasNext pointer={{ side: 'bottom', x: 250 }} />
        </div>
      </Demo>
      <Demo label="Mobile : la dernière astuce du Feed mène à Relations (« Suivant » ouvre l’onglet), où « Ici, vos relations » montre l’onglet de la barre du bas, puis « À suivre » (11/12)">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="feed_actions" counter={{ index: 3, total: 3 }} hasNext pointer={{ side: 'top', x: 60 }} />
          <Bubble id="relations_here" counter={{ index: 1, total: 2 }} hasNext pointer={{ side: 'bottom', x: 150 }} />
        </div>
      </Demo>
      <Demo label="Mobile : « À suivre » ramène à la carte, où « La carte ou la liste » montre le bouton de la vue, puis « Suivant » ouvre la Recherche, dont « Suivant » ramène à la carte en vue Liste (11/12)">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="relations_to_follow" counter={{ index: 2, total: 2 }} hasNext pointer={{ side: 'top', x: 150 }} />
          <Bubble id="map_list" hasNext pointer={{ side: 'top', x: 260 }} />
          <Bubble id="search_field" hasNext />
        </div>
      </Demo>
      <Demo label="Desktop : le feed de l’accueil mène à Relations (« Ici, vos relations » sur l’entrée de la barre de gauche), qui ramène à la carte (« La carte ou la liste »), puis la Recherche, puis la carte en vue Liste (11/12)">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="relations_here" desktop counter={{ index: 1, total: 2 }} hasNext />
          <Bubble id="map_list" desktop hasNext />
        </div>
      </Demo>
      <Demo label="Desktop : « Cliquez » au lieu de « Touchez » (C1)">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="map_you" desktop counter={{ index: 1, total: 2 }} hasNext />
          <Bubble id="map_lasso" desktop counter={{ index: 2, total: 2 }} />
        </div>
      </Demo>
      <Demo
        label="La bulle posée sur son élément (B4) : l’anneau rose, le pointeur"
        note="Dans l’app, la bulle se place d’après l’élément marqué data-v3-tip (sous lui s’il y a la place, sinon au-dessus) et le suit au défilement ; ici, posée à la main."
      >
        <div className="relative h-[300px] w-full max-w-[412px] rounded-tile border border-nav bg-page p-4">
          <div className="flex gap-2">
            {['Mes abonnements', 'Global', 'Écologie'].map((label, index) => (
              <span key={label} className={index === 0 ? 'rounded-pill bg-brand px-3 py-1.5 text-label text-on-brand' : 'rounded-pill bg-surface-soft px-3 py-1.5 text-label'}>
                {label}
              </span>
            ))}
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute top-3 left-3 h-[38px] w-[300px] rounded-pill border-2 border-brand shadow-[0_0_0_4px_var(--color-reading-glow)]" />
          <div className="absolute top-[66px] left-4">
            <Bubble id="feed_tabs" counter={{ index: 1, total: 2 }} hasNext pointer={{ side: 'top', x: 60 }} />
          </div>
        </div>
      </Demo>
      <Demo label="Explorer incognito : les trois bulles de /discover, avec ce qu’un compte permet (22/12)" note="« Passer les astuces » et ✕ ne ferment que ces trois-là : le tutoriel de l’app reste entier pour qui crée un compte. Desktop : à côté du panneau.">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          <Bubble id="discover_map" counter={{ index: 1, total: 3 }} hasNext pointer={{ side: 'top', x: 150 }} />
          <Bubble id="discover_feed" counter={{ index: 2, total: 3 }} hasNext pointer={{ side: 'top', x: 110 }} />
          <Bubble id="discover_join" counter={{ index: 3, total: 3 }} pointer={{ side: 'bottom', x: 150 }} />
        </div>
      </Demo>
      <Demo label="Les neuf astuces (mobile)">
        <div className="flex flex-wrap items-start gap-6 pt-3">
          {TIPS.filter((tip) => !tip.account).map((tip) => (
            <Bubble key={tip.id} id={tip.id} />
          ))}
        </div>
      </Demo>
      <Demo
        label="TutorialSettingsRow — Réglages › Mes données, sous « Visibilité sur le graphe » (D)"
        note="Allumé par défaut ; éteint par « Passer les astuces » ; rallumé, il efface les astuces vues. Écrit la mémoire de ce navigateur."
      >
        <div className="w-full max-w-[412px] bg-page">
          <TutorialSettingsRow />
        </div>
      </Demo>
      <Demo
        label="HowtoScreen — /app/comment-ca-marche (E1)"
        note="Mobile : l’en-tête d’une sous-page des Réglages ; desktop : un titre et une ✕, dans le panneau. Les liens « → » mènent aux écrans ; « Revoir les astuces » rallume le tutoriel (pour de vrai, dans ce navigateur)."
      >
        <div className="w-full max-w-[412px] rounded-tile border border-nav bg-page">
          <HowtoScreen sendSupport={fakeSend} />
        </div>
      </Demo>
      <Demo label="HowtoScreen variant=public — /comment-ca-marche, sans compte" note="Ni liens « → », ni « Revoir les astuces » ; « Calculer ma position → » en bas ; deux colonnes sur desktop.">
        <div className="w-full max-w-[760px] rounded-panel border border-panel bg-(--color-panel-solid) px-6 py-8">
          <HowtoScreen variant="public" sendSupport={fakeSend} />
        </div>
      </Demo>
    </div>
  );
}

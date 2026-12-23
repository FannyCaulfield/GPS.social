'use client';

import clsx from 'clsx';
import Image from 'next/image';
import { GpsFix, LinkSimple, LinkSimpleBreak, ListBullets, MapTrifold } from '@phosphor-icons/react';
import { hueColorCss } from '@/lib/v3/map/colors';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
// Importés et non désignés par URL : voir la note sur les logos dans BottomCard.
import clusterIcon from '@/../public/v3/map/degree-cluster.svg';
import clusterActiveIcon from '@/../public/v3/map/degree-cluster-active.svg';
import communitiesIcon from '@/../public/v3/map/degree-communities.svg';
import communitiesActiveIcon from '@/../public/v3/map/degree-communities-active.svg';
import networkGlyph from '@/../public/v3/map/degree-network-glyph.svg';
import networkActiveGlyph from '@/../public/v3/map/degree-network-glyph-active.svg';
import lassoIcon from '@/../public/v3/map/btn-lasso.svg';
import { tipAnchor } from '@/lib/v3/tips';

/**
 * Les contrôles posés sur la carte — Figma, section « Composants » 93:6851. Chacun arrive sur la
 * carte avec le sous-chantier qui le fait marcher : sélecteur, ⌖ et badge en C2 ; lasso en
 * C3 ; bascule de vue en C4. Tous sont aussi sur /dev/components.
 *
 * Icônes : celles de la maquette. Les boutons Carte et Cluster sont les SVG exportés tels quels
 * (fond blanc dans les deux thèmes, comme la maquette) ; le bouton Réseau est un cadre CSS autour
 * du glyphe exporté (c'est ainsi que la maquette le construit) ; ⌖ (GpsFix), ListBullets et
 * MapTrifold sont des icônes Phosphor. Hover et focus-visible conçus ici, non dessinés.
 */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';

export type MapScale = 'map' | 'cluster' | 'network';

/**
 * `ActionDegreeSelector` (93:6984, variantes communities 93:6985, cluster 93:6994, reseau 93:7003) :
 * trois boutons de 44 px empilés (Carte, Cluster, Réseau), la bulle de l'échelle choisie à gauche
 * du bouton allumé. `clusterSoon` : le bouton Cluster grisé « bientôt » (14/10 : aucune
 * sous-communauté en base) — il reste tapable, la carte dit « Bientôt disponible ».
 * `showCluster={false}` : l'échelle Cluster masquée.
 *
 * `namedOnDesktop` — desktop (DK6, 09/11 : le sélecteur d'avant, avec le nom de chaque niveau de
 * zoom en plus ; à la place du sélecteur en mots de l'esquisse D7) : à partir de 1024 px, le
 * nom de CHAQUE échelle dans une bulle à gauche de son bouton (« Communautés », « Sous-communautés »,
 * « Réseau ») — celle de l'échelle choisie au dessin d'aujourd'hui, les autres sans le bord rose,
 * atténuées ; un clic sur un nom change d'échelle comme son bouton. Sous le seuil, rien ne change (la
 * bulle de l'échelle choisie seule, avec son libellé d'aujourd'hui) : le CSS choisit, pas d'écart à
 * l'hydratation.
 */
export function ActionDegreeSelector({
  value,
  onChange,
  showCluster = true,
  clusterSoon = false,
  namedOnDesktop = false,
  className,
}: {
  value: MapScale;
  onChange: (scale: MapScale) => void;
  showCluster?: boolean;
  clusterSoon?: boolean;
  namedOnDesktop?: boolean;
  className?: string;
}) {
  const t = useTranslations('v3Map.controls');
  const names: Record<MapScale, string> = { map: t('scaleMap'), cluster: t('scaleCluster'), network: t('scaleNetwork') };
  const scales: { scale: MapScale; label: string; icon: ReactNode }[] = [
    {
      scale: 'map',
      label: t('map'),
      icon: <Image src={(value === 'map' ? communitiesActiveIcon : communitiesIcon).src} alt="" width={44} height={44} unoptimized />,
    },
    ...(showCluster
      ? [
          {
            scale: 'cluster' as const,
            label: clusterSoon ? t('clusterSoon') : t('cluster'),
            icon: <Image src={(value === 'cluster' ? clusterActiveIcon : clusterIcon).src} alt="" width={44} height={44} unoptimized />,
          },
        ]
      : []),
    {
      scale: 'network',
      label: t('network'),
      icon: (
        <span
          className={clsx(
            'flex size-11 items-center justify-center rounded-[10px] border-[1.5px]',
            value === 'network' ? 'border-interactive bg-interactive-soft' : 'border-map-control bg-surface-raised',
          )}
        >
          <Image src={(value === 'network' ? networkActiveGlyph : networkGlyph).src} alt="" width={22} height={20} unoptimized />
        </span>
      ),
    },
  ];

  return (
    <div role="group" aria-label={t('degree')} className={clsx('flex flex-col items-end gap-4', className)}>
      {scales.map(({ scale, label, icon }) => (
        <div key={scale} className="flex items-center gap-2">
          {value === scale ? (
            <span
              aria-hidden="true"
              onClick={namedOnDesktop ? () => onChange(scale) : undefined}
              className={clsx(
                'rounded-pill border border-brand bg-map-label px-2 py-[5px] font-display text-micro leading-[normal] text-on-map-label',
                namedOnDesktop && 'desktop:cursor-pointer',
              )}
            >
              {namedOnDesktop ? (
                <>
                  <span className="desktop:hidden">{label}</span>
                  <span className="hidden desktop:inline">{names[scale]}</span>
                </>
              ) : (
                label
              )}
            </span>
          ) : namedOnDesktop ? (
            // DK6 : le nom des autres échelles, au-dessus du seuil seulement.
            <span
              aria-hidden="true"
              data-scale-name=""
              onClick={() => onChange(scale)}
              className={clsx(
                'hidden cursor-pointer rounded-pill border border-map-control bg-map-label px-2 py-[5px] font-display text-micro leading-[normal] text-on-map-label transition-opacity duration-150 motion-reduce:transition-none desktop:block',
                clusterSoon && scale === 'cluster' ? 'opacity-40' : 'opacity-75 hover:opacity-100',
              )}
            >
              {names[scale]}
            </span>
          ) : null}
          <button
            type="button"
            aria-label={label}
            aria-pressed={value === scale}
            aria-disabled={clusterSoon && scale === 'cluster' ? true : undefined}
            onClick={() => onChange(scale)}
            className={clsx(
              'block size-11 rounded-[10px] transition-opacity duration-150 hover:opacity-85 motion-reduce:transition-none',
              clusterSoon && scale === 'cluster' && 'opacity-40 hover:opacity-40',
              FOCUS,
            )}
          >
            {icon}
          </button>
        </div>
      ))}
    </div>
  );
}

/**
 * `map-options` (93:7012) : en vue Réseau (« Par défaut » 93:7013) le lasso (`btn-lasso` 93:6964,
 * glyphe « @ » de la maquette) au-dessus de ⌖ Localiser (`btn-center-localize` 93:6962) ; aux
 * autres échelles (93:7016), ⌖ seul. ⌖ grisé (40 %) quand ma position est inconnue (C2). Le bouton
 * « i » de la maquette n'est pas posé (retiré le 15/10).
 */
export function MapOptions({
  lasso,
  onLasso,
  onLocalize,
  localizeDisabled = false,
  follow,
  className,
}: {
  /**
   * Desktop (DK4) : « Suivre la lecture », au-dessus des autres boutons ; absent : pas de bouton (mobile,
   * feed absent du panneau).
   */
  follow?: { checked: boolean; onCheckedChange: (checked: boolean) => void };
  /** Vue Réseau : le lasso est proposé. */
  lasso: boolean;
  onLasso?: () => void;
  onLocalize: () => void;
  localizeDisabled?: boolean;
  className?: string;
}) {
  const t = useTranslations('v3Map.controls');
  return (
    <div className={clsx('flex w-11 flex-col gap-4', className)}>
      {follow ? <FeedFollowControl {...follow} /> : null}
      {lasso ? (
        <ControlTooltip content={{ title: t('tooltips.lassoTitle'), lines: [t('tooltips.lasso'), t('tooltips.lassoAction')] }}>
          <button type="button" aria-label={t('lasso')} onClick={onLasso} {...tipAnchor('map_lasso')} className={clsx('peer block size-11 rounded-pill transition-opacity duration-150 hover:opacity-85 motion-reduce:transition-none', FOCUS)}>
            <Image src={lassoIcon.src} alt="" width={44} height={44} unoptimized />
          </button>
        </ControlTooltip>
      ) : null}
      <ControlTooltip content={{ title: t('tooltips.localizeTitle'), lines: [localizeDisabled ? t('tooltips.localizeNone') : t('tooltips.localize')] }}>
        <button
          type="button"
          aria-label={t('localize')}
          onClick={onLocalize}
          disabled={localizeDisabled}
          className={clsx(
            'peer flex size-11 items-center justify-center rounded-pill border-[1.5px] border-interactive bg-interactive-soft text-brand backdrop-blur-[5px]',
            'transition-opacity duration-150 hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none',
            FOCUS,
          )}
        >
          <GpsFix aria-hidden="true" focusable="false" size={20} />
        </button>
      </ControlTooltip>
    </div>
  );
}

/**
 * La bulle d'un bouton de la carte (20/11, retours du designer : « Suivre la lecture »,
 * le « @ » et ⌖) : celle de la prise de Relations (`SubTooltip`, `RelationsSubHeader`), au survol du
 * bouton ou à son focus au clavier, **desktop seulement** (pas de survol au doigt). À droite du bouton :
 * les boutons sont au bord gauche de la carte. Le bouton porte `peer` et vient avant la bulle ; il garde
 * son `aria-label`, la bulle est cachée au lecteur d'écran. Sans événement Umami (un survol n'en a pas).
 */
export function ControlTooltip({ content, children }: { content: { title: string; lines: string[] }; children: ReactNode }) {
  return (
    <span className="relative flex">
      {children}
      <span
        aria-hidden="true"
        data-map-control-tooltip=""
        className="pointer-events-none absolute top-1/2 left-full z-30 ml-2.5 hidden w-max -translate-y-1/2 opacity-0 transition-opacity duration-150 peer-hover:opacity-100 peer-focus-visible:opacity-100 motion-reduce:transition-none desktop:block"
      >
        <SubTooltip content={content} />
      </span>
    </span>
  );
}

/**
 * `ActionSwitchView` (93:6852) : un rond de 48 px sous la loupe. Sur la carte (State=Carte
 * 93:6853), il montre la liste (ListBullets) ; sur la liste (State=Liste 93:6856), la carte
 * (MapTrifold). Fond bleu nuit de la maquette en dark, blanc en light (relevé sur l'écran light
 * 93:12892).
 */
export function ActionSwitchView({ view, onSwitch, className }: { view: 'map' | 'list'; onSwitch: () => void; className?: string }) {
  const t = useTranslations('v3Map.controls');
  const Icon = view === 'map' ? ListBullets : MapTrifold;
  return (
    <button
      type="button"
      aria-label={view === 'map' ? t('toList') : t('toMap')}
      onClick={onSwitch}
      {...tipAnchor('map_list')}
      className={clsx(
        'flex size-12 items-center justify-center rounded-pill border-2 border-interactive bg-map-switch text-brand shadow-map-switch',
        'transition-opacity duration-150 hover:opacity-85 motion-reduce:transition-none',
        FOCUS,
        className,
      )}
    >
      <Icon aria-hidden="true" focusable="false" size={24} />
    </button>
  );
}

/**
 * La communauté du centre de l'écran à l'échelle Clusters (C5, dessin `pilule`) : la pilule
 * « ● SCIENCES » de l'écran Cluster de la maquette (93:9902), posée en haut à gauche de la carte.
 * Fond à 20 % et bord à 40 % de la couleur de la communauté, le nom en capitales.
 */
export function CommunityPill({ hue, name, className }: { hue: number | null; name: string; className?: string }) {
  const t = useTranslations('v3Map');
  const color = hueColorCss(hue);
  return (
    <p
      role="status"
      aria-label={t('centreCommunity', { name })}
      className={clsx('m-0 flex h-8 max-w-[16rem] items-center gap-2 rounded-pill border px-3.5 backdrop-blur-[8px]', className)}
      style={{
        color,
        borderColor: `color-mix(in srgb, ${color} 40%, transparent)`,
        backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`,
      }}
    >
      <span aria-hidden="true" className="size-2 shrink-0 rounded-pill" style={{ backgroundColor: color }} />
      <span aria-hidden="true" className="truncate font-display text-label leading-none uppercase">
        {name}
      </span>
    </p>
  );
}

/**
 * Un message court posé sur la carte (« Bientôt disponible » au tap sur Cluster, « Votre réseau
 * n'est pas encore sur la carte »). Non dessiné : la pilule de l'échelle choisie (fond
 * `--color-map-label`, bord de la marque, Fragment Mono 12 px). Région `status` : lu par un lecteur
 * d'écran.
 */
export function MapNotice({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      role="status"
      className={clsx(
        'm-0 rounded-pill border border-brand bg-map-label px-3 py-1.5 text-center font-display text-micro leading-[normal] text-on-map-label shadow-dropdown',
        className,
      )}
    >
      {children}
    </p>
  );
}

/** « Suivre la lecture » et sa bulle : dans les boutons de la carte, et seul sur `/discover` (22/12). */
export function FeedFollowControl({ checked, onCheckedChange }: { checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  const t = useTranslations('v3Map.controls.tooltips');
  return (
    <ControlTooltip content={{ title: t('followTitle'), lines: checked ? [t('followOn'), t('followOnAction')] : [t('followOff'), t('followOffAction')] }}>
      <FeedFollowButton checked={checked} onCheckedChange={onCheckedChange} className="peer" />
    </ControlTooltip>
  );
}

/**
 * Desktop (DK4, 06/11) : « Suivre la lecture » — allumé, la carte glisse vers l'auteur du post
 * lu ; éteint, elle ne bouge pas (la flèche au bord dit où il est). Un rond de 44 px dessiné comme
 * ⌖ Localiser ; l'icône dit l'état (A, choisie parmi trois) : `LinkSimple`, le feed lié à
 * la carte, sur le fond rose de l'onglet actif ; `LinkSimpleBreak`, délié, au dessin de ⌖. Non
 * dessiné dans la maquette.
 */
export function FeedFollowButton({ checked, onCheckedChange, className }: { checked: boolean; onCheckedChange: (checked: boolean) => void; className?: string }) {
  const t = useTranslations('v3Map.controls');
  const Icon = checked ? LinkSimple : LinkSimpleBreak;
  return (
    <button
      type="button"
      aria-label={t('followReading')}
      aria-pressed={checked}
      onClick={() => onCheckedChange(!checked)}
      className={clsx(
        'flex size-11 items-center justify-center rounded-pill border-[1.5px] backdrop-blur-[5px]',
        'transition-[opacity,background-color,color] duration-150 hover:opacity-85 motion-reduce:transition-none',
        checked ? 'border-brand bg-brand text-on-brand' : 'border-interactive bg-interactive-soft text-brand',
        FOCUS,
        className,
      )}
    >
      <Icon aria-hidden="true" focusable="false" size={20} />
    </button>
  );
}

/**
 * Desktop (DK6, esquisse D7 `139:9629`) : l'infobulle d'une bulle de sous-communauté — le verre du
 * panneau, le nom (Fragment Mono 16), puis la taille et la part de mon réseau (13 px), à droite et
 * au-dessus du pointeur, comme celle d'un nom (DK3). Rien d'interactif : elle ne prend pas le pointeur.
 */
export function SubTooltip({
  at,
  offset = 14,
  content,
  className,
}: {
  at?: { x: number; y: number };
  offset?: number;
  content: { title: string; lines: string[] } | null;
  /** Vitrine : posée dans le flux (sans `at`). */
  className?: string;
}) {
  if (!content) return null;
  return (
    <div
      aria-hidden="true"
      data-sub-tooltip=""
      style={at ? { left: at.x + offset, top: at.y - offset } : undefined}
      className={clsx(
        'pointer-events-none z-10 flex max-w-[260px] flex-col gap-1.5 rounded-field border border-panel bg-panel px-3.5 py-2.5 text-on-bg shadow-panel backdrop-blur-panel',
        at && 'absolute -translate-y-full',
        className,
      )}
    >
      <span className="truncate font-display text-body leading-[normal]">{content.title}</span>
      {content.lines.length > 0 ? (
        <span className="flex flex-col font-body text-caption leading-[normal] text-on-bg-subtle">
          {content.lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
        </span>
      ) : null}
    </div>
  );
}

'use client';

import clsx from 'clsx';
import { CaretRight, CheckSquare, Info, Square, UserPlus } from '@phosphor-icons/react';
import { useTranslations } from 'next-intl';
import { fluid } from '@/app/[locale]/(onboarding-v3)/OnboardingShell';
import type { ReactNode } from 'react';
import { Spinner } from '@/components/v3/ui/Spinner';
import type { MyNetworkItem } from '@/lib/types/myNetwork';
import { targetInstanceWithStatus, type RowFollowState } from '@/lib/v3/relations';
import { CommunityTag } from './CommunityTag';
import { MemberBadge } from '@/components/v3/MemberBadge';
import { ContactAvatar } from './ContactAvatar';
import { NetworkBadges } from './NetworkBadges';

/**
 * Une ligne de Relations — Figma « ContactRelation » 51:5778 : 80px, padding 12/24, avatar à
 * anneau (56px), nom (Fragment Mono 18 dans la maquette ; General Sans ici, voir NAME_SIZE),
 * dessous la communauté, action de 24px à droite.
 *
 * Variantes dessinées :
 * - `add` (ToAdd 51:5779, À suivre) : étiquette de communauté pleine, bouton UserPlus ;
 * - `added` (Added 51:5812, autres onglets) : communauté en texte, icônes réseau, chevron — toute
 *   la ligne ouvre la carte de profil (l'étiquette de relation de la maquette est retirée, voir plus bas) ;
 * - `select` (ToSelect 51:5790 / selected 51:5801) : case à cocher, fond --color-surface-soft
 *   une fois cochée — toute la ligne coche.
 * Variantes NON DESSINÉES (dérivées de ContactRelation) :
 * - `add` sans « 47 relations en commun » (aucune donnée) : les icônes réseau à la place ;
 * - `add` + `failed_retry` : légende « Pas pu être suivi » (--color-error) sous le nom,
 *   « Réessayer » en lien texte à la place du + (esquisse 141:2, cas 5) ;
 * - `add` + `unavailable` : ligne à 40 % d'opacité, comme les aperçus du bloc « Connectez-vous »,
 *   « Compte introuvable » à droite, rien à cliquer (cas 5) ;
 * - `add` + `unreachable` (30/09, migration 050) : même ligne grisée, « Injoignable depuis
 *   <instance> » à droite (sur deux lignes si l'instance est longue) ; avec `onExplain`, ce texte
 *   est un bouton (ⓘ) qui ouvre UnreachableSheet (l'explication) ;
 * - `add` + `instance_down` (30/09, migration 051) : même ligne, « L'instance ne répond pas » puis
 *   l'instance du contact, même ⓘ ;
 * - `add` + `pending` : Spinner à la place du +, le temps que le job la traite ;
 * - `added` (30/09, proposition A de /dev/components) : AUCUNE étiquette de relation (« suivi »,
 *   « vous suit », « lien mutuel » : l'onglet le dit déjà) ; « via GPS.social » = badge boussole sur
 *   l'avatar (ContactAvatar `gpsLabel`) ; chevron réduit (20px atténué) — un pseudo long était
 *   coupé sur iPhone SE ;
 * - `preview` : ligne `add` sans action, pour les aperçus du bloc « Connectez-vous ».
 * Hover (voile --color-interactive à 8 %) et focus-visible : comme SettingsRow.
 * « N relations en commun » : pas de donnée (table à venir), la ligne n'en a pas.
 */
export type ContactRowFollowState = RowFollowState | 'pending';

type RowBase = { item: MyNetworkItem; className?: string };

export type ContactRowProps = RowBase &
  (
    | {
        mode: 'add';
        followState: ContactRowFollowState;
        onFollow: () => void;
        onOpen: () => void;
        /** `unreachable` : l'instance Mastodon de la personne (« Injoignable depuis … »). */
        instance?: string | null;
        /** `unreachable`, `instance_down` : le texte de droite devient un bouton qui ouvre l'explication. */
        onExplain?: () => void;
      }
    | { mode: 'added'; onOpen: () => void }
    | { mode: 'select'; selected: boolean; selectable: boolean; onToggle: () => void }
    | { mode: 'preview' }
  );

/**
 * Nom du contact : General Sans semibold (30/09 — la maquette dessine Fragment Mono, à chasse
 * fixe : un iPhone SE n'affichait qu'une douzaine de caractères avant « … » ; certaines lignes des
 * écrans de la maquette sont d'ailleurs en General Sans Semibold). Taille : 18px sur la maquette
 * (--text-card-title), 14px sur un petit téléphone (--text-label), fluide entre les deux sur la
 * hauteur d'écran (`fluid`, comme la Landing).
 */
export const NAME_SIZE = fluid(14, 18, { min: 'var(--text-label)', max: 'var(--text-card-title)' });


const ROW_CLASSES = 'flex min-h-20 w-full items-center gap-4 px-6 py-3 text-left';
/** Ligne `added` : chevron plus discret (20px atténué), écart de 12px, marge de droite de 16px (30/09). */
const ADDED_ROW_CLASSES = 'flex min-h-20 w-full items-center gap-3 py-3 pr-4 pl-6 text-left';
const INTERACTIVE_CLASSES = clsx(
  'transition-colors duration-150 motion-reduce:transition-none',
  'hover:bg-interactive/8 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-interactive',
);
const ICON_BUTTON_CLASSES = clsx(
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-pill text-on-bg',
  'transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
);

/** Nom affiché : le nom, sinon le premier handle, sinon « Contact sans nom ». */
export function contactDisplayName(item: Pick<MyNetworkItem, 'name' | 'accounts'>, fallback: string): string {
  // trim : vu dans les données le 01/10, un nom qui commence par une espace ; un nom vide vaut absent.
  return item.name?.trim() || item.accounts.find((account) => account.handle)?.handle || fallback;
}

export function ContactRow(props: ContactRowProps) {
  const t = useTranslations('v3Relations');
  const { item, className } = props;
  const name = contactDisplayName(item, t('row.unnamed'));
  const networks = item.accounts.map((account) => account.network);
  const viaGps = item.relation !== 'follows_you' && item.accounts.some((account) => account.followedViaGps);

  const avatar = <ContactAvatar name={name} avatarUrl={item.avatarUrl} community={item.community} />;
  // Le badge (07/12) : un bouton à lui, posé au-dessus du bouton étiré de la ligne ; sur une ligne à
  // cocher, l'icône seule (le tap coche).
  const nameLine = (extra?: ReactNode, badgeInert = false) => (
    <span className="flex min-w-0 items-center gap-4">
      <span className="flex min-w-0 items-center gap-1">
        <span style={{ fontSize: NAME_SIZE }} className="min-w-0 truncate font-body leading-[normal] font-semibold text-on-bg">
          {name}
        </span>
        {item.badge ? <MemberBadge badge={item.badge} name={name} source="relations" inert={badgeInert} className="pointer-events-auto" /> : null}
      </span>
      {extra}
    </span>
  );
  // overflow-hidden : communauté et icônes ne rétrécissent pas ; faute de place, elles sont coupées
  // plutôt que de passer sous le texte de droite (« Compte introuvable », « Injoignable depuis … »).
  const subLine = (children: ReactNode) => <span className="flex min-w-0 items-center gap-2 overflow-hidden">{children}</span>;

  if (props.mode === 'added') {
    return (
      // Le bouton qui ouvre la carte s'étire sous la ligne : le badge, un bouton à lui, ne peut pas être dedans (07/12).
      <div className={clsx(ADDED_ROW_CLASSES, 'relative', className)}>
        <button type="button" onClick={props.onOpen} aria-label={t('row.open', { name })} className={clsx('absolute inset-0', INTERACTIVE_CLASSES)} />
        <span className="pointer-events-none relative flex min-w-0 flex-1 items-center gap-3">
          <ContactAvatar name={name} avatarUrl={item.avatarUrl} community={item.community} gpsLabel={viaGps ? t('viaGps') : undefined} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {nameLine()}
            {subLine(
              <>
                <CommunityTag community={item.community} variant="text" />
                <NetworkBadges networks={networks} />
              </>,
            )}
          </span>
          <CaretRight aria-hidden="true" focusable="false" size={20} className="shrink-0 text-on-bg-muted" />
        </span>
      </div>
    );
  }

  const addSubLine = (failed: boolean) =>
    subLine(
      failed ? (
        <span className="font-body text-caption leading-[normal] font-medium text-error">{t('row.failed')}</span>
      ) : (
        <>
          <CommunityTag community={item.community} />
          <NetworkBadges networks={networks} />
        </>
      ),
    );

  if (props.mode === 'preview') {
    return (
      <div className={clsx(ROW_CLASSES, className)}>
        {avatar}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {nameLine()}
          {addSubLine(false)}
        </span>
      </div>
    );
  }

  if (props.mode === 'select') {
    const Box = props.selected ? CheckSquare : Square;
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={props.selected}
        aria-disabled={props.selectable ? undefined : true}
        onClick={props.selectable ? props.onToggle : undefined}
        className={clsx(
          ROW_CLASSES,
          props.selectable ? INTERACTIVE_CLASSES : 'cursor-not-allowed opacity-40',
          props.selected && 'bg-surface-soft',
          className,
        )}
      >
        {avatar}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          {nameLine(undefined, true)}
          {addSubLine(false)}
        </span>
        <Box aria-hidden="true" focusable="false" size={24} className="shrink-0 text-on-bg" />
      </button>
    );
  }

  const { followState } = props;
  const dimmed = followState === 'unavailable' || followState === 'unreachable' || followState === 'instance_down';

  let trailing: ReactNode = null;
  if (followState === 'available') {
    trailing = (
      <button type="button" onClick={props.onFollow} aria-label={t('row.follow', { name })} className={ICON_BUTTON_CLASSES}>
        <UserPlus aria-hidden="true" focusable="false" size={24} />
      </button>
    );
  } else if (followState === 'failed_retry') {
    trailing = (
      <button
        type="button"
        onClick={props.onFollow}
        aria-label={t('row.retryLabel', { name })}
        className="shrink-0 rounded-tile px-2 py-1 font-display text-label leading-[normal] text-interactive underline underline-offset-4 transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none [[data-theme=dark]_&]:text-on-bg"
      >
        {t('row.retry')}
      </button>
    );
  } else if (followState === 'pending') {
    trailing = (
      <span className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center text-on-bg">
        <Spinner size="sm" />
        <span className="sr-only">{t('row.pending', { name })}</span>
      </span>
    );
  } else if (followState === 'unreachable' || followState === 'instance_down') {
    // Deux lignes, l'instance tronquée si elle est longue : « Injoignable depuis » / la mienne, ou
    // l'instance du contact / « ne répond pas » (« L'instance ne répond pas » si elle est inconnue).
    const TEXT_CLASSES = 'flex max-w-34 min-w-0 flex-col items-end font-body text-caption leading-[normal] font-medium text-on-bg-muted';
    const hostLine = (host: ReactNode) => <span className="block max-w-full truncate">{host}</span>;
    let text: ReactNode;
    if (followState === 'unreachable') {
      const instance = props.instance || t('row.yourInstance');
      text = (
        <span title={t.markup('row.unreachable', { instance, host: (chunks) => chunks })} className={TEXT_CLASSES}>
          {t.rich('row.unreachable', { instance, host: hostLine })}
        </span>
      );
    } else {
      const host = targetInstanceWithStatus(item, 'instance_down');
      text = host ? (
        <span title={`${host} ${t('row.instanceDownAfterHost')}`} className={TEXT_CLASSES}>
          {hostLine(host)}
          <span>{t('row.instanceDownAfterHost')}</span>
        </span>
      ) : (
        <span className={clsx(TEXT_CLASSES, 'text-right')}>{t('row.instanceDown')}</span>
      );
    }
    trailing = props.onExplain ? (
      <button
        type="button"
        onClick={props.onExplain}
        aria-label={t(followState === 'unreachable' ? 'unreachable.explain' : 'instanceDown.explain', { name })}
        className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-tile py-1 pr-1 pl-2 text-on-bg-muted transition-colors duration-150 hover:bg-interactive/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none"
      >
        {text}
        <Info aria-hidden="true" focusable="false" size={18} className="shrink-0" />
      </button>
    ) : (
      <span className="shrink-0">{text}</span>
    );
  } else if (followState === 'unavailable') {
    // pr-2 : avec le pr-4 de la ligne, la marge de 24px des autres lignes ; deux lignes plutôt que déborder.
    trailing = <span className="max-w-[40%] shrink-0 pr-2 text-right font-body text-caption leading-[normal] font-medium text-on-bg-muted">{t('row.unavailable')}</span>;
  }

  return (
    <div className={clsx('flex w-full items-center gap-2 pr-4', className)}>
      <div className="relative min-w-0 flex-1">
        <button type="button" onClick={props.onOpen} aria-label={t('row.open', { name })} className={clsx('absolute inset-0', INTERACTIVE_CLASSES)} />
        <span className={clsx(ROW_CLASSES, 'pointer-events-none relative pr-0')}>
          <span className={clsx('flex min-w-0 flex-1 items-center gap-4', dimmed && 'opacity-40')}>
            {avatar}
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              {nameLine()}
              {addSubLine(followState === 'failed_retry')}
            </span>
          </span>
        </span>
      </div>
      {trailing}
    </div>
  );
}

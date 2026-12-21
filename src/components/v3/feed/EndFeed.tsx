'use client';

import clsx from 'clsx';
import { OctagonAlert } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { PrimaryButton } from '@/components/v3/ui/PrimaryButton';
import { SecondaryButton } from '@/components/v3/ui/SecondaryButton';
import { TextLink } from '@/components/v3/ui/TextLink';
import type { ErrorCode } from '@/lib/client-errors';
import { feedErrorCanRetry, type FeedPill } from '@/lib/v3/feedScreen';
// Importées et non désignées par URL : voir la note sur les logos dans BottomCard.
import noPostIllustration from '@/../public/v3/feed/end-no-post.svg';
import upToDateIllustration from '@/../public/v3/feed/end-up-to-date.svg';

/**
 * Pied et états vides du fil — Figma « EndFeed » (75:7389 ; en double 75:7445, identique) :
 * une illustration, un titre General Sans gras, un texte Fragment Mono atténué, un lien.
 * - `Up-to-date` (75:7390) : fin de liste (200 posts au plus, pas de pagination) ;
 * - `No-Post` (75:7405) : communauté sans post récent — on reste sur la pastille ;
 * - erreur (75:7418) : rien à afficher et la route a échoué. Seule la mise en page sert : le code
 *   est le nôtre (`ERR_…`, pas « GPS-500-042 »), « Réessayer » selon la famille du code,
 *   « Contacter le support » si son texte y renvoie (SettingsErrorMessage).
 *
 * Illustrations : celles du designer, exportées de Figma telles quelles (06/10 : pas de
 * pictogramme de remplacement) — « Illustration · Tous les posts vus » 75:7391 et « Illustration ·
 * Explorer le fil global » 75:7406, dans `public/v3/feed/`. Les mêmes dans les deux thèmes, comme
 * la maquette. Erreur : l'octogone d'alerte de la maquette (« alert-octagon », 26px dans une
 * pastille de 52px), celui de ErrorModal et de BottomCardError.
 */
function Frame({ illustration, children, className }: { illustration: StaticImageData; children: ReactNode; className?: string }) {
  return (
    // Peu d'air dessous : en fin de liste, le pied s'arrête juste au-dessus de la NavTab (20/10).
    <div className={clsx('flex flex-col items-center gap-3 px-8 pt-10 text-center', className)}>
      <Image src={illustration} alt="" aria-hidden="true" className="h-12 w-auto shrink-0" />
      {children}
    </div>
  );
}

const TITLE = 'font-body text-body leading-[normal] font-bold text-on-bg';
const BODY = 'max-w-56 font-display text-label leading-copy text-on-bg-muted';
/** L'invitation à la pause (17/11) : le texte du fond, pas atténué, un peu plus large que le corps. */
const PAUSE = 'max-w-72 pt-1 font-body text-body leading-copy text-on-bg';

/**
 * Fin de liste : « Vous êtes à jour », une invitation à faire une pause (17/11 ; tout est vu, on
 * peut quitter l'écran ; non dessinée), juste dessous le lien
 * vers un autre feed (`nextFeed`, gardé), puis « Revenir en haut » (16/10 : un bouton, pas un
 * retour automatique ; la maquette n'en dessine pas, d'où le bouton secondaire du v3).
 */
export function EndFeedUpToDate({
  next,
  onOpen,
  onBackToTop,
  className,
}: {
  next: FeedPill;
  onOpen: (pill: FeedPill) => void;
  onBackToTop?: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Feed.end.upToDate');
  return (
    <Frame illustration={upToDateIllustration} className={className}>
      <p className={TITLE}>{t('title')}</p>
      <p className={BODY}>{t('body')}</p>
      {/* 17/11 : une invitation à faire une pause, le lien pour continuer juste dessous. */}
      <p className={PAUSE}>{t('pause')}</p>
      <TextLink onClick={() => onOpen(next)}>{next.kind === 'personal' ? t('toPersonal') : t('toGlobal')}</TextLink>
      {onBackToTop ? (
        <SecondaryButton backdrop="page" onClick={onBackToTop}>
          {t('backToTop')}
        </SecondaryButton>
      ) : null}
    </Frame>
  );
}

/** Liste vide. `community` : « … dans cette communauté » ; sinon le même état, sans en parler. */
export function EndFeedNoPost({ community, onOpenGlobal, className }: { community: boolean; onOpenGlobal?: () => void; className?: string }) {
  const t = useTranslations('v3Feed.end.noPost');
  return (
    <Frame illustration={noPostIllustration} className={className}>
      <p className={TITLE}>{community ? t('communityTitle') : t('title')}</p>
      <p className={BODY}>{t('body')}</p>
      {onOpenGlobal ? <TextLink onClick={onOpenGlobal}>{t('global')}</TextLink> : null}
    </Frame>
  );
}

/**
 * L'interrupteur « Vérifiés » allumé, et aucun post récent d'un compte certifié ou vérifié sur la
 * pastille (08/12) : son texte à lui, et « Voir tous les posts », qui éteint l'interrupteur — jamais le
 * Global à la place sans le dire. Non dessiné : l'état No-Post, son illustration.
 */
export function EndFeedNoVerified({ onShowAll, className }: { onShowAll: () => void; className?: string }) {
  const t = useTranslations('v3Feed.end.noVerified');
  return (
    <Frame illustration={noPostIllustration} className={className}>
      <p className={TITLE}>{t('title')}</p>
      <p className={BODY}>{t('body')}</p>
      <TextLink onClick={onShowAll}>{t('showAll')}</TextLink>
    </Frame>
  );
}

/**
 * Des plateformes décochées (17/12), et aucun post récent sur les autres ici (`verified` : « Vérifiés »
 * allumé aussi). Modèle « Vérifiés » : « Voir tous les posts » remet tout (les plateformes et l'interrupteur).
 */
export function EndFeedNoNetworks({ verified, onShowAll, className }: { verified: boolean; onShowAll: () => void; className?: string }) {
  const t = useTranslations('v3Feed.end.noNetworks');
  return (
    <Frame illustration={noPostIllustration} className={className}>
      <p className={TITLE}>{t(verified ? 'titleVerified' : 'title')}</p>
      <p className={BODY}>{t(verified ? 'bodyVerified' : 'body')}</p>
      <TextLink onClick={onShowAll}>{t('showAll')}</TextLink>
    </Frame>
  );
}

/**
 * Rien à afficher, la route a échoué. Posé sur une carte (--color-surface-raised, comme un post) :
 * le texte d'erreur et le code gardent leurs couleurs de surface, lisibles dans les deux thèmes.
 */
export function EndFeedError({
  code,
  retrying = false,
  onRetry,
  onShowAll,
  className,
}: {
  code: ErrorCode;
  retrying?: boolean;
  onRetry: () => void;
  /** L'interrupteur « Vérifiés » allumé (08/12) ou des plateformes décochées (17/12) : « Voir tous les posts » sous l'erreur, qui remet tout. */
  onShowAll?: () => void;
  className?: string;
}) {
  const t = useTranslations('v3Feed.end');
  return (
    <div className={clsx('flex flex-col items-center gap-4 rounded-card bg-surface-raised p-6', className)}>
      <span aria-hidden="true" className="flex size-13 shrink-0 items-center justify-center rounded-pill bg-error-soft">
        <OctagonAlert focusable="false" className="size-[26px] text-error" />
      </span>
      <SettingsErrorMessage code={code} />
      {feedErrorCanRetry(code) ? (
        <PrimaryButton fullWidth loading={retrying} loadingLabel={t('retrying')} onClick={onRetry}>
          {t('retry')}
        </PrimaryButton>
      ) : null}
      {onShowAll ? <TextLink onClick={onShowAll}>{t('showAll')}</TextLink> : null}
    </div>
  );
}

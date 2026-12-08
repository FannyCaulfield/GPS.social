'use client';

import { SealCheck } from '@phosphor-icons/react';
import clsx from 'clsx';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { BottomSheet } from '@/components/v3/BottomSheet';
import { SheetHeader } from '@/components/v3/ui/SheetHeader';
import type { MemberBadge as MemberBadgeData } from '@/lib/v3/memberBadge';
import { trackUmami, type BadgeSource } from '@/lib/v3/umami';

/**
 * Le badge « Certifié » / « Vérifié » à côté du nom d'un membre (Fanny, 07/12 ; esquisse du fichier
 * « À voir avec David », page 271:268 ; `docs/etat/ETAT_identite.md`).
 *
 * - Phosphor `SealCheck` : plein, au bleu de Bluesky, pour **Certifié** ; en contour (bold), violet
 *   (`--color-interactive`), pour **Vérifié**. 16 px après le nom (20 px sur la carte de profil),
 *   zone de tap de 32 px de haut sans pousser la ligne (marges négatives).
 * - **Les deux preuves à la fois** (une certification ET une adresse, Fanny, 08/12 ; esquisse cas 5,
 *   `288:107`) : les deux icônes, la bleue puis la violette, 2 px entre elles, dans UN seul bouton qui
 *   ouvre la même sheet « Compte certifié ».
 * - Les personnes morales (08/12) : le même badge ; la sheet dit que la preuve est relue chaque nuit.
 * - Touché : une sheet de la famille Publier / Signaler / Contacter (`BottomSheet dialog`), sans
 *   action — qui a certifié ou vérifié, et quel domaine. Événement `badge_certified_open` /
 *   `badge_verified_open` `{source}`.
 * - C'est un bouton à part entière : dans un en-tête déjà cliquable (post, ligne), il se pose À CÔTÉ du
 *   bouton de l'en-tête, jamais dedans.
 */
export function MemberBadge({
  badge,
  name,
  source,
  size = 'sm',
  inert = false,
  className,
}: {
  badge: MemberBadgeData;
  /** Le nom affiché du membre (libellé du bouton et texte de la sheet). */
  name: string;
  source?: BadgeSource;
  /** `sm` : 16 px (posts, lignes) ; `md` : 20 px (carte de profil). */
  size?: 'sm' | 'md';
  /** Posé dans un geste qui fait autre chose (ligne à cocher) : l'icône seule, qui ne s'ouvre pas. */
  inert?: boolean;
  className?: string;
}) {
  const t = useTranslations('v3Badge');
  const [open, setOpen] = useState(false);
  const certified = badge.level === 'certified';
  const both = certified && badge.domains.length > 0;
  const title = both ? t('bothTitle') : certified ? t('certifiedTitle') : t('verifiedTitle');
  const icons = (
    <>
      {certified ? <SealCheck size={size === 'md' ? 20 : 16} weight="fill" aria-hidden focusable="false" className="shrink-0 text-platform-bluesky" /> : null}
      {!certified || both ? <SealCheck size={size === 'md' ? 20 : 16} weight="bold" aria-hidden focusable="false" className="shrink-0 text-interactive" /> : null}
    </>
  );
  if (inert) {
    return (
      <span className={clsx('inline-flex shrink-0 items-center gap-0.5', className)}>
        {icons}
        <span className="sr-only">{title}</span>
      </span>
    );
  }
  const label = both ? t('openBoth', { name }) : certified ? t('openCertified', { name }) : t('openVerified', { name });
  return (
    <>
      <button
        type="button"
        aria-label={label}
        title={title}
        onClick={(event) => {
          event.stopPropagation();
          event.preventDefault();
          if (source) trackUmami(certified ? 'badge_certified_open' : 'badge_verified_open', { source });
          setOpen(true);
        }}
        className={clsx(
          // Une icône : 32 × 32 ; deux : 32 de haut, élargi d'autant (les marges négatives gardent la ligne).
          'relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-0.5 rounded-full',
          size === 'md' ? '-m-1.5 px-1.5' : '-m-2 px-2',
          'transition-opacity duration-150 hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
          className,
        )}
      >
        {icons}
      </button>
      <BottomSheet open={open} onOpenChange={setOpen} label={certified ? t('certifiedTitle') : t('verifiedTitle')} dialog>
        {open ? <MemberBadgeSheetContent badge={badge} name={name} onClose={() => setOpen(false)} /> : null}
      </BottomSheet>
    </>
  );
}

/** Le contenu de la sheet, à part pour la vitrine (`/dev/components`). */
export function MemberBadgeSheetContent({ badge, name, onClose }: { badge: MemberBadgeData; name: string; onClose: () => void }) {
  const t = useTranslations('v3Badge');
  const format = useFormatter();
  const date = (value: string | null) =>
    value ? t('onDate', { date: format.dateTime(new Date(value), { day: '2-digit', month: '2-digit', year: 'numeric' }) }) : null;
  const certified = badge.level === 'certified';
  const domainLine = (domain: MemberBadgeData['domains'][number]) =>
    [
      domain.via === 'bluesky_handle'
        ? t('viaHandleShort')
        : domain.verifier
          ? t('viaLinkShort', { verifier: domain.verifier })
          : t('viaLinkShortNoInstance'),
      date(domain.at),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="flex flex-col gap-6">
      <SheetHeader
        icon={SealCheck}
        tone={certified ? 'certified' : 'default'}
        title={certified ? t('certifiedTitle') : t('verifiedTitle')}
        intro={certified ? t('certifiedIntro', { name }) : t('verifiedIntro', { count: badge.domains.length })}
        closeLabel={t('close')}
        onClose={onClose}
      />

      {certified ? (
        <BadgeSection title={t('certifiedBy')}>
          {badge.certifications.map((item, index) => (
            <BadgeRow
              key={`${item.handle ?? ''}:${index}`}
              lead={
                <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-full bg-platform-bluesky font-body text-caption font-bold text-on-brand">
                  {(item.name ?? item.handle ?? 'B').trim().charAt(0).toUpperCase()}
                </span>
              }
              primary={item.name ?? item.handle ?? t('unknownIssuer')}
              aside={item.handle && item.name ? item.handle : null}
              secondary={date(item.at)}
            />
          ))}
        </BadgeSection>
      ) : null}

      {badge.domains.length > 0 ? (
        <BadgeSection title={certified ? t('verifiedDomainsTitle', { count: badge.domains.length }) : t('domainsTitle', { count: badge.domains.length })}>
          {badge.domains.map((domain) => (
            <BadgeRow
              key={`${domain.via}:${domain.domain}${domain.path}`}
              lead={<SealCheck size={20} weight="bold" aria-hidden focusable="false" className="shrink-0 text-interactive" />}
              primary={`${domain.domain}${domain.path}`}
              mono
              secondary={domainLine(domain)}
              detail={certified ? null : domain.via === 'bluesky_handle' ? t('viaHandle') : t('viaLink')}
            />
          ))}
        </BadgeSection>
      ) : null}

      <p className="font-body text-caption leading-copy text-subtle">
        {badge.organisation
          ? certified ? t('certifiedNoteOrganisation') : t('verifiedNoteOrganisation')
          : certified ? t('certifiedNote') : t('verifiedNote')}
      </p>
    </div>
  );
}

function BadgeSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-body text-micro font-semibold uppercase tracking-wide text-subtle">{title}</h3>
      <ul className="flex flex-col gap-2">{children}</ul>
    </section>
  );
}

function BadgeRow({
  lead,
  primary,
  aside,
  secondary,
  detail,
  mono = false,
}: {
  lead: React.ReactNode;
  primary: string;
  aside?: string | null;
  secondary?: string | null;
  /** Une phrase d'explication sous la ligne (la sheet « Vérifié »). */
  detail?: string | null;
  mono?: boolean;
}) {
  return (
    <li className="flex items-start gap-3 rounded-field bg-surface-soft px-3.5 py-3">
      {lead}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className={clsx('min-w-0 break-all text-title', mono ? 'font-display text-body' : 'font-body text-body font-semibold')}>{primary}</span>
          {aside ? <span className="font-display text-caption text-subtle">{aside}</span> : null}
        </p>
        {secondary ? <p className="font-body text-caption leading-copy text-default">{secondary}</p> : null}
        {detail ? <p className="font-body text-caption leading-copy text-subtle">{detail}</p> : null}
      </div>
    </li>
  );
}

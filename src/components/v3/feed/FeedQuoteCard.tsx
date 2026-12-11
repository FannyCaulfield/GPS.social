'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { FeedMedia, FeedQuote } from '@/lib/types/feed';
import { authorHandle, authorName, safeHttpUrl } from '@/lib/v3/feedScreen';
import { trackUmami } from '@/lib/v3/umami';
import { Link } from '@/i18n/navigation';
import { feedPostPagePath } from '@/lib/v3/postView';
import { MediaTile, PostMedia, shownMedia } from '@/components/v3/feed/FeedPostCard';

/**
 * Le post cité sous le commentaire d'un membre (chantier reposts, 16/10) — NON DESSINÉ.
 * Proposition C, choisie le 05/11 parmi trois (A encadré, B fond creusé écartées) : un
 * filet épais à gauche, sans boîte ; nom et pseudo de l'auteur d'origine. **Le post cité en
 * entier** (05/11, vu sur la beta : le texte coupé à trois lignes et sans son image ne se
 * comprenait pas) : tout son texte, puis ses images comme celles d'un post (`PostMedia`). Rendu par FeedScreen sous un post qui cite (`post.quote`, route
 * `GET /api/contents/feed`, service migration 026).
 *
 * - Tout le bloc ouvre le post cité, posé au-dessus du lien étiré de la carte : **sa fiche**
 *   (`/app/post/…`, même onglet) avec `openInApp` (30/11 : l'app, pas l'admin), sinon son réseau,
 *   nouvel onglet ; le texte d'origine est du texte simple (aucun lien cliquable : pas d'ancre dans une
 *   ancre) ; ni compteurs, ni actions, ni citation dans la citation (un niveau).
 * - Umami (05/11) : `feed_quote_open` / `feed_quote_unavailable_open` `{network}` au tap.
 * - `compactMedia` (Fanny, 26/11 : deux grandes images l'une sous l'autre « rend chelou ») : quand le
 *   post qui cite a déjà ses propres images, celles du post cité passent en vignette carrée de 72 px
 *   à droite de son texte (la première, « +N » s'il y en a d'autres). Le texte reste entier. Sans
 *   image dans le post qui cite, rien ne change. Non dessiné : `A_VOIR_DESIGNER_feeds.md`.
 * - `unavailable` : « Post cité non disponible », sa raison quand le service la donne (26/11 : l'auteur
 *   ne se montre qu'aux personnes connectées, masqué, supprimé), et « Voir sur … → », RIEN de l'auteur d'origine
 *   (ni nom, ni pseudo, ni texte). Aucune icône nouvelle (règle v3-maquettes) : la flèche est du
 *   texte, comme « Voir sur la carte → ».
 */

const BLOCK = 'relative z-10 flex flex-col gap-1 border-l-4 border-strong py-1 pl-3';
const LINK = 'text-left transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';

function QuoteLink({ href, page = null, label, onOpen, children }: { href: string | null; page?: string | null; label: string; onOpen: () => void; children: ReactNode }) {
  if (page) {
    return (
      <Link href={page} prefetch={false} aria-label={label} onClick={onOpen} className={clsx(BLOCK, LINK)}>
        {children}
      </Link>
    );
  }
  if (!href) return <div className={BLOCK}>{children}</div>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} onClick={onOpen} className={clsx(BLOCK, LINK)}>
      {children}
    </a>
  );
}

/** La première image du post cité en vignette, « +N » pour les autres (`compactMedia`). */
function QuoteThumbnail({ media }: { media: readonly FeedMedia[] }) {
  return (
    <span className="relative block shrink-0">
      <MediaTile media={media[0]} className="size-18" playIconSize={24} />
      {media.length > 1 ? (
        <span aria-hidden="true" className="absolute right-1 bottom-1 rounded-pill bg-overlay px-1.5 py-0.5 font-body text-micro leading-flat font-bold text-on-brand">
          +{media.length - 1}
        </span>
      ) : null}
    </span>
  );
}

export function FeedQuoteCard({ quote, compactMedia = false, openInApp = false }: { quote: FeedQuote; compactMedia?: boolean; openInApp?: boolean }) {
  const t = useTranslations('v3Feed');
  const network = t(`networks.${quote.platform}`);
  const href = safeHttpUrl(quote.url);
  // La fiche du post cité (30/11), dans l'app seulement ; un post cité non disponible garde « Voir sur … ».
  const page = openInApp && quote.status !== 'unavailable' ? feedPostPagePath(quote) : null;

  if (quote.status === 'unavailable') {
    return (
      <QuoteLink href={href} label={t('quote.openUnavailable', { network })} onOpen={() => trackUmami('feed_quote_unavailable_open', { network: quote.platform })}>
        <span className="font-body text-label leading-flat font-bold text-title">{t('quote.unavailableTitle')}</span>
        {quote.reason ? (
          <span className="font-body text-caption leading-copy text-subtle">{t(`quote.unavailableReason.${quote.reason}`, { network })}</span>
        ) : null}
        {href ? <span className="font-body text-label leading-flat font-medium text-interactive underline underline-offset-2">{t('quote.seeOn', { network })}</span> : null}
      </QuoteLink>
    );
  }

  const name = authorName(quote);
  const handle = authorHandle(quote);
  const text = quote.text.trim();
  const media = shownMedia(quote.media);
  const textBlock = text ? <p className="min-w-0 flex-1 font-body text-label leading-[1.3] font-medium break-words whitespace-pre-line text-strong">{text}</p> : null;
  return (
    <QuoteLink href={href} page={page} label={page ? t('quote.openPage', { name }) : t('quote.open', { name, network })} onOpen={() => trackUmami('feed_quote_open', { network: quote.platform })}>
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 truncate font-display text-label leading-[normal] text-title">{name}</span>
        {handle && handle !== name ? <span className="min-w-0 truncate font-body text-micro leading-[normal] font-medium text-subtle">{handle}</span> : null}
      </span>
      {compactMedia && media.length > 0 ? (
        <span className="flex items-start gap-3">
          {textBlock}
          <QuoteThumbnail media={media} />
        </span>
      ) : (
        <>
          {textBlock}
          {media.length > 0 ? (
            <span className="block pt-1">
              <PostMedia media={media} />
            </span>
          ) : null}
        </>
      )}
    </QuoteLink>
  );
}

'use client';

import clsx from 'clsx';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { FeedQuote } from '@/lib/types/feed';
import { authorHandle, authorName, safeHttpUrl } from '@/lib/v3/feedScreen';
import { trackUmami } from '@/lib/v3/umami';
import { PostMedia } from '@/components/v3/feed/FeedPostCard';

/**
 * Le post cité sous le commentaire d'un membre (chantier reposts, 16/10) — NON DESSINÉ.
 * Proposition C, choisie le 05/11 parmi trois (A encadré, B fond creusé écartées) : un
 * filet épais à gauche, sans boîte ; nom et pseudo de l'auteur d'origine. **Le post cité en
 * entier** (05/11, vu sur la beta : le texte coupé à trois lignes et sans son image ne se
 * comprenait pas) : tout son texte, puis ses images comme celles d'un post (`PostMedia`). Rendu par FeedScreen sous un post qui cite (`post.quote`, route
 * `GET /api/contents/feed`, service migration 026).
 *
 * - Tout le bloc ouvre le post cité sur son réseau, nouvel onglet, posé au-dessus du lien étiré de
 *   la carte ; le texte d'origine est du texte simple (aucun lien cliquable : pas d'ancre dans une
 *   ancre) ; ni compteurs, ni actions, ni citation dans la citation (un niveau).
 * - Umami (05/11) : `feed_quote_open` / `feed_quote_unavailable_open` `{network}` au tap.
 * - `unavailable` : « Post cité non disponible » et « Voir sur … → », RIEN de l'auteur d'origine
 *   (ni nom, ni pseudo, ni texte). Aucune icône nouvelle (règle v3-maquettes) : la flèche est du
 *   texte, comme « Voir sur la carte → ».
 */

const BLOCK = 'relative z-10 flex flex-col gap-1 border-l-4 border-strong py-1 pl-3';
const LINK = 'text-left transition-opacity duration-150 hover:opacity-80 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';

function QuoteLink({ href, label, onOpen, children }: { href: string | null; label: string; onOpen: () => void; children: ReactNode }) {
  if (!href) return <div className={BLOCK}>{children}</div>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label={label} onClick={onOpen} className={clsx(BLOCK, LINK)}>
      {children}
    </a>
  );
}

export function FeedQuoteCard({ quote }: { quote: FeedQuote }) {
  const t = useTranslations('v3Feed');
  const network = t(`networks.${quote.platform}`);
  const href = safeHttpUrl(quote.url);

  if (quote.status === 'unavailable') {
    return (
      <QuoteLink href={href} label={t('quote.openUnavailable', { network })} onOpen={() => trackUmami('feed_quote_unavailable_open', { network: quote.platform })}>
        <span className="font-body text-label leading-flat font-bold text-title">{t('quote.unavailableTitle')}</span>
        {href ? <span className="font-body text-label leading-flat font-medium text-interactive underline underline-offset-2">{t('quote.seeOn', { network })}</span> : null}
      </QuoteLink>
    );
  }

  const name = authorName(quote);
  const handle = authorHandle(quote);
  const text = quote.text.trim();
  return (
    <QuoteLink href={href} label={t('quote.open', { name, network })} onOpen={() => trackUmami('feed_quote_open', { network: quote.platform })}>
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 truncate font-display text-label leading-[normal] text-title">{name}</span>
        {handle && handle !== name ? <span className="min-w-0 truncate font-body text-micro leading-[normal] font-medium text-subtle">{handle}</span> : null}
      </span>
      {text ? <p className="font-body text-label leading-[1.3] font-medium break-words whitespace-pre-line text-strong">{text}</p> : null}
      {quote.media.length > 0 ? (
        <span className="block pt-1">
          <PostMedia media={quote.media} />
        </span>
      ) : null}
    </QuoteLink>
  );
}

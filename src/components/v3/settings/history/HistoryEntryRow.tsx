'use client';

import {
  ChatCircleText,
  ArrowSquareOut,
  ArrowsClockwise,
  BookmarkSimple,
  Eye,
  FileArrowUp,
  FileX,
  Flag,
  Heart,
  IdentificationCard,
  Link as LinkIcon,
  LinkBreak,
  NotePencil,
  ShieldCheck,
  SignIn,
  CloudArrowDown,
  UserMinus,
  UserPlus,
} from '@phosphor-icons/react';
import clsx from 'clsx';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { Spinner } from '@/components/v3/ui/Spinner';
import { Link } from '@/i18n/navigation';
import { apiRequest } from '@/lib/v3/apiRequest';
import { postPagePath } from '@/lib/v3/postView';
import type { ErrorCode } from '@/lib/client-errors';
import type { HistoryEntry, HistoryGroupAccount, HistoryGroupPage, HistoryNetwork } from '@/lib/v3/history';
import { trackUmami } from '@/lib/v3/umami';
import { userAgentLabel } from '@/lib/v3/userAgentDevice';

/**
 * Une ligne de « Votre historique » (H1, non dessinée : dérivée des lignes des Réglages,
 * `SettingsRow`) — icône Phosphor 24, titre, détails en légende, heure à droite. Ce que l'app a
 * fait au nom de la personne porte l'étiquette « Fait pour vous par l'app » (13/11). Une
 * entrée regroupée (un job de suivi, les suivis d'avant le v3 d'un jour) se déplie : la liste des
 * comptes, 50 par 50.
 */

const ICON_SIZE = 24;

function time(at: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(at));
}

/** Le post dans sa fiche GPS.social (27/11, demandé par Fanny) plutôt que sur son réseau. */
function PostLink({ href, children, onClick }: { href: string; children: ReactNode; onClick?: () => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className="inline-flex items-center gap-1 self-start rounded-tag font-body text-caption leading-copy font-medium text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
    >
      {children}
    </Link>
  );
}

/** Un lien vers un post : sa fiche quand c'est un post Bluesky ou Mastodon, sinon son adresse. */
function PostOrExternalLink({ network, url, children, onClick }: { network: string | null; url: string; children: ReactNode; onClick?: () => void }) {
  const page = network === 'bluesky' || network === 'mastodon' ? postPagePath(url) : null;
  return page ? (
    <PostLink href={page} onClick={onClick}>
      {children}
    </PostLink>
  ) : (
    <ExternalLink href={url} onClick={onClick}>
      {children}
    </ExternalLink>
  );
}

function ExternalLink({ href, children, onClick }: { href: string; children: ReactNode; onClick?: () => void }) {
  const t = useTranslations('v3Settings.historyPage');
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      onClick={onClick}
      className="inline-flex items-center gap-1 self-start rounded-tag font-body text-caption leading-copy font-medium text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
    >
      {children}
      <ArrowSquareOut aria-hidden="true" focusable="false" size={14} />
      <span className="sr-only">{t('newTab')}</span>
    </a>
  );
}

/** Une adresse web qu'on peut ouvrir : http(s) seulement. */
function safeUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function GroupAccounts({ groupId }: { groupId: string }) {
  const t = useTranslations('v3Settings.historyPage');
  const tNet = useTranslations('v3Settings.historyPage.networks');
  const [accounts, setAccounts] = useState<HistoryGroupAccount[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'idle' | 'error'>('loading');
  const [code, setCode] = useState<ErrorCode | null>(null);

  const load = async (after: string | null) => {
    setState('loading');
    const params = new URLSearchParams({ id: groupId });
    if (after) params.set('cursor', after);
    const result = await apiRequest<HistoryGroupPage>(`/api/users/history/group?${params.toString()}`);
    if (!result.ok) {
      setCode(result.code);
      setState('error');
      return;
    }
    setAccounts((current) => [...current, ...result.data.accounts.filter((account) => !current.some((seen) => seen.key === account.key))]);
    setCursor(result.data.nextCursor);
    setState('idle');
  };

  useEffect(() => {
    void load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une lecture à l'ouverture du groupe.
  }, [groupId]);

  return (
    <div className="flex flex-col gap-2 pt-2" aria-busy={state === 'loading'}>
      {accounts.length > 0 ? (
        <ul aria-label={t('group.label')} className="flex flex-col gap-1">
          {accounts.map((account) => (
            <li key={account.key} className="flex min-w-0 items-baseline gap-2 font-body text-caption leading-copy">
              <span className="truncate font-medium text-on-bg">{account.handle}</span>
              <span className="shrink-0 text-on-bg-muted">
                {tNet(account.network)} · {t(`accountState.${account.state}`)}
              </span>
            </li>
          ))}
        </ul>
      ) : state === 'idle' ? (
        <p className="font-body text-caption text-on-bg-muted">{t('group.empty')}</p>
      ) : null}
      {state === 'loading' ? <Spinner size="sm" aria-label={t('loading')} /> : null}
      {state === 'error' && code ? (
        <div className="flex flex-col items-start gap-2">
          <SettingsErrorMessage code={code} />
          <button
            type="button"
            onClick={() => {
              trackUmami('history_load_retry');
              void load(cursor);
            }}
            className="rounded-tag font-body text-caption font-medium text-interactive underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
          >
            {t('retry')}
          </button>
        </div>
      ) : null}
      {state === 'idle' && cursor ? (
        <button
          type="button"
          onClick={() => void load(cursor)}
          className="self-start rounded-tag font-body text-caption font-medium text-interactive underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        >
          {t('group.more')}
        </button>
      ) : null}
    </div>
  );
}

function Expandable({ groupId }: { groupId: string }) {
  const t = useTranslations('v3Settings.historyPage.group');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!open) trackUmami('history_group_open');
          setOpen(!open);
        }}
        className="self-start rounded-tag font-body text-caption leading-copy font-medium text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
      >
        {open ? t('hide') : t('show')}
      </button>
      {open ? <GroupAccounts groupId={groupId} /> : null}
    </div>
  );
}

type Shape = { icon: ReactNode; title: string; lines: ReactNode[]; byApp?: boolean; extra?: ReactNode };

function useShape(entry: HistoryEntry): Shape {
  const t = useTranslations('v3Settings.historyPage');
  const tNet = useTranslations('v3Settings.historyPage.networks');
  const tReason = useTranslations('v3Feed.report.reasons');
  const net = (value: HistoryNetwork | string | null) =>
    value && ['bluesky', 'mastodon', 'twitter', 'youtube', 'linkedin', 'fediverse'].includes(value) ? tNet(value as HistoryNetwork) : '';
  const device = (value: Parameters<typeof userAgentLabel>[0]) => {
    const label = userAgentLabel(value);
    return label ? [t('device', { device: label })] : [];
  };

  switch (entry.type) {
    case 'consent':
      return {
        icon: <ShieldCheck size={ICON_SIZE} />,
        title: t('consent.title', { name: t(`consent.names.${entry.consent}`), value: entry.value ? 'on' : 'off' }),
        lines: device(entry.device),
      };
    case 'graph_visibility':
      return { icon: <Eye size={ICON_SIZE} />, title: t('graphVisibility', { visible: entry.visible ? 'yes' : 'no' }), lines: device(entry.device) };
    case 'follow_job': {
      const title = entry.by === 'you' ? t('followJob.you') : entry.trigger === 'prospective' ? t('followJob.prospective') : t('followJob.automatic_reconnect');
      const lines: string[] = [];
      for (const count of entry.counts) {
        const parts = [t('followJob.followed', { count: count.followed, network: net(count.network) })];
        if (count.failed > 0) parts.push(t('followJob.failed', { count: count.failed }));
        if (count.pending > 0) parts.push(t('followJob.pending', { count: count.pending }));
        lines.push(parts.join(' · '));
      }
      if (entry.counts.length === 0) lines.push(t('followJob.none'));
      if (['pending', 'running', 'paused', 'retrying'].includes(entry.status)) lines.push(t('followJob.running'));
      if (entry.status === 'cancelled') lines.push(t('followJob.stopped'));
      return { icon: <UserPlus size={ICON_SIZE} />, title, lines, byApp: entry.by === 'app', extra: <Expandable groupId={entry.groupId} /> };
    }
    case 'legacy_follow':
      return {
        icon: <UserPlus size={ICON_SIZE} />,
        title: t('legacy.title', { count: entry.count, network: net(entry.network) }),
        lines: [],
        extra: <Expandable groupId={entry.groupId} />,
      };
    case 'unfollow_job':
      return {
        icon: <UserMinus size={ICON_SIZE} />,
        title: t('unfollow.title', { account: entry.accounts[0].handle }),
        lines: entry.accounts.map((account) => `${t('unfollow.line', { handle: account.handle, network: net(account.network) })} · ${t(`unfollow.state.${account.state}`)}`),
      };
    case 'feed_action': {
      const url = safeUrl(entry.url);
      const where = entry.author ? t('feedAction.author', { author: entry.author, network: net(entry.network) }) : t('feedAction.authorUnknown', { network: net(entry.network) });
      return {
        icon:
          entry.action === 'like' || entry.action === 'unlike' ? (
            <Heart size={ICON_SIZE} />
          ) : entry.action === 'bookmark' || entry.action === 'unbookmark' ? (
            <BookmarkSimple size={ICON_SIZE} />
          ) : (
            <ArrowsClockwise size={ICON_SIZE} />
          ),
        title: t(`feedAction.${entry.action}`),
        lines: [where],
        extra: url ? (
          <PostOrExternalLink network={entry.network} url={url} onClick={() => trackUmami('history_post_open_click', entry.network ? { network: entry.network } : undefined)}>
            {t('feedAction.open')}
          </PostOrExternalLink>
        ) : null,
      };
    }
    case 'published': {
      // Une réponse (170) : « Vous avez commenté un post », le lien ouvre le post du fil, sa
      // réponse dessous ; un post : sa propre fiche. Sans adresse connue : les liens des réseaux.
      const page = postPagePath(entry.root) ?? entry.links.map((link) => postPagePath(link.uri)).find((path): path is string => !!path) ?? null;
      const first = entry.links[0]?.network;
      return {
        icon: entry.root ? <ChatCircleText size={ICON_SIZE} /> : <NotePencil size={ICON_SIZE} />,
        title: entry.root ? t('published.titleReply') : t('published.title'),
        lines: entry.images > 0 ? [t('published.images', { count: entry.images })] : [],
        extra: page ? (
          <PostLink href={page} onClick={() => trackUmami('history_post_open_click', first === 'bluesky' || first === 'mastodon' ? { network: first } : undefined)}>
            {entry.root ? t('published.openThread') : t('feedAction.open')}
          </PostLink>
        ) : (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {entry.links.map((link) => {
              const url = safeUrl(link.url);
              return url ? (
                <ExternalLink key={link.network} href={url} onClick={() => trackUmami('history_post_open_click', { network: link.network })}>
                  {t('published.open', { network: net(link.network) })}
                </ExternalLink>
              ) : null;
            })}
          </div>
        ),
      };
    }
    case 'account':
      return {
        icon: entry.action === 'link' ? <LinkIcon size={ICON_SIZE} /> : <LinkBreak size={ICON_SIZE} />,
        title: t(`account.${entry.action}`, { network: net(entry.network) }),
        lines: entry.account ? [entry.account] : [],
      };
    case 'identity': {
      const title =
        entry.change === 'separate'
          ? t('identity.separate', { value: entry.separate ? 'on' : 'off' })
          : entry.network
            ? t(`identity.${entry.change}`, { network: net(entry.network) })
            : t(entry.change === 'name' ? 'identity.nameUnknown' : 'identity.photoUnknown');
      return { icon: <IdentificationCard size={ICON_SIZE} />, title, lines: entry.change !== 'separate' && entry.account ? [entry.account] : [] };
    }
    case 'report': {
      const url = safeUrl(entry.url);
      const reason = ['illegal', 'harassment', 'spam', 'sensitive', 'other'].includes(entry.reason) ? tReason(entry.reason) : entry.reason;
      const lines = [entry.author ? t('report.author', { author: entry.author }) : null, t('report.reason', { reason })].filter((line): line is string => !!line);
      return {
        icon: <Flag size={ICON_SIZE} />,
        title: t('report.title'),
        lines: [...lines, entry.handled ? t('report.handled') : t('report.received')],
        extra: url ? (
          <PostOrExternalLink network={entry.network} url={url} onClick={() => trackUmami('history_post_open_click', entry.network === 'bluesky' || entry.network === 'mastodon' || entry.network === 'youtube' ? { network: entry.network } : undefined)}>
            {t('feedAction.open')}
          </PostOrExternalLink>
        ) : null,
      };
    }
    case 'sign_in':
      return {
        icon: <SignIn size={ICON_SIZE} />,
        title: t('signIn.title'),
        lines: [entry.network ? t('signIn.with', { network: net(entry.network) }) : null, ...device(entry.device)].filter((line): line is string => !!line),
      };
    case 'network_sync':
      return {
        icon: <CloudArrowDown size={ICON_SIZE} />,
        title: t('networkSync.title', { network: net(entry.network) }),
        lines: [t(`networkSync.status.${entry.status}`)],
      };
    case 'import':
      return {
        icon: <FileArrowUp size={ICON_SIZE} />,
        title: t('import.title', { network: entry.network, status: entry.status }),
        lines:
          entry.status === 'done' && entry.followers !== null && entry.following !== null
            ? [t('import.counts', { followers: entry.followers, following: entry.following })]
            : [],
      };
    case 'archive_delete':
      return { icon: <FileX size={ICON_SIZE} />, title: t('archiveDelete.title', { network: entry.network }), lines: [] };
  }
}

export function HistoryEntryRow({ entry }: { entry: HistoryEntry }) {
  const t = useTranslations('v3Settings.historyPage');
  const locale = useLocale();
  const shape = useShape(entry);
  return (
    <li className="px-6">
      <div className="flex items-start gap-4 border-b border-nav py-4">
        <span aria-hidden="true" className="flex shrink-0 items-center justify-center pt-0.5 text-on-bg">
          {shape.icon}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="font-display text-body leading-[normal] text-on-bg">{shape.title}</p>
          {shape.byApp ? (
            <span className="self-start rounded-tag bg-surface-soft px-2 py-0.5 font-body text-caption leading-copy font-medium text-on-bg">{t('byApp')}</span>
          ) : null}
          {shape.lines.map((line, index) => (
            <p key={index} className={clsx('font-body text-caption leading-copy font-medium text-on-bg-muted', 'break-words')}>
              {line}
            </p>
          ))}
          {shape.extra}
        </div>
        <time dateTime={entry.at} className="shrink-0 font-body text-caption leading-[normal] font-medium text-on-bg-muted">
          {time(entry.at, locale)}
        </time>
      </div>
    </li>
  );
}

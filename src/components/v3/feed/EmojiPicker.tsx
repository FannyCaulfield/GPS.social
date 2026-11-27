'use client';

import { Smiley } from '@phosphor-icons/react';
import clsx from 'clsx';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { insertAtSelection } from '@/lib/v3/emoji';
import { EmojiPanelLoading } from './EmojiPanel';

/**
 * Les emojis dans la rédaction d'un post (le +) et d'une réponse (27/11, décidé par Fanny : tous,
 * avec recherche ; NON DESSINÉ). `useEmojiPicker` donne le bouton 🙂 (Phosphor `Smiley`, à côté de
 * l'image) et le panneau, placé par l'écran sous son champ. L'emoji va à la place de la sélection du
 * champ, le curseur juste après, sans lui reprendre le focus. Sans événement Umami (liste fermée).
 */
const EmojiPanel = dynamic(() => import('./EmojiPanel').then((module) => module.EmojiPanel), {
  ssr: false,
  loading: () => <EmojiPanelLoading />,
});

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive';

export function useEmojiPicker({
  textareaRef,
  value,
  onChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const caret = useRef<number | null>(null);

  // Le curseur se remet après l'emoji une fois le texte rendu.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (caret.current === null || !el) return;
    el.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value, textareaRef]);

  const insert = useCallback(
    (emoji: string) => {
      const el = textareaRef.current;
      const next = insertAtSelection(value, emoji, el ? { start: el.selectionStart, end: el.selectionEnd } : null);
      caret.current = next.caret;
      onChange(next.text);
    },
    [onChange, textareaRef, value],
  );

  const close = useCallback(() => setOpen(false), []);
  return { open, setOpen, close, insert, panelId };
}

export function EmojiToggle({
  open,
  onToggle,
  panelId,
  disabled = false,
  compact = false,
}: {
  open: boolean;
  onToggle: () => void;
  panelId: string;
  disabled?: boolean;
  /** La rédaction d'une réponse : le bouton de 32 px, comme celui de l'image. */
  compact?: boolean;
}) {
  const t = useTranslations('v3Feed.emoji');
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      aria-label={open ? t('close') : t('open')}
      title={open ? t('close') : t('open')}
      className={clsx(
        'flex items-center justify-center rounded-full text-interactive disabled:opacity-40',
        compact ? 'size-8 shrink-0' : 'size-11',
        open && 'bg-interactive-faint',
        FOCUS,
      )}
    >
      <Smiley size={compact ? 20 : 24} weight={open ? 'fill' : 'regular'} aria-hidden />
    </button>
  );
}

export function EmojiPanelSlot({ open, panelId, onPick, onClose }: { open: boolean; panelId: string; onPick: (emoji: string) => void; onClose: () => void }) {
  return open ? <EmojiPanel id={panelId} onPick={onPick} onClose={onClose} /> : null;
}

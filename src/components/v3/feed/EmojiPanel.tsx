'use client';

import clsx from 'clsx';
import { EmojiPicker, type EmojiPickerListCategoryHeaderProps, type EmojiPickerListEmojiProps, type EmojiPickerListRowProps } from 'frimousse';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { Spinner } from '@/components/v3/ui/Spinner';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import { EMOJI_DATA_URL, emojiLocale, readRecentEmojis, rememberEmoji } from '@/lib/v3/emoji';

/**
 * Le panneau des emojis (27/11 ; NON DESSINÉ, « À voir avec David ») — chargé à la première
 * ouverture (`EmojiPicker.tsx`, `next/dynamic`), avec `frimousse` et ses données servies par l'app.
 * Dans le flux, sous le champ (pas de bulle flottante : aucune mesure pour la placer) ; une
 * recherche (fr / en), « Récents » (sur l'appareil), les catégories, le ton de peau. Il reste
 * ouvert après un choix (plusieurs emojis d'affilée) ; Échap ou le bouton 🙂 le ferment.
 * La recherche ne prend le focus que sur desktop (sur un téléphone, le clavier recouvrirait tout).
 * Rien dans le panneau n'envoie le formulaire autour : boutons en `type="button"`, Entrée retenue.
 */
/**
 * `preview` : l'aperçu de `/admin/textes` seulement (une recherche tapée, des récents fictifs, une
 * adresse de données qui ne répond pas : le panneau reste « en chargement ») ; l'app ne le passe jamais.
 */
export type EmojiPanelPreview = { search?: string; recent?: string[]; dataUrl?: string };

export function EmojiPanel({ id, onPick, onClose, preview }: { id: string; onPick: (emoji: string) => void; onClose: () => void; preview?: EmojiPanelPreview }) {
  const t = useTranslations('v3Feed.emoji');
  const locale = emojiLocale(useLocale());
  const isDesktop = useIsDesktop();
  const [search, setSearch] = useState(preview?.search ?? '');
  const [recent, setRecent] = useState<string[]>(preview?.recent ?? []);
  const previewRecent = preview?.recent;
  useEffect(() => {
    if (!previewRecent) setRecent(readRecentEmojis());
  }, [previewRecent]);

  const pick = (emoji: string) => {
    setRecent(rememberEmoji(emoji));
    onPick(emoji);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Entrée dans la recherche choisit l'emoji actif (frimousse) : jamais l'envoi du formulaire
    // autour (le post ou la réponse partirait).
    if (event.key === 'Enter') {
      if (event.target instanceof HTMLInputElement) event.preventDefault();
      return;
    }
    if (event.key !== 'Escape') return;
    // Échap ferme le panneau, pas la sheet autour.
    event.stopPropagation();
    event.preventDefault();
    onClose();
  };

  return (
    <div id={id} role="group" aria-label={t('panel')} onKeyDown={onKeyDown} className="shrink-0 overflow-hidden rounded-card border border-rule bg-surface-raised">
      <EmojiPicker.Root
        locale={locale}
        emojibaseUrl={preview?.dataUrl ?? EMOJI_DATA_URL}
        columns={8}
        onEmojiSelect={({ emoji }) => pick(emoji)}
        className="isolate flex h-72 w-full flex-col"
      >
        <div className="flex items-center gap-2 border-b border-rule p-2">
          <EmojiPicker.Search
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('search')}
            aria-label={t('search')}
            autoFocus={isDesktop}
            className="h-10 min-w-0 flex-1 rounded-field border-control border-default bg-field px-4 font-body text-caption leading-flat text-title placeholder:text-subtle focus:border-interactive focus:outline-none"
          />
          <EmojiPicker.SkinToneSelector
            type="button"
            aria-label={t('skinTone')}
            title={t('skinTone')}
            className="flex size-10 shrink-0 items-center justify-center rounded-full text-card-title hover:bg-surface-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
          />
        </div>
        {recent.length > 0 && !search.trim() ? (
          <div className="border-b border-rule px-2 pt-1.5 pb-1">
            <p className="px-1 pb-1 font-body text-micro leading-flat font-semibold text-subtle">{t('recent')}</p>
            <div className="flex flex-wrap">
              {recent.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => pick(emoji)}
                  className="flex size-9 items-center justify-center rounded-tile text-card-title hover:bg-surface-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <EmojiPicker.Viewport className="relative flex-1 outline-hidden">
          <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center gap-2 font-body text-caption text-subtle">
            <Spinner />
            <span>{t('loading')}</span>
          </EmojiPicker.Loading>
          <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center px-4 text-center font-body text-caption text-subtle">
            {t('empty')}
          </EmojiPicker.Empty>
          <EmojiPicker.List className="pb-1.5 select-none" components={{ CategoryHeader, Row, Emoji }} />
        </EmojiPicker.Viewport>
      </EmojiPicker.Root>
    </div>
  );
}

function CategoryHeader({ category, className, ...props }: EmojiPickerListCategoryHeaderProps) {
  return (
    <div {...props} className={clsx(className, 'bg-surface-raised px-3 pt-2.5 pb-1 font-body text-micro leading-flat font-semibold text-subtle')}>
      {category.label}
    </div>
  );
}

function Row({ children, className, ...props }: EmojiPickerListRowProps) {
  return (
    <div {...props} className={clsx(className, 'scroll-my-1.5 px-1.5')}>
      {children}
    </div>
  );
}

function Emoji({ emoji, className, ...props }: EmojiPickerListEmojiProps) {
  return (
    <button
      {...props}
      // Dans le formulaire du post ou de la réponse : un bouton sans type l'enverrait (27/11, vu
      // en vitrine : choisir un emoji publiait).
      type="button"
      aria-label={emoji.label}
      title={emoji.label}
      className={clsx(className, 'flex size-9 items-center justify-center rounded-tile text-card-title', emoji.isActive && 'bg-surface-soft')}
    >
      {emoji.emoji}
    </button>
  );
}

export function EmojiPanelLoading() {
  return (
    <div className="flex h-72 shrink-0 items-center justify-center rounded-card border border-rule bg-surface-raised">
      <Spinner />
    </div>
  );
}

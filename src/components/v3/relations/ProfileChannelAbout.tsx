'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { textSegments } from '@/lib/v3/feedScreen';
import { trackUmami, type ProfileSource } from '@/lib/v3/umami';
import { descriptionPreview } from '@/lib/v3/youtubeChannel';

/**
 * La description de la chaîne YouTube d'une personne morale, sur sa carte de profil (04/11 ;
 * `network.public_account_youtube.description`, 113). NON DESSINÉ :
 * un bloc sous « Communs », au-dessus des comptes, avec le séparateur des autres blocs ; un titre
 * discret, le texte brut, ses liens http(s) cliquables comme le texte d'un post de Feeds (nouvel
 * onglet, sans événement Umami). Aperçu de trois lignes / 200 caractères, « Lire la suite » /
 * « Réduire » (règle pure `descriptionPreview`, pas de mesure de l'écran). Rien sans description.
 * « Lire la suite » compte `profile_channel_about_more` `{source}` (04/11) ; « Réduire », rien.
 */
export function ProfileChannelAbout({ description, source }: { description: string; source?: ProfileSource }) {
  const t = useTranslations('v3Relations.profile');
  const tPost = useTranslations('v3Feed.post');
  const [expanded, setExpanded] = useState(false);
  const textId = useId();
  const { preview, truncated } = descriptionPreview(description);
  const shown = expanded || !truncated ? description : preview;

  return (
    <section className="flex flex-col gap-2 border-t border-nav pt-4" aria-label={t('channelAbout')}>
      <h3 className="font-body text-caption leading-copy font-medium text-subtle">{t('channelAbout')}</h3>
      <p id={textId} className="font-body text-caption leading-copy break-words whitespace-pre-line text-strong">
        {textSegments(shown).map((segment, index) =>
          segment.type === 'text' ? (
            segment.value
          ) : (
            <a
              key={index}
              href={segment.href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              aria-label={tPost('linkNewTab', { label: segment.label })}
              className="text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
            >
              {segment.label}
            </a>
          ),
        )}
      </p>
      {truncated ? (
        <button
          type="button"
          onClick={() => {
            if (!expanded && source) trackUmami('profile_channel_about_more', { source });
            setExpanded(!expanded);
          }}
          aria-expanded={expanded}
          aria-controls={textId}
          className="self-start font-body text-caption leading-copy font-medium text-interactive underline hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive"
        >
          {expanded ? t('channelAboutLess') : t('channelAboutMore')}
        </button>
      ) : null}
    </section>
  );
}

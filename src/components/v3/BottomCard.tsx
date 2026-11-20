'use client';

import clsx from 'clsx';
import { EnvelopeSimple } from '@phosphor-icons/react';
import { ArrowRight } from 'lucide-react';
import Image from 'next/image';
import { useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import blueskyLogo from '@/../public/v3/platforms/bluesky.svg';
import euroskyLogo from '@/../public/v3/platforms/eurosky.svg';
import fediverseLogo from '@/../public/v3/platforms/fediverse.svg';
import mastodonLogo from '@/../public/v3/platforms/mastodon.svg';
import { BottomCardHeader } from './BottomCardHeader';
import { Field } from './ui/Field';
import { PrimaryButton } from './ui/PrimaryButton';

/**
 * BottomCard — carte de connexion à une plateforme, contenu d'une BottomSheet.
 * Figma kJkLML7HU3it5iJ2aT2yQP — dark : 1:6724 et 1:6726 (Mastodon), 1:6749
 * (Fediverse), 1:6751 (Bluesky), 1:6757 (Eurosky), 1:6886 (LinkedIn) ; light :
 * 1:10330, 1:10543, 1:10348, 1:10365, 1:10527.
 *
 * Un seul squelette : retour, tuile du logo, titre, UN champ, bouton, mention.
 * `platform` ne pilote que la tuile et les attributs de saisie du champ ; tous
 * les textes arrivent par props, aucun appel réseau n'est fait ici.
 *
 * Écarts assumés avec la maquette :
 * - Les deux cartes Mastodon ne sont pas deux variantes mais deux ÉTATS : champ au
 *   repos (1:6724) et saisie en cours avec liste de suggestions (1:6726). La liste
 *   s'active en passant `suggestions`. Elle propose des INSTANCES : la maquette y
 *   dessinait un compte (avatar, « abonnés »), ce que le produit ne gère pas.
 * - LinkedIn n'a PAS de champ : la maquette demandait un e-mail, or l'OAuth se fait
 *   entièrement chez LinkedIn. La carte se réduit au bouton ; le parent ouvre le lien
 *   dans `onSubmit`.
 * - Eurosky suit la carte Bluesky avec son propre logo (la maquette réutilisait le
 *   papillon Bluesky). Pas de tuile dessinée : logo de l'écran network-select, réduit.
 * - `email` (Réglages › Newsletters, 22/09) : même carte pour l'email d'abonnement à une
 *   newsletter — non dessinée ; tuile à l'enveloppe, champ de type email.
 * - Light et dark divergent dans Figma (CTA 18/20px, polices du champ, fond du champ) :
 *   les primitives Field et PrimaryButton font foi.
 *
 * Accessibilité : vrai <form> (Entrée soumet), titre en <h2>, liste de suggestions
 * au patron combobox ARIA 1.2 (flèches, Entrée, Échap ; le focus ne quitte pas le champ).
 */

export type BottomCardPlatform = 'mastodon' | 'fediverse' | 'bluesky' | 'eurosky' | 'linkedin' | 'email';

export type BottomCardSuggestion = {
  /** Valeur recopiée dans le champ, et texte principal de la ligne (« mastodon.design »). */
  value: string;
  /** Ligne secondaire, déjà formatée par le parent (« 48 k utilisateurs »). */
  detail?: string;
};

type BottomCardBaseProps = {
  /** Titre visible (« Connexion à Mastodon »). */
  title: string;
  submitLabel: string;
  onSubmit: () => void;
  /** Désactive le bouton (saisie vide, instance non validée…). La règle appartient au parent. */
  submitDisabled?: boolean;
  loading?: boolean;
  /** Texte lu pendant le chargement. À toujours fournir avec `loading`. */
  loadingLabel?: string;
  /** Mention sous le bouton (« En continuant, vous acceptez… »). */
  legal?: ReactNode;
  /** Nom accessible de la flèche de retour. */
  backLabel: string;
  onBack: () => void;
  className?: string;
};

type BottomCardFieldProps = {
  fieldLabel: string;
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string;
  /** Présent → le champ devient un combobox. Filtrage et chargement sont faits par le parent. */
  suggestions?: BottomCardSuggestion[];
  /** En-tête et nom accessible de la liste (« 1 instance trouvée »). Requis avec `suggestions`. */
  suggestionsLabel?: string;
  /** Appelé après que la valeur a été recopiée dans le champ par `onValueChange`. */
  onSuggestionSelect?: (suggestion: BottomCardSuggestion) => void;
};

export type BottomCardProps = BottomCardBaseProps &
  (
    | { platform: 'linkedin'; /** Phrase d'explication à la place du champ (redirection vers LinkedIn). */ description?: ReactNode }
    | ({ platform: Exclude<BottomCardPlatform, 'linkedin'> } & BottomCardFieldProps)
  );

/* ── Tuile du logo ────────────────────────────────────────────────────────── */

// Classes écrites en toutes lettres : Tailwind ne génère que ce qu'il lit.
// Dimensions = celles de l'export Figma (les SVG sont en preserveAspectRatio="none").
// Logos IMPORTÉS, comme partout dans l'app, et non désignés par une URL « /v3/… » : le
// middleware next-intl intercepte tout chemin hors _next et le redirige vers /<locale>/… (404),
// et le build `standalone` n'embarque pas public/. Un import passe par _next/static/media.
const PLATFORM_TILES = {
  mastodon: { tint: 'bg-platform-mastodon/8', logo: { src: mastodonLogo, width: 14, height: 15 } },
  fediverse: { tint: 'bg-interactive/8', logo: { src: fediverseLogo, width: 32, height: 32 } },
  bluesky: { tint: 'bg-platform-bluesky/8', logo: { src: blueskyLogo, width: 18, height: 16 } },
  eurosky: { tint: 'bg-interactive/8', logo: { src: euroskyLogo, width: 17, height: 18 } },
  linkedin: { tint: 'bg-platform-linkedin/12', logo: null },
  email: { tint: 'bg-interactive/8', logo: null },
} as const;

function PlatformTile({ platform }: { platform: BottomCardPlatform }) {
  const { tint, logo } = PLATFORM_TILES[platform];
  return (
    <div aria-hidden="true" className={clsx('flex size-12.5 shrink-0 items-center justify-center rounded-pill', tint)}>
      {logo ? (
        <Image src={logo.src} alt="" width={logo.width} height={logo.height} />
      ) : platform === 'email' ? (
        <EnvelopeSimple aria-hidden="true" focusable="false" size={24} className="text-interactive" />
      ) : (
        // LinkedIn : la maquette compose le logo en texte, pas en image.
        <span className="font-body text-heading font-bold leading-flat text-platform-linkedin">in</span>
      )}
    </div>
  );
}

/* ── Champ ────────────────────────────────────────────────────────────────── */

const FIELD_INPUT_PROPS = {
  mastodon: { name: 'instance', inputMode: 'url', autoComplete: 'off' },
  fediverse: { name: 'instance', inputMode: 'url', autoComplete: 'off' },
  bluesky: { name: 'handle', inputMode: 'text', autoComplete: 'username' },
  eurosky: { name: 'handle', inputMode: 'text', autoComplete: 'username' },
  email: { name: 'email', type: 'email', inputMode: 'email', autoComplete: 'email' },
} as const;

function PlatformField({
  platform,
  fieldLabel,
  value,
  onValueChange,
  placeholder,
  hint,
  error,
  suggestions,
  suggestionsLabel,
  onSuggestionSelect,
}: { platform: Exclude<BottomCardPlatform, 'linkedin'> } & BottomCardFieldProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [listOpen, setListOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listTop, setListTop] = useState<number>();

  const options = suggestions ?? [];
  const expanded = listOpen && options.length > 0;
  // Dérivé : la liste peut raccourcir entre deux rendus sans laisser un index orphelin.
  const active = activeIndex < options.length ? activeIndex : -1;
  const optionId = (index: number) => `${listId}-option-${index}`;

  // La liste flotte sous l'INPUT, par-dessus l'aide (maquette 1:6726). Field n'expose pas
  // cet emplacement : il est mesuré à chaque ouverture plutôt que déduit de la mise en
  // page interne de Field (libellé masqué ou sur deux lignes…).
  const openList = () => {
    const input = inputRef.current;
    if (input) setListTop(input.offsetTop + input.offsetHeight + 4);
    setListOpen(true);
  };

  const closeList = () => {
    setListOpen(false);
    setActiveIndex(-1);
  };

  const select = (suggestion: BottomCardSuggestion) => {
    onValueChange(suggestion.value);
    onSuggestionSelect?.(suggestion);
    closeList();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (options.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const last = options.length - 1;
      if (event.key === 'ArrowDown') {
        setActiveIndex(expanded && active < last ? active + 1 : 0);
      } else {
        setActiveIndex(expanded && active > 0 ? active - 1 : last);
      }
      openList();
    } else if (event.key === 'Enter' && expanded && active >= 0) {
      // Entrée valide la suggestion, pas le formulaire.
      event.preventDefault();
      select(options[active]);
    } else if (event.key === 'Escape' && expanded) {
      // BottomSheet laisse passer cet Échap sans se fermer (aria-expanded="true").
      closeList();
    }
  };

  const comboboxProps = suggestions
    ? ({
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': expanded,
        'aria-controls': listId,
        'aria-activedescendant': expanded && active >= 0 ? optionId(active) : undefined,
        onKeyDown: handleKeyDown,
        onFocus: openList,
        onBlur: closeList,
      } as const)
    : {};

  return (
    // `relative` : repère de positionnement de la liste (et offsetParent de la mesure).
    <div className="relative">
      <Field
        ref={inputRef}
        label={fieldLabel}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
          setActiveIndex(-1);
          if (suggestions) openList();
        }}
        placeholder={placeholder}
        hint={hint}
        error={error}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        {...FIELD_INPUT_PROPS[platform]}
        {...comboboxProps}
      />

      {suggestions ? (
        <div
          hidden={!expanded}
          style={{ top: listTop }}
          className="absolute inset-x-0 z-10 overflow-hidden rounded-field bg-surface-raised shadow-dropdown"
        >
          {suggestionsLabel ? (
            <p aria-hidden="true" className="px-4 pt-2.5 font-body text-micro font-medium uppercase leading-flat text-subtle">
              {suggestionsLabel}
            </p>
          ) : null}
          <ul id={listId} role="listbox" aria-label={suggestionsLabel} className="flex flex-col py-1.5">
            {options.map((suggestion, index) => (
              <li
                key={suggestion.value}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                // mousedown annulé : le champ garde le focus, donc onBlur ne ferme pas la liste avant le clic.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(suggestion)}
                onMouseEnter={() => setActiveIndex(index)}
                className={clsx(
                  'flex min-h-11 cursor-pointer flex-col justify-center gap-1 px-4 py-1.5',
                  index === active && 'bg-surface-sunken',
                )}
              >
                <span className="font-body text-label font-bold leading-flat text-strong">{suggestion.value}</span>
                {suggestion.detail ? (
                  <span className="font-body text-micro leading-flat text-subtle">{suggestion.detail}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/* ── Carte ────────────────────────────────────────────────────────────────── */

export function BottomCard(props: BottomCardProps) {
  const {
    platform,
    title,
    submitLabel,
    onSubmit,
    submitDisabled = false,
    loading = false,
    loadingLabel,
    legal,
    backLabel,
    onBack,
    className,
  } = props;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!submitDisabled && !loading) onSubmit();
  };

  return (
    <form noValidate onSubmit={handleSubmit} className={clsx('flex flex-col gap-6', className)}>
      <BottomCardHeader backLabel={backLabel} onBack={onBack}>
        <PlatformTile platform={platform} />
        <h2 className="text-center font-body text-stat font-bold leading-flat text-strong">{title}</h2>
      </BottomCardHeader>

      {props.platform === 'linkedin' ? (
        props.description ? (
          <p className="text-center font-body text-field leading-copy text-default">{props.description}</p>
        ) : null
      ) : (
        <PlatformField
          platform={props.platform}
          fieldLabel={props.fieldLabel}
          value={props.value}
          onValueChange={props.onValueChange}
          placeholder={props.placeholder}
          hint={props.hint}
          error={props.error}
          suggestions={props.suggestions}
          suggestionsLabel={props.suggestionsLabel}
          onSuggestionSelect={props.onSuggestionSelect}
        />
      )}

      <div className="flex flex-col gap-4">
        <PrimaryButton type="submit" fullWidth disabled={submitDisabled} loading={loading} loadingLabel={loadingLabel}>
          {submitLabel}
          <ArrowRight aria-hidden="true" focusable="false" className="size-5" />
        </PrimaryButton>
        {legal ? <p className="text-center font-body text-caption leading-flat text-subtle">{legal}</p> : null}
      </div>
    </form>
  );
}

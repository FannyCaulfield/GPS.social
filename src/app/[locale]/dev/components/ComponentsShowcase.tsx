'use client';

import clsx from 'clsx';
import { DownloadSimple, Pulse, Shield, Translate, Trash } from '@phosphor-icons/react';
import { ArrowRight, BookOpen } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useState, type ComponentType, type ReactNode } from 'react';
import { BottomCard, type BottomCardPlatform, type BottomCardSuggestion } from '@/components/v3/BottomCard';
import { BottomCardError } from '@/components/v3/BottomCardError';
import { ServerListCard } from '@/components/v3/ServerListCard';
import { TransferChoicesCard, TransferOfferCard } from '@/components/v3/AccountTransferFlow';
import { BottomSheet, BottomSheetPanel } from '@/components/v3/BottomSheet';
import { NavTab } from '@/components/v3/NavTab';
import { DesktopRail } from '@/components/v3/DesktopRail';
import { AboutHosting } from '@/components/v3/about/AboutHosting';
import { AboutRailCard } from '@/components/v3/about/AboutRailCard';
import { SettingsAboutRows } from '@/components/v3/settings/SettingsAboutRows';
import { FeedPostSkeleton } from '@/components/v3/feed/FeedPostCard';
import { FeedConsentAskContent, FeedConsentOffContent, type FeedConsentAskState } from '@/components/v3/feed/FeedConsentContent';
import { DataExportRequestSheet } from '@/components/v3/settings/DataExportRequestSheet';
import { IdentityChoices } from '@/components/v3/settings/IdentityChoices';
import { ProfilePreview } from '@/components/v3/settings/ProfilePreview';
import { IdentityNoticeContent } from '@/components/v3/IdentityNotice';
import { AppSyncBannerContent, AppSyncErrorSheetContent, type AppSyncBannerView, type AppSyncFinished } from '@/components/v3/AppSyncBanner';
import { AppConnectionErrorScreen } from '@/app/[locale]/(app)/app/error/AppConnectionErrorScreen';
import { ArchiveImportBanner } from '@/components/v3/relations/RelationsBanners';
import type { IdentitySettings } from '@/lib/v3/memberIdentity';
import { SettingsCard } from '@/components/v3/settings/SettingsCard';
import { SettingsDesktopNavList } from '@/components/v3/settings/SettingsDesktopFrame';
import { SettingsErrorMessage } from '@/components/v3/settings/SettingsErrorModal';
import { SettingsWhyBand } from '@/components/v3/settings/SettingsInfoLink';
import { SettingsNetworkIcon } from '@/components/v3/settings/SettingsNetworkIcon';
import { SettingsRow } from '@/components/v3/settings/SettingsRow';
import { SettingsSection } from '@/components/v3/settings/SettingsSection';
import { SettingsSubHeader } from '@/components/v3/settings/SettingsSubHeader';
import { ChangelogScreen } from '@/app/[locale]/(app)/app/settings/changelog/ChangelogScreen';
import { ThemeToggle } from '@/components/v3/settings/ThemeToggle';
import { Switch } from '@/components/v3/ui/Switch';
import { NetworkCard } from '@/components/v3/NetworkCard';
import { PositionFoundSheet, PositionLoadingScene } from '@/components/v3/PositionLoadingOverlay';
import { AccountAvatar } from '@/components/v3/AccountAvatar';
import { OnboardingHeader } from '@/components/v3/OnboardingHeader';
import { OnboardingStepContext } from '@/components/v3/OnboardingStepContext';
import { SourceResultRow, type SourceResultRowProps } from '@/components/v3/SourceResultRow';
import { SupportSheet } from '@/components/v3/SupportSheet';
import { ErrorModal } from '@/components/v3/ui/ErrorModal';
import { Field, type FieldProps } from '@/components/v3/ui/Field';
import { PrimaryButton, type PrimaryButtonProps } from '@/components/v3/ui/PrimaryButton';
import { ProgressBar } from '@/components/v3/ui/ProgressBar';
import { SecondaryButton, type SecondaryButtonProps } from '@/components/v3/ui/SecondaryButton';
import { Spinner } from '@/components/v3/ui/Spinner';
import { TextLink } from '@/components/v3/ui/TextLink';
import { Toast } from '@/components/v3/ui/Toast';
import { Link } from '@/i18n/navigation';
import { MASTODON_TOP_SERVERS } from '@/lib/onboarding/connectInput';
import { ONBOARDING_NETWORKS } from '@/lib/onboarding/networks';
import { APP_TABS, DESKTOP_TABS } from '@/lib/v3/appTabs';
import type { ApiResult } from '@/lib/v3/apiRequest';
import { FeedParts } from './FeedShowcase';
import { NetworkFilterParts } from './NetworkFilterShowcase';
import { RelationsParts } from './RelationsShowcase';
import { CommonRelationsParts } from './CommonRelationsShowcase';
import { MapParts } from './MapShowcase';
import { DiscoverParts } from './DiscoverShowcase';
import { FeedFollowToggleDemo, FeedLinkScene } from './FeedLinkShowcase';
import { SearchParts } from './SearchShowcase';
import { DonateParts } from './DonateShowcase';
import { InviteParts } from './InviteShowcase';
import { TutorialParts } from './TutorialShowcase';
import { BadgeParts } from './BadgeShowcase';
import { SurveyParts } from './SurveyShowcase';
import { MigrationParts } from './MigrationShowcase';
import { HistoryParts } from './HistoryShowcase';
import { BookmarksParts } from './BookmarksShowcase';
import { EasterEggParts } from './EasterEggShowcase';

/*
 * Vitrine des primitives v3 — src/components/v3/ui.
 *
 * La même galerie est rendue deux fois, dans <section data-theme="light"> et
 * <section data-theme="dark"> : les primitives ne contiennent aucune logique de
 * thème, ce sont les variables de tokens.css qui changent sous l'attribut.
 * En dark, seul le fond de page devient sombre (la sheet reste claire) : chaque
 * primitive est donc posée sur les DEUX fonds, à l'intérieur de chaque thème.
 * Les écarts de contraste connus (libellé du bouton secondaire, lien, libellé de
 * champ sur le fond de page dark, piste de progression sur la sheet dark) sont
 * montrés tels quels : ce sont des décisions de tokens à prendre, pas des bugs
 * de la page.
 *
 * Page v3 : mêmes règles que les primitives (uniquement les classes de tokens,
 * clsx, noms de classes écrits en entier).
 */

type Theme = 'light' | 'dark';

const THEMES = ['light', 'dark'] as const;

const THEME_TITLES = {
  light: 'Light',
  dark: 'Dark',
} as const;

const THEME_NOTES = {
  light: 'Valeurs de :root.',
  dark: 'Seuls changent le fond de page, le texte posé dessus, le verre et la piste de progression. La sheet (bg-surface) devient blanche.',
} as const;

const WITNESS_EXPECTATIONS = {
  light: 'Témoin bg-page : il doit être clair.',
  dark: 'Témoin bg-page : il doit être sombre.',
} as const;

const DEMO_ALIGN_CLASSES = {
  start: 'items-start',
  stretch: 'items-stretch',
} as const;

// Une section à la fois : la page entière ne tenait plus qu'en défilant jusqu'au bout.
const GROUPS = [
  { id: 'primitives', label: 'Primitives' },
  { id: 'onboarding', label: 'Onboarding' },
  { id: 'shell', label: 'Shell et Réglages' },
  { id: 'relations', label: 'Relations' },
  { id: 'feeds', label: 'Feeds' },
  { id: 'recherche', label: 'Recherche' },
  { id: 'carte', label: 'Carte' },
  { id: 'discover', label: 'Explorer incognito' },
  { id: 'don', label: 'Don' },
  { id: 'badge', label: 'Badge certifié' },
  { id: 'avis', label: 'Avis beta' },
  { id: 'invitation', label: 'Invitation' },
  { id: 'tutoriel', label: 'Tutoriel' },
  { id: 'migration', label: 'Bandeau migration' },
  { id: 'easter_egg', label: 'Easter egg' },
] as const;

type GroupId = (typeof GROUPS)[number]['id'];

type ButtonComponent = ComponentType<PrimaryButtonProps>;

/* ── Mise en page ─────────────────────────────────────────────────────────── */

function PrimitiveSection({ title, source, caption, children }: { title: string; source: string; caption: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h3 className="font-display text-heading leading-flat text-on-bg">{title}</h3>
        <code className="font-display text-micro leading-flat text-on-bg">{source}</code>
        <p className="font-body text-caption leading-copy text-on-bg">{caption}</p>
      </div>
      {children}
    </section>
  );
}

// Rend les mêmes enfants sur les deux fonds. Chaque exemplaire est une instance
// React distincte : les démos à état (loading, champ contrôlé, barre animée)
// ont donc chacune le leur, et useId() évite les id en double.
// Le contexte dit à chaque exemplaire sur quel fond il est rendu : une primitive
// dont le rendu dépend du fond (SecondaryButton) peut ainsi recevoir la bonne prop.
const BackdropContext = createContext<'page' | 'surface'>('surface');

function Backdrops({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-6 rounded-sheet border-control border-dashed border-strong p-6 text-on-bg">
        <p className="font-display text-label leading-flat uppercase">Sur bg-page</p>
        <BackdropContext.Provider value="page">{children}</BackdropContext.Provider>
      </div>
      <div className="flex min-w-0 flex-col gap-6 rounded-sheet bg-surface p-6 text-title shadow-sheet">
        <p className="font-display text-label leading-flat uppercase">Sur bg-surface</p>
        <BackdropContext.Provider value="surface">{children}</BackdropContext.Provider>
      </div>
    </div>
  );
}

// SecondaryButton tel qu'un écran l'appellerait : avec le backdrop du fond qui le porte.
function SecondaryButtonOnBackdrop(props: SecondaryButtonProps) {
  const backdrop = useContext(BackdropContext);
  return <SecondaryButton backdrop={backdrop} {...props} />;
}

// Idem pour Field : son libellé et son aide sont posés sur le fond, pas dans le champ.
function FieldOnBackdrop(props: FieldProps) {
  const backdrop = useContext(BackdropContext);
  return <Field backdrop={backdrop} {...props} />;
}

// Libellé d'état + exemple + note. La couleur du texte est héritée du fond
// (text-on-bg sur la page, text-title sur la sheet).
function Demo({ label, note, align = 'start', children }: { label: string; note?: string; align?: keyof typeof DEMO_ALIGN_CLASSES; children: ReactNode }) {
  return (
    <div className={clsx('flex min-w-0 flex-col gap-2', DEMO_ALIGN_CLASSES[align])}>
      <code className="font-display text-micro leading-flat uppercase">{label}</code>
      {children}
      {note ? <p className="font-body text-caption leading-copy">{note}</p> : null}
    </div>
  );
}

/* ── Boutons ──────────────────────────────────────────────────────────────── */

// Passe à true au clic, revient à false après `duration`. Le minuteur est
// nettoyé au démontage et à chaque changement d'état.
function useTemporaryLoading(duration: number) {
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const timeout = setTimeout(() => setLoading(false), duration);
    return () => clearTimeout(timeout);
  }, [loading, duration]);

  return [loading, () => setLoading(true)] as const;
}

function ButtonStates({ Button }: { Button: ButtonComponent }) {
  const [loading, startLoading] = useTemporaryLoading(2000);

  return (
    <>
      <Demo label="default">
        <Button>Continuer</Button>
      </Demo>
      <Demo label="default + icône">
        <Button>
          Continuer
          <ArrowRight aria-hidden="true" focusable="false" className="size-5" />
        </Button>
      </Demo>
      <Demo label="disabled">
        <Button disabled>Continuer</Button>
      </Demo>
      <Demo label="loading">
        <Button loading loadingLabel="Chargement en cours">
          Continuer
        </Button>
      </Demo>
      <Demo
        label="loading au clic (2 s)"
        note="La largeur ne bouge pas : le libellé garde sa place sous le spinner. Le bouton reste focalisable, les clics et la touche Entrée sont absorbés."
      >
        <Button loading={loading} loadingLabel="Envoi en cours" onClick={startLoading}>
          Envoyer
        </Button>
      </Demo>
      <Demo label="fullWidth" align="stretch">
        <Button fullWidth>Continuer</Button>
      </Demo>
      <Demo label="fullWidth + loading" align="stretch">
        <Button fullWidth loading loadingLabel="Chargement en cours">
          Continuer
        </Button>
      </Demo>
    </>
  );
}

/* ── TextLink ─────────────────────────────────────────────────────────────── */

function TextLinkStates() {
  const [activations, setActivations] = useState(0);

  return (
    <>
      <Demo label="href → <a>">
        <TextLink href="https://gps.social">gps.social</TextLink>
      </Demo>
      <Demo label="href + icon">
        <TextLink href="https://gps.social" icon={<BookOpen className="size-4" />}>
          Lire le tutoriel
        </TextLink>
      </Demo>
      <Demo label="target=_blank" note="rel est complété avec noopener noreferrer.">
        <TextLink href="https://gps.social" target="_blank">
          Ouvrir dans un nouvel onglet
        </TextLink>
      </Demo>
      <Demo label="as={Link} de @/i18n/navigation" note="Navigation client ; next-intl ajoute le préfixe de langue.">
        <TextLink as={Link} href="/dev/tokens">
          Voir les design tokens
        </TextLink>
      </Demo>
      <Demo label="sans href → <button>" note={`Activé ${activations} fois.`}>
        <TextLink onClick={() => setActivations((count) => count + 1)}>Passer cette étape</TextLink>
      </Demo>
      <Demo label="disabled · href">
        <TextLink href="https://gps.social" disabled>
          Lire le tutoriel
        </TextLink>
      </Demo>
      <Demo label="disabled · as={Link}" note="Rendu en <a> sans href : Link n'est jamais appelé.">
        <TextLink as={Link} href="/dev/tokens" disabled>
          Voir les design tokens
        </TextLink>
      </Demo>
      <Demo label="disabled · <button>">
        <TextLink disabled>Passer cette étape</TextLink>
      </Demo>
    </>
  );
}

/* ── Field ────────────────────────────────────────────────────────────────── */

function ControlledField() {
  const [value, setValue] = useState('');
  const isIncomplete = value.length > 0 && !value.includes('@');

  return (
    <FieldOnBackdrop
      label="E-mail"
      type="email"
      autoComplete="off"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      hint={`${value.length} caractère(s) saisis.`}
      error={isIncomplete ? 'Il manque le @.' : undefined}
    />
  );
}

function FieldStates() {
  return (
    <>
      <Demo label="vide" align="stretch">
        <FieldOnBackdrop label="Identifiant Bluesky" autoComplete="off" />
      </Demo>
      <Demo label="vide + placeholder" align="stretch">
        <FieldOnBackdrop label="Identifiant Mastodon" placeholder="@nom@instance.social" autoComplete="off" />
      </Demo>
      <Demo label="rempli (defaultValue)" align="stretch">
        <FieldOnBackdrop label="Identifiant Bluesky" defaultValue="camille.bsky.social" autoComplete="off" />
      </Demo>
      <Demo label="error" align="stretch">
        <FieldOnBackdrop label="E-mail" type="email" defaultValue="camille@" error="Adresse e-mail invalide." autoComplete="off" />
      </Demo>
      <Demo label="hint" align="stretch">
        <FieldOnBackdrop label="Instance Mastodon" hint="Par exemple mastodon.social, sans le protocole." autoComplete="off" />
      </Demo>
      <Demo label="hint + error" align="stretch" note="L'aide reste affichée à côté de l'erreur.">
        <FieldOnBackdrop
          label="Instance Mastodon"
          defaultValue="mastodon.sociale"
          hint="Par exemple mastodon.social, sans le protocole."
          error="Instance introuvable."
          autoComplete="off"
        />
      </Demo>
      <Demo label="disabled" align="stretch">
        <FieldOnBackdrop label="Identifiant X" defaultValue="@camille" disabled />
      </Demo>
      <Demo label="hideLabel" align="stretch" note="Le libellé existe toujours, réservé aux lecteurs d'écran.">
        <FieldOnBackdrop label="Rechercher un compte" hideLabel type="search" placeholder="Rechercher un compte" autoComplete="off" />
      </Demo>
      <Demo label="contrôlé (value + onChange)" align="stretch" note="Saisir sans @ pour voir l'erreur apparaître.">
        <ControlledField />
      </Demo>
    </>
  );
}

/* ── Toast ────────────────────────────────────────────────────────────────── */

function DismissibleToast({ variant, title, children }: { variant: 'success' | 'error'; title: string; children: ReactNode }) {
  const [isShown, setIsShown] = useState(true);

  if (!isShown) {
    return <TextLink onClick={() => setIsShown(true)}>Réafficher le toast</TextLink>;
  }

  return (
    <Toast variant={variant} title={title} onDismiss={() => setIsShown(false)} dismissLabel="Fermer la notification">
      {children}
    </Toast>
  );
}

function ToastStates() {
  return (
    <>
      <Demo label="success" align="stretch">
        <Toast variant="success" title="Succès">
          Votre compte Bluesky est connecté.
        </Toast>
      </Demo>
      <Demo label="success + onDismiss" align="stretch" note="Fermer puis réafficher rejoue l'entrée en fondu.">
        <DismissibleToast variant="success" title="Succès">
          Votre compte Bluesky est connecté.
        </DismissibleToast>
      </Demo>
      <Demo label="error" align="stretch">
        <Toast variant="error" title="Erreur">
          Compte déjà existant, veuillez vous connecter avec ce compte.
        </Toast>
      </Demo>
      <Demo label="error + onDismiss" align="stretch">
        <DismissibleToast variant="error" title="Erreur">
          Compte déjà existant, veuillez vous connecter avec ce compte.
        </DismissibleToast>
      </Demo>
    </>
  );
}

/* ── ErrorModal ───────────────────────────────────────────────────────────── */

// Pastille bg-page DANS la modale : elle n'est sombre que si le data-theme de
// la section a bien traversé le portail Radix. C'est le contrôle visuel du
// relais de thème.
function ThemeWitness({ theme }: { theme: Theme }) {
  return (
    <p className="mt-3 flex items-center justify-center gap-2">
      <span aria-hidden="true" className="inline-block size-4 shrink-0 rounded-pill border-control border-strong bg-page" />
      <span>{WITNESS_EXPECTATIONS[theme]}</span>
    </p>
  );
}

// Chaque section de thème monte SES modales : ErrorModal lit le data-theme le
// plus proche de l'endroit où il est rendu. Une modale unique remontée à la
// racine de la page s'ouvrirait toujours dans le thème de la racine.
function ModalStates({ theme }: { theme: Theme }) {
  const [open, setOpen] = useState(false);
  const [blockingOpen, setBlockingOpen] = useState(false);

  return (
    <div className="flex flex-col gap-6 rounded-sheet border-control border-dashed border-strong p-6 text-on-bg">
      <Demo
        label="dismissible (défaut) + closeLabel + actions"
        note="Se ferme par Échap, clic sur le voile, la croix ou une action. Le focus initial va sur la première action ; il revient sur ce bouton à la fermeture."
      >
        <PrimaryButton onClick={() => setOpen(true)}>Ouvrir la modale {THEME_TITLES[theme]}</PrimaryButton>
      </Demo>
      <ErrorModal
        open={open}
        onOpenChange={setOpen}
        title="Compte déjà existant"
        closeLabel="Fermer la fenêtre"
        actions={
          <>
            <PrimaryButton fullWidth onClick={() => setOpen(false)}>
              Se connecter
            </PrimaryButton>
            <SecondaryButton fullWidth onClick={() => setOpen(false)}>
              Utiliser un autre compte
            </SecondaryButton>
            <TextLink onClick={() => setOpen(false)}>Fermer</TextLink>
          </>
        }
      >
        <p>Ce compte est déjà relié à un profil. Connectez-vous avec ce compte pour continuer.</p>
        <ThemeWitness theme={theme} />
      </ErrorModal>

      <Demo
        label="dismissible={false}"
        note="Échap et le clic sur le voile sont bloqués, aucune croix : seule l'action ferme la modale."
      >
        <PrimaryButton onClick={() => setBlockingOpen(true)}>Ouvrir la modale bloquante</PrimaryButton>
      </Demo>
      <ErrorModal
        open={blockingOpen}
        onOpenChange={setBlockingOpen}
        dismissible={false}
        title="Session expirée"
        actions={
          <PrimaryButton fullWidth onClick={() => setBlockingOpen(false)}>
            Se reconnecter
          </PrimaryButton>
        }
      >
        <p>Votre session a expiré pendant l'import. Reconnectez-vous pour reprendre là où vous en étiez.</p>
        <ThemeWitness theme={theme} />
      </ErrorModal>
    </div>
  );
}

/* ── ProgressBar ──────────────────────────────────────────────────────────── */

function LiveProgress() {
  const labelId = useId();
  const [value, setValue] = useState(0);
  const [running, setRunning] = useState(false);
  const isComplete = value >= 100;

  // L'intervalle n'existe que pendant la course ; il est nettoyé à la pause, à
  // l'arrivée à 100 et au démontage.
  useEffect(() => {
    if (!running || isComplete) return;
    const interval = setInterval(() => {
      setValue((current) => Math.min(100, current + 5));
    }, 300);
    return () => clearInterval(interval);
  }, [running, isComplete]);

  const handleToggle = () => {
    if (isComplete) {
      setValue(0);
      setRunning(true);
      return;
    }
    setRunning((current) => !current);
  };

  const handleReset = () => {
    setRunning(false);
    setValue(0);
  };

  let toggleLabel = 'Démarrer';
  if (isComplete) toggleLabel = 'Relancer';
  else if (running) toggleLabel = 'Pause';

  return (
    <div className="flex flex-col gap-3">
      <p id={labelId} className="font-body text-caption leading-copy">
        Import des contacts : {value} %
      </p>
      <ProgressBar aria-labelledby={labelId} value={value} />
      <div className="flex flex-wrap items-center gap-4">
        <PrimaryButton onClick={handleToggle}>{toggleLabel}</PrimaryButton>
        <TextLink onClick={handleReset}>Remettre à zéro</TextLink>
      </div>
    </div>
  );
}

function ProgressStates() {
  return (
    <>
      <Demo label="value={0}" align="stretch">
        <ProgressBar label="Progression : début" value={0} />
      </Demo>
      <Demo label="value={35}" align="stretch">
        <ProgressBar label="Progression : en cours" value={35} />
      </Demo>
      <Demo label="value={100}" align="stretch">
        <ProgressBar label="Progression : terminée" value={100} />
      </Demo>
      <Demo label="sans value → indéterminé" align="stretch" note="Pulsation ; figée si le système demande moins d'animations.">
        <ProgressBar label="Calcul en cours" />
      </Demo>
      <Demo label="animée (aria-labelledby)" align="stretch" note="Avance de 5 toutes les 300 ms : la largeur est animée.">
        <LiveProgress />
      </Demo>
    </>
  );
}

/* ── BottomSheet, BottomCard, BottomCardError ─────────────────────────────── */

// BottomSheetPanel : la sheet posée dans le flux, celle des écrans d'onboarding. Les cartes s'y
// comparent côte à côte sans ouvrir de dialogue. La BottomSheet en surimpression est montrée par LiveSheet.
function SheetFrame({ children }: { children: ReactNode }) {
  return (
    <BottomSheetPanel label="Aperçu de sheet" className="w-full max-w-md">
      {children}
    </BottomSheetPanel>
  );
}

const INSTANCES: BottomCardSuggestion[] = [
  { value: 'mastodon.social', detail: '2,4 M utilisateurs' },
  { value: 'mastodon.design', detail: '48 k utilisateurs' },
  { value: 'mastodon.art', detail: '31 k utilisateurs' },
  { value: 'piaille.fr', detail: '27 k utilisateurs' },
];

// Le filtrage appartient au parent : BottomCard affiche ce qu'on lui passe.
function matchInstances(query: string) {
  const needle = query.trim().toLowerCase();
  return needle ? INSTANCES.filter((instance) => instance.value.includes(needle)) : [];
}

function instancesLabel(count: number) {
  return count > 1 ? `${count} instances trouvées` : `${count} instance trouvée`;
}

const PERMISSION = 'Votre serveur vous demandera votre accord. Rien n’est publié sans vous.';

const FIELD_CARDS = [
  {
    platform: 'mastodon',
    title: 'Connexion à Mastodon',
    fieldLabel: 'Votre pseudo ou votre serveur',
    placeholder: 'ex. : @marie@mastodon.social',
    hint: 'Votre serveur, c’est la fin de votre pseudo, après le dernier @.',
    legal: 'Mastodon vous demandera votre accord. Rien n’est publié sans vous.',
    withSuggestions: true,
  },
  {
    platform: 'fediverse',
    title: 'Connexion au Fediverse',
    fieldLabel: 'Votre pseudo ou votre serveur',
    placeholder: 'ex. : @marie@pixelfed.social',
    hint: 'Pour Pixelfed, Misskey et les autres. Votre compte est sur Mastodon ? Revenez en arrière et choisissez Mastodon.',
    legal: PERMISSION,
    withSuggestions: false,
  },
  {
    platform: 'bluesky',
    title: 'Connexion à Bluesky',
    fieldLabel: 'Votre pseudo Bluesky',
    placeholder: 'ex. : marie.exemple.fr',
    hint: 'Votre pseudo entier, avec le point. Pas votre email.',
    legal: PERMISSION,
    withSuggestions: false,
  },
  {
    platform: 'email',
    title: 'Votre email pour la Newsletter On Est Prêts',
    fieldLabel: 'Entrez votre adresse email (obligatoire)',
    placeholder: 'Votre adresse email',
    hint: 'Il sert uniquement à vous envoyer la newsletter. Vous pourrez vous désabonner à tout moment ici.',
    withSuggestions: false,
  },
] as const satisfies ReadonlyArray<{
  platform: Exclude<BottomCardPlatform, 'linkedin'>;
  title: string;
  fieldLabel: string;
  placeholder: string;
  hint?: string;
  legal?: string;
  withSuggestions: boolean;
}>;

function FieldCardDemo({ card, onSubmit }: { card: (typeof FIELD_CARDS)[number]; onSubmit?: () => void }) {
  const [value, setValue] = useState('');
  const [loading, startLoading] = useTemporaryLoading(1500);
  const suggestions = card.withSuggestions ? matchInstances(value) : undefined;

  return (
    <BottomCard
      platform={card.platform}
      title={card.title}
      fieldLabel={card.fieldLabel}
      placeholder={card.placeholder}
      hint={'hint' in card ? card.hint : undefined}
      legal={'legal' in card ? card.legal : undefined}
      value={value}
      onValueChange={setValue}
      suggestions={suggestions}
      suggestionsLabel={suggestions ? instancesLabel(suggestions.length) : undefined}
      submitLabel="Se connecter"
      loading={loading}
      loadingLabel="Connexion en cours"
      onSubmit={onSubmit ?? startLoading}
      backLabel="Retour au choix du réseau"
      onBack={() => setValue('')}
    />
  );
}

function PlatformCards() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      {FIELD_CARDS.map((card) => (
        <Demo
          key={card.platform}
          label={`platform=${card.platform}`}
          note={
            card.withSuggestions
              ? 'Taper « masto » ou « design » : la liste est le second état dessiné (1:6726). Flèches, Entrée, Échap.'
              : undefined
          }
        >
          <SheetFrame>
            <FieldCardDemo card={card} />
          </SheetFrame>
        </Demo>
      ))}
      <Demo
        label="ServerListCard"
        note="Mastodon, l'arrivée (« À voir avec David » 501:107) : toucher un serveur part tout de suite chez lui. Repos, départ en cours, serveur qui ne répond pas."
      >
        {[
          {},
          { pendingServer: 'piaille.fr' },
          { error: 'Ce serveur ne répond pas pour le moment. Réessayez dans quelques instants.' },
        ].map((state, index) => (
          <SheetFrame key={index}>
            <ServerListCard
              platform="mastodon"
              title="Connexion à Mastodon"
              listLabel="Où est votre compte ?"
              servers={MASTODON_TOP_SERVERS}
              onSelect={() => {}}
              loadingLabel="Connexion en cours"
              footer={<TextLink onClick={() => {}}>Mon serveur n’est pas dans la liste</TextLink>}
              legal="Mastodon vous demandera votre accord. Rien n’est publié sans vous."
              backLabel="Retour au choix du réseau"
              onBack={() => {}}
              {...state}
            />
          </SheetFrame>
        ))}
      </Demo>
      <Demo label="sans champ : Bluesky, Eurosky" note="504:63 et 504:119. On part chez le réseau sans pseudo : la personne l'écrit là-bas.">
        {(['bluesky', 'eurosky'] as const).map((platform) => (
          <SheetFrame key={platform}>
            <BottomCard
              platform={platform}
              title={platform === 'bluesky' ? 'Connexion à Bluesky' : 'Connexion à Eurosky'}
              submitLabel={platform === 'bluesky' ? 'Continuer sur Bluesky' : 'Continuer sur Eurosky'}
              onSubmit={() => {}}
              legal="Vous y écrirez votre pseudo ou votre email. Rien n’est publié sans vous."
              footer={platform === 'bluesky' ? <TextLink onClick={() => {}}>Mon compte est sur un autre serveur</TextLink> : undefined}
              backLabel="Retour au choix du réseau"
              onBack={() => {}}
            />
          </SheetFrame>
        ))}
      </Demo>
      <Demo label="ce que la carte répond" note="501:141 et 501:209 : le serveur retrouvé dans le pseudo ; un compte Bluesky écrit dans la carte Mastodon.">
        {[
          { value: '@marie@mastodon.social', success: 'Votre serveur : mastodon.social' },
          {
            value: 'marie.bsky.social',
            error: 'On dirait un compte Bluesky.',
            fieldAction: <SecondaryButton fullWidth>Se connecter avec Bluesky</SecondaryButton>,
          },
        ].map((state) => (
          <SheetFrame key={state.value}>
            <BottomCard
              platform="mastodon"
              title="Connexion à Mastodon"
              fieldLabel="Votre pseudo ou votre serveur"
              hint="Votre serveur, c’est la fin de votre pseudo, après le dernier @."
              onValueChange={() => {}}
              submitLabel="Se connecter"
              onSubmit={() => {}}
              footer={<TextLink onClick={() => {}}>Revenir à la liste</TextLink>}
              backLabel="Retour au choix du réseau"
              onBack={() => {}}
              {...state}
            />
          </SheetFrame>
        ))}
      </Demo>
      <Demo
        label="platform=linkedin"
        note="Pas de champ : l'OAuth se fait chez LinkedIn, onSubmit ouvre le lien. La maquette (champ e-mail) est écartée."
      >
        <SheetFrame>
          <BottomCard
            platform="linkedin"
            title="Connexion à LinkedIn"
            description="Vous serez redirigé vers LinkedIn pour vous authentifier."
            submitLabel="Se connecter"
            onSubmit={() => {}}
            backLabel="Retour au choix du réseau"
            onBack={() => {}}
          />
        </SheetFrame>
      </Demo>
    </div>
  );
}

function NetworkCards() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo label="OnboardingHeader" note="title seul : l'étape vient de l'URL (OnboardingStepContext, posé par le layout du parcours). Ici forcée, 1 à 3. Posé sur le fond de page ; points décoratifs.">
        {[1, 2, 3].map((step) => (
          <OnboardingStepContext.Provider key={step} value={step}>
            <OnboardingHeader title="Commencez par référencer vos réseaux sociaux" className="w-full max-w-md" />
          </OnboardingStepContext.Provider>
        ))}
      </Demo>
      <Demo label="NetworkCard" note="Liste lue dans ONBOARDING_NETWORKS. Bluesky et Eurosky en « déjà lié » : même provider. Hover, focus et pressed se testent à la main.">
        <SheetFrame>
          <ul className="flex flex-col gap-2">
            {ONBOARDING_NETWORKS.map((network) => (
              <li key={network.id}>
                <NetworkCard
                  label={network.id}
                  icon={network.icon}
                  linked={network.provider === 'bluesky'}
                  linkedLabel="connecté"
                />
              </li>
            ))}
          </ul>
        </SheetFrame>
      </Demo>
    </div>
  );
}

// Bandeau de fin de récupération de l'app (03/11, bandeau depuis le 04/11) : chacun de ses états.
const SYNC_ONE: AppSyncFinished = { loading: false, failed: [], succeeded: [{ key: 'b', network: 'Bluesky', source: { contacts: 412, matched: 38 } }] };
export const SYNC_MIXED: AppSyncFinished = {
  loading: false,
  succeeded: [{ key: 'b', network: 'Eurosky', source: { contacts: 230, matched: 12 } }],
  failed: [{ key: 'm', network: 'Mastodon', code: 'ERR_JOB_FAILED' }],
};
export const SYNC_REAUTH: AppSyncFinished = { loading: false, succeeded: [], failed: [{ key: 'b', network: 'Bluesky', code: 'ERR_AUTH_REAUTH_REQUIRED' }] };
export const SYNC_BANNERS: { label: string; note?: string; view: AppSyncBannerView }[] = [
  {
    label: 'en cours — un réseau (retour d’un détour ou d’un membre)',
    note: 'Barre de la page d’import : au moins 30 s. Ne part pas tout seul ; la croix le ferme, le bandeau de fin vient quand même.',
    view: { kind: 'running', lines: [{ key: 'b', network: 'Bluesky', progress: { state: 'running', fetched: 140, percent: 40, expected: 412, jobKey: 'demo-b' } }] },
  },
  { label: 'en cours — job pas encore visible', view: { kind: 'running', lines: [{ key: 'm', network: 'Fediverse', progress: { state: 'starting' } }] } },
  {
    label: 'en cours — membre qui revient, réseau déjà importé (05/11)',
    note: 'Sans barre (05/11) ; aussi tant qu’on ne sait pas encore si c’est un premier import. Devient le bandeau de la différence, ou part s’il n’y a rien de changé.',
    view: { kind: 'running', lines: [], compact: true },
  },
  { label: 'fini — un réseau', note: 'Part tout seul au bout de 10 s (temps visible). Tout le bandeau mène à Relations.', view: { kind: 'finished', ...SYNC_ONE } },
  {
    label: 'fini — deux réseaux',
    view: {
      kind: 'finished',
      loading: false,
      failed: [],
      succeeded: [
        { key: 'b', network: 'Bluesky', source: { contacts: 412, matched: 38 } },
        { key: 'm', network: 'Mastodon', source: { contacts: 1, matched: 1 } },
      ],
    },
  },
  { label: 'fini — chiffres en cours de lecture', view: { kind: 'finished', loading: true, failed: [], succeeded: [{ key: 'b', network: 'Bluesky', source: null }] } },
  {
    label: 'fini — rien à suivre',
    note: 'Choix de la session : le même bandeau, qui ne mène nulle part.',
    view: { kind: 'finished', loading: false, failed: [], succeeded: [{ key: 'y', network: 'YouTube', source: { contacts: 0, matched: 0 } }] },
  },
  {
    label: 'membre qui revient — un réseau déjà importé (05/11)',
    note: 'Pas de barre « en cours » ; la différence avec la synchro précédente, abonnements et abonnés à part. Rien de changé : pas de bandeau de fin. Mène à Relations, onglet « Vous suit » (abonnés changés, ou les deux) ou « Suivi » (abonnements seuls).',
    view: {
      kind: 'finished',
      loading: false,
      failed: [],
      succeeded: [
        {
          key: 'b',
          network: 'Bluesky',
          source: null,
          changes: { provider: 'bluesky', firstImport: false, followings: { added: 2, removed: 0 }, followers: { added: 1, removed: 1 } },
        },
      ],
    },
  },
  {
    label: 'membre qui revient — deux réseaux, « en moins » inconnu sur un sens',
    note: 'Mastodon : la lecture des abonnés a été coupée par le plafond de pages du worker, leur « en moins » n’est pas dit. Une ligne sans changement est tue.',
    view: {
      kind: 'finished',
      loading: false,
      failed: [],
      succeeded: [
        {
          key: 'b',
          network: 'Bluesky',
          source: null,
          changes: { provider: 'bluesky', firstImport: false, followings: { added: 0, removed: 3 }, followers: { added: 0, removed: 0 } },
        },
        {
          key: 'm',
          network: 'Mastodon',
          source: null,
          changes: { provider: 'mastodon', firstImport: false, followings: { added: 1, removed: 0 }, followers: { added: 12, removed: null } },
        },
      ],
    },
  },
  { label: 'échec — à reconnecter', note: 'Ne part pas tout seul. Le tap ouvre la sheet d’erreur (plus bas).', view: { kind: 'finished', ...SYNC_REAUTH } },
  { label: 'un réseau récupéré, l’autre en échec', view: { kind: 'finished', ...SYNC_MIXED } },
  {
    label: 'archive X importée (04/11)',
    view: { kind: 'finished', loading: false, failed: [], succeeded: [{ key: 'x', network: 'X', source: { contacts: 3400, matched: 544 } }] },
  },
  { label: 'archive LinkedIn en échec', view: { kind: 'finished', loading: false, succeeded: [], failed: [{ key: 'l', network: 'LinkedIn', code: 'ERR_JOB_FAILED', archive: true }] } },
];

function AppSyncBanners() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      {SYNC_BANNERS.map((banner) => (
        <Demo key={banner.label} label={`AppSyncBannerContent — ${banner.label}`} note={banner.note}>
          <div className="w-full max-w-[380px]">
            <AppSyncBannerContent view={banner.view} onOpen={() => undefined} onClose={() => undefined} />
          </div>
        </Demo>
      ))}
      <Demo label="AppSyncErrorSheetContent — archive en échec" note="« Redéposer mon archive … » mène à l’écran de dépôt des Réglages.">
        <SheetFrame>
          <AppSyncErrorSheetContent
            finished={{ loading: false, succeeded: [], failed: [{ key: 'l', network: 'LinkedIn', code: 'ERR_JOB_FAILED', archive: true }] }}
            onClose={() => undefined}
            onReconnect={() => undefined}
          />
        </SheetFrame>
      </Demo>
      {(['twitter', 'linkedin'] as const).map((network) => (
        <Demo key={network} label={`ArchiveImportBanner — ${network} (Relations, À suivre)`} note="Tant que l’archive n’est ni importée ni en cours ; la croix le masque sur l’appareil.">
          <div className="w-full max-w-[412px]">
            <ArchiveImportBanner networks={[network]} onImport={() => undefined} onClose={() => undefined} />
          </div>
        </Demo>
      ))}
      <Demo
        label="AppConnectionErrorScreen — /app/error, compte déjà lié (05/11)"
        note="L’échec d’une connexion partie de l’app, dans l’app (plus l’écran de l’onboarding). Famille back : la carte, « Retour aux réglages ». Famille retry : la même carte de l’app, l’ErrorModal par-dessus (pas montrée ici : elle s’ouvre d’elle-même)."
      >
        <div className="w-full max-w-[412px]">
          <AppConnectionErrorScreen code="ERR_AUTH_ACCOUNT_ALREADY_LINKED" network="twitter" from="settings" />
        </div>
      </Demo>
      <Demo label="ArchiveImportBanner — les deux">
        <div className="w-full max-w-[412px]">
          <ArchiveImportBanner networks={['twitter', 'linkedin']} onImport={() => undefined} onClose={() => undefined} />
        </div>
      </Demo>
      <Demo label="AppSyncErrorSheetContent — à reconnecter" note="Ouverte par un tap sur le bandeau en échec.">
        <SheetFrame>
          <AppSyncErrorSheetContent finished={SYNC_REAUTH} onClose={() => undefined} onReconnect={() => undefined} />
        </SheetFrame>
      </Demo>
      <Demo label="AppSyncErrorSheetContent — un réseau récupéré, l’autre en échec (support)">
        <SheetFrame>
          <AppSyncErrorSheetContent finished={SYNC_MIXED} onClose={() => undefined} onReconnect={() => undefined} />
        </SheetFrame>
      </Demo>
    </div>
  );
}

// Tous les cas de SourceResultRow (écran Résultat), sur la sheet où l'écran les pose.
const RESULT_ROWS: { label: string; network: string; source: SourceResultRowProps['source'] }[] = [
  { label: 'success — 16 %', network: 'X', source: { status: 'success', contacts: 3400, matched: 544 } },
  { label: 'partial — badge', network: 'Mastodon', source: { status: 'partial', contacts: 812, matched: 33 } },
  { label: '1 sur 1 000 → 0 % à l’arrondi, rien', network: 'X', source: { status: 'success', contacts: 1000, matched: 1 } },
  { label: 'success — 1 contact (singulier)', network: 'Eurosky', source: { status: 'success', contacts: 1, matched: 1 } },
  { label: 'matched = 0 → rien (ligne masquée)', network: 'LinkedIn', source: { status: 'success', contacts: 450, matched: 0 } },
  { label: 'contacts = 0', network: 'YouTube', source: { status: 'success', contacts: 0, matched: 0 } },
  { label: 'contacts = 0, partial', network: 'Fediverse', source: { status: 'partial', contacts: 0, matched: 0 } },
  { label: 'failed', network: 'Bluesky', source: { status: 'failed', contacts: 0, matched: 0 } },
  { label: 'needs_reauth', network: 'Mastodon', source: { status: 'needs_reauth', contacts: 0, matched: 0 } },
];

function ResultRows() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo label="AccountAvatar" note="Initiale sans photo (session sans image) ; avec photo, l'URL de la session en <img>.">
        <SheetFrame>
          <div className="flex justify-center">
            <AccountAvatar name="@flora" />
          </div>
        </SheetFrame>
      </Demo>
      <Demo label="SourceResultRow" note="Textes réels (namespace onboardingResults). failed et needs_reauth : code copiable et « Réessayer » vers le choix du réseau.">
        <SheetFrame>
          <ul className="flex flex-col gap-6">
            {RESULT_ROWS.map((row) => (
              <li key={row.label} className="flex flex-col gap-2">
                <code className="font-display text-micro leading-flat uppercase text-subtle">{row.label}</code>
                <SourceResultRow source={row.source} network={row.network} />
              </li>
            ))}
          </ul>
        </SheetFrame>
      </Demo>
    </div>
  );
}

// Desktop (DK1) : la barre latérale, une par entrée active, et le cadre du panneau de l'accueil avec
// des squelettes de posts (cartes claires comme sur mobile, en light comme en dark ; 06/11).
function DesktopParts() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <div className="flex flex-wrap gap-6">
        {DESKTOP_TABS.map((tab) => (
          <Demo key={tab.id} label={`DesktopRail — ${tab.id}`}>
            <div className="h-[560px]">
              <DesktopRail active={tab.id} className="flex!" />
            </div>
          </Demo>
        ))}
      </div>
      <Demo
        label="À propos — la carte de la barre (F1)"
        note="Esquisse F1 173:8909 (10/11). Dans l’app, l’entrée « À propos » en bas de la barre l’ouvre contre la barre, en bas ; Échap, un clic ailleurs ou une autre page la ferment. Ici posée seule : ses liens ne mènent nulle part, « Contacter l’équipe » ne fait rien."
      >
        <div className="rounded-card bg-[linear-gradient(135deg,var(--color-hue-2),var(--color-hue-7))] p-6">
          <AboutRailCard titleId="about-card-demo" onNavigate={() => undefined} onContact={() => undefined} onClose={() => undefined} />
        </div>
      </Demo>
      <Demo label="AboutHosting — row (la carte) et block (les Réglages)">
        <div className="flex w-full max-w-[412px] flex-col gap-6">
          <AboutHosting variant="row" />
          <AboutHosting variant="block" />
        </div>
      </Demo>
      <Demo label="HomePanel — le cadre et ses posts" note="Verre dépoli, 440px, coins de 24px ; le feed réel s’y monte sur l’accueil desktop. Les cartes restent claires comme sur mobile, en light comme en dark (06/11 : les posts sombres rendaient tout foncé).">
        <div className="relative h-[420px] w-full max-w-[560px] overflow-hidden rounded-card bg-[linear-gradient(135deg,var(--color-hue-2),var(--color-hue-7))]">
          <div data-v3-panel className="absolute top-4 right-4 bottom-4 flex w-[440px] max-w-[calc(100%-2rem)] flex-col gap-3 overflow-hidden rounded-panel border border-panel bg-panel p-[14px] shadow-panel backdrop-blur-panel">
            <FeedPostSkeleton />
            <FeedPostSkeleton />
          </div>
        </div>
      </Demo>
      <Demo
        label="DK4 — le lien feed → carte : le post lu et son auteur allumé"
        note="Esquisse D3 v2 134:9213, aux mesures de la carte (FEED_*_STYLE) ; la carte le dessine en deck.gl. Le post qui croise le milieu du panneau : bord rose et halo ; son auteur : halo, anneau, point à la couleur de sa communauté, @pseudo sur fond sombre cerclé de rose ; « Suivre la lecture » allumé, la carte glisse vers lui. Seulement pour un auteur visible sur le graphe, une personne morale ou un de mes abonnements (121) ; les autres posts n’ont rien de spécial."
      >
        <FeedLinkScene />
      </Demo>
      <Demo label="DK4 — « Suivre la lecture » éteint, l’auteur du post lu hors de l’écran : la flèche au bord (un clic fait glisser la carte vers lui)">
        <FeedLinkScene offScreen />
      </Demo>
      <Demo label="DK4 — « Suivre la lecture », allumé et éteint" note="Non dessiné : un rond de 44 px comme ⌖ Localiser, au-dessus du « @ » et de ⌖ ; allumé, LinkSimple sur le fond rose de l’onglet actif ; éteint, LinkSimpleBreak au dessin de ⌖ (06/11 : A). Allumé par défaut, retenu pour la visite.">
        <FeedFollowToggleDemo />
      </Demo>
    </div>
  );
}

// NavTab : une barre par onglet actif (la maquette a une variante par onglet), et aucun actif.
function AppShellParts() {
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      {APP_TABS.map((tab) => (
        <Demo key={tab.id} label={`NavTab — ${tab.id}`}>
          <NavTab active={tab.id} className="w-full max-w-[412px]" />
        </Demo>
      ))}
      <Demo label="NavTab — aucun onglet actif" note="Hors des 4 URL de l'app (tabForPath → null).">
        <NavTab active={null} className="w-full max-w-[412px]" />
      </Demo>
      <Demo label="PositionLoadingScene — début (0 s), 3 réseaux, connexions connues" note="Écran 1 de l'overlay, sans minuterie : elapsedMs fixé.">
        <div className="w-full max-w-[412px]">
          <PositionLoadingScene accountName="@flora" networks={['mastodon', 'bluesky', 'twitter']} matched={2847} elapsedMs={0} />
        </div>
      </Demo>
      <Demo label="PositionLoadingScene — 4 s, 6 réseaux, route pas encore lue" note="Analyse finie, cartographie en cours ; ligne « Connexions trouvées » masquée.">
        <div className="w-full max-w-[412px]">
          <PositionLoadingScene
            accountName="Flora"
            networks={['mastodon', 'bluesky', 'eurosky', 'linkedin', 'youtube', 'twitter']}
            matched={null}
            elapsedMs={4000}
          />
        </div>
      </Demo>
      <Demo label="PositionLoadingScene — fini" note="Barre pleine, étapes cochées, titre au passé : c'est le moment où la sheet monte.">
        <div className="w-full max-w-[412px]">
          <PositionLoadingScene accountName="@flora" networks={['mastodon', 'bluesky', 'twitter']} matched={2847} elapsedMs={6000} done />
        </div>
      </Demo>
      <Demo label="PositionFoundSheet — 12 430 relations" note="Sheet de Figma 1:7618, qui monte sous la scène. Le bouton ferme l'overlay.">
        <div className="w-full max-w-[412px]">
          <PositionFoundSheet relations={12430} onDiscover={() => undefined} />
        </div>
      </Demo>
      <Demo label="PositionFoundSheet — résultats indisponibles" note="Route en erreur : pas de nombre, la phrase sur les réseaux reste.">
        <div className="w-full max-w-[412px]">
          <PositionFoundSheet relations={null} onDiscover={() => undefined} />
        </div>
      </Demo>
    </div>
  );
}

// Réglages v3 : tous les états de Switch, SettingsRow, SettingsCard, ThemeToggle.
function SettingsParts() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo label="Switch — activé, désactivé, indisponible" note="role=switch, aria-disabled (reste focusable).">
        <div className="flex items-center gap-4">
          <Switch aria-label="Activé" checked={on} onCheckedChange={setOn} />
          <Switch aria-label="Désactivé" checked={off} onCheckedChange={setOff} />
          <Switch aria-label="Indisponible activé" checked disabled onCheckedChange={() => undefined} />
          <Switch aria-label="Indisponible désactivé" checked={false} disabled onCheckedChange={() => undefined} />
        </div>
      </Demo>
      <Demo label="ThemeToggle" note="Hors de ThemeRoot ici : aucun segment pressé, le clic n'a pas d'effet. Dans l'app, il pose data-theme et le garde.">
        <ThemeToggle />
      </Demo>
      <Demo label="SettingsSection + SettingsRow — toutes les variantes">
        <div className="w-full max-w-[412px]">
          <SettingsSection title="Mes réseaux">
            <SettingsRow kind="remove" icon={<SettingsNetworkIcon id="twitter" />} label="X" description="@flora_fgd" actionText="Délier" actionLabel="Délier X" onAction={() => undefined} />
            <SettingsRow kind="remove" icon={<SettingsNetworkIcon id="eurosky" />} label="Eurosky" description="@flora.eurosky.social" actionText="Délier" actionLabel="Délier Eurosky" onAction={() => undefined} />
            <SettingsRow kind="add" icon={<SettingsNetworkIcon id="fediverse" />} label="Fediverse" actionText="Connecter" actionLabel="Connecter Fediverse" onAction={() => undefined} />
            <SettingsRow kind="add" icon={<SettingsNetworkIcon id="youtube" />} label="YouTube" actionText="Connecter" actionLabel="Connecter YouTube" onAction={() => undefined} disabled />
          </SettingsSection>
          {/* Mes archives (08/12, non dessiné) : une archive importée se supprime par la ligne rouge sous elle ;
              la sheet de confirmation se voit dans l'aperçu de /admin/textes (Réglages, « Supprimer mon archive X »). */}
          <SettingsSection title="Mes archives">
            <SettingsRow kind="static" icon={<SettingsNetworkIcon id="twitter" />} label="Archive X" description="Importée ✓" />
            <SettingsRow kind="button" tone="danger" icon={<Trash size={24} />} label="Supprimer mon archive X" onClick={() => undefined} />
            <SettingsRow kind="link" href="/dev/components" icon={<SettingsNetworkIcon id="linkedin" />} label="Archive LinkedIn" description="Retrouvez vos contacts LinkedIn sur Bluesky et Mastodon" />
          </SettingsSection>
          <SettingsSection title="Mes données">
            <SettingsRow kind="link" href="/dev/components" icon={<Shield size={24} />} label="Consentement CNRS" />
            <SettingsRow kind="link" href="/dev/components" icon={<Pulse size={24} />} label="Accompagnement personnalisé" />
            <SettingsRow kind="switch" label="Visibilité sur le graphe" description="Votre nom est affiché sur le graphe pour les autres comptes" checked={on} onCheckedChange={setOn} />
            <SettingsRow kind="switch" label="Chargement" description="Switch indisponible tant que la route n'a pas répondu" checked={false} disabled onCheckedChange={() => undefined} />
          </SettingsSection>
          <SettingsSection title="Mon compte">
            <SettingsRow
              kind="button"
              tone="account"
              icon={<span className="flex size-10 items-center justify-center rounded-pill bg-interactive font-display text-cta font-bold text-on-brand">F</span>}
              label="Me déconnecter"
              description="@flora"
              onClick={() => undefined}
            />
            <SettingsRow kind="button" icon={<Translate size={24} />} label="Langue" value="Français" chevron onClick={() => undefined} />
            <SettingsRow kind="button" tone="danger" icon={<Trash size={24} />} label="Supprimer mon compte" onClick={() => undefined} />
            <SettingsRow kind="static" label="Ligne sans action" description="kind=static" />
          </SettingsSection>
        </div>
      </Demo>
      <Demo
        label="SettingsAboutRows — la section « À propos » (M1)"
        note="Esquisse M1 174:9023 (10/11) : en bas des Réglages sur mobile, une entrée du menu sur desktop. Confidentialité et code source s’ouvrent dans un nouvel onglet (kind=newTab, flèche oblique) ; « Contacter l’équipe » ouvre la SupportSheet (envoi simulé, réussi)."
      >
        <div className="w-full max-w-[412px]">
          <SettingsSection title="À propos">
            <SettingsAboutRows sendSupport={SUPPORT_DEMOS[0].send} />
          </SettingsSection>
        </div>
      </Demo>
      <Demo
        label="ChangelogScreen — Réglages › Historique des versions"
        note="11/12 : ouverte par « À propos » (la section des Réglages, la carte de la barre desktop). Les versions de src/lib/v3/changelog.ts, la plus récente en tête ; le lien vers les tags du GitLab dans un nouvel onglet."
      >
        <div className="w-full max-w-[412px]">
          <ChangelogScreen />
        </div>
      </Demo>
      <Demo label="SettingsSubHeader">
        <div className="w-full max-w-[412px]">
          <SettingsSubHeader title="Paramètres / Consentement" />
        </div>
      </Demo>
      <Demo
        label="DK8 — Réglages desktop : le menu de gauche et une section en carte"
        note="Esquisse D10. Le menu : l'entrée choisie sur la page (Réseaux et archives : Mes réseaux et Mes archives à droite), avec « Me déconnecter » en bas, et sur une sous-page (Mes données, ouverte depuis Consentement CNRS), puis sur Votre historique (son entrée, sous Mes données, 13/11). La carte n'a son fond et ses coins qu'à partir de 1024px ; en dessous, la section du mobile."
      >
        <div className="flex w-full flex-wrap items-start gap-8">
          <div className="w-[220px]">
            <SettingsDesktopNavList active="networks" onLogout={() => undefined} />
          </div>
          <div className="w-[220px]">
            <SettingsDesktopNavList active="data" />
          </div>
          <div className="w-[220px]">
            <SettingsDesktopNavList active="data" historyActive />
          </div>
          <div className="w-[220px]">
            <SettingsDesktopNavList active="data" bookmarksActive />
          </div>
          <div className="w-full max-w-[470px]">
            <SettingsSection title="Mes archives" desktopCard>
              <SettingsRow kind="static" icon={<SettingsNetworkIcon id="twitter" />} label="Archive X" description="Importée ✓" />
              <SettingsRow kind="link" href="/dev/components" icon={<SettingsNetworkIcon id="linkedin" />} label="Archive LinkedIn" description="Retrouvez vos contacts LinkedIn sur Bluesky et Mastodon" />
            </SettingsSection>
          </div>
        </div>
      </Demo>
      <Demo label="SettingsCard — activée, désactivée, grisée (compte non lié)">
        <div className="flex w-full max-w-[412px] flex-col gap-4">
          <SettingsCard title="Messages Privés Bluesky" checked={on} onCheckedChange={setOn}>
            Recevez des recommandations personnalisées via DM sur Bluesky.
          </SettingsCard>
          <SettingsCard title="Newsletter GPS Social" checked={off} onCheckedChange={setOff}>
            Soyez informé·e des dernières mises à jour de la plateforme OpenPortability.
          </SettingsCard>
          <SettingsCard
            title="Messages Privés Mastodon"
            checked={false}
            onCheckedChange={() => undefined}
            disabled
            disabledHint="Connectez un compte Mastodon dans « Mes réseaux » pour activer cette option."
          >
            Recevez des recommandations personnalisées via DM sur Mastodon.
          </SettingsCard>
        </div>
      </Demo>
      <Demo label="SettingsWhyBand — URL à venir (cliquable, ne mène nulle part)">
        <div className="relative w-full max-w-[412px]">
          <SettingsWhyBand href={null} label="ⓘ Pourquoi c’est important ?" />
        </div>
      </Demo>
      <Demo label="SettingsErrorMessage — ERR_AUTH_LAST_ACCOUNT (dans la sheet de déliaison)" note="Famille back : pas de « Réessayer », seulement « Fermer ».">
        <SheetFrame>
          <SettingsErrorMessage code="ERR_AUTH_LAST_ACCOUNT" />
        </SheetFrame>
      </Demo>
      <Demo label="Consentement feed — l'interrupteur (non dessiné, F1)" note="Activer est direct ; désactiver ouvre la sheet de retrait ci-dessous.">
        <div className="w-full max-w-[412px]">
          <SettingsSection title="Mes données">
            <SettingsRow kind="switch" label="Mes posts dans les feeds" description="Vos posts publics Bluesky et Mastodon peuvent apparaître dans le feed des autres membres." checked={on} onCheckedChange={setOn} />
            <SettingsRow kind="switch" label="Mes posts dans les feeds" description="Consentements pas encore lus : indisponible" checked={false} disabled onCheckedChange={() => undefined} />
          </SettingsSection>
        </div>
      </Demo>
      <Demo label="Consentement feed — sheet de retrait (Réglages)" note="Rien ne part avant « Retirer mes posts ». Une erreur : SettingsErrorModal, comme les autres interrupteurs.">
        <SheetFrame>
          <FeedConsentOffContent onConfirm={() => undefined} onCancel={() => undefined} />
        </SheetFrame>
      </Demo>
      <Demo label="Consentement feed — sheet de demande (/app/feed, F13) : ancien membre (toggle off), nouveau membre (toggle on), envoi, erreur retry, erreur sans retry" note="« Continuer » enregistre la valeur du toggle, bougé ou non : c'est la trace « sheet vue ». Fermer sans Continuer n'enregistre rien.">
        <div className="flex flex-col gap-4">
          {FEED_ASK_STATES.map(({ audience, checked, state }, index) => (
            <SheetFrame key={index}>
              <FeedConsentAskContent audience={audience} checked={checked} onCheckedChange={() => undefined} state={state} onContinue={() => undefined} onRetry={() => undefined} onClose={() => undefined} />
            </SheetFrame>
          ))}
        </div>
      </Demo>
    </div>
  );
}

export const FEED_ASK_STATES: Array<{ audience: 'new' | 'existing'; checked: boolean; state: FeedConsentAskState }> = [
  { audience: 'existing', checked: false, state: { pending: false, code: null } },
  { audience: 'new', checked: true, state: { pending: false, code: null } },
  { audience: 'existing', checked: true, state: { pending: true, code: null } },
  { audience: 'existing', checked: true, state: { pending: false, code: 'ERR_NET_OFFLINE' } },
  { audience: 'new', checked: true, state: { pending: false, code: 'ERR_SRV_INTERNAL' } },
];

function ErrorCards() {
  const [loading, startLoading] = useTemporaryLoading(1500);

  return (
    <div className="flex flex-col gap-8 text-on-bg">
      <Demo label="ERR_SRV_INTERNAL → retry" note="Variante dessinée 1:6753. Cliquer la référence copie le code.">
        <SheetFrame>
          <BottomCardError
            code="ERR_SRV_INTERNAL"
            title="Une erreur est survenue"
            codeLabel="N° d'erreur"
            copyLabel="Copier"
            copiedLabel="Code copié"
            actionLabel="Réessayer"
            onRetry={startLoading}
            loading={loading}
            loadingLabel="Nouvel essai en cours"
            backLabel="Retour"
            onBack={() => {}}
          >
            <p>Nous n’avons pas pu terminer cette action. Veuillez réessayer dans quelques instants.</p>
          </BottomCardError>
        </SheetFrame>
      </Demo>

      <Demo label="ERR_MASTO_INSTANCE_INVALID → back" note="Non dessinée : même carte, le bouton principal appelle onBack. Code long : il passe à la ligne.">
        <SheetFrame>
          <BottomCardError
            code="ERR_MASTO_INSTANCE_INVALID"
            title="Instance introuvable"
            codeLabel="N° d'erreur"
            copyLabel="Copier"
            copiedLabel="Code copié"
            actionLabel="Retour"
            backLabel="Retour"
            onBack={() => {}}
          >
            <p>Cette adresse ne correspond pas à un serveur Mastodon. Vérifiez-la et recommencez.</p>
          </BottomCardError>
        </SheetFrame>
      </Demo>

      <Demo
        label="ERR_AUTH_ACCOUNT_ALREADY_LINKED + actions"
        note="Variante dessinée 1:6755, où la référence d'erreur manquait : elle est affichée ici aussi. Les actions propres à l'écran passent par la prop actions."
      >
        <SheetFrame>
          <BottomCardError
            code="ERR_AUTH_ACCOUNT_ALREADY_LINKED"
            title="Compte déjà existant"
            codeLabel="N° d'erreur"
            copyLabel="Copier"
            copiedLabel="Code copié"
            actionLabel="Retour"
            backLabel="Retour"
            onBack={() => {}}
            actions={
              <>
                <SecondaryButton fullWidth>Contacter le support</SecondaryButton>
                <TextLink>Fermer</TextLink>
              </>
            }
          >
            <p>Compte déjà existant, veuillez vous connecter avec ce compte.</p>
          </BottomCardError>
        </SheetFrame>
      </Demo>

      <Demo
        label="Rattacher ici — l'autre profil supprimé"
        note="ERR_AUTH_ACCOUNT_ALREADY_LINKED avec une preuve côté serveur (ETAT_transfert_compte.md) : la proposition remplace l'erreur. Non dessiné, à faire voir à David."
      >
        <SheetFrame>
          <TransferOfferCard
            offer={{ network: 'bluesky', account: { name: 'Alice Martin', handle: 'alice.bsky.social', avatar: null }, otherProfileDeleted: true, archiveMoves: true }}
            confirming={false}
            error={null}
            onConfirm={() => {}}
            onCancel={() => {}}
            support={<TextLink>Contacter le support</TextLink>}
          />
        </SheetFrame>
      </Demo>

      <Demo label="Rattacher ici — l'autre profil gardé" note="Il garde ses autres comptes et son archive ; seul ce compte passe.">
        <SheetFrame>
          <TransferOfferCard
            offer={{ network: 'mastodon', account: { name: 'Alice', handle: 'alice@piaille.fr', avatar: null }, otherProfileDeleted: false, archiveMoves: false }}
            confirming={false}
            error={null}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </SheetFrame>
      </Demo>

      <Demo label="Rattacher ici — en cours" note="« Rattacher ici » envoyé.">
        <SheetFrame>
          <TransferOfferCard
            offer={{ network: 'twitter', account: { name: 'Alice', handle: 'alice', avatar: null }, otherProfileDeleted: true, archiveMoves: false }}
            confirming
            error={null}
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </SheetFrame>
      </Demo>

      <Demo label="Rattacher ici — job en cours (retry)" note="ERR_AUTH_TRANSFER_JOB_RUNNING : « Réessayer » rejoue la confirmation, la preuve reste.">
        <SheetFrame>
          <TransferOfferCard
            offer={{ network: 'bluesky', account: { name: 'Alice', handle: null, avatar: null }, otherProfileDeleted: true, archiveMoves: true }}
            confirming={false}
            error="ERR_AUTH_TRANSFER_JOB_RUNNING"
            onConfirm={() => {}}
            onCancel={() => {}}
            support={<TextLink>Contacter le support</TextLink>}
          />
        </SheetFrame>
      </Demo>

      <Demo label="Rattacher ici — preuve expirée (back)" note="ERR_AUTH_TRANSFER_EXPIRED : plus de 10 minutes, retour ; il faut reconnecter le compte.">
        <SheetFrame>
          <TransferOfferCard
            offer={{ network: 'bluesky', account: { name: 'Alice', handle: null, avatar: null }, otherProfileDeleted: true, archiveMoves: true }}
            confirming={false}
            error="ERR_AUTH_TRANSFER_EXPIRED"
            onConfirm={() => {}}
            onCancel={() => {}}
          />
        </SheetFrame>
      </Demo>

      <TransferChoicesDemo />
    </div>
  );
}

// Envois simulés de la SupportSheet : aucun appel à /api/support depuis la vitrine.
const SUPPORT_DEMOS: { key: string; label: string; send: () => Promise<ApiResult<unknown>> }[] = [
  { key: 'sent', label: 'Envoi réussi (après 1,5 s)', send: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true, data: {} }), 1500)) },
  { key: 'sending', label: 'Envoi sans fin (état « envoi »)', send: () => new Promise(() => {}) },
  { key: 'offline', label: 'Erreur ERR_NET_OFFLINE (retry)', send: async () => ({ ok: false, code: 'ERR_NET_OFFLINE' }) },
  { key: 'rejected', label: 'Erreur ERR_SRV_SECURITY_REJECTED (back)', send: async () => ({ ok: false, code: 'ERR_SRV_SECURITY_REJECTED' }) },
];

// Réglages › Mon nom et ma photo (identité unifiée, 29/10 ; non dessiné). Données fictives.
const IDENTITY_PHOTO = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#7c5cff"/><circle cx="20" cy="16" r="7" fill="#fff"/><rect x="8" y="27" width="24" height="10" rx="5" fill="#fff"/></svg>');
const IDENTITY_PHOTO_2 = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="#00bfa5"/><circle cx="20" cy="16" r="7" fill="#fff"/><rect x="8" y="27" width="24" height="10" rx="5" fill="#fff"/></svg>');
export const IDENTITY_DEMO: IdentitySettings = {
  name: 'Flora F.',
  avatarUrl: IDENTITY_PHOTO,
  separate: false,
  nameAccountId: 'x',
  photoAccountId: 'bsky',
  nameChoices: [
    { id: 'x', network: 'twitter', label: 'Flora F.', isHandle: false, identifier: '@flora_fgd', avatarUrl: null },
    { id: 'bsky', network: 'bluesky', label: 'flora.bsky.social', isHandle: true, identifier: 'flora.bsky.social', avatarUrl: IDENTITY_PHOTO },
    { id: 'masto', network: 'mastodon', label: 'Marcel', isHandle: false, identifier: 'marcel@piaille.fr', avatarUrl: IDENTITY_PHOTO_2 },
  ],
  photoChoices: [
    { id: 'bsky', network: 'bluesky', label: 'flora.bsky.social', isHandle: true, identifier: 'flora.bsky.social', avatarUrl: IDENTITY_PHOTO },
    { id: 'masto', network: 'mastodon', label: 'Marcel', isHandle: false, identifier: 'marcel@piaille.fr', avatarUrl: IDENTITY_PHOTO_2 },
  ],
};
export const IDENTITY_DEMO_HANDLE_ONLY: IdentitySettings = {
  name: 'pseudo@piaille.fr',
  avatarUrl: null,
  separate: true,
  nameAccountId: 'masto',
  photoAccountId: null,
  nameChoices: [{ id: 'masto', network: 'mastodon', label: 'pseudo@piaille.fr', isHandle: true, identifier: 'pseudo@piaille.fr', avatarUrl: null }],
  photoChoices: [],
};
// « Afficher chaque post sous le nom de son compte » (17/12) : montré seulement avec Bluesky ou Mastodon et un autre compte.
export const IDENTITY_DEMO_X_ONLY: IdentitySettings = {
  name: 'Flora F.',
  avatarUrl: null,
  separate: false,
  nameAccountId: 'x',
  photoAccountId: null,
  nameChoices: [IDENTITY_DEMO.nameChoices[0]],
  photoChoices: [],
};
const IDENTITY_DEMO_X_BLUESKY: IdentitySettings = {
  ...IDENTITY_DEMO,
  nameChoices: IDENTITY_DEMO.nameChoices.slice(0, 2),
  photoChoices: IDENTITY_DEMO.photoChoices.slice(0, 1),
};
const IDENTITY_DEMO_BLUESKY_ONLY: IdentitySettings = {
  name: 'flora.bsky.social',
  avatarUrl: IDENTITY_PHOTO,
  separate: false,
  nameAccountId: 'bsky',
  photoAccountId: 'bsky',
  nameChoices: [IDENTITY_DEMO.nameChoices[1]],
  photoChoices: [IDENTITY_DEMO.photoChoices[0]],
};

function LiveIdentityChoices() {
  const [settings, setSettings] = useState(IDENTITY_DEMO);
  const pick = (patch: Partial<IdentitySettings>) => setSettings((current) => {
    const next = { ...current, ...patch };
    const named = next.nameChoices.find((choice) => choice.id === next.nameAccountId);
    const pictured = next.photoChoices.find((choice) => choice.id === next.photoAccountId);
    return { ...next, name: named?.label ?? next.name, avatarUrl: pictured?.avatarUrl ?? null };
  });
  return (
    <>
      <Demo
        label="IdentityChoices — Réglages › Mon nom et ma photo (non dessiné)"
        note="Nom : parmi les comptes X, Bluesky, Mastodon liés (un identifiant quand le réseau n'a pas de nom). Photo : Bluesky et Mastodon seulement. « Séparément » : nom et photo des posts seulement. Choix simulés ici ; dans l'app, chaque choix part tout de suite (POST /api/users/identity)."
      >
        <div className="w-full max-w-[412px]">
          <IdentityChoices
            settings={settings}
            onChooseName={(id) => pick({ nameAccountId: id })}
            onChoosePhoto={(id) => pick({ photoAccountId: id })}
            onSeparateChange={(separate) => pick({ separate })}
          />
        </div>
      </Demo>
      <Demo label="IdentityChoices — un choix part (tout grisé, aria-busy)">
        <div className="w-full max-w-[412px]">
          <IdentityChoices settings={IDENTITY_DEMO} pending onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
      <Demo
        label="IdentityNoticeContent — « Un seul nom pour vos comptes » (sheet, une fois ; non dessinée)"
        note="Dans l'app : une BottomSheet posée par le layout pour un membre qui a au moins deux comptes liés et ne l'a jamais vue (103). Toute fermeture la note vue. Pas sur Feeds tant que la sheet de consentement n'a pas été vue."
      >
        <BottomSheetPanel label="Un seul nom pour vos comptes" className="w-full max-w-[412px]">
          <IdentityNoticeContent notice={IDENTITY_DEMO} onChoose={() => undefined} onKeep={() => undefined} />
        </BottomSheetPanel>
      </Demo>
      <Demo
        label="IdentityChoices — X seul : « Afficher chaque post… » sans effet (17/12)"
        note="Aucun post dans les feeds : l'interrupteur et sa description laissent la place à une phrase qui dit quand le réglage comptera (separateHasEffect)."
      >
        <div className="w-full max-w-[412px]">
          <IdentityChoices settings={IDENTITY_DEMO_X_ONLY} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
      <Demo
        label="IdentityChoices — X + Bluesky : l'interrupteur, éteint puis allumé (17/12)"
        note="Les posts Bluesky passent sous le nom X : le réglage change quelque chose."
      >
        <div className="flex w-full max-w-[412px] flex-col gap-8">
          <IdentityChoices settings={IDENTITY_DEMO_X_BLUESKY} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
          <IdentityChoices settings={{ ...IDENTITY_DEMO_X_BLUESKY, separate: true }} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
      <Demo
        label="IdentityChoices — Bluesky seul : sans effet (17/12)"
        note="L'identité est déjà celle du compte Bluesky : la phrase à la place de l'interrupteur."
      >
        <div className="w-full max-w-[412px]">
          <IdentityChoices settings={IDENTITY_DEMO_BLUESKY_ONLY} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
      <Demo label="IdentityChoices — un seul compte, sans nom ni photo ; « séparément » enregistré, sans effet (la phrase, la valeur reste en base)">
        <div className="w-full max-w-[412px]">
          <IdentityChoices settings={IDENTITY_DEMO_HANDLE_ONLY} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
      <Demo
        label="IdentityChoices — l'aperçu avec les étiquettes de la carte de profil (visible sur le graphe, 10/11)"
        note="Les étiquettes de communauté et de sous-communauté que les autres voient sur la carte de profil (CommunityTag, SubCommunityTag) ; sans sous-communauté, la communauté seule ; sans nœud X dans le graphe, rien."
      >
        <div className="w-full max-w-[412px]">
          <IdentityChoices settings={IDENTITY_DEMO} community={{ state: 'shown', community: 1, sub: '1.1' }} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
      <Demo
        label="Réglages › Mes données — la carte de profil sous « Visibilité sur le graphe » (10/11, non dessinée)"
        note="Les étiquettes suivent l'interrupteur tout de suite (visible, puis pas visible) ; le lien mène à Mon nom et ma photo (settings_identity_open). Sans nœud X dans le graphe : la photo et le nom seuls."
      >
        <div className="flex w-full max-w-[412px] flex-col gap-4">
          {([{ state: 'shown', community: 1, sub: '1.1' }, { state: 'hidden' }] as const).map((community) => (
            <div key={community.state} className="flex flex-col gap-3 rounded-tile border border-nav p-4">
              <ProfilePreview name={IDENTITY_DEMO.name} avatarUrl={IDENTITY_DEMO.avatarUrl} community={community} size="md" />
              <span className="self-start font-body text-caption leading-copy font-medium text-interactive underline">Changer mon nom et ma photo →</span>
            </div>
          ))}
        </div>
      </Demo>
      <Demo
        label="IdentityChoices — l'aperçu, pas visible sur le graphe (10/11)"
        note="« Votre communauté n'est pas affichée » à la place des étiquettes ; les abonnés et abonnements la voient encore (Relations et 086 ne regardent pas le consentement)."
      >
        <div className="w-full max-w-[412px]">
          <IdentityChoices settings={IDENTITY_DEMO} community={{ state: 'hidden' }} onChooseName={() => undefined} onChoosePhoto={() => undefined} onSeparateChange={() => undefined} />
        </div>
      </Demo>
    </>
  );
}

function LiveDataExportSheet() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Demo
      label="DataExportRequestSheet — « Demander mes données » (Réglages › Mes données, non dessiné, F15 C3)"
      note="Droit d'accès et portabilité : une demande au support, email obligatoire (prérempli quand le compte en a un). Envoi simulé. Erreur retry → « Réessayer » ; sinon « Fermer »."
    >
      <div className="w-full max-w-[412px]">
        <SettingsSection title="Mes données">
          <SettingsRow kind="button" icon={<DownloadSimple size={24} />} label="Demander mes données" description="Recevoir par email une copie de vos données" chevron onClick={() => setOpen('sent')} />
        </SettingsSection>
      </div>
      <div className="flex flex-col gap-3">
        {SUPPORT_DEMOS.map((demo) => (
          <SecondaryButton key={demo.key} backdrop="page" onClick={() => setOpen(demo.key)}>
            {demo.key === 'sent' ? `${demo.label}, email connu` : `${demo.label}, sans email connu`}
          </SecondaryButton>
        ))}
      </div>
      {SUPPORT_DEMOS.map((demo) => (
        <DataExportRequestSheet
          key={demo.key}
          open={open === demo.key}
          onOpenChange={(next) => setOpen(next ? demo.key : null)}
          defaultEmail={demo.key === 'sent' ? 'vous@exemple.fr' : null}
          send={demo.send}
        />
      ))}
    </Demo>
  );
}

function LiveSupportSheet() {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Demo
      label="SupportSheet"
      note="« Contacter le support » de ConnectionErrorScreen (ERR_AUTH_ACCOUNT_ALREADY_LINKED), puis les deux autres origines (titre, texte et exemple du message adaptés, sans code). Envoi simulé : remplir email et message, puis Envoyer. Le code et le réseau sont joints au message. Erreur retry → « Réessayer » ; erreur back → « Modifier mon message »."
    >
      <div className="flex flex-col gap-3">
        {SUPPORT_DEMOS.map((demo) => (
          <SecondaryButton key={demo.key} backdrop="page" onClick={() => setOpen(demo.key)}>
            {demo.label}
          </SecondaryButton>
        ))}
      </div>
      {SUPPORT_DEMOS.map((demo) => (
        <SupportSheet
          key={demo.key}
          open={open === demo.key}
          onOpenChange={(next) => setOpen(next ? demo.key : null)}
          context={{ code: 'ERR_AUTH_ACCOUNT_ALREADY_LINKED', network: 'twitter' }}
          defaultEmail={demo.key === 'sent' ? 'vous@exemple.fr' : null}
          send={demo.send}
        />
      ))}
      <div className="flex flex-col gap-3">
        <SecondaryButton backdrop="page" onClick={() => setOpen('origin-about')}>
          origin=about — « Contacter l’équipe » de la carte « À propos » (barre desktop)
        </SecondaryButton>
        <SecondaryButton backdrop="page" onClick={() => setOpen('origin-contact')}>
          origin=contact — Réglages › À propos, « ici » des Mentions légales
        </SecondaryButton>
      </div>
      {(['about', 'contact'] as const).map((origin) => (
        <SupportSheet
          key={origin}
          open={open === `origin-${origin}`}
          onOpenChange={(next) => setOpen(next ? `origin-${origin}` : null)}
          origin={origin}
          defaultEmail="vous@exemple.fr"
          send={SUPPORT_DEMOS[0].send}
        />
      ))}
    </Demo>
  );
}

// Chaque section de thème monte SA sheet, pour la même raison que les modales.
function LiveSheet({ theme }: { theme: Theme }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [nonModalOpen, setNonModalOpen] = useState(false);

  return (
    <div className="flex flex-col gap-6 rounded-sheet border-control border-dashed border-strong p-6 text-on-bg">
      <Demo
        label="BottomSheet + BottomCard → BottomCardError"
        note="Focus piégé, Échap (ferme d'abord la liste de suggestions si elle est ouverte), clic sur le voile, scroll interne. Sur mobile, ouvrir le clavier : la sheet remonte au-dessus. Se connecter bascule sur la carte d'erreur, Réessayer revient."
      >
        <PrimaryButton
          onClick={() => {
            setFailed(false);
            setOpen(true);
          }}
        >
          Ouvrir la sheet {THEME_TITLES[theme]}
        </PrimaryButton>
      </Demo>
      <BottomSheet open={open} onOpenChange={setOpen} label="Connexion à Mastodon">
        {failed ? (
          <BottomCardError
            code="ERR_MASTO_INSTANCE_UNREACHABLE"
            title="Instance injoignable"
            codeLabel="N° d'erreur"
            copyLabel="Copier"
            copiedLabel="Code copié"
            actionLabel="Réessayer"
            onRetry={() => setFailed(false)}
            backLabel="Retour"
            onBack={() => setFailed(false)}
          >
            <p>Votre instance n’a pas répondu. Veuillez réessayer dans quelques instants.</p>
            <ThemeWitness theme={theme} />
          </BottomCardError>
        ) : (
          <FieldCardDemo card={FIELD_CARDS[0]} onSubmit={() => setFailed(true)} />
        )}
      </BottomSheet>

      <Demo
        label="modal={false}"
        note="Panneau permanent, comme sur la Landing : pas de voile, pas de piège à focus, pas de prise de focus à l'ouverture. La page derrière reste cliquable, défilable et lue par les lecteurs d'écran. Tab sort de la sheet et revient dans la page."
      >
        <PrimaryButton onClick={() => setNonModalOpen((isOpen) => !isOpen)}>
          {nonModalOpen ? 'Fermer' : 'Ouvrir'} la sheet non modale {THEME_TITLES[theme]}
        </PrimaryButton>
      </Demo>
      <BottomSheet
        open={nonModalOpen}
        onOpenChange={setNonModalOpen}
        modal={false}
        dismissible={false}
        label="Sheet non modale"
      >
        <div className="flex flex-col gap-4">
          <p className="font-body text-body leading-copy text-default">
            La page derrière reste utilisable : le bouton qui a ouvert cette sheet la referme.
          </p>
          <ThemeWitness theme={theme} />
          <PrimaryButton fullWidth onClick={() => setNonModalOpen(false)}>
            Fermer
          </PrimaryButton>
        </div>
      </BottomSheet>

      <LiveSupportSheet />
      <LiveDataExportSheet />
      <LiveIdentityChoices />
    </div>
  );
}

/* ── Galerie d'un thème ───────────────────────────────────────────────────── */

function ThemeGallery({ theme, group }: { theme: Theme; group: GroupId }) {
  return (
    <section data-theme={theme} className="bg-page font-body text-on-bg">
      <div className="flex flex-col gap-12 px-4 py-10 sm:px-8">
        <div className="flex flex-col gap-2">
          <p className="font-display text-label leading-flat uppercase text-brand">data-theme={theme}</p>
          <h2 className="font-display text-headline leading-flat text-on-bg">{THEME_TITLES[theme]}</h2>
          <p className="font-body text-body leading-copy text-on-bg">{THEME_NOTES[theme]}</p>
        </div>

        {group === 'primitives' && (
          <>
            <PrimitiveSection
              title="PrimaryButton"
              source="Figma 1:2387"
              caption="Libellé blanc sur la couleur de marque dans les deux thèmes : même rendu sur la page et sur la sheet."
            >
              <Backdrops>
                <ButtonStates Button={PrimaryButton} />
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="SecondaryButton"
              source="Figma 1:2391"
              caption="Son fond est translucide : la prop backdrop dit au bouton sur quoi il est posé. Par défaut (surface) le libellé reste en text-title ; avec page il passe en text-on-bg, clair en dark. Ici chaque exemplaire reçoit le backdrop de son fond."
            >
              <Backdrops>
                <ButtonStates Button={SecondaryButtonOnBackdrop} />
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="TextLink"
              source="Figma 1:2423"
              caption="Ligne autonome de 44px, jamais un mot dans une phrase. Sur le fond de page dark, la couleur du lien passe sous le seuil AA."
            >
              <Backdrops>
                <TextLinkStates />
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="Field"
              source="Figma 1:1785"
              caption="Vide, rempli et focus viennent du CSS, pas d'une prop : cliquer dans un champ pour voir le focus. Le libellé et l'aide sont posés sur le fond, pas dans le champ : avec backdrop page ils passent en text-on-bg, clair en dark. Ici chaque exemplaire reçoit le backdrop de son fond."
            >
              <Backdrops>
                <FieldStates />
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="Toast"
              source="Figma 1:1672 et 1:1678"
              caption="Toujours sombre, dans les deux thèmes : les quatre blocs sont identiques, c'est voulu. Purement présentationnel, posé ici dans le flux."
            >
              <Backdrops>
                <ToastStates />
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="ErrorModal"
              source="Figma 1:2456"
              caption="La modale est portalisée dans le body : elle doit malgré tout s'ouvrir dans le thème de CETTE section. Le témoin bg-page affiché dans la modale le prouve."
            >
              <ModalStates theme={theme} />
            </PrimitiveSection>

            <PrimitiveSection
              title="ProgressBar"
              source="Figma 1:2448"
              caption="Pensée pour le fond de page. En dark, la piste est blanche : sur la sheet, elle aussi blanche, seul le remplissage se voit encore."
            >
              <Backdrops>
                <ProgressStates />
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="Spinner"
              source="Aucun node Figma"
              caption="Glyphe interne des deux boutons, décoratif, couleur héritée. La rotation s'arrête si le système demande moins d'animations."
            >
              <Backdrops>
                <Demo label="size=sm">
                  <Spinner size="sm" />
                </Demo>
                <Demo label="size=md (défaut)">
                  <Spinner />
                </Demo>
              </Backdrops>
            </PrimitiveSection>

            <PrimitiveSection
              title="BottomSheet"
              source="Figma 1:1807 et 1:1684"
              caption="Conteneur sur Radix Dialog, portalisé comme ErrorModal : il doit s'ouvrir dans le thème de CETTE section. La sheet est claire dans les deux thèmes, seul le voile change. Sa variante dans le flux, BottomSheetPanel, porte les cartes des deux sections suivantes."
            >
              <LiveSheet theme={theme} />
            </PrimitiveSection>
          </>
        )}

        {group === 'onboarding' && (
          <>
            <PrimitiveSection
              title="BottomCard"
              source="Figma 1:6724, 1:6726, 1:6749, 1:6751, 1:6757, 1:6886 (dark) — 1:10330, 1:10543, 1:10348, 1:10365, 1:10527 (light)"
              caption="Un composant, une prop platform. Posées ici dans une fausse sheet pour être comparées ; tous les textes viennent des props."
            >
              <PlatformCards />
            </PrimitiveSection>

            <PrimitiveSection
              title="BottomCardError"
              source="Figma 1:6753, 1:6755 (dark) — 1:10495, 1:10511 (light)"
              caption="recovery est lu dans ERROR_RECOVERY[code]. Le code est toujours affiché, en mono, copiable."
            >
              <ErrorCards />
            </PrimitiveSection>

            <PrimitiveSection
              title="NetworkCard et OnboardingHeader"
              source="Figma 1:3866 (dark), 1:10100 (light) — header 1:1911, 1:7276"
              caption="Écran 2, choix du réseau. Seul le repos est dessiné ; hover, focus, pressed et déjà lié sont conçus ici."
            >
              <NetworkCards />
            </PrimitiveSection>

            <PrimitiveSection
              title="SourceResultRow et AccountAvatar"
              source="Figma 1:3868 (dark), 1:7446 (light) — seul « 16 % » est dessiné"
              caption="Écran Résultat : une ligne par source. Les autres cas (0 %, aucun contact, partiel, échec) sont conçus ici."
            >
              <ResultRows />
            </PrimitiveSection>
          </>
        )}

        {group === 'shell' && (
          <>
            <PrimitiveSection
              title="NavTab et overlay de position"
              source="Figma 1:1420 (NavTab, dark) et 1:9444 (light) — LoadingPosition 1:2427, 1:2448 ; écrans 1:5500 / 1:10188, puis 1:7618"
              caption="Shell de l'app v3. Hover, focus et « aucun actif » conçus ici ; la pastille de notification n'est pas reprise."
            >
              <AppShellParts />
            </PrimitiveSection>

            <PrimitiveSection
              title="Desktop : barre latérale et panneau de l’accueil (DK1)"
              source="Esquisses du 05/11, fichier des maquettes, section 124:7408 — D2 v2 134:8316 (rail 134:8980, panneau 134:9011)"
              caption="À partir de 1024px seulement : la barre remplace la NavTab, le panneau flotte sur la carte de l’accueil et contient le feed. Dark : l’esquisse ; light : déduit. Ici forcés visibles quelle que soit la largeur."
            >
              <DesktopParts />
            </PrimitiveSection>

            <PrimitiveSection
              title="Bandeau de fin de récupération"
              source="Non dessiné — la boîte du ToastFeed (75:7431) ; sheet d’erreur dérivée de modale-success (51:9979 / 51:12924)"
              caption="Posé en haut de l’app par le layout (AppSyncWatcher) : « en cours » au retour d’un détour ou d’un membre, puis la fin, une fois par job. Variantes."
            >
              <AppSyncBanners />
            </PrimitiveSection>

            <PrimitiveSection
              title="Réglages"
              source="Figma Settings_Main 36:8558 (dark) / 36:11754 (light) — Settings_Consent 36:9589 / 36:12821, Settings_Suivi 36:9607 / 36:12836"
              caption="Hover, focus, indisponible et message d'erreur conçus ici."
            >
              <SettingsParts />
            </PrimitiveSection>

            <PrimitiveSection
              title="Réglages — Votre historique"
              source="Non dessiné — dérivé des lignes des Réglages (SettingsRow) et des pastilles de Relations (51:5830)"
              caption="Filtres, une ligne par sorte d’entrée, erreur."
            >
              <HistoryParts />
            </PrimitiveSection>

            <PrimitiveSection
              title="Réglages — Mes signets"
              source="Non dessiné — esquisse « À voir avec David », page Feeds, cas 15 (26/11) ; icône BookmarkSimple (choisie le 26/11)"
              caption="Les cartes dans chaque état, les signets en attente, l’état vide."
            >
              <BookmarksParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'relations' && (
          <>
            <PrimitiveSection
              title="Relations"
              source="Figma Relations light 51:12294 / 51:12317 / 51:12337, dark 51:9405 / 51:9428 / 51:9448 — ContactRelation 51:5778, Tag-relation 51:5823, RelationTab 51:5830, SubHeader-relations 51:5842, Push-connect-network 51:12315, modale-success 51:12924, BottomSheetContentRelation 51:5711"
              caption="Variantes inventées (non dessinées)."
            >
              <RelationsParts />
            </PrimitiveSection>

            <PrimitiveSection
              title="Relations en commun"
              source="Non dessiné — dérivé de la liste de Relations (ContactRelation 51:5778) et de BottomSheetContentRelation 51:5711"
              caption="La case « Communs » en bouton ; la liste à la place du contenu de la carte : fin avec « et N autres », chargement, suite, erreurs."
            >
              <CommonRelationsParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'feeds' && (
          <>
            <PrimitiveSection
              title="Feeds"
              source="Figma Feeds dark 75:11123 / light 75:13896 — HeaderFeeds 75:7562, Tabs-Feeds 75:7490, ToastFeed 75:7431, EndFeed 75:7389, FeedPost 75:7498, PostActions 75:7513, SubHeader-relations Feed 75:7343"
              caption="Variantes inventées (non dessinées) et textes à choisir."
            >
              <FeedParts />
            </PrimitiveSection>

            <PrimitiveSection
              title="Filtrer par plateforme"
              source="Non dessiné — esquisse « À voir avec David », page Feeds, cas 18 (18/12) ; icône FunnelSimple"
              caption="Le rond « Plateformes » dans le feed et dans Relations, sa sheet à cases, le compteur filtré, les listes filtrées vides."
            >
              <NetworkFilterParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'recherche' && (
          <>
            <PrimitiveSection
              title="Recherche"
              source="Figma Search_Results dark 93:11330 / 93:11354, light 93:14927 / 93:14951 — BtnRecherche 93:8184, SearchField 93:8191, Cat-community 93:8144, Tabs-Feeds 93:8138"
              caption="Écarts à la maquette, états inventés (non dessinés) et variantes à choisir."
            >
              <SearchParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'carte' && (
          <>
            <PrimitiveSection
              title="Carte des communautés"
              source="Figma C — Vue clusters dark 93:9757 / light 93:12892 — pill-SCIENCES 93:9820, ActionDegreeSelector 93:6984, map-options 93:7012, ActionSwitchView 93:6852"
              caption="Écarts à la maquette et états inventés (non dessinés)."
            >
              <MapParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'discover' && (
          <>
            <PrimitiveSection
              title="Explorer incognito — /discover, la carte sans compte"
              source="Figma Vue incognito 93:10083 (mobile) ; desktop non dessiné"
              caption="Déclinaisons non dessinées (desktop, carte de chiffres sans feed, boutons retirés)."
            >
              <DiscoverParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'don' && (
          <>
            <PrimitiveSection
              title="Le don — « Soutenir GPS.social »"
              source="Entrée « Soutenir » : esquisse F1 173:9615 ; ligne des Réglages : M1 174:9051 ; page, sheet et badge non dessinés"
              caption="La page d’explication, la sheet « Autre → ISCPIF » avant la Fondation CNRS, le badge « Soutien » (carte de profil et aperçu des Réglages)."
            >
              <DonateParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'badge' && (
          <>
            <PrimitiveSection
              title="Le badge « Certifié » / « Vérifié »"
              source="Esquisse du fichier « À voir avec David », page 271:268 (07/12) ; non dessiné par David"
              caption="À côté du nom d’un membre, partout où il s’affiche ; touché, une sheet qui dit qui a certifié ou vérifié, et quel domaine."
            >
              <BadgeParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'avis' && (
          <>
            <PrimitiveSection
              title="L’avis des beta testeurs — « Donner mon avis »"
              source="Non dessiné — pastilles du signalement, barre de progression de l’onboarding, bandeau de la récupération"
              caption="La page à chaque étape, les écrans « Merci », l’erreur d’envoi, le bandeau, la ligne des Réglages, l’entrée de la barre. Sur la beta seulement (NEXT_PUBLIC_BETA_SURVEY)."
            >
              <SurveyParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'invitation' && (
          <>
            <PrimitiveSection
              title="Inviter son réseau — « Inviter mon réseau »"
              source="Non dessiné : esquisses (image A1, A3, A4 ; sheet C, D, E ; bandeau G ; entrées F1, F2, F3)"
              caption="L’image dessinée par next/og (données fictives, /api/dev/invite-image), la sheet Publier en mode invitation dans ses états, le bandeau, les trois entrées."
            >
              <InviteParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'tutoriel' && (
          <>
            <PrimitiveSection
              title="Le tutoriel — les astuces et « Comment ça marche »"
              source="Non dessiné — esquisses de la session (10/12) : la bulle, les astuces mobile et desktop, les Réglages, la page « Comment ça marche »"
              caption="La bulle d’une astuce et ses états, les neuf astuces, l’interrupteur « Tutoriel d’utilisation », la page « Comment ça marche » (app et sans compte)."
            >
              <TutorialParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'migration' && (
          <>
            <PrimitiveSection
              title="Le bandeau migration — OpenPortability devient gps.social"
              source="Non dessiné — retours du designer du 20/11 ; le verre du panneau desktop, la famille des sheets Publier / Signaler / Contacter"
              caption="La proposition C : une petite carte (HelloQuitteX → OpenPortability → gps.social) en haut de /landing, toujours (sans croix) ; « En savoir plus » ouvre la sheet (la frise de B, les textes de A). Retirée à la main (MIGRATION_BANNER_ENABLED)."
            >
              <MigrationParts />
            </PrimitiveSection>
          </>
        )}

        {group === 'easter_egg' && (
          <>
            <PrimitiveSection
              title="Easter egg — la carte de profil de la développeuse"
              source="Non dessiné — même forme que Tag-relation 51:5823"
              caption="Proposition : sur la carte de profil du compte qui a codé l’application, « Développeuse de l’application » remplace la communauté. Deux looks à choisir."
            >
              <EasterEggParts />
            </PrimitiveSection>
          </>
        )}
      </div>
    </section>
  );
}

function GroupTabs({ current, onSelect }: { current: GroupId; onSelect: (group: GroupId) => void }) {
  return (
    <nav aria-label="Sections de la vitrine" className="sticky top-0 z-10 border-b-[0.5px] border-tab bg-page">
      <div className="flex items-center gap-2 overflow-x-auto px-4 py-3 sm:px-8">
        {GROUPS.map(({ id, label }) => {
          const pressed = id === current;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={pressed}
              onClick={() => onSelect(id)}
              className={clsx(
                'inline-flex min-h-9 shrink-0 items-center rounded-pill border-[0.5px] border-tab px-4 py-2 font-body text-label leading-[16px] font-medium whitespace-nowrap',
                'transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-interactive motion-reduce:transition-none',
                pressed ? 'bg-brand text-on-brand' : 'bg-surface-soft text-on-bg hover:bg-interactive/20',
              )}
            >
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function isGroupId(value: string): value is GroupId {
  return GROUPS.some((group) => group.id === value);
}

export default function ComponentsShowcase() {
  const [group, setGroup] = useState<GroupId>('primitives');

  // La section affichée suit l'ancre de l'URL (/dev/components#feeds) : un rechargement ou un
  // lien partagé rouvre la même.
  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
    if (isGroupId(fromHash)) setGroup(fromHash);
  }, []);

  function selectGroup(next: GroupId) {
    setGroup(next);
    window.history.replaceState(null, '', `#${next}`);
  }

  return (
    <div className="min-h-screen bg-page font-body text-on-bg">
      <header className="flex flex-col gap-2 px-4 py-10 sm:px-8">
        <p className="font-display text-label leading-flat uppercase text-brand">Onboarding v1</p>
        <h1 className="font-display text-display leading-flat text-on-bg">Primitives UI v3</h1>
        <p className="font-body text-body leading-copy text-on-bg">
          Source : <code className="font-display text-label">src/components/v3/ui</code>. Les mêmes classes rendent les deux thèmes, côte
          à côte sur grand écran, l'un sous l'autre sinon.
        </p>
        <p className="font-body text-body leading-copy text-on-bg">
          États non figés ici : hover et active se voient au pointeur, focus-visible à la touche Tab.
        </p>
        <TextLink as={Link} href="/dev/tokens">
          Voir les design tokens
        </TextLink>
      </header>

      <GroupTabs current={group} onSelect={selectGroup} />

      <div className="grid grid-cols-1 xl:grid-cols-2">
        {THEMES.map((theme) => (
          <ThemeGallery key={theme} theme={theme} group={group} />
        ))}
      </div>
    </div>
  );
}

/** L'écran « reprendre vos choix » d'un rattachement, interrupteurs vivants ; puis son état en erreur. */
function TransferChoicesDemo() {
  const choices = [
    { key: 'automatic_reconnect' as const, previous: true, current: false },
    { key: 'feed' as const, previous: false, current: true },
    { key: 'email_newsletter' as const, previous: true, current: false },
  ];
  const [values, setValues] = useState<Record<string, boolean>>(Object.fromEntries(choices.map((c) => [c.key, c.previous])));
  return (
    <>
      <Demo label="Reprendre vos choix" note="Pré-réglés sur l'ancien profil ; « Valider ces choix » passe chaque valeur par la route des Réglages (origine transfer), « Plus tard » ne change rien.">
        <SheetFrame>
          <TransferChoicesCard
            choices={choices}
            values={values}
            saving={false}
            error={null}
            onChange={(key, value) => setValues((prev) => ({ ...prev, [key]: value }))}
            onValidate={() => {}}
            onLater={() => {}}
          />
        </SheetFrame>
      </Demo>
      <Demo label="Reprendre vos choix — en erreur" note="Une route a refusé : le code dans la carte, « Réessayer », le support.">
        <SheetFrame>
          <TransferChoicesCard
            choices={choices}
            values={values}
            saving={false}
            error="ERR_NET_OFFLINE"
            onChange={() => {}}
            onValidate={() => {}}
            onLater={() => {}}
            support={<TextLink>Contacter le support</TextLink>}
          />
        </SheetFrame>
      </Demo>
    </>
  );
}

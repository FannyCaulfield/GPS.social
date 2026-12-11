'use client';

import { useEffect, useRef, useState } from 'react';

type Theme = 'light' | 'dark';

// Les classes sont écrites en toutes lettres : Tailwind ne génère que ce qu'il
// lit dans les sources, une classe construite par concaténation n'existerait pas.
type ColorToken = {
  token: string;
  utility: string;
  usage: string;
  // fond sur lequel poser l'échantillon d'un token de texte ou de bordure
  backdrop?: string;
};

type ColorGroup = {
  title: string;
  kind: 'bg' | 'text' | 'border';
  tokens: ColorToken[];
};

const COLOR_GROUPS: ColorGroup[] = [
  {
    title: 'Fonds et surfaces',
    kind: 'bg',
    tokens: [
      { token: '--color-bg', utility: 'bg-page', usage: 'Fond de page' },
      { token: '--color-surface', utility: 'bg-surface', usage: 'Bottom sheet, modale, champ en saisie' },
      { token: '--color-surface-raised', utility: 'bg-surface-raised', usage: 'Cartes, liste de suggestions, champ rempli' },
      { token: '--color-surface-sunken', utility: 'bg-surface-sunken', usage: "Tuile d'icône" },
      { token: '--color-surface-inverse', utility: 'bg-surface-inverse', usage: 'Toasts, toujours sombres' },
      { token: '--color-field', utility: 'bg-field', usage: 'Fond du champ vide' },
      { token: '--color-glass', utility: 'bg-glass', usage: 'Bloc Stats translucide' },
      { token: '--color-overlay', utility: 'bg-overlay', usage: 'Voile derrière la modale' },
      { token: '--color-overlay-strong', utility: 'bg-overlay-strong', usage: 'Voile appuyé : la sheet de rédaction d’un post (05/11)' },
      { token: '--color-progress-track', utility: 'bg-progress-track', usage: 'Piste de la barre de progression' },
      { token: '--color-nav', utility: 'bg-nav', usage: "Barre d'onglets de l'app (NavTab)" },
      { token: '--color-rail', utility: 'bg-rail', usage: 'Desktop : barre latérale, verre (DK1, D2 v2 134:8980)' },
      { token: '--color-panel', utility: 'bg-panel', usage: 'Desktop : panneau de l’accueil, verre dépoli (DK1, D2 v2 134:9011)' },
      { token: '--color-panel-solid', utility: 'bg-page (sous [data-v3-panel])', usage: 'Desktop : en-tête collé dans le panneau (pastilles), sous le flou' },
      { token: '--color-tint-pill', utility: 'bg-tint-pill', usage: 'Desktop : pilule d’une sous-communauté sur la fiche teintée (DK2, D2 v2 134:9012)' },
      { token: '--color-tint-row', utility: 'bg-tint-row', usage: 'Desktop : ligne d’un compte influent sur la fiche teintée (DK2)' },
      { token: '--color-surface-soft', utility: 'bg-surface-soft', usage: 'Cartes des sous-pages de Réglages, sélecteur de thème' },
      { token: '--color-search-active', utility: 'bg-search-active', usage: 'Loupe de l’en-tête sur l’écran de recherche (BtnRecherche active)' },
      { token: '--color-switch-on', utility: 'bg-switch-on', usage: 'Piste du toggle activé' },
      { token: '--color-switch-off', utility: 'bg-switch-off', usage: 'Piste du toggle désactivé' },
      { token: '--color-avatar', utility: 'bg-avatar', usage: 'Fond de l’avatar à initiale (Réglages, Mon compte), identique en dark' },
      { token: '--color-map-label', utility: 'bg-map-label', usage: 'Carte : bulle de l’échelle choisie (ActionDegreeSelector), identique en dark' },
      { token: '--color-map-switch', utility: 'bg-map-switch', usage: 'Carte : fond de la bascule carte / liste (ActionSwitchView)' },
      { token: '--color-map-relation-missing', utility: 'bg-map-relation-missing', usage: 'Carte : relation pas encore retrouvée sur Bluesky / Mastodon (gris), lue par deck.gl' },
      { token: '--color-galaxy-top', utility: '.v3-galaxy', usage: 'Fond galaxie (GalaxyBackground, 13/11) : le haut, uni' },
      { token: '--color-galaxy-mid', utility: '.v3-galaxy', usage: 'Fond galaxie : le milieu du dégradé' },
      { token: '--color-galaxy-bottom', utility: '.v3-galaxy', usage: 'Fond galaxie : le bas du dégradé' },
      { token: '--color-galaxy-glow', utility: '.v3-galaxy', usage: 'Fond galaxie : le halo clair, en bas au centre' },
      { token: '--color-galaxy-shade', utility: '.v3-galaxy', usage: 'Fond galaxie : la nuit qui descend à droite' },
      { token: '--color-galaxy-star', utility: '.v3-galaxy', usage: 'Fond galaxie : les étoiles' },
      { token: '--color-galaxy-star-halo', utility: '.v3-galaxy', usage: 'Fond galaxie : le halo des deux grandes étoiles' },
    ],
  },
  {
    title: 'Marque, interaction, états',
    kind: 'bg',
    tokens: [
      { token: '--color-brand', utility: 'bg-brand', usage: "Bouton primaire, libellé d'étape, badge check" },
      { token: '--color-interactive', utility: 'bg-interactive', usage: 'Liens, bordure des cartes, focus, puces, progression' },
      { token: '--color-interactive-soft', utility: 'bg-interactive-soft', usage: 'Fond du bouton secondaire' },
      { token: '--color-interactive-faint', utility: 'bg-interactive-faint', usage: 'Capsule d’un compte influent (fiche de communauté)' },
      { token: '--color-platform-mastodon', utility: 'bg-platform-mastodon', usage: 'Tuile Mastodon de BottomCard (fond à 8 %)' },
      { token: '--color-platform-bluesky', utility: 'bg-platform-bluesky', usage: 'Tuile Bluesky de BottomCard (fond à 8 %)' },
      { token: '--color-platform-linkedin', utility: 'bg-platform-linkedin', usage: 'Tuile LinkedIn de BottomCard (fond à 12 %, glyphe « in »)' },
      { token: '--color-success', utility: 'bg-success', usage: 'ToastSuccess' },
      { token: '--color-error', utility: 'bg-error', usage: 'ToastError, ModalError' },
      { token: '--color-error-soft', utility: 'bg-error-soft', usage: "Pastille derrière l'icône d'erreur" },
    ],
  },
  {
    title: 'Palette des communautés — teinte N (graph.communities.hue, C6) ; 0 à 9 = communautés 0 à 9 du graphe du 03/11/2025 ; 12 à 17 provisoires (M2, 22/07) ; à valider',
    kind: 'bg',
    tokens: [
      { token: '--color-hue-0', utility: 'bg-hue-0', usage: 'Jeux vidéo (Gaming) — Category 5' },
      { token: '--color-hue-1', utility: 'bg-hue-1', usage: 'Climat & science (Climate & Science) — choisie, ≠ success' },
      { token: '--color-hue-2', utility: 'bg-hue-2', usage: 'Économie & tech (Business & Tech) — choisie, ≠ error' },
      { token: '--color-hue-3', utility: 'bg-hue-3', usage: 'Actualité & politique (News & Politics) — Category 3' },
      { token: '--color-hue-4', utility: 'bg-hue-4', usage: 'LGBTQIA+ — Category 7 éclaircie' },
      { token: '--color-hue-5', utility: 'bg-hue-5', usage: 'Médias hispanophones (Spanish Media) — choisie' },
      { token: '--color-hue-6', utility: 'bg-hue-6', usage: 'Médias français (French Media) — Category 2' },
      { token: '--color-hue-7', utility: 'bg-hue-7', usage: 'Recherche (Research) — Category 4' },
      { token: '--color-hue-8', utility: 'bg-hue-8', usage: 'Contenus adultes (Adult Content) — choisie' },
      { token: '--color-hue-9', utility: 'bg-hue-9', usage: 'Musique & arts (Music & Arts) — Category 6' },
      { token: '--color-hue-10', utility: 'bg-hue-10', usage: 'Lime — choisie (C6), une 11e communauté après un recalcul' },
      { token: '--color-hue-11', utility: 'bg-hue-11', usage: 'Bleu-gris — choisi (C6), une 12e communauté après un recalcul' },
      { token: '--color-hue-12', utility: 'bg-hue-12', usage: 'Olive — provisoire (M2), une 13e communauté (graphe du 22/07)' },
      { token: '--color-hue-13', utility: 'bg-hue-13', usage: 'Sable — provisoire (M2), une 14e communauté (graphe du 22/07)' },
      { token: '--color-hue-14', utility: 'bg-hue-14', usage: 'Lilas — provisoire (M2), une 15e communauté (graphe du 22/07)' },
      { token: '--color-hue-15', utility: 'bg-hue-15', usage: 'Bordeaux — provisoire (M2), une 16e communauté (graphe du 22/07)' },
      { token: '--color-hue-16', utility: 'bg-hue-16', usage: 'Gris perle — provisoire (M2), une 17e communauté (graphe du 22/07)' },
      { token: '--color-hue-17', utility: 'bg-hue-17', usage: 'Terre de Sienne — provisoire (M2), une 18e communauté (graphe du 22/07)' },
    ],
  },
  {
    title: 'Texte des étiquettes de communauté',
    kind: 'text',
    tokens: [
      { token: '--color-text-on-hue-0', utility: 'text-on-hue-0', usage: 'Étiquette sur la teinte 0', backdrop: 'bg-hue-0' },
      { token: '--color-text-on-hue-1', utility: 'text-on-hue-1', usage: 'Étiquette sur la teinte 1', backdrop: 'bg-hue-1' },
      { token: '--color-text-on-hue-2', utility: 'text-on-hue-2', usage: 'Étiquette sur la teinte 2', backdrop: 'bg-hue-2' },
      { token: '--color-text-on-hue-3', utility: 'text-on-hue-3', usage: 'Étiquette sur la teinte 3', backdrop: 'bg-hue-3' },
      { token: '--color-text-on-hue-4', utility: 'text-on-hue-4', usage: 'Étiquette sur la teinte 4', backdrop: 'bg-hue-4' },
      { token: '--color-text-on-hue-5', utility: 'text-on-hue-5', usage: 'Étiquette sur la teinte 5', backdrop: 'bg-hue-5' },
      { token: '--color-text-on-hue-6', utility: 'text-on-hue-6', usage: 'Étiquette sur la teinte 6', backdrop: 'bg-hue-6' },
      { token: '--color-text-on-hue-7', utility: 'text-on-hue-7', usage: 'Étiquette sur la teinte 7', backdrop: 'bg-hue-7' },
      { token: '--color-text-on-hue-8', utility: 'text-on-hue-8', usage: 'Étiquette sur la teinte 8', backdrop: 'bg-hue-8' },
      { token: '--color-text-on-hue-9', utility: 'text-on-hue-9', usage: 'Étiquette sur la teinte 9', backdrop: 'bg-hue-9' },
      { token: '--color-text-on-hue-10', utility: 'text-on-hue-10', usage: 'Étiquette sur la teinte 10', backdrop: 'bg-hue-10' },
      { token: '--color-text-on-hue-11', utility: 'text-on-hue-11', usage: 'Étiquette sur la teinte 11', backdrop: 'bg-hue-11' },
      { token: '--color-text-on-hue-12', utility: 'text-on-hue-12', usage: 'Étiquette sur la teinte 12', backdrop: 'bg-hue-12' },
      { token: '--color-text-on-hue-13', utility: 'text-on-hue-13', usage: 'Étiquette sur la teinte 13', backdrop: 'bg-hue-13' },
      { token: '--color-text-on-hue-14', utility: 'text-on-hue-14', usage: 'Étiquette sur la teinte 14', backdrop: 'bg-hue-14' },
      { token: '--color-text-on-hue-15', utility: 'text-on-hue-15', usage: 'Étiquette sur la teinte 15', backdrop: 'bg-hue-15' },
      { token: '--color-text-on-hue-16', utility: 'text-on-hue-16', usage: 'Étiquette sur la teinte 16', backdrop: 'bg-hue-16' },
      { token: '--color-text-on-hue-17', utility: 'text-on-hue-17', usage: 'Étiquette sur la teinte 17', backdrop: 'bg-hue-17' },
      { token: '--color-text-on-map-label', utility: 'text-on-map-label', usage: 'Carte : texte de la bulle de l’échelle choisie', backdrop: 'bg-map-label' },
    ],
  },
  {
    title: 'Relations',
    kind: 'bg',
    tokens: [
      { token: '--color-reconnect-on', utility: 'bg-reconnect-on', usage: 'Prise « branchée » de l’en-tête (reconnexion automatique active)' },
      { token: '--color-platform-x', utility: 'bg-platform-x', usage: 'Pastille X des icônes réseau' },
      { token: '--color-platform-youtube', utility: 'bg-platform-youtube', usage: 'Pastille YouTube des icônes réseau (réservé)' },
    ],
  },
  {
    title: 'Texte',
    kind: 'text',
    tokens: [
      { token: '--color-text-on-bg', utility: 'text-on-bg', usage: 'Texte posé sur le fond de page', backdrop: 'bg-page' },
      { token: '--color-text-on-bg-muted', utility: 'text-on-bg-muted', usage: 'Titres de section et sous-textes des Réglages', backdrop: 'bg-page' },
      { token: '--color-text-on-bg-accent', utility: 'text-on-bg-accent', usage: 'Étape cochée, overlay de position', backdrop: 'bg-page' },
      { token: '--color-text-on-bg-subtle', utility: 'text-on-bg-subtle', usage: 'Étape à venir, overlay de position', backdrop: 'bg-page' },
      { token: '--color-text-nav-active', utility: 'text-nav-active', usage: 'Onglet actif de la NavTab', backdrop: 'bg-brand' },
      { token: '--color-tint-text', utility: 'text-tint', usage: 'Desktop : textes de la fiche du panneau (bleu nuit, en light comme en dark : la fiche est blanche ; DK2, 06/11)', backdrop: 'bg-hue-0' },
      { token: '--color-tint-text-muted', utility: 'text-tint-muted', usage: 'Desktop : libellés de la fiche teintée (DK2)', backdrop: 'bg-hue-0' },
      { token: '--color-text-title', utility: 'text-title', usage: 'Titres sur surface, bouton secondaire', backdrop: 'bg-surface' },
      { token: '--color-text', utility: 'text-default', usage: 'Texte courant', backdrop: 'bg-surface' },
      { token: '--color-text-strong', utility: 'text-strong', usage: "Texte des champs, paragraphe d'info", backdrop: 'bg-surface' },
      { token: '--color-text-subtle', utility: 'text-subtle', usage: 'Texte atténué, descriptions', backdrop: 'bg-surface' },
      { token: '--color-text-on-brand', utility: 'text-on-brand', usage: 'Libellé du bouton primaire', backdrop: 'bg-brand' },
      { token: '--color-text-on-inverse', utility: 'text-on-inverse', usage: 'Titre de toast', backdrop: 'bg-surface-inverse' },
      { token: '--color-text-on-inverse-subtle', utility: 'text-on-inverse-subtle', usage: 'Corps de toast', backdrop: 'bg-surface-inverse' },
    ],
  },
  {
    title: 'Bordures',
    kind: 'border',
    tokens: [
      { token: '--color-border', utility: 'border-default', usage: 'Bordure du champ vide', backdrop: 'bg-field' },
      { token: '--color-border-strong', utility: 'border-strong', usage: 'Bordure du champ rempli', backdrop: 'bg-surface-raised' },
      { token: '--color-border-rule', utility: 'border-rule', usage: 'Filets de la fiche de communauté' },
      { token: '--color-glass-border', utility: 'border-glass', usage: 'Bordure du bloc Stats', backdrop: 'bg-glass' },
      { token: '--color-interactive', utility: 'border-interactive', usage: 'Bordure des cartes, focus du champ', backdrop: 'bg-surface-raised' },
      { token: '--color-nav-border', utility: 'border-nav', usage: 'Liseré haut de la NavTab', backdrop: 'bg-nav' },
      { token: '--color-rail-border', utility: 'border-rail', usage: 'Desktop : liseré droit de la barre latérale', backdrop: 'bg-rail' },
      { token: '--color-panel-border', utility: 'border-panel', usage: 'Desktop : contour du panneau de l’accueil', backdrop: 'bg-panel' },
      { token: '--color-reading-ring', utility: 'border-reading', usage: 'Desktop : bord du post lu du panneau (DK4, box-shadow) ; rose plein en dark', backdrop: 'bg-panel' },
      { token: '--color-reading-glow', utility: 'border-reading-glow', usage: 'Desktop : halo du post lu du panneau (DK4, box-shadow)', backdrop: 'bg-panel' },
      { token: '--color-tip', utility: 'bg-(--color-tip)', usage: 'La bulle d’une astuce (tutoriel, 10/12) : light, le fond des toasts ; dark, la surface violet nuit des sheets' },
      { token: '--color-tip-border', utility: 'border-(--color-tip-border)', usage: 'Le bord de la bulle d’une astuce (dark seulement)', backdrop: 'bg-(--color-tip)' },
      { token: '--color-tab-border', utility: 'border-tab', usage: 'Contour des onglets de Relations', backdrop: 'bg-surface-soft' },
      { token: '--color-map-control-border', utility: 'border-map-control', usage: 'Carte : bouton d’échelle au repos', backdrop: 'bg-surface-raised' },
      { token: '--color-text-on-bg-accent', utility: 'border-on-bg-accent', usage: 'Cadre du bloc « Connectez-vous » (Relations)', backdrop: 'bg-page' },
    ],
  },
];

const TYPE_SCALE = [
  { token: '--text-figure', utility: 'text-figure', font: 'font-body', usage: 'Pourcentage de l’écran Résultat', sample: '16 %' },
  { token: '--text-display', utility: 'text-display', font: 'font-display', usage: 'Accroche', sample: 'Prêt à explorer le web social ?' },
  { token: '--text-number', utility: 'text-number', font: 'font-display', usage: 'Chiffres de l’en-tête de Relations', sample: '57,7 M' },
  { token: '--text-card-title', utility: 'text-card-title', font: 'font-display', usage: 'Titre de carte, sous-pages de Réglages', sample: 'Programme de recherche du CNRS' },
  { token: '--text-avatar', utility: 'text-avatar', font: 'font-display', usage: 'Initiale de l’avatar (Réglages, Mon compte)', sample: 'F' },
  { token: '--text-app-title', utility: 'text-app-title', font: 'font-display', usage: 'Titre d’un onglet de l’app (max ; 20px sur petit écran)', sample: 'Mes relations' },
  { token: '--text-desktop-title', utility: 'text-desktop-title', font: 'font-display', usage: 'Titre d’une page desktop (Réglages, à partir de 1024px ; D10)', sample: 'Réglages' },
  { token: '--text-headline', utility: 'text-headline', font: 'font-display', usage: "Titre d'écran", sample: 'Votre compte X est connecté' },
  { token: '--text-stat', utility: 'text-stat', font: 'font-body', usage: 'Chiffres du bloc Stats', sample: '81 535 878' },
  { token: '--text-heading', utility: 'text-heading', font: 'font-display', usage: 'Titre de modale', sample: 'Compte déjà existant' },
  { token: '--text-cta', utility: 'text-cta', font: 'font-display', usage: 'Bouton primaire', sample: 'Calculer ma position' },
  { token: '--text-body', utility: 'text-body', font: 'font-body', usage: 'Texte courant', sample: 'Retrouvez vos abonnés et abonnements au même endroit' },
  { token: '--text-field', utility: 'text-field', font: 'font-display', usage: 'Champ, corps de modale', sample: 'mastodon.social' },
  { token: '--text-label', utility: 'text-label', font: 'font-display', usage: "Libellé d'étape, liens", sample: '1ER OBJECTIF (1/3)' },
  { token: '--text-caption', utility: 'text-caption', font: 'font-body', usage: 'Descriptions, corps de toast', sample: 'Connectez Bluesky ou Mastodon' },
  { token: '--text-micro', utility: 'text-micro', font: 'font-display', usage: 'Sur-titre de liste', sample: '1 COMPTE TROUVÉ' },
];

const RADII = [
  { token: '--radius-tag', utility: 'rounded-tag', usage: 'Étiquette de communauté (Relations)' },
  { token: '--radius-tile', utility: 'rounded-tile', usage: "Tuile d'icône" },
  { token: '--radius-field', utility: 'rounded-field', usage: 'Champ, toast, puce, suggestions' },
  { token: '--radius-card', utility: 'rounded-card', usage: 'Cartes, bloc Stats' },
  { token: '--radius-modal', utility: 'rounded-modal', usage: 'Modale' },
  { token: '--radius-panel', utility: 'rounded-panel', usage: 'Desktop : panneau de l’accueil (DK1)' },
  { token: '--radius-sheet', utility: 'rounded-sheet', usage: 'Bottom sheet (rounded-t-sheet)' },
  { token: '--radius-pill', utility: 'rounded-pill', usage: 'Boutons, avatar, badge, progression' },
];

const SHADOWS = [
  { token: '--shadow-sheet', utility: 'shadow-sheet', usage: 'Bottom sheet, dans les deux thèmes' },
  { token: '--shadow-dropdown', utility: 'shadow-dropdown', usage: 'Liste de suggestions' },
  { token: '--shadow-field-glow', utility: 'shadow-field-glow', usage: 'Halo du champ de recherche en saisie' },
  { token: '--shadow-modal', utility: 'shadow-modal', usage: 'Modale' },
  { token: '--shadow-panel', utility: 'shadow-panel', usage: 'Desktop : panneau de l’accueil (DK1)' },
  { token: '--shadow-map-switch', utility: 'shadow-map-switch', usage: 'Carte : creux de la bascule carte / liste' },
];

const ALL_TOKENS = [
  ...COLOR_GROUPS.flatMap((group) => group.tokens.map((t) => t.token)),
  ...TYPE_SCALE.map((t) => t.token),
  ...RADII.map((t) => t.token),
  ...SHADOWS.map((t) => t.token),
  '--leading-flat',
  '--leading-copy',
  '--drop-shadow-glow',
  '--blur-glass',
  '--blur-rail',
  '--blur-panel',
  '--border-width-control',
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-display text-heading leading-flat text-on-bg">{title}</h2>
      {children}
    </section>
  );
}

function TokenMeta({ token, utility, value, usage }: { token: string; utility: string; value?: string; usage: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <code className="font-display text-label leading-flat text-title break-all">{utility}</code>
      <code className="font-display text-micro leading-flat text-subtle break-all">{token}</code>
      <code className="font-display text-micro leading-flat text-strong break-all">{value || '…'}</code>
      <p className="font-body text-caption leading-copy text-default">{usage}</p>
    </div>
  );
}

export default function TokensShowcase() {
  const [theme, setTheme] = useState<Theme>('light');
  const [values, setValues] = useState<Record<string, string>>({});
  const rootRef = useRef<HTMLDivElement>(null);

  // Valeurs lues sur l'élément qui porte data-theme : la page ne recopie aucune
  // valeur de tokens.css, elle affiche ce que le navigateur résout.
  useEffect(() => {
    if (!rootRef.current) return;
    const styles = getComputedStyle(rootRef.current);
    const next: Record<string, string> = {};
    for (const token of ALL_TOKENS) {
      next[token] = styles.getPropertyValue(token).trim();
    }
    setValues(next);
  }, [theme]);

  return (
    <div ref={rootRef} data-theme={theme} className="min-h-screen bg-page font-body text-on-bg">
      <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 py-10 sm:px-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <p className="font-display text-label leading-flat uppercase text-brand">Onboarding v1</p>
            <h1 className="font-display text-display leading-flat text-on-bg">Design tokens</h1>
            <p className="font-body text-body leading-copy text-on-bg">
              Source : <code className="font-display text-label">src/app/tokens.css</code>
            </p>
          </div>

          <div className="flex rounded-pill border-control border-interactive bg-interactive-soft p-1" role="group" aria-label="Thème">
            {(['light', 'dark'] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={theme === option}
                onClick={() => setTheme(option)}
                className={
                  theme === option
                    ? 'rounded-pill bg-brand px-5 py-2 font-display text-label leading-flat text-on-brand'
                    : 'rounded-pill px-5 py-2 font-display text-label leading-flat text-title'
                }
              >
                {option === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </header>

        {COLOR_GROUPS.map((group) => (
          <Section key={group.title} title={group.title}>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {group.tokens.map((color) => (
                <div key={color.utility} className="flex gap-4 rounded-card bg-surface-raised p-4 shadow-sheet">
                  {group.kind === 'bg' && (
                    // bg-page sous l'échantillon : les couleurs translucides se lisent sur le vrai fond
                    <div className="size-16 shrink-0 overflow-hidden rounded-field border border-strong bg-page">
                      <div className={`size-full ${color.utility}`} />
                    </div>
                  )}
                  {group.kind === 'text' && (
                    <div className={`flex size-16 shrink-0 items-center justify-center rounded-field border border-strong ${color.backdrop}`}>
                      <span className={`font-display text-stat leading-flat ${color.utility}`}>Aa</span>
                    </div>
                  )}
                  {group.kind === 'border' && (
                    <div className="flex size-16 shrink-0 items-center justify-center rounded-field bg-page">
                      <div className={`size-12 rounded-tile border-2 ${color.backdrop} ${color.utility}`} />
                    </div>
                  )}
                  <TokenMeta token={color.token} utility={color.utility} value={values[color.token]} usage={color.usage} />
                </div>
              ))}
            </div>
          </Section>
        ))}

        <Section title="Polices">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="flex flex-col gap-3 rounded-card bg-surface-raised p-6 shadow-sheet">
              <TokenMeta token="--font-display" utility="font-display" value="Fragment Mono 400" usage="Titres, boutons, labels, liens, champs" />
              <p className="font-display text-headline leading-flat text-title">Portez vos abonnés 0123456789</p>
            </div>
            <div className="flex flex-col gap-3 rounded-card bg-surface-raised p-6 shadow-sheet">
              <TokenMeta token="--font-body" utility="font-body" value="General Sans 400 · 500 · 600 · 700" usage="Texte courant" />
              <p className="font-body text-stat leading-flat font-normal text-title">Regular 400 — Portez vos abonnés</p>
              <p className="font-body text-stat leading-flat font-medium text-title">Medium 500 — Portez vos abonnés</p>
              <p className="font-body text-stat leading-flat font-semibold text-title">Semibold 600 — Portez vos abonnés</p>
              <p className="font-body text-stat leading-flat font-bold text-title">Bold 700 — Portez vos abonnés</p>
            </div>
          </div>
        </Section>

        <Section title="Échelle typographique">
          <div className="flex flex-col divide-y divide-strong rounded-card bg-surface-raised px-6 shadow-sheet">
            {TYPE_SCALE.map((size) => (
              <div key={size.utility} className="grid grid-cols-1 items-baseline gap-2 py-4 md:grid-cols-[14rem_1fr]">
                <TokenMeta token={size.token} utility={size.utility} value={values[size.token]} usage={size.usage} />
                <p className={`leading-flat text-title ${size.font} ${size.utility}`}>{size.sample}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Interligne">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="flex flex-col gap-3 rounded-card bg-surface-raised p-6 shadow-sheet">
              <TokenMeta token="--leading-flat" utility="leading-flat" value={values['--leading-flat']} usage="Toute la maquette est à 100 %" />
              <p className="font-display text-cta leading-flat text-title">
                Importation de vos contacts réseaux en cours, le temps de chargement peut prendre plusieurs minutes.
              </p>
            </div>
            <div className="flex flex-col gap-3 rounded-card bg-surface-raised p-6 shadow-sheet">
              <TokenMeta token="--leading-copy" utility="leading-copy" value={values['--leading-copy']} usage="Corps de toast et de modale" />
              <p className="font-body text-field leading-copy text-default">
                Compte déjà existant, veuillez vous connecter avec ce compte. Vous pouvez continuer à ajouter des réseaux pendant que
                l'importation s'effectue.
              </p>
            </div>
          </div>
        </Section>

        <Section title="Radius">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {RADII.map((radius) => (
              <div key={radius.utility} className="flex flex-col gap-4 rounded-card bg-surface-raised p-4 shadow-sheet">
                <div className={`h-20 w-full border-2 border-interactive bg-interactive-soft ${radius.utility}`} />
                <TokenMeta token={radius.token} utility={radius.utility} value={values[radius.token]} usage={radius.usage} />
              </div>
            ))}
          </div>
        </Section>

        <Section title="Ombres et effets">
          <div className="grid grid-cols-1 gap-8 rounded-card bg-surface p-8 sm:grid-cols-2 lg:grid-cols-3">
            {SHADOWS.map((shadow) => (
              <div key={shadow.utility} className={`rounded-card bg-surface-raised p-4 ${shadow.utility}`}>
                <TokenMeta token={shadow.token} utility={shadow.utility} value={values[shadow.token]} usage={shadow.usage} />
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="flex flex-col gap-4 rounded-card bg-surface-inverse p-6">
              <p className="font-display text-display leading-flat text-brand drop-shadow-glow">GPS</p>
              <div className="flex flex-col gap-1">
                <code className="font-display text-label leading-flat text-on-inverse">drop-shadow-glow</code>
                <code className="font-display text-micro leading-flat text-on-inverse-subtle break-all">{values['--drop-shadow-glow'] || '…'}</code>
                <p className="font-body text-caption leading-copy text-on-inverse-subtle">Halo du logo</p>
              </div>
            </div>

            <div className="relative flex min-h-40 items-end overflow-hidden rounded-card bg-page p-4">
              <p aria-hidden className="absolute inset-0 p-2 font-display text-stat leading-flat text-brand break-all">
                0123456789 0123456789 0123456789 0123456789 0123456789 0123456789
              </p>
              <div className="relative w-full rounded-card border border-glass bg-glass p-4 backdrop-blur-glass">
                <code className="font-display text-label leading-flat text-on-bg">backdrop-blur-glass · bg-glass · border-glass</code>
                <p className="font-body text-caption leading-copy text-on-bg">Bloc Stats — {values['--blur-glass'] || '…'}</p>
              </div>
            </div>

            <div className="flex flex-col gap-4 rounded-card bg-surface-raised p-6 shadow-sheet">
              <div className="h-12 rounded-field border-control border-interactive bg-surface" />
              <TokenMeta token="--border-width-control" utility="border-control" value={values['--border-width-control']} usage="Champ, bouton secondaire" />
            </div>
          </div>
        </Section>
      </div>
    </div>
  );
}

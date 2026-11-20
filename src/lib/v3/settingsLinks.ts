/**
 * Liens des sous-pages des Réglages dont la cible n'est pas encore connue (décidé le 22/09 : les
 * éléments sont rendus, URL à fournir). Tant qu'une valeur est null, l'élément est affiché
 * et cliquable, sans lien (30/10 : le clic est mesuré sur la page du consentement CNRS).
 */
export const SETTINGS_LINKS: { cnrsLab: string | null; whyImportant: string | null } = {
  /** « LABORATOIRE CNRS INFO » (Settings_Consent 36:9589). */
  cnrsLab: null,
  /** « ⓘ Pourquoi c'est important ? » (bas de Settings_Consent et Settings_Suivi). */
  whyImportant: null,
};

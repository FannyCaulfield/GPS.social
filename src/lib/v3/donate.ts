import type { UmamiEvent } from './umami'

/**
 * Le don (10/11 et 13/11 ; état : `docs/etat/ETAT_don.md`) : une page d'explication
 * (`V3_APP_DONATE_PATH`), ouverte par l'entrée « Soutenir » de la barre desktop et la ligne
 * « Soutenir GPS.social » des Réglages ; son bouton ouvre une sheet qui dit comment flécher le don,
 * puis la page de don de la Fondation CNRS, dans un nouvel onglet.
 *
 * L'adresse est connue depuis le 13/11 : une constante, pas une variable d'environnement
 * (choix de la session, 13/11 : rien à poser au déploiement). L'ancre `#faire-un-don` mène au
 * formulaire.
 */
export const DONATION_URL = 'https://fondation-cnrs.org/faire-un-don-en-france/#faire-un-don'

/**
 * Pour que le don arrive à l'ISC-PIF (13/11) : dans le formulaire de la Fondation, « Je donne
 * pour : » → « Autre », puis, dans le champ « Précisez : » qui apparaît, ce texte. Les libellés du
 * formulaire sont ceux relevés sur la page de la Fondation le 13/11 ; s'ils changent, les textes
 * `v3Donate.sheet.*` suivent.
 */
export const DONATION_PURPOSE = 'ISCPIF'

/** Umami (13/11) : un nom par cas. */
export const DONATE_EVENTS = {
  rail: 'rail_donate_click',
  settings: 'settings_donate_click',
  sheetOpen: 'donate_sheet_open',
  platform: 'donate_platform_click',
  sheetCancel: 'donate_sheet_cancel',
  badgeContact: 'donate_badge_contact_click',
  closeClick: 'donate_close_click',
  closeEscape: 'donate_close_escape',
} as const satisfies Record<string, UmamiEvent>

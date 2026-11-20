/**
 * Amène `item` dans le champ de sa rangée qui défile en largeur (onglets de Relations, chips de la
 * recherche), au plus près, en gardant la marge de la rangée (`px-6`) visible. Seulement en
 * largeur : `scrollIntoView` ferait aussi défiler la page en hauteur, et remonterait la liste
 * quand l'en-tête collé est rentré. Déjà entièrement visible : rien ne bouge.
 */
const ROW_INSET_PX = 24;

export function revealInRow(row: HTMLElement | null, item: HTMLElement | null) {
  if (!row || !item) return;
  const rowBox = row.getBoundingClientRect();
  const box = item.getBoundingClientRect();
  if (box.left < rowBox.left + ROW_INSET_PX) row.scrollBy({ left: box.left - rowBox.left - ROW_INSET_PX });
  else if (box.right > rowBox.right - ROW_INSET_PX) row.scrollBy({ left: box.right - rowBox.right + ROW_INSET_PX });
}

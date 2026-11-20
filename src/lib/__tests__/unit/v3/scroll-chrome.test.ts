import { describe, expect, it } from 'vitest';
import {
  SCROLL_CHROME_BOTTOM_ZONE_PX,
  SCROLL_CHROME_THRESHOLD_PX,
  SCROLL_CHROME_TOP_ZONE_PX,
  nextScrollChrome,
  scrollChromeShown,
  type ScrollChromeState,
} from '@/lib/v3/scrollChrome';

const MAX = 5_000;
const BELOW_TOP = SCROLL_CHROME_TOP_ZONE_PX + 200;

/** Rejoue une suite de positions ; par défaut, la barre est visible et le geste part de la première. */
function replay(positions: number[], max = MAX, start: ScrollChromeState = scrollChromeShown(Math.max(positions[0] ?? 0, 0))) {
  return positions.reduce((state, top) => nextScrollChrome(state, { top, max }), start);
}

describe('nextScrollChrome — la barre part vers le bas, revient vers le haut', () => {
  it('part au défilement vers le bas au-delà du seuil', () => {
    expect(replay([BELOW_TOP, BELOW_TOP + SCROLL_CHROME_THRESHOLD_PX + 1]).hidden).toBe(true);
  });

  it('un petit mouvement sous le seuil ne la fait pas partir', () => {
    expect(replay([BELOW_TOP, BELOW_TOP + SCROLL_CHROME_THRESHOLD_PX]).hidden).toBe(false);
  });

  it('un lent défilement vers le bas finit par passer le seuil (compté depuis le début du geste)', () => {
    expect(replay([BELOW_TOP, BELOW_TOP + 3, BELOW_TOP + 6, BELOW_TOP + 9]).hidden).toBe(true);
  });

  it('revient au défilement vers le haut au-delà du seuil, compté depuis le point le plus bas', () => {
    const down = replay([BELOW_TOP, BELOW_TOP + 100, BELOW_TOP + 400]);
    expect(down.hidden).toBe(true);
    expect(replay([BELOW_TOP + 400 - SCROLL_CHROME_THRESHOLD_PX], MAX, down).hidden).toBe(true);
    expect(replay([BELOW_TOP + 400 - SCROLL_CHROME_THRESHOLD_PX - 1], MAX, down).hidden).toBe(false);
  });

  it('ne clignote pas sur un aller-retour de quelques pixels', () => {
    const hidden = replay([BELOW_TOP, BELOW_TOP + 50]);
    expect(replay([BELOW_TOP + 47, BELOW_TOP + 50, BELOW_TOP + 46, BELOW_TOP + 49], MAX, hidden).hidden).toBe(true);
  });

  it('toujours visible en haut de la liste', () => {
    const hidden = replay([BELOW_TOP, BELOW_TOP + 400]);
    expect(replay([SCROLL_CHROME_TOP_ZONE_PX], MAX, hidden).hidden).toBe(false);
    expect(replay([0, 40, 120]).hidden).toBe(false);
  });

  it('liste trop courte pour dépasser le haut : jamais cachée', () => {
    expect(replay([0, 50, 100], 100).hidden).toBe(false);
  });

  it('revient en bas de la liste : elle occupe la réserve, pas de vide sous le dernier élément', () => {
    const hidden = replay([BELOW_TOP, MAX - SCROLL_CHROME_BOTTOM_ZONE_PX - 1]);
    expect(hidden.hidden).toBe(true);
    expect(replay([MAX - SCROLL_CHROME_BOTTOM_ZONE_PX], MAX, hidden).hidden).toBe(false);
    expect(replay([MAX], MAX, hidden).hidden).toBe(false);
  });

  it('rebond de Safari iOS en bas : borné, elle reste visible sans clignoter', () => {
    const atBottom = replay([BELOW_TOP, MAX]);
    expect(atBottom.hidden).toBe(false);
    // Le rebond passe sous le bas puis y revient : la position bornée ne bouge pas.
    expect(replay([MAX + 60, MAX + 20, MAX], MAX, atBottom).hidden).toBe(false);
  });

  it('pas en bas tant que la suite se charge (revealAtEnd = false) : elle ne revient pas à chaque page', () => {
    const hidden = [BELOW_TOP, BELOW_TOP + 400, MAX].reduce((state, top) => nextScrollChrome(state, { top, max: MAX }, false), scrollChromeShown(BELOW_TOP));
    expect(hidden.hidden).toBe(true);
  });

  it('repart en remontant puis redescendant hors du bas', () => {
    const atBottom = replay([BELOW_TOP, MAX]);
    const up = replay([MAX - 600], MAX, atBottom);
    expect(up.hidden).toBe(false);
    expect(replay([MAX - 600 + SCROLL_CHROME_THRESHOLD_PX + 1], MAX, up).hidden).toBe(true);
  });

  it('rebond en haut (position négative) : visible, sans clignoter', () => {
    expect(replay([-40, -10, 0]).hidden).toBe(false);
  });
});

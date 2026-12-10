import { toMapSpace } from '@/lib/v3/map/view'

/**
 * L'image « ma place dans ma communauté » (10/12/2026, variante D « galaxie » choisie par Fanny ;
 * `docs/etat/ETAT_invitation.md`) : la mise en page, pure. Pas de bulles : un nuage de points comme sur
 * la carte — un amas par sous-communauté, posé là où est le disque de son calcul (085), tourné comme
 * la carte (`toMapSpace`) ; la photo à ma place (le « Vous » de `map/me`), son étiquette « Moi · ma
 * sous-communauté » ; les autres sous-communautés nommées en légende, sans se chevaucher (une légende
 * qui ne tient nulle part est retirée) ; d'autres communautés en lueurs dans les coins. Tout tiré d'une
 * graine fixe : les mêmes données donnent la même image.
 *
 * - `community` : ma communauté entière ;
 * - `sub` : un cran plus près, cadré sur ma sous-communauté (les voisines autour, ramenées au bord si
 *   elles sont loin) ;
 * - `outside` : hors de la carte, une galaxie de communautés autour du logo.
 * Toile 1200 × 675 : la moitié gauche pour la galaxie, la droite pour le texte.
 */

export const INVITE_IMAGE_WIDTH = 1200;
export const INVITE_IMAGE_HEIGHT = 675;

export type InviteImageKind = 'community' | 'sub' | 'outside';

/** Un point du nuage ; `tone` : 0 = la teinte, jusqu'à 1 = éclaircie vers le blanc ; `group` : −1 = ma communauté, sinon une autre teinte. */
export type InviteDot = { x: number; y: number; r: number; alpha: number; tone: number; group: number };

export type InviteLabel = { text: string; x: number; y: number; width: number };

export type InviteMe = { x: number; y: number; r: number; pill: { x: number; y: number; width: number; text: string } };

export type InviteImageLayout = {
  kind: InviteImageKind;
  dots: InviteDot[];
  /** La lueur de ma communauté (ou de ma sous-communauté), derrière les points. */
  glow: { x: number; y: number; r: number } | null;
  labels: InviteLabel[];
  me: InviteMe | null;
  /** A3 : le logo au centre de la galaxie. */
  logo: { x: number; y: number; width: number } | null;
  /** Le titre de droite (lignes coupées) et sa ligne d'en dessous. */
  title: string[];
  within: string | null;
};

/** Une sous-communauté : sa taille, le centre et le rayon de son disque (coordonnées du graphe) et son nom. */
export type InviteLayoutSub = { key: string; size: number; x: number; y: number; r: number; name: string | null };

export type InviteLayoutInput =
  | {
      kind: 'community';
      community: string;
      /** Ma sous-communauté (sa clé) et son nom, si j'en ai une. */
      mine: { key: string; name: string | null } | null;
      subs: readonly InviteLayoutSub[];
      /** Ma place (coordonnées du graphe) ; null : au centre de ma sous-communauté, sinon de la communauté. */
      me: { x: number; y: number } | null;
    }
  | {
      kind: 'sub';
      community: string;
      mine: InviteLayoutSub;
      siblings: readonly InviteLayoutSub[];
      me: { x: number; y: number } | null;
    }
  | { kind: 'outside'; groups: number };

/** Mots entiers, `perLine` caractères par ligne, `maxLines` lignes ; la dernière finit par « … » si ça dépasse. */
export function cutLines(text: string, perLine: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  let index = 0;
  for (; index < words.length; index += 1) {
    const word = words[index];
    const next = current ? `${current} ${word}` : word;
    if (next.length <= perLine) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    if (lines.length === maxLines) break;
    current = word;
  }
  if (lines.length < maxLines && current) {
    lines.push(current);
    current = '';
  }
  const overflow = index < words.length || current !== '';
  return lines.map((line, position) => {
    const last = position === lines.length - 1;
    let value = line.length > perLine ? line.slice(0, perLine) : line;
    if (last && (overflow || line.length > perLine)) value = `${value.slice(0, Math.max(1, perLine - 1)).trimEnd()}…`;
    return value;
  });
}

/** Un tirage pseudo-aléatoire de graine fixe (mulberry32) : la même image pour les mêmes données. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(random: () => number): number {
  let u = 0;
  let v = 0;
  while (u === 0) u = random();
  while (v === 0) v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const round = (value: number) => Math.round(value * 10) / 10;

/** La zone de la galaxie (moitié gauche) : son centre et ses demi-dimensions. */
export const INVITE_GALAXY_AREA = { cx: 360, cy: 338, halfWidth: 255, halfHeight: 235 };
const AREA = INVITE_GALAXY_AREA;
/** Le titre de droite : 16 caractères par ligne, deux lignes. */
export const TITLE_PER_LINE = 16;
/** Les légendes : une ligne, 15 px, ≈ 8,4 px par caractère, 26 caractères au plus. */
const LABEL_CHARS = 26;
const LABEL_CHAR_PX = 8.4;
export const INVITE_LABEL_HEIGHT = 20;
/** L'étiquette « Moi · … » : 16 px gras, ≈ 9,2 px par caractère. */
const PILL_CHAR_PX = 9.2;
export const INVITE_PILL_HEIGHT = 30;
const ME_RADIUS = 48;
const SEED = 20261210;
/** Points d'un amas : un socle, plus une part de l'ensemble selon sa surface ; le total reste borné. */
const BLOB_BASE = 80;
const BLOB_SHARE = 1500;
const DUST = 260;
const GLOW_DOTS = 150;
/** Les lueurs des autres communautés : quatre coins. */
export const INVITE_CORNER_GROUPS = 4;

type Box = { x: number; y: number; w: number; h: number };
/** Un point tiré hors de l'image (la queue d'une gaussienne) n'est pas gardé. */
const inCanvas = (dot: InviteDot) => dot.x >= 0 && dot.y >= 0 && dot.x <= INVITE_IMAGE_WIDTH && dot.y <= INVITE_IMAGE_HEIGHT;
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const insideArea = (box: Box) => box.x >= 12 && box.x + box.w <= 2 * AREA.cx - 12 && box.y >= 12 && box.y + box.h <= 2 * AREA.cy - 12;

/** Le texte d'une légende ou de l'étiquette, coupé à `max` caractères. */
export function shortLabel(text: string, max = LABEL_CHARS): string {
  const chars = Array.from(text.trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

/** L'étiquette sous la photo : « Moi · S », ou « Moi ». */
export function mePillText(me: string, sub: string | null): string {
  return sub ? `${me} · ${shortLabel(sub, 24)}` : me;
}

/**
 * Les légendes : au centre de leur amas ; sinon au-dessus, au-dessous, à gauche, à droite ; jamais sur
 * « Moi » ni son étiquette, jamais l'une sur l'autre, jamais hors de la zone. Les plus grosses d'abord ;
 * une légende qui ne tient nulle part est retirée.
 */
export function placeLabels(
  candidates: readonly { text: string; x: number; y: number; size: number }[],
  blocked: readonly Box[],
): InviteLabel[] {
  const taken: Box[] = [...blocked];
  const placed: InviteLabel[] = [];
  for (const candidate of [...candidates].sort((a, b) => b.size - a.size)) {
    const text = shortLabel(candidate.text);
    const width = Math.ceil(Array.from(text).length * LABEL_CHAR_PX) + 8;
    const offsets = [
      [0, 0],
      [0, -26],
      [0, 26],
      [-width / 2 - 14, 0],
      [width / 2 + 14, 0],
      [0, -50],
      [0, 50],
    ];
    for (const [dx, dy] of offsets) {
      const box = { x: candidate.x + dx - width / 2, y: candidate.y + dy - INVITE_LABEL_HEIGHT / 2, w: width, h: INVITE_LABEL_HEIGHT };
      if (!insideArea(box) || taken.some((other) => overlaps(box, other))) continue;
      taken.push(box);
      placed.push({ text, x: round(box.x), y: round(box.y), width });
      break;
    }
  }
  return placed;
}

/** Cadre : des points (déjà tournés comme la carte) ramenés dans la zone, proportions gardées. */
function frame(points: readonly { x: number; y: number; r: number }[]) {
  const minX = Math.min(...points.map((p) => p.x - p.r));
  const maxX = Math.max(...points.map((p) => p.x + p.r));
  const minY = Math.min(...points.map((p) => p.y - p.r));
  const maxY = Math.max(...points.map((p) => p.y + p.r));
  const scale = Math.min((2 * AREA.halfWidth) / Math.max(maxX - minX, 1e-6), (2 * AREA.halfHeight) / Math.max(maxY - minY, 1e-6));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  return { scale, at: (x: number, y: number) => ({ x: AREA.cx + (x - midX) * scale, y: AREA.cy + (y - midY) * scale }) };
}

function cornerGlows(random: () => number): InviteDot[] {
  const corners = [
    { x: 40, y: 60 },
    { x: 690, y: 70 },
    { x: 50, y: 620 },
    { x: 680, y: 615 },
  ];
  const dots: InviteDot[] = [];
  corners.forEach((corner, group) => {
    for (let i = 0; i < GLOW_DOTS; i += 1) {
      dots.push({ x: round(corner.x + gaussian(random) * 55), y: round(corner.y + gaussian(random) * 45), r: round(0.8 + random() * 1.4), alpha: round(0.12 + random() * 0.33), tone: 0, group });
    }
  });
  return dots;
}

/** Un amas : des points gaussiens autour de son centre. */
function blob(random: () => number, center: { x: number; y: number }, radius: number, count: number): InviteDot[] {
  const sigma = Math.max(14, Math.min(70, radius * 0.55));
  const dots: InviteDot[] = [];
  for (let i = 0; i < count; i += 1) {
    dots.push({
      x: round(center.x + gaussian(random) * sigma),
      y: round(center.y + gaussian(random) * sigma * 0.88),
      r: round(1 + random() * 1.9),
      alpha: round(0.5 + random() * 0.5),
      tone: round(0.2 + random() * 0.5),
      group: -1,
    });
  }
  return dots;
}

function meAt(position: { x: number; y: number }, pillText: string): InviteMe {
  const width = Math.ceil(Array.from(pillText).length * PILL_CHAR_PX) + 28;
  const x = Math.min(Math.max(position.x, ME_RADIUS + 20), 2 * AREA.cx - ME_RADIUS - 20);
  const y = Math.min(Math.max(position.y, ME_RADIUS + 20), 2 * AREA.cy - ME_RADIUS - INVITE_PILL_HEIGHT - 24);
  const pillX = Math.min(Math.max(x - width / 2, 12), 2 * AREA.cx - width - 12);
  return { x: round(x), y: round(y), r: ME_RADIUS, pill: { x: round(pillX), y: round(y + ME_RADIUS + 8), width, text: pillText } };
}

const meBoxes = (me: InviteMe): Box[] => [
  { x: me.x - me.r - 6, y: me.y - me.r - 6, w: 2 * me.r + 12, h: 2 * me.r + 12 },
  { x: me.pill.x - 4, y: me.pill.y - 4, w: me.pill.width + 8, h: INVITE_PILL_HEIGHT + 8 },
];

/** Les points d'une galaxie : amas, poussière entre eux, lueurs des coins. */
function galaxy(
  random: () => number,
  blobs: readonly { x: number; y: number; radius: number }[],
  dustCenter: { x: number; y: number },
  dustRadius: number,
): InviteDot[] {
  const total = blobs.reduce((sum, b) => sum + b.radius * b.radius, 0) || 1;
  const dots: InviteDot[] = [];
  for (const b of blobs) dots.push(...blob(random, b, b.radius, Math.round(BLOB_BASE + (BLOB_SHARE * b.radius * b.radius) / total)));
  for (let i = 0; i < DUST; i += 1) {
    const angle = random() * Math.PI * 2;
    const distance = Math.sqrt(random()) * dustRadius;
    dots.push({ x: round(dustCenter.x + distance * Math.cos(angle)), y: round(dustCenter.y + distance * Math.sin(angle) * 0.9), r: round(0.7 + random() * 1.1), alpha: round(0.15 + random() * 0.25), tone: 0.4, group: -1 });
  }
  dots.push(...cornerGlows(random));
  return dots.filter(inCanvas);
}

function communityLayout(input: Extract<InviteLayoutInput, { kind: 'community' }>, meLabel: string): InviteImageLayout {
  const random = seededRandom(SEED);
  const subs = input.subs.map((sub) => {
    const [mx, my] = toMapSpace(sub.x, sub.y);
    return { ...sub, mx, my };
  });
  const meMap = input.me ? toMapSpace(input.me.x, input.me.y) : null;
  const framed = subs.length > 0 ? frame([...subs.map((s) => ({ x: s.mx, y: s.my, r: s.r })), ...(meMap ? [{ x: meMap[0], y: meMap[1], r: 0 }] : [])]) : null;
  const blobs = subs.map((sub) => ({ ...sub, ...(framed ? framed.at(sub.mx, sub.my) : { x: AREA.cx, y: AREA.cy }), radius: framed ? sub.r * framed.scale : 120 }));
  const mine = input.mine ? blobs.find((b) => b.key === input.mine?.key) ?? null : null;
  const center =
    blobs.length > 0
      ? { x: blobs.reduce((s, b) => s + b.x, 0) / blobs.length, y: blobs.reduce((s, b) => s + b.y, 0) / blobs.length }
      : { x: AREA.cx, y: AREA.cy };
  const mePoint = meMap && framed ? framed.at(meMap[0], meMap[1]) : mine ?? center;
  const me = meAt(mePoint, mePillText(meLabel, input.mine?.name ?? null));
  const dots = galaxy(random, blobs.length > 0 ? blobs : [{ x: AREA.cx, y: AREA.cy, radius: 120 }], center, Math.max(AREA.halfWidth, AREA.halfHeight) * 0.95);
  const labels = placeLabels(
    blobs.filter((b) => b.name && b.key !== input.mine?.key).map((b) => ({ text: b.name as string, x: b.x, y: b.y, size: b.size })),
    meBoxes(me),
  );
  return {
    kind: 'community',
    dots,
    glow: { x: round(center.x), y: round(center.y), r: 300 },
    labels,
    me,
    logo: null,
    title: cutLines(input.community, TITLE_PER_LINE, 2),
    within: null,
  };
}

function subLayout(input: Extract<InviteLayoutInput, { kind: 'sub' }>, meLabel: string): InviteImageLayout {
  const random = seededRandom(SEED + 1);
  const [mx, my] = toMapSpace(input.mine.x, input.mine.y);
  // Ma sous-communauté au centre (150 px de rayon) ; les voisines gardent leur direction et leur distance à
  // cette échelle, ramenées au bord de la zone si elles sont plus loin.
  const scale = 150 / Math.max(input.mine.r, 1e-6);
  const toArea = (x: number, y: number) => ({ x: AREA.cx + (x - mx) * scale, y: AREA.cy + (y - my) * scale });
  const clamp = (p: { x: number; y: number }, margin: number) => {
    const dx = p.x - AREA.cx;
    const dy = p.y - AREA.cy;
    const k = Math.min(1, (AREA.halfWidth - margin) / Math.max(Math.abs(dx), 1e-6), (AREA.halfHeight - margin) / Math.max(Math.abs(dy), 1e-6));
    return { x: AREA.cx + dx * k, y: AREA.cy + dy * k };
  };
  const siblings = input.siblings
    .filter((sub) => sub.key !== input.mine.key)
    .slice(0, 5)
    .map((sub) => {
      const [x, y] = toMapSpace(sub.x, sub.y);
      const radius = Math.min(70, Math.max(26, sub.r * scale));
      return { ...sub, ...clamp(toArea(x, y), radius * 0.6), radius };
    });
  const blobs = [{ x: AREA.cx, y: AREA.cy, radius: 150 }, ...siblings];
  const meMap = input.me ? toMapSpace(input.me.x, input.me.y) : null;
  const mePoint = meMap ? clamp(toArea(meMap[0], meMap[1]), 80) : { x: AREA.cx, y: AREA.cy };
  const me = meAt(mePoint, meLabel);
  const dots = galaxy(random, blobs, { x: AREA.cx, y: AREA.cy }, Math.max(AREA.halfWidth, AREA.halfHeight));
  const labels = placeLabels(
    siblings.filter((b) => b.name).map((b) => ({ text: b.name as string, x: b.x, y: b.y, size: b.size })),
    meBoxes(me),
  );
  const name = input.mine.name;
  return {
    kind: 'sub',
    dots,
    glow: { x: AREA.cx, y: AREA.cy, r: 230 },
    labels,
    me,
    logo: null,
    title: cutLines(name ?? input.community, TITLE_PER_LINE, 2),
    within: name ? input.community : null,
  };
}

/** A3 : des amas de communautés en couronne autour du logo, chacun sa teinte (`group` 0 à n − 1). */
function outsideLayout(groups: number): InviteImageLayout {
  const random = seededRandom(SEED + 2);
  const n = Math.max(0, Math.min(10, groups));
  const dots: InviteDot[] = [];
  for (let group = 0; group < n; group += 1) {
    const angle = ((-90 + (360 / Math.max(1, n)) * group) * Math.PI) / 180;
    const cx = AREA.cx + 195 * Math.cos(angle);
    const cy = AREA.cy + 185 * Math.sin(angle);
    const sigma = 18 + random() * 16;
    const count = Math.round(110 + random() * 90);
    for (let i = 0; i < count; i += 1) {
      dots.push({ x: round(cx + gaussian(random) * sigma), y: round(cy + gaussian(random) * sigma * 0.9), r: round(0.9 + random() * 1.7), alpha: round(0.3 + random() * 0.6), tone: round(random() * 0.35), group });
    }
  }
  return { kind: 'outside', dots: dots.filter(inCanvas), glow: { x: AREA.cx, y: AREA.cy, r: 260 }, labels: [], me: null, logo: { x: AREA.cx - 150, y: AREA.cy - 76, width: 300 }, title: [], within: null };
}

/** `meLabel` : « Moi » dans la langue de l'image. */
export function inviteImageLayout(input: InviteLayoutInput, meLabel = 'Moi'): InviteImageLayout {
  if (input.kind === 'community') return communityLayout(input, meLabel);
  if (input.kind === 'sub') return subLayout(input, meLabel);
  return outsideLayout(input.groups);
}

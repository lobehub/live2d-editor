import type { ModelPricing } from './imageCost.ts';
import { imageCredits } from './imageCost.ts';

/** Aspect ratios the image model takes, as width / height. */
export const RATIOS = { '1:1': 1, '16:9': 16 / 9, '2:3': 2 / 3, '3:4': 3 / 4 } as const;
export type Ratio = keyof typeof RATIOS;

/** The supported ratio closest to a picture's own, so padding it to that ratio adds as little white as possible. */
export const nearestRatio = (width: number, height: number): Ratio => {
  const r = width / height;
  return (Object.keys(RATIOS) as Ratio[]).reduce((best, k) => (Math.abs(Math.log(r / RATIOS[k])) < Math.abs(Math.log(r / RATIOS[best])) ? k : best));
};

/** The canvas a picture is placed on (centred, white around it) so the image model gets exactly a supported ratio. */
export const paddedSize = (width: number, height: number, ratio: Ratio, maxSide = 2048, minSide = 1536): { canvasH: number; canvasW: number; scale: number } => {
  const target = RATIOS[ratio];
  const w = Math.max(width, Math.round(height * target));
  const h = Math.max(height, Math.round(width / target));
  // a small picture is enlarged to `minSide` (the model answers at about that size, and a local piece cut from a tiny canvas would
  // otherwise be stretched several times over); a large one is brought down to `maxSide`
  const scale = Math.min(maxSide / Math.max(w, h), Math.max(1, minSide / Math.max(w, h)));
  return { canvasH: Math.round(h * scale), canvasW: Math.round(w * scale), scale };
};

/** Every layer prompt starts the same way: same canvas, same place, transparent everywhere else. */
export const LAYER_PREFIX =
  'Output ONE transparent PNG layer of this illustration for a Live2D rig, same canvas, same position and scale as the input, fully transparent everywhere except the layer, no background. The layer is: ';

const HAIR_SIDE_PROMPT = (side: 'LEFT' | 'RIGHT') =>
  `only the side hair locks on the ${side} side of the image: the long locks that frame the face and fall past the cheek and jaw down to the shoulder, down to where the tip piece begins. Complete the outline that the bangs, the face and the shoulder covered, so each lock is a whole shape with its own rounded root. No bangs, no crown, no tip hair below the shoulder, no face, no skin, no clothes.`;
const HAIR_TIP_PROMPT = (side: 'LEFT' | 'RIGHT') =>
  `only the loose hair ends on the ${side} side of the image: everything that hangs below the shoulder line (the tips of the side locks and of the back hair on that side). Complete the outline that the body, arm and other hair covered, so each tip is a whole pointed shape with a clean root edge at the top. No bangs, no crown, no face, no skin, no clothes.`;

/** What each layer is. Written for any character: no hair style or outfit is assumed. */
export const LAYERS = {
  arm_l: 'only the arm on the LEFT side of the image, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Nothing else.',
  arm_r: 'only the arm on the RIGHT side of the image, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Nothing else.',
  back_hair:
    'the back hair only: all of the hair mass behind the head and body, including any twin tails or long strands falling behind, WITHOUT the front bangs; where the face and neck were, draw the hair mass as a solid shape. No face, no skin, no clothes.',
  body: 'the body and clothes below the head only, WITHOUT the arms and sleeves: collar, upper body, any bow or tie, belt, skirt or trousers, neck, legs, stockings and shoes. No head, no hair, no hat, no arms or sleeves; paint naturally and completely what the sleeves and hair covered.',
  hair_side_l: HAIR_SIDE_PROMPT('LEFT'),
  hair_side_r: HAIR_SIDE_PROMPT('RIGHT'),
  hair_tip_l: HAIR_TIP_PROMPT('LEFT'),
  hair_tip_r: HAIR_TIP_PROMPT('RIGHT'),
  top: 'only the garment on the torso (blouse, shirt, dress bodice, collar), WITHOUT the outer jacket, the skirt, the bow, the sleeves and the arms. Complete the part that the arms, the bow, the jacket and the hair covered. No head, no hair, no legs, no accessories.',
  outer: 'only the outer garment worn over the torso (jacket, cardigan, coat, cape or vest), WITHOUT its sleeves and without any inner garment. Complete the hem and the opening that the arms and hair covered. If the character wears none, leave the layer completely transparent.',
  skirt: 'only the skirt or the lower part of the dress, from the waist to the hem, every frill and layer of it. Complete the waist line that the jacket, the bow and the arms covered. No legs, no stockings, no shoes, no upper body.',
  ribbon_bow: 'only the bow, tie or ribbon at the chest or collar, complete as one piece with its tails. Complete what the collar, the hair and the hands covered. Nothing else.',
  arm_upper_l: 'only the upper arm on the LEFT side of the image, from the shoulder to the elbow, with its sleeve. Complete the shoulder end that the body covered and end the elbow with a clean cut. No forearm, no hand.',
  arm_upper_r: 'only the upper arm on the RIGHT side of the image, from the shoulder to the elbow, with its sleeve. Complete the shoulder end that the body covered and end the elbow with a clean cut. No forearm, no hand.',
  arm_lower_l: 'only the forearm and the hand on the LEFT side of the image, from the elbow to the fingertips, with the sleeve cuff. Complete the elbow end that the upper arm covered and the part of the hand behind other layers.',
  arm_lower_r: 'only the forearm and the hand on the RIGHT side of the image, from the elbow to the fingertips, with the sleeve cuff. Complete the elbow end that the upper arm covered and the part of the hand behind other layers.',
  leg_l: 'only the leg on the LEFT side of the image, from the hip to the shoe: thigh, knee, stocking and shoe. Complete the top end that the skirt covered. No skirt, no body, no other leg.',
  leg_r: 'only the leg on the RIGHT side of the image, from the hip to the shoe: thigh, knee, stocking and shoe. Complete the top end that the skirt covered. No skirt, no body, no other leg.',
  acc_head: 'only the accessories worn on the head: hair ribbons, clips, hairpins, horns, crown, ears or a hat band, each complete. No hair, no face, no skin. If there are none, leave the layer completely transparent.',
  acc_ear_l: 'only the earring or ear ornament on the LEFT side of the image, complete with its hanging part. If there is none, leave the layer completely transparent.',
  acc_ear_r: 'only the earring or ear ornament on the RIGHT side of the image, complete with its hanging part. If there is none, leave the layer completely transparent.',
  acc_back: 'only the large accessory behind the body: wings, a tail, a cape or a backpack, complete as one piece, including the part the body and hair covered. If there is none, leave the layer completely transparent.',
  acc_hang: 'only the loose hanging charms and pendants: necklace pendant, keychains, hanging chains and tassels, each complete. If there are none, leave the layer completely transparent.',
  front_hair:
    'the front hair together with any hat, hairband or other headwear worn on the head: the crown with its parting, the bangs and the locks of hair that frame the face. No ribbons or tails below the head, no hair below the shoulders, no face, no skin, no clothes.',
} as const;
export type LayerId = keyof typeof LAYERS;

/** Where a face layer's picture is cut from, and what to draw on it. `split` layers show both eyes and are cut into a left and a right layer. */
export interface CloseupSpec {
  crop: 'eyes' | 'face';
  prompt: string;
  /** the model draws both eyes in one picture; it becomes `eye_l_<role>` and `eye_r_<role>` */
  split?: { role: string; z: number };
}

const same = (what: string) => `${what} Draw it at exactly the same position and size as in the input. Nothing else.`;

/** Face parts drawn from a close-up, because the model draws small parts poorly on a full-body canvas. */
export const CLOSEUPS = {
  eye_highlight: { crop: 'eyes', prompt: 'only the small bright white highlight sparkles inside the irises of BOTH eyes. Nothing else.', split: { role: 'highlight', z: 9.2 } },
  eye_iris: {
    crop: 'eyes',
    prompt: 'only the iris and pupil of BOTH eyes, each as a complete round disc (paint the part hidden under the upper eyelid), with the iris colour and dark pupil. No white sclera, no sparkles, no lashes, no skin.',
    split: { role: 'iris', z: 9.1 },
  },
  eye_l: {
    crop: 'eyes',
    prompt: 'only the eye on the LEFT side of the image, complete: eyeball, iris, pupil, highlights, eyelid line and upper and lower lashes. No eyebrow, no skin. Nothing else.',
  },
  eye_lashes: {
    crop: 'eyes',
    prompt: 'only the dark eyelashes, upper eyelid line and eyeliner of BOTH eyes and the lower lash line. No sclera, no iris, no skin.',
    split: { role: 'lashes', z: 9.3 },
  },
  eye_r: {
    crop: 'eyes',
    prompt: 'only the eye on the RIGHT side of the image, complete: eyeball, iris, pupil, highlights, eyelid line and upper and lower lashes. No eyebrow, no skin. Nothing else.',
  },
  eye_sclera: {
    crop: 'eyes',
    prompt: 'only the white of each eye (sclera): the complete eyeball shape of BOTH eyes, painting the part that the iris and the upper eyelid cover as the same eyeball shading. No iris, no highlights, no lashes, no skin.',
    split: { role: 'sclera', z: 9 },
  },
  eyes_closed: {
    crop: 'eyes',
    prompt: same('both eyes gently CLOSED: relaxed closed eyelids showing a curved dark lash line, no iris visible, one closed eye in the place of each open eye.'),
    split: { role: 'closed', z: 10 },
  },
  eyes_smile: {
    crop: 'eyes',
    prompt: same('both eyes closed in a happy smiling arc (like ^ ^), joyful, curved upward lash lines, one in the place of each open eye.'),
    split: { role: 'smile', z: 10 },
  },
  eyes_starry: {
    crop: 'eyes',
    prompt: same('both eyes wide open and sparkling, with big bright star-shaped highlights and extra small sparkles inside the irises, shiny excited eyes, each complete with eyeball, iris and lashes.'),
    split: { role: 'starry', z: 10 },
  },
  face: {
    crop: 'face',
    prompt: 'the bare face only, keeping the exact face outline, width and proportions of the picture: skin, blush, nose, chin and ears. Do NOT widen or fatten the cheeks, do NOT round it into a bun or circle; where hair covered the cheeks or jaw, continue the visible jawline and a slim tapered chin naturally. No hair, no eyes, no eyebrows, no mouth, no neck accessories, no clothes; paint smooth skin where they were and complete the forehead and temples.',
  },
  mouth: { crop: 'face', prompt: 'only the closed mouth line. Nothing else.' },
  mouth_a: { crop: 'face', prompt: same("only the mouth, opened WIDE as if shouting 'ahh': a large open mouth with a visible pink tongue and upper teeth.") },
  mouth_i: { crop: 'face', prompt: same("only the mouth, wide and stretched sideways as if saying 'eee': lips pulled wide showing clenched upper and lower teeth.") },
  mouth_o: { crop: 'face', prompt: same("only the mouth, a small round 'o' shape, as if saying 'oh'.") },
  mouth_open: { crop: 'face', prompt: same("only the mouth, open as if saying 'eh': a small open mouth with a pink tongue and a hint of upper teeth.") },
  mouth_smile: { crop: 'face', prompt: same('only the mouth, a gentle closed-lip smile, corners turned up.') },
} as const satisfies Record<string, CloseupSpec>;
export type CloseupId = keyof typeof CLOSEUPS;
export type CropId = 'eyes' | 'face';

/**
 * The resolution a layer is drawn at. Full-canvas layers (hair, body, arms) are the main pieces and keep 2K; a close-up (face,
 * eyes, mouth) is a small part that ends up a few hundred pixels wide, so 1K is plenty and costs and waits much less.
 */
export const layerResolution = (id: string): '1K' | '2K' => (id in CLOSEUPS ? '1K' : '2K');

/**
 * The hair is drawn as six independent blocks so each can swing on its own spring (see SWAY in core/rig.ts): a commercial rig
 * moves hair in many small chains, a single hair sheet can only move as one.
 * `completion` says how the block's hidden outline is painted back in; it is part of the prompt the model gets.
 */
export interface HairBlock {
  /** the spring chain (physics id in SWAY, core/rig.ts) that moves this block */
  chain: string;
  /** how the part hidden under other hair, the face or the body is completed */
  completion: string;
  id: LayerId;
  name: string;
  prompt: string;
}

export const HAIR_BLOCKS: HairBlock[] = [
  {
    chain: 'hair_back',
    completion: 'paint the hair behind the head, face and shoulders as one solid, complete mass, so nothing is hollow when the blocks in front of it move',
    id: 'back_hair',
    name: 'Back hair (whole)',
    prompt: 'the back hair only: the hair mass behind the head and shoulders, WITHOUT the front bangs, WITHOUT the side locks that frame the face and WITHOUT the loose hair ends below the shoulder line; where the face, neck and shoulders were, paint the hair mass as one solid, complete shape. No face, no skin, no clothes.',
  },
  {
    chain: 'hair_front',
    completion: 'close the bangs outline along the forehead and at the parting, with each bang lock ending in its own whole tip',
    id: 'front_hair',
    name: 'Front hair (bangs)',
    prompt: 'the front hair together with any hat, hairband or other headwear worn on the head: ONLY the crown with its parting and the bangs across the forehead, WITHOUT the long side locks that fall past the cheeks; close the outline of the bangs so each lock is a whole shape. No hair below the shoulders, no face, no skin, no clothes.',
  },
  { chain: 'hair_side_l', completion: 'complete the root and the part under the bangs and shoulder', id: 'hair_side_l', name: 'Left side hair', prompt: LAYERS.hair_side_l },
  { chain: 'hair_side_r', completion: 'complete the root and the part under the bangs and shoulder', id: 'hair_side_r', name: 'Right side hair', prompt: LAYERS.hair_side_r },
  { chain: 'hair_tip_l', completion: 'complete the part under the body, arm and other hair, with a clean root edge', id: 'hair_tip_l', name: 'Left hair tips', prompt: LAYERS.hair_tip_l },
  { chain: 'hair_tip_r', completion: 'complete the part under the body, arm and other hair, with a clean root edge', id: 'hair_tip_r', name: 'Right hair tips', prompt: LAYERS.hair_tip_r },
];
export const HAIR_LAYER_IDS: LayerId[] = HAIR_BLOCKS.map((b) => b.id);

/**
 * The clothes, the limbs and the accessories drawn as separate blocks (the same one-level split the hair tier does for the hair):
 * each block gets its own depth in the 3D layer view and, where it hangs loose, its own spring (SWAY in core/rig.ts).
 * Written for any character; a block the character does not have is drawn fully transparent and dropped.
 */
export interface BodyBlock {
  /** the spring chain (physics id in SWAY, core/rig.ts) that moves this block, if it hangs loose */
  chain?: string;
  /** how the part hidden under other layers is completed */
  completion: string;
  group: 'accessories' | 'clothes' | 'limbs';
  id: LayerId;
  name: string;
  /** stacking order, the same scale as Z in the assemble script */
  z: number;
}

export const BODY_BLOCKS: BodyBlock[] = [
  { completion: 'paint the torso garment whole under the jacket, bow and arms', group: 'clothes', id: 'top', name: 'Top / torso', z: 3 },
  { completion: 'close the hem and opening under the arms and hair', group: 'clothes', id: 'outer', name: 'Outer garment', z: 4.2 },
  { chain: 'skirt', completion: 'complete the waist line under the jacket and bow, every frill whole', group: 'clothes', id: 'skirt', name: 'Skirt', z: 4 },
  { chain: 'ribbon', completion: 'complete the bow behind the collar and hair, tails whole', group: 'clothes', id: 'ribbon_bow', name: 'Bow / tie', z: 5 },
  { completion: 'complete the shoulder end under the body, clean cut at the elbow', group: 'limbs', id: 'arm_upper_l', name: 'Left upper arm', z: 4.5 },
  { completion: 'complete the shoulder end under the body, clean cut at the elbow', group: 'limbs', id: 'arm_upper_r', name: 'Right upper arm', z: 4.5 },
  { completion: 'complete the elbow end and the hand behind other layers', group: 'limbs', id: 'arm_lower_l', name: 'Left forearm & hand', z: 4.6 },
  { completion: 'complete the elbow end and the hand behind other layers', group: 'limbs', id: 'arm_lower_r', name: 'Right forearm & hand', z: 4.6 },
  { completion: 'complete the hip end under the skirt', group: 'limbs', id: 'leg_l', name: 'Left leg', z: 2.9 },
  { completion: 'complete the hip end under the skirt', group: 'limbs', id: 'leg_r', name: 'Right leg', z: 2.9 },
  { chain: 'acc_head', completion: 'draw each head accessory whole, also where hair covered it', group: 'accessories', id: 'acc_head', name: 'Head accessories', z: 11.5 },
  { chain: 'acc_ear_l', completion: 'draw the earring whole with its hanging part', group: 'accessories', id: 'acc_ear_l', name: 'Left earring', z: 10.6 },
  { chain: 'acc_ear_r', completion: 'draw the earring whole with its hanging part', group: 'accessories', id: 'acc_ear_r', name: 'Right earring', z: 10.6 },
  { chain: 'acc_back', completion: 'complete the part behind the body and hair', group: 'accessories', id: 'acc_back', name: 'Back accessory', z: 2 },
  { chain: 'acc_hang', completion: 'draw each hanging charm whole', group: 'accessories', id: 'acc_hang', name: 'Hanging charms', z: 5.5 },
];
export const BODY_LAYER_IDS: LayerId[] = BODY_BLOCKS.map((b) => b.id);

export interface Tier {
  /** false while a tier is not built */
  available: boolean;
  /** layers cut from a close-up (one generation each) */
  closeups: CloseupId[];
  /** what the picture can do with it */
  id: 'basic' | 'standard' | 'fine' | 'full' | 'hair';
  /** layers the image model draws on the full canvas (one generation each) */
  layers: LayerId[];
}

const BASE_LAYERS: LayerId[] = ['back_hair', 'front_hair', 'body', 'arm_l', 'arm_r'];

/** The hair redrawn as six blocks replaces back_hair / front_hair of the base set. */
const HAIR_TIER_LAYERS: LayerId[] = [...HAIR_LAYER_IDS, 'body', 'arm_l', 'arm_r'];

/** Hair, clothes, limbs and accessories all as blocks (replaces body / arm_l / arm_r of the hair tier). */
const FULL_TIER_LAYERS: LayerId[] = [...HAIR_LAYER_IDS, ...BODY_LAYER_IDS];

export const TIERS: Tier[] = [
  { available: true, closeups: [], id: 'basic', layers: BASE_LAYERS },
  { available: true, closeups: ['face', 'eye_l', 'eye_r', 'mouth'], id: 'standard', layers: BASE_LAYERS },
  {
    available: true,
    closeups: ['face', 'mouth', 'eye_sclera', 'eye_iris', 'eye_highlight', 'eye_lashes', 'eyes_closed', 'eyes_smile', 'eyes_starry', 'mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile'],
    id: 'fine',
    layers: BASE_LAYERS,
  },
  { available: true, closeups: ['face', 'eye_l', 'eye_r', 'mouth'], id: 'hair', layers: HAIR_TIER_LAYERS },
  // not built yet: switched on once the body blocks are tried on a picture (only the hair blocks have been)
  { available: false, closeups: ['face', 'eye_l', 'eye_r', 'mouth'], id: 'full', layers: FULL_TIER_LAYERS },
];

/** The image generations a tier costs: one per layer drawn by the model. */
export const tierImages = (tier: Tier): number => tier.layers.length + tier.closeups.length;

export interface Rect { h: number; w: number; x: number; y: number }

/** Where a close-up was cut from and how it sits on the canvas sent to the model (the picture scaled by `u`, centred). */
export interface CloseupGeom {
  canvasH: number;
  canvasW: number;
  ch: number;
  cw: number;
  cx: number;
  cy: number;
  ox: number;
  oy: number;
  ratio: Ratio;
  u: number;
}

/** Plans a close-up of `rect` on a canvas of `ratio` whose longer side is `longSide`: the crop is enlarged to fit and centred. */
export const closeupGeom = (rect: Rect, ratio: Ratio, longSide = 1536): CloseupGeom => {
  const target = RATIOS[ratio];
  const canvasW = target <= 1 ? Math.round(longSide * target) : longSide;
  const canvasH = target <= 1 ? longSide : Math.round(longSide / target);
  const u = Math.min(canvasW / rect.w, canvasH / rect.h);
  return { canvasH, canvasW, ch: rect.h, cw: rect.w, cx: rect.x, cy: rect.y, ox: (canvasW - rect.w * u) / 2, oy: (canvasH - rect.h * u) / 2, ratio, u };
};

/**
 * A box on the layer the model returned (its canvas may be a different size than the one sent: `q` = returned width / sent width)
 * → the same box on the model canvas, where `k` is model canvas width / source picture width.
 */
export const closeupToModel = (geom: CloseupGeom, k: number, box: Rect, q: number): Rect => ({
  h: (box.h * k) / (q * geom.u),
  w: (box.w * k) / (q * geom.u),
  x: k * (geom.cx + (box.x / q - geom.ox) / geom.u),
  y: k * (geom.cy + (box.y / q - geom.oy) / geom.u),
});

/** A rectangle grown by a share of its own size on every side, kept inside the picture. */
export const expandRect = (r: Rect, mx: number, my: number, width: number, height: number): Rect => {
  const x0 = Math.max(0, r.x - r.w * mx);
  const y0 = Math.max(0, r.y - r.h * my);
  const x1 = Math.min(width, r.x + r.w * (1 + mx));
  const y1 = Math.min(height, r.y + r.h * (1 + my));
  return { h: y1 - y0, w: x1 - x0, x: x0, y: y0 };
};

export const unionRect = (a: Rect, b: Rect): Rect => {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  return { h: Math.max(a.y + a.h, b.y + b.h) - y0, w: Math.max(a.x + a.w, b.x + b.w) - x0, x: x0, y: y0 };
};

/** Credits for a whole split, from the model's live price; undefined while the price is unknown. */
export const tierCredits = (tier: Tier, pricing: ModelPricing | null | undefined): number | undefined => {
  let total = 0;
  for (const id of [...tier.layers, ...tier.closeups]) {
    const each = imageCredits(pricing, { inputImages: 1, resolution: layerResolution(id) });
    if (each === undefined) return undefined;
    total += each;
  }
  return total;
};

/** The share of a rectangle (in the layer's own pixels) that the layer paints over: how much of it is mostly opaque. */
export const opaqueShare = (rgba: Uint8ClampedArray, width: number, height: number, rect: Rect, alpha = 128): number => {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(height, Math.ceil(rect.y + rect.h));
  if (x1 <= x0 || y1 <= y0) return 0;
  let hit = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (rgba[(y * width + x) * 4 + 3] >= alpha) hit++;
  return hit / ((x1 - x0) * (y1 - y0));
};

/** A front-hair layer that paints this much of the face has swallowed it, and the face would not show. */
export const FACE_COVER_LIMIT = 0.45;

/** Which layer a generation prompt drew, when it is one of the standard layer prompts (an edited prompt is not recognised). */
export const layerIdOfPrompt = (prompt: string): string | null => {
  if (!prompt.startsWith(LAYER_PREFIX)) return null;
  const rest = prompt.slice(LAYER_PREFIX.length);
  for (const [id, text] of Object.entries(LAYERS)) if (text === rest) return id;
  for (const [id, spec] of Object.entries(CLOSEUPS)) if (spec.prompt === rest) return id;
  return null;
};

/** The smallest tier that holds every one of these layers (a layer of the fine tier only needs the fine tier). */
export const tierForLayers = (ids: string[]): Tier['id'] => {
  if (ids.some((id) => (BODY_LAYER_IDS as string[]).includes(id))) return 'full';
  if (ids.some((id) => (HAIR_LAYER_IDS as string[]).includes(id) && id !== 'back_hair' && id !== 'front_hair')) return 'hair';
  const std = new Set(TIERS.find((t) => t.id === 'standard')!.closeups as readonly string[]);
  return ids.some((id) => id in CLOSEUPS && !std.has(id)) ? 'fine' : ids.some((id) => id in CLOSEUPS) ? 'standard' : 'basic';
};

/** A layout (face, eyes, mouth and the drawing's extent) scaled from one canvas to another. */
export const scaleLayout = <L extends { axisX: number; bounds: Rect; eyeL: Rect; eyeR: Rect; face: Rect; mouth: Rect; neckY: number }>(l: L, k: number): L => {
  const box = (r: Rect): Rect => ({ h: r.h * k, w: r.w * k, x: r.x * k, y: r.y * k });
  return { ...l, axisX: l.axisX * k, bounds: box(l.bounds), eyeL: box(l.eyeL), eyeR: box(l.eyeR), face: box(l.face), mouth: box(l.mouth), neckY: l.neckY * k };
};

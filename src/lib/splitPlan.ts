import type { CroppedEdge, EdgeCropReport } from '../core/edgeOutpaint.ts';
import { planSpriteBatches, type SpriteBatchPlanItem, type SpriteSheetBucket } from '../core/spriteSheet.ts';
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
  `only the side hair locks on the ${side} side of the image: the locks that frame the cheek and jaw from the temple down to the shoulder line (stop at the shoulder line — do NOT duplicate the long loose hair tips hanging below the shoulder). Complete the rounded root tucked under the bangs/hat and any small notch occluded by an ear or earring, while keeping the open cheek and face area cleanly transparent. Keep the rest of the canvas transparent (omit bangs, crown, tip hair below the shoulder, face, and outfit).`;
const HAIR_TIP_PROMPT = (side: 'LEFT' | 'RIGHT') =>
  `only the loose hair ends on the ${side} side of the image: the hair tips hanging below the shoulder line. Paint a generous rounded root overlapping upward behind the side hair above the shoulder (never cut flat straight across at the top), and smoothly extend the inner hair silhouette behind the shoulder, upper torso, or sleeve instead of carving a sharp diagonal cutout. Keep the rest of the canvas transparent (omit bangs, crown, face, and outfit).`;
const LEG_PROMPT = (side: 'LEFT' | 'RIGHT') =>
  `only the character's ${side} leg (${side.toLowerCase()} side of the image) as an isolated 2D Live2D sprite layer, keeping its exact visible position, scale, pose, shading, and legwear or footwear from the input (leg, knee, sock or stocking, and shoe if shown). Extend the top edge slightly upward by a small smooth margin with matching colour and clean shading so it connects neatly behind the lower garment during animation with ZERO horizontal hem outline, seam line, or cast-shadow crease across the upper edge. Do NOT move, shrink or compress the leg, and do NOT invent a foot or shoe if the leg is cropped off or absent in the input (output fully transparent if no ${side.toLowerCase()} leg is visible). Keep the rest of the canvas completely transparent.`;

/** What each layer is. Written for any character: no hair style or outfit is assumed. */
export const LAYERS = {
  arm_l:
    'only the arm on the LEFT side of the image, keeping its exact position, scale and pose from the input, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Complete the hidden inner edge of the upper arm and shoulder behind the torso or hair as a solid rounded sleeve/arm volume (never leave the upper arm pinched, hollowed or cut thin along the torso). Do NOT move, shift or resize the arm. Nothing else.',
  arm_r:
    'only the arm on the RIGHT side of the image, keeping its exact position, scale and pose from the input, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Complete the hidden inner edge of the upper arm and shoulder behind the torso or hair as a solid rounded sleeve/arm volume (never leave the upper arm pinched, hollowed or cut thin along the torso). Do NOT move, shift or resize the arm. Nothing else.',
  back_hair:
    'the back hair only: all of the hair mass behind the head and body, including any twin tails or long strands falling behind, WITHOUT the front bangs; where the face and neck were, draw the hair mass as a solid shape. Keep the rest of the canvas transparent (no face, no outfit).',
  body: 'the central torso and lower outfit below the head as an isolated 2D Live2D sprite layer: neckline collar, upper garment, any bow or tie, belt, skirt or trousers, neck, legs, stockings and shoes. Stop cleanly at the inner shoulder seam where the sleeves attach — do NOT paint the outer sleeves or sleeve cuffs. Keep the head, hair, hat, arms, and sleeves transparent (no head, no hair, no hat, no arms or sleeves); smoothly complete only the small garment silhouette areas behind overlapping hair strands or sleeves.',
  tail: 'only the animal tail (for example a fox or cat tail) hanging behind the body, complete from its root to its tip, with its fur and colours. Complete the root and the part the body, skirt or hair covered. Keep the rest of the canvas transparent (no torso, no hair, no outfit, no legs).',
  skirt:
    'only the skirt or the lower part of the dress that hangs from the waist, keeping its exact position, scale, tilt and silhouette from the input, with all its layers, pleats, frills, hem and any cloth trails. Do NOT move, shift, rotate or shrink the skirt, and do NOT paint a hollow 3D inner waistband opening or back interior above the visible waist edge (stop cleanly at the waistline where the torso or belt meets the skirt). Complete only the lower cloth behind crossing hands or long hair tips. No legs, no socks, no shoes, no upper body, no bow or hanging charm at the waist.',
  leg_l: LEG_PROMPT('LEFT'),
  leg_r: LEG_PROMPT('RIGHT'),
  headwear:
    'only the visible headwear worn on top of the head (hat, cap, beret, bonnet, frilled headband, headband, hair frill, crown, tiara or hood) with any lace, flowers, roses, ribbons, bows or badges attached to it, keeping its exact position, scale, tilt and lower edge from the input (do NOT output a blank transparent canvas if any headwear is visible). If the top crown, brim, or lace trim of the headwear is sliced flat at the upper edge of the artwork, smoothly and naturally complete the missing upper arc upward into the empty margin in matching lace, fabric, shading, and line weight (never leave a flat straight cut line). Keep the exact silhouette without moving or enlarging it, and do NOT paint a dark hidden underside or inner bowl extending down over the bangs, forehead, face or eyes. Keep the rest of the canvas transparent (no hair, no face, no hanging ear charms).',
  hair_ornament:
    'only the ornaments that hang from the hair and ears, keeping their exact positions and sizes from the input: hair clips with their dangling charms, ribbons and tails, bells, tassels and earrings. Complete each one cleanly in place without shifting or resizing. Keep the rest of the canvas transparent (no hair, no hat, no face, no outfit).',
  chest_bow:
    'only the bow, tie, brooch or necklace at the neckline and collar, keeping its exact position and size from the input. Complete the small portion hidden behind crossing strands or fingers without shifting or resizing. Keep the rest of the canvas transparent (no garments, no hair).',
  waist_ornament:
    'only the accessories hanging at the waistline, keeping their exact positions and sizes from the input: bows, tags, tassels, pouches, bags, recorders, charms and their cords. Complete each one cleanly in place without shifting or resizing. Keep the rest of the canvas transparent (no garments, no arms).',
  ahoge: 'only the single stray hair strand (ahoge antenna) sticking up from the top of the head, complete from root to tip. Nothing else.',
  cat_ear_l: 'only the animal ear on the LEFT side of the image (fox or cat ear), complete from its base to its tip, with its inner fur. Nothing else.',
  cat_ear_r: 'only the animal ear on the RIGHT side of the image (fox or cat ear), complete from its base to its tip, with its inner fur. Nothing else.',
  hair_side_l: HAIR_SIDE_PROMPT('LEFT'),
  hair_side_r: HAIR_SIDE_PROMPT('RIGHT'),
  hair_tip_l: HAIR_TIP_PROMPT('LEFT'),
  hair_tip_r: HAIR_TIP_PROMPT('RIGHT'),
  jacket_torso:
    'only the outer jacket, coat, cardigan, capelet, bolero or shawl worn over the upper torso, keeping its exact position, scale and folds from the input (output fully transparent if the character wears no outer layer over the shirt or dress). Stop cleanly at the inner shoulder edge without duplicating sleeves or arms. Keep everything else transparent (no inner shirt, no arms, no hair, no head).',
  collar:
    'only the neckline collar, lapel, fur collar trim, choker, shoulder straps or collar piece around the neckline as an isolated 2D Live2D layer, keeping its exact position and scale from the input (output fully transparent if there is no distinct collar, fur trim or neckline strap). Keep everything else transparent (no neck, no bodice, no bow or tie, no hair, no arms).',
  neck: 'only the neck segment connecting the head to the neckline as an isolated 2D Live2D layer, smoothly extending the top edge slightly upward behind the jawline and the lower edge slightly behind the collar so head tilts never expose a gap. Preserve the exact colour tone and soft shading of the input. Keep everything else transparent (no face or chin, no hair, no outfit, no collar, no necklace or bow).',
  front_hair_l:
    'only the LEFT-side front bangs lock(s) hanging across the left side of the forehead and brow (left side of the image), keeping their exact position, shape and lighting, with each strand closed cleanly at the parting root and pointed tip. Keep the rest of the canvas transparent (no center bangs, no right bangs, no long side locks below the temple, no hat, no face).',
  front_hair_r:
    'only the RIGHT-side front bangs lock(s) hanging across the right side of the forehead and brow (right side of the image), keeping their exact position, shape and lighting, with each strand closed cleanly at the parting root and pointed tip. Keep the rest of the canvas transparent (no center bangs, no left bangs, no long side locks below the temple, no hat, no face).',
  back_hair_low:
    'only the lower flowing back hair mass hanging below the shoulders behind the body and arms (including any long twin-tail tips or rear hair volume behind the torso and waist), keeping its exact position, scale and lighting from the input. Paint a generous rounded overlap behind the upper back hair and shoulders (never cut flat straight across at the top) and complete the hair volume hidden behind the body and arms (output fully transparent if the character has short hair that ends above the shoulders). Keep the rest of the canvas transparent (no front bangs, no cheek side locks, no face, no outfit).',
  front_hair:
    'the front hair together with any hat, hairband or other headwear worn on the head: the crown with its parting, the bangs and the locks of hair that frame the face. Keep the face opening between the bangs and side locks completely EMPTY and TRANSPARENT (do NOT fill the face cavity with hair or dark silhouette). Keep the rest of the canvas transparent (no ribbons or tails below the head, no hair below the shoulders, no face, no outfit).',
} as const;
export type LayerId = keyof typeof LAYERS;

/** Where a face layer's picture is cut from, and what to draw on it. `split` layers show both eyes and are cut into a left and a right layer. */
export interface CloseupSpec {
  crop: 'eyes' | 'face';
  prompt: string;
  /** the model draws both eyes (or ears) in one picture; it becomes `eye_l_<role>` / `brow_l` / `ear_l` and right counterpart */
  split?: { role: string; z: number; /** what the pieces are called: `eye_l_<role>` (default), `brow_l`, or `ear_l` */ part?: 'brow' | 'eye' | 'ear' };
}

const same = (what: string) => `${what} Draw it at exactly the same position and size as in the input. Nothing else.`;

/** Face parts drawn from a close-up, because the model draws small parts poorly on a full-body canvas. */
export const CLOSEUPS = {
  blush: { crop: 'face', prompt: same('only the blush on the cheeks: the soft pink blush patches on both cheeks (and any sweat or cheek marks), fading out softly at the edges. No skin outside the blush, no eyes, no nose, no mouth.') },
  brow: { crop: 'face', prompt: same('only the eyebrows: exactly one continuous brow per eye, following its original tilt. Exclude brow shadows, duplicate contours and overlapping strands of bangs. No eyes, no eyelashes, no hair, no skin.'), split: { part: 'brow', role: 'brow', z: 9.6 } },
  ears: {
    crop: 'face',
    prompt: same('only the human ears on the LEFT and RIGHT sides of the head, completing the rounded ear base slightly behind the hair and jawline, preserving the exact skin tone and ear shading of the input (output fully transparent if both ears are completely covered by hair). No face, no cheeks, no jaw, no hair, no earrings, no animal ears.'),
    split: { part: 'ear', role: 'ear', z: 6.8 },
  },
  eye_crease: {
    crop: 'eyes',
    prompt: same('ONLY the delicate thin double-eyelid crease lines just above the upper eyelashes of BOTH eyes on a completely transparent background — NO eyelashes, NO sclera, NO iris, NO eyebrow, and NO skin patch. Keep the exact colour, stroke weight and position of the input.'),
    split: { role: 'eyelid_crease', z: 9.35 },
  },
  eye_highlight: {
    crop: 'eyes',
    prompt: same('only the small bright white specular highlight sparkles inside the irises of BOTH eyes, on a fully transparent background (NEVER paint a solid white backdrop, opaque rectangle, or checkerboard). Nothing else.'),
    split: { role: 'highlight', z: 9.2 },
  },
  eye_iris: {
    crop: 'eyes',
    prompt: same('only the coloured iris and dark pupil of BOTH eyes (never omit them, never output a blank layer), each as a complete round coloured disc (completing the small top portion hidden under the upper eyelid) with its exact iris colour and dark pupil. No white sclera, no sparkles, no lashes, no skin.'),
    split: { role: 'iris', z: 9.1 },
  },
  eye_l: {
    crop: 'eyes',
    prompt: same('only the eye on the LEFT side of the image, complete: eyeball, iris, pupil, highlights, eyelid line and upper and lower lashes. No eyebrow, no skin. Nothing else.'),
  },
  eye_lashes: {
    crop: 'eyes',
    prompt: same('only the dark eyelashes, upper eyelid line and eyeliner of BOTH eyes and the lower lash line. No sclera, no iris, no skin.'),
    split: { role: 'lashes', z: 9.3 },
  },
  eye_r: {
    crop: 'eyes',
    prompt: same('only the eye on the RIGHT side of the image, complete: eyeball, iris, pupil, highlights, eyelid line and upper and lower lashes. No eyebrow, no skin. Nothing else.'),
  },
  eye_sclera: {
    crop: 'eyes',
    prompt: same('only the white of each eye (sclera): the complete eyeball shape of BOTH eyes, painting the part that the iris and the upper eyelid cover as the same eyeball shading. No iris, no highlights, no lashes, no skin.'),
    split: { role: 'sclera', z: 9 },
  },
  eyes_closed: {
    crop: 'eyes',
    prompt: same('BOTH eyes COMPLETELY SHUT / SLEEPING: ONLY a single thin, gentle downward-curved closed eyelash line (like ︶ ︶) for each eye — lowered to the middle/lower half of each eye socket with at most a faint eyelid crease above — on a completely transparent background. NEVER keep an open eye oval, NEVER draw lower lashes enclosing an open eye gap, NEVER draw white sclera or hollow blank eyes, and NEVER paint an opaque skin/peach eyelid patch. Match the input lash colour, brush style, stroke weight and head tilt.'),
    split: { role: 'closed', z: 10 },
  },
  eyes_smile: {
    crop: 'eyes',
    prompt: same('ONLY the happy smiling upward-curved dark eyelash arcs (like ^ ^) of BOTH eyes on a completely transparent background — no iris, no white sclera, and NO opaque peach/skin eyelid block painted around the lashes. Keep the exact lash colour, thickness and position of the input.'),
    split: { role: 'smile', z: 10 },
  },
  eyes_starry: {
    crop: 'eyes',
    prompt: same('both eyes wide open with crisp star-shaped highlights inside the irises, preserving the EXACT painting style, original colour temperature and soft natural brightness of the input (do NOT oversaturate, do NOT blow out neon glow, and do NOT paint any opaque skin patch outside the eyelashes/eyeballs).'),
    split: { role: 'starry', z: 10 },
  },
  face: {
    crop: 'face',
    prompt: same(
      'only a completely blank, featureless faceless head and ears from this illustration — like a smooth porcelain/mannequin head base with ZERO facial features — preserving the EXACT painting style, original colour temperature, directional lighting, soft ambient shadows, chin, and delicate soft jawline edge of the input (do NOT flatten the shading, do NOT shift the colour warmer, and do NOT draw a thick dark cartoon outline). Paint the entire forehead, brow bone, eye sockets, cheeks, nose area and lower face as smooth uninterrupted clean base tone in the exact same luminous lighting so the head is a complete clean base underneath. Completely erase all eyebrow strokes, brow shadows, eyelid creases, eyelashes, eyes, blush, nose shadow, mouth and fingers (no hair, no eyes, no eyelids, no eyebrows, no blush, no nose shadow, no mouth, no hands or fingers, no neck accessories, no collar or outfit).',
    ),
  },
  mouth: {
    crop: 'face',
    prompt: same(
      'only the mouth and lips from the picture, keeping their exact shape, lip colour, glossy highlights, shading and expression, fading softly at the outer lip edge (if fingers or hair touch the lips, complete the covered part of the lips naturally). No surrounding cheek or chin tone, no fingers, no nose, no eyes.',
    ),
  },
  mouth_cavity: { crop: 'face', prompt: same("only the inside of the open mouth, as a flat shape of dark red (deep crimson) filling the whole mouth opening when the mouth is opened wide as if saying 'ahh'. Just the plain dark red fill: NO teeth, NO tongue, NO lips, NO skin.") },
  mouth_lip: { crop: 'face', prompt: same("only the lips: the lip line or lips of the closed mouth, drawn so that they can lie on top of a mouth interior (the area between the lips stays empty and transparent). No teeth, no tongue, no skin.") },
  mouth_a: { crop: 'face', prompt: same("only the mouth, opened happily as if saying 'ahh' or laughing: a compact, naturally proportioned open mouth (fitting comfortably between the nose and chin without looking oversized) with a soft pink tongue and subtle upper teeth, preserving the exact colour temperature and lighting of the input, with NO surrounding cheek or chin skin.") },
  mouth_i: { crop: 'face', prompt: same("only the mouth, wide and stretched sideways as if saying 'eee': lips pulled wide showing clenched upper and lower teeth.") },
  mouth_o: { crop: 'face', prompt: same("only the mouth, a small round 'o' shape, as if saying 'oh'.") },
  mouth_open: { crop: 'face', prompt: same("only the mouth, open as if saying 'eh': a small open mouth with a pink tongue and a hint of upper teeth.") },
  mouth_pout: { crop: 'face', prompt: same('ONLY a cute pouting closed mouth (small puckered or turned-down pout lips) on a completely transparent background — NO surrounding cheek or chin skin patch, preserving the exact lip colour and lighting of the input.') },
  mouth_smile: { crop: 'face', prompt: same('ONLY the gentle closed-lip smiling mouth line and subtle lip colour, corners turned up, on a completely transparent background — NO surrounding cheek or chin skin patch.') },
  nose_shadow: { crop: 'face', prompt: same('only the small nose: the nose shadow, nostril marks or highlight of the nose. No skin outside the nose marks, no eyes, no mouth, no blush.') },
} as const satisfies Record<string, CloseupSpec>;
export type CloseupId = keyof typeof CLOSEUPS;
export type CropId = 'eyes' | 'face';

/**
 * Core dynamic expression variants (eyes, mouth shapes, blush) generated via Nano Banana 3 (1K closeups).
 */
export const CORE_EXPRESSION_IDS: readonly CloseupId[] = [
  'eyes_closed',
  'eyes_smile',
  'eyes_starry',
  'mouth_open',
  'mouth_smile',
  'mouth_a',
  'mouth_i',
  'mouth_o',
  'blush',
] as const;

/** Full set of dynamic expression add-ons including Ultra+ extra mouth variants (`mouth_pout`). */
export const ALL_EXPRESSION_IDS: readonly CloseupId[] = [...CORE_EXPRESSION_IDS, 'mouth_pout'] as const;

/**
 * The resolution a layer is drawn at. Full-canvas layers (hair, body, arms) are the main pieces and keep 2K; a close-up (face,
 * eyes, mouth) is a small part that ends up a few hundred pixels wide, so 1K is plenty and costs and waits much less.
 */
export const SMALL_LAYERS = new Set<string>(['hair_ornament', 'waist_ornament', 'chest_bow', 'headwear', 'ahoge', 'cat_ear_l', 'cat_ear_r', 'collar', 'neck', 'front_hair_l', 'front_hair_r']);
export const layerResolution = (id: string): '1K' | '2K' => (id in CLOSEUPS || SMALL_LAYERS.has(id) || isCustomLayer(id) ? '1K' : '2K');

/**
 * The hair is drawn as six independent blocks so each can swing on its own spring (see SWAY in core/rig.ts): a commercial rig
 * moves hair in many small chains, a single hair sheet can only move as one.
 * `completion` says how the block's hidden outline is painted back in; it is part of the prompt the model gets.
 */
export interface HairBlock {
  /** how the part hidden under other hair, the face or the body is completed */
  completion: string;
  id: LayerId;
  /** the spring chain (physics id in SWAY, core/rig.ts) that moves this block */
  chain: string;
  name: string;
  prompt: string;
}

export const HAIR_BLOCKS: HairBlock[] = [
  {
    chain: 'hair_back',
    completion: 'paint the hair behind the head, face and shoulders as one solid, complete mass, so nothing is hollow when the blocks in front of it move',
    id: 'back_hair',
    name: 'Back hair (whole)',
    prompt: `${LAYERS.back_hair} Draw it WITHOUT the side locks and WITHOUT the loose tips below the shoulder; paint the hair behind the head, face and shoulders as one solid complete mass.`,
  },
  {
    chain: 'hair_front',
    completion: 'close the bangs outline along the forehead and at the parting, with each bang lock ending in its own whole tip',
    id: 'front_hair',
    name: 'Front hair (bangs)',
    prompt: `${LAYERS.front_hair} ONLY the crown and the bangs across the forehead, WITHOUT the long side locks that fall past the cheeks; close the outline of the bangs so each lock is a whole shape.`,
  },
  { chain: 'hair_side_l', completion: 'complete the root and the part under the bangs and shoulder', id: 'hair_side_l', name: 'Left side hair', prompt: LAYERS.hair_side_l },
  { chain: 'hair_side_r', completion: 'complete the root and the part under the bangs and shoulder', id: 'hair_side_r', name: 'Right side hair', prompt: LAYERS.hair_side_r },
  { chain: 'hair_tip_l', completion: 'complete the part under the body, arm and other hair, with a clean root edge', id: 'hair_tip_l', name: 'Left hair tips', prompt: LAYERS.hair_tip_l },
  { chain: 'hair_tip_r', completion: 'complete the part under the body, arm and other hair, with a clean root edge', id: 'hair_tip_r', name: 'Right hair tips', prompt: LAYERS.hair_tip_r },
];
const HAIR_BLOCK_BACK = HAIR_BLOCKS.find((b) => b.id === 'back_hair')!.prompt;
const HAIR_BLOCK_FRONT = HAIR_BLOCKS.find((b) => b.id === 'front_hair')!.prompt;
export const HAIR_LAYER_IDS: LayerId[] = HAIR_BLOCKS.map((b) => b.id);

/**
 * The ultra tier splits everything that can move on its own. `ULTRA_DEFAULT` are the parts almost every outfit has; a picture adds
 * what it has (`ahoge`, `cat_ear_l/r`, `tail`) and leaves out what it lacks. The body and the front hair are then redrawn WITHOUT
 * whatever was cut out, or the cut-out part would sit twice (once in its own layer, once in the body) and ghost when it moves.
 */
export const ULTRA_DEFAULT: LayerId[] = ['skirt', 'leg_l', 'leg_r', 'headwear', 'hair_ornament', 'chest_bow', 'waist_ornament'];
/** High-value occluded-backing layers added exclusively by the Ultra+ tier (combined with zero-cost Stage 2 subdivision for ~95–110 layers). */
export const ULTRA_PLUS_LAYERS: LayerId[] = ['jacket_torso', 'collar', 'neck', 'front_hair_l', 'front_hair_r', 'back_hair_low'];
export const ULTRA_PLUS_CLOSEUPS: CloseupId[] = ['ears', 'eye_crease', 'mouth_pout'];
export const isUltraTier = (tierId: Tier['id']): boolean => tierId === 'ultra' || tierId === 'ultra_plus';
const EXCLUDES: Partial<Record<LayerId, string>> = {
  ahoge: 'the stray ahoge hair strand',
  back_hair_low: 'the lower back hair hanging below the shoulders',
  cat_ear_l: 'animal ears',
  cat_ear_r: 'animal ears',
  chest_bow: 'the bow, brooch or necklace at the neck',
  collar: 'the neckline collar, lapel, fur collar trim or shoulder straps',
  front_hair_l: 'the left-side bangs',
  front_hair_r: 'the right-side bangs',
  hair_ornament: 'hair clips, dangling charms, bells, tassels and earrings',
  headwear: 'any hat, cap, headband, mask or headdress',
  jacket_torso: 'any outer jacket, coat, cardigan, capelet or shawl',
  leg_l: 'legs, socks and shoes',
  leg_r: 'legs, socks and shoes',
  neck: 'the neck segment',
  skirt: 'the skirt',
  tail: 'any tail',
  waist_ornament: 'bows, tags, bags and charms hanging at the waist',
};
const unique = (a: string[]) => [...new Set(a)];
/** The body without whatever the chosen layers take over; framed as neutral 2D garment sprite isolation to avoid moderation false positives. */
export const ultraBodyPrompt = (chosen: LayerId[], extras: DetectedPart[] = []): string => {
  const hasNeck = chosen.includes('neck');
  const hasCollar = chosen.includes('collar');
  const hasJacket = chosen.includes('jacket_torso');
  const hasSeparateLower = chosen.includes('skirt') || chosen.includes('leg_l') || chosen.includes('leg_r');
  const keepPhrase =
    !hasNeck && !hasCollar && !hasJacket
      ? 'collar, upper garment bodice or jacket, belt, and neck'
      : [
          !hasCollar && 'collar',
          hasJacket ? 'inner shirt or dress bodice' : 'upper garment bodice or jacket',
          'belt',
          !hasNeck && 'neck',
        ]
          .filter(Boolean)
          .join(', ');
  const excludeItems = unique([
    ...chosen
      .filter((c) => c !== 'front_hair' && c !== 'front_hair_l' && c !== 'front_hair_r' && c !== 'back_hair_low')
      .map((c) => EXCLUDES[c] ?? ''),
    ...extras.map((e) => e.description),
  ].filter(Boolean));
  const excludeLine = excludeItems.length ? ` Leave these separately layered elements transparent: ${excludeItems.join(', ')}.` : '';
  const lowerLine = hasSeparateLower
    ? 'Stop cleanly at the waistline and leave everything below the waistline completely EMPTY and TRANSPARENT.'
    : 'Keep the visible lower garment intact where it is not separated into its own layer.';
  return `ONLY the upper torso garment sprite as an isolated 2D Live2D layer, keeping its exact position, scale and painting style from the input: ${keepPhrase}. Stop cleanly at the inner shoulder seam where the sleeves attach (do NOT duplicate outer sleeves or sleeve cuffs). ${lowerLine} Keep the head, hair, hat, arms, sleeves and hands completely transparent.${excludeLine} Smoothly complete only the small fabric areas of this upper garment behind overlapping hair strands, ribbons or sleeves.`;
};
/** The front hair without the ornaments, headwear, ears, ahoge and (in Ultra+) separated side bangs that have their own layers. */
export const ultraFrontHairPrompt = (chosen: LayerId[], extras: DetectedPart[] = []): string => {
  const excluded = unique([
    ...chosen.map((c) =>
      ['headwear', 'hair_ornament', 'ahoge', 'cat_ear_l', 'cat_ear_r', 'front_hair_l', 'front_hair_r'].includes(c)
        ? (EXCLUDES[c] ?? '')
        : '',
    ),
    ...extras.filter((e) => e.onHead).map((e) => e.description),
  ].filter(Boolean));
  const keepHeadwearLine = chosen.includes('headwear')
    ? ''
    : ' Keep any hat, bonnet, lace headdress, headband or headwear worn on the head intact on this layer.';
  if (excluded.length === 0) return `${HAIR_BLOCK_FRONT}${keepHeadwearLine}`;
  return `${HAIR_BLOCK_FRONT} Do NOT draw ${excluded.join(', ')}; paint the hair plainly where they were.${keepHeadwearLine}`;
};
const ULTRA_PLUS_BACK_HAIR_PROMPT =
  `${HAIR_BLOCK_BACK} Do NOT draw the lower back hair hanging below the shoulders (it is drawn as its own layer); stop smoothly around shoulder/upper-back height as a clean rounded mass.`;
/** Ultra+ face base without human ears (since `ears` draws `ear_l` and `ear_r` separately for 3D head-turn parallax). */
export const ULTRA_PLUS_FACE_PROMPT = same(
  'only a completely blank, featureless faceless head from this illustration WITHOUT the human ears — like a smooth porcelain/mannequin head oval with ZERO facial features and NO ears — preserving the EXACT painting style, original colour temperature, directional lighting, soft ambient shadows, chin, and delicate soft jawline edge of the input (do NOT flatten the shading, do NOT shift the colour warmer, and do NOT draw a thick dark cartoon outline). Paint the entire forehead, brow bone, eye sockets, cheeks, nose area and lower face as smooth uninterrupted clean base tone in the exact same luminous lighting so the head is a complete clean base underneath. Completely erase all ears, eyebrow strokes, brow shadows, eyelid creases, eyelashes, eyes, blush, nose shadow, mouth and fingers (no ears, no hair, no eyes, no eyelids, no eyebrows, no blush, no nose shadow, no mouth, no hands or fingers, no neck accessories, no collar or outfit).',
);

export interface Tier {
  /** false while a tier is not built */
  available: boolean;
  /** layers cut from a close-up (one generation each) */
  closeups: CloseupId[];
  /** what the picture can do with it */
  id: 'standard' | 'fine' | 'ultra' | 'ultra_plus';
  /** layers the image model draws on the full canvas (one generation each) */
  layers: LayerId[];
}

const BASE_LAYERS: LayerId[] = ['back_hair', 'front_hair', 'body', 'arm_l', 'arm_r'];

/** The fine tier draws the hair as six blocks (they replace back_hair / front_hair of the base set), each on its own spring. */
const HAIR_TIER_LAYERS: LayerId[] = [...HAIR_LAYER_IDS, 'body', 'arm_l', 'arm_r'];

const FINE_CLOSEUPS: CloseupId[] = [
  'face',
  'brow',
  'nose_shadow',
  'blush',
  'mouth_cavity',
  'mouth_lip',
  'eye_sclera',
  'eye_iris',
  'eye_highlight',
  'eye_lashes',
  'eyes_closed',
  'eyes_smile',
  'eyes_starry',
  'mouth_open',
  'mouth_a',
  'mouth_i',
  'mouth_o',
  'mouth_smile',
];

export const TIERS: Tier[] = [
  { available: true, closeups: ['face', 'eye_l', 'eye_r', 'mouth'], id: 'standard', layers: BASE_LAYERS },
  {
    available: true,
    closeups: FINE_CLOSEUPS,
    id: 'fine',
    layers: HAIR_TIER_LAYERS,
  },
  {
    available: true,
    closeups: FINE_CLOSEUPS,
    id: 'ultra',
    layers: [...HAIR_TIER_LAYERS, ...ULTRA_DEFAULT],
  },
  {
    available: true,
    closeups: [...FINE_CLOSEUPS, ...ULTRA_PLUS_CLOSEUPS],
    id: 'ultra_plus',
    layers: [...HAIR_TIER_LAYERS, ...ULTRA_DEFAULT, ...ULTRA_PLUS_LAYERS],
  },
];

/** A part found in the picture by the vision model, drawn as its own layer in the ultra tier. */
export interface DetectedPart {
  description: string;
  id: string;
  name: string;
  nameZh: string;
  /** hangs loose and swings (tassel, ribbon, cape, tail) rather than riding rigidly (bag, glasses, held item) */
  soft: boolean;
  onHead: boolean;
}

/**
 * Parts a built-in sample pack splits out that the accessory search does not name (the ahoge, the animal ears and the tail). A split
 * opened again from such a pack lists them as accessories too, so redrawing another layer does not drop them from the model.
 */
export const PACK_EXTRAS: Record<string, DetectedPart> = {
  ahoge: { description: 'the single stray hair strand (ahoge) sticking up from the top of the head', id: 'ahoge', name: 'Ahoge', nameZh: '呆毛', onHead: true, soft: false },
  cat_ear_l: { description: 'the animal ear on the LEFT side of the image, from its base to its tip', id: 'cat_ear_l', name: 'Left Ear', nameZh: '左耳', onHead: true, soft: false },
  cat_ear_r: { description: 'the animal ear on the RIGHT side of the image, from its base to its tip', id: 'cat_ear_r', name: 'Right Ear', nameZh: '右耳', onHead: true, soft: false },
  tail: { description: 'the animal tail hanging behind the body, from its root to its tip', id: 'tail', name: 'Tail', nameZh: '尾巴', onHead: false, soft: true },
};

/** `acc_<soft|hard>_<head|body>_<slug>`: the id says how the part moves, so the rig needs no extra data. */
export const isCustomLayer = (id: string): boolean => /^acc_(soft|hard)_(head|body)_[a-z0-9]{1,20}$/.test(id);

const slugOf = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 20) || 'part';

/** Reads the vision model's answer into a clean, de-duplicated list (at most 6), dropping anything malformed. */
export const parseDetected = (raw: unknown): DetectedPart[] => {
  const list = (raw as { parts?: unknown })?.parts;
  if (!Array.isArray(list)) return [];
  const out: DetectedPart[] = [];
  for (const r of list as Record<string, unknown>[]) {
    if (!r || typeof r.name !== 'string' || typeof r.description !== 'string' || !r.name.trim() || !r.description.trim()) continue;
    const soft = r.soft === true;
    const onHead = r.onHead === true;
    let id = `acc_${soft ? 'soft' : 'hard'}_${onHead ? 'head' : 'body'}_${slugOf(r.name)}`;
    for (let n = 2; out.some((o) => o.id === id); n++) id = `${id.replace(/\d+$/, '')}${n}`.slice(0, 40);
    if (!isCustomLayer(id)) continue;
    out.push({ description: r.description.trim().slice(0, 240), id, name: r.name.trim().slice(0, 40), nameZh: typeof r.nameZh === 'string' && r.nameZh.trim() ? r.nameZh.trim().slice(0, 20) : r.name.trim().slice(0, 40), onHead, soft });
    if (out.length >= 6) break;
  }
  return out;
};

export const accessoryPrompt = (description: string): string =>
  `only ${description}, keeping its exact position, scale and tilt from the input. Draw the whole object in place without shifting, rotating or resizing it, completing only what hair, arms or clothes cover. Keep the rest of the canvas transparent (no hair, no torso, no other accessories).`;

/** What the vision model is asked: the extras an outfit can have beyond the fixed ultra parts. */
export const DETECT_PROMPT =
  'You inspect one anime character illustration for a Live2D rig. List up to 6 separate accessories or props that could move independently and are NOT any of: the hat/headband/headdress, hair clips and hanging hair charms or earrings, the neck bow, waist-hanging charms, the skirt, the legs, the hair itself. Typical answers: a bag or backpack, a held item, a cape or cloak, wings, a tail, animal ears, glasses, gloves, a scarf, a halo, a large bow. For each give: name (short English), nameZh (short Chinese), description (one English phrase that points at it precisely, with colour and position, e.g. "the cream shoulder bag with the clapperboard on the left hip"), soft (true if it hangs loose and would swing, like a cape, tail, scarf, ribbon; false if it is rigid), onHead (true if worn on the head). Return an empty list when there is none. Do not invent anything that is not clearly visible.';

export const DETECT_SCHEMA = {
  name: 'parts',
  schema: {
    additionalProperties: false,
    properties: {
      parts: {
        items: {
          additionalProperties: false,
          properties: { description: { type: 'string' }, name: { type: 'string' }, nameZh: { type: 'string' }, onHead: { type: 'boolean' }, soft: { type: 'boolean' } },
          required: ['name', 'nameZh', 'description', 'soft', 'onHead'],
          type: 'object',
        },
        type: 'array',
      },
    },
    required: ['parts'],
    type: 'object',
  },
  strict: true,
} as const;

/**
 * Standard tier has no separate brow, nose_shadow or blush layers, so keep those facial features on `face`
 * instead of wiping the head to a flat blank oval.
 */
export const STANDARD_FACE_PROMPT = same(
  'only the face, head and ears from this illustration, preserving the EXACT painting style, original colour temperature, directional lighting, soft ambient shadows, cheek blush, sculpted nose and nose highlights, eyebrows, chin, and delicate soft jawline edge of the input (do NOT flatten the shading, do NOT warm up or darken the colour tone, and do NOT draw a thick dark outline around the jaw). Where hair, eyes, mouth or fingers covered parts of the face, cleanly paint them out in the exact same luminous lighting and rendering style so the head forms a complete clean shape underneath. No hair, no eyes, no mouth, no hands or fingers, no neck accessories, no collar or outfit.',
);

/** Layers whose prompt changes by tier: standard keeps brows/nose/blush on face; fine/ultra exclude side locks and tips from back/front hair; ultra also strips only the active (non-skipped) dedicated parts from body and front hair. */
export const tierPrompt = (
  id: string,
  tierId: Tier['id'],
  extras: DetectedPart[] = [],
  activeUltraLayers: readonly LayerId[] = tierId === 'ultra_plus' ? [...ULTRA_DEFAULT, ...ULTRA_PLUS_LAYERS] : ULTRA_DEFAULT,
): string | undefined => {
  if (tierId === 'standard') {
    if (id === 'face') return STANDARD_FACE_PROMPT;
    return undefined;
  }
  if (tierId === 'fine') {
    if (id === 'back_hair') return HAIR_BLOCK_BACK;
    if (id === 'front_hair') return HAIR_BLOCK_FRONT;
    return undefined;
  }
  if (!isUltraTier(tierId)) return undefined;
  if (id === 'back_hair') {
    return tierId === 'ultra_plus' && activeUltraLayers.includes('back_hair_low') ? ULTRA_PLUS_BACK_HAIR_PROMPT : HAIR_BLOCK_BACK;
  }
  if (id === 'face') return tierId === 'ultra_plus' ? ULTRA_PLUS_FACE_PROMPT : undefined;
  if (id === 'body') return ultraBodyPrompt([...activeUltraLayers], extras);
  if (id === 'front_hair') return ultraFrontHairPrompt([...activeUltraLayers], extras);
  const mine = extras.find((e) => e.id === id);
  return mine ? accessoryPrompt(mine.description) : undefined;
};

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

/** Maps a layer id to its sprite-sheet batching bucket (matching reference crop and target pixel resolution). */
export const layerSpriteBucket = (id: string): SpriteSheetBucket => {
  if (id in CLOSEUPS) return CLOSEUPS[id as CloseupId].crop;
  return layerResolution(id) === '2K' ? 'full_2k' : 'full_1k';
};

/**
 * High-sensitivity base & anatomical eye layers that stay solo (1K individual call) so skin tone,
 * full round iris inpainting, crisp white eye highlights, and eyelid creases match commercial single-layer quality.
 */
export const SOLO_ONLY_LAYERS = new Set<string>([
  'face',
  'eye_sclera',
  'eye_iris',
  'eye_highlight',
  'eye_lashes',
  'eye_crease',
]);

/** Plans break-even sprite-sheet batches for a list of layer ids without sacrificing per-layer pixel resolution. */
export const planLayerBatches = (
  ids: readonly string[],
  opts?: { anchorIds?: ReadonlySet<string>; excludeIds?: ReadonlySet<string> },
): SpriteBatchPlanItem[] => {
  const mergedExclude = new Set<string>(SOLO_ONLY_LAYERS);
  if (opts?.excludeIds) for (const id of opts.excludeIds) mergedExclude.add(id);
  return planSpriteBatches(ids, layerSpriteBucket, {
    ...(opts?.anchorIds ? { anchorIds: opts.anchorIds } : {}),
    excludeIds: mergedExclude,
  });
};

/** Credits for drawing an arbitrary list of layers using sprite-sheet batching; undefined while the price is unknown. */
export const estimateLayerListCredits = (
  ids: readonly string[],
  pricing: ModelPricing | null | undefined,
): number | undefined => {
  if (!pricing) return undefined;
  const batches = planLayerBatches(ids);
  let total = 0;
  for (const batch of batches) {
    const each = imageCredits(pricing, { inputImages: 1, resolution: batch.resolution });
    if (each === undefined) return undefined;
    total += each;
  }
  return total;
};

/** Total Nano Banana API calls a tier needs after sprite-sheet batching (much fewer than `tierImages(tier)`). */
export const tierApiCalls = (tier: Tier): number => planLayerBatches([...tier.layers, ...tier.closeups]).length;

/** Legacy per-layer unbatched credits for a tier (one generation per layer), kept for savings comparison. */
export const unbatchedTierCredits = (tier: Tier, pricing: ModelPricing | null | undefined): number | undefined => {
  let total = 0;
  for (const id of [...tier.layers, ...tier.closeups]) {
    const each = imageCredits(pricing, { inputImages: 1, resolution: layerResolution(id) });
    if (each === undefined) return undefined;
    total += each;
  }
  return total;
};

/** Credits for a whole split (with break-even sprite-sheet batching), from the model's live price; undefined while unknown. */
export const tierCredits = (tier: Tier, pricing: ModelPricing | null | undefined): number | undefined =>
  estimateLayerListCredits([...tier.layers, ...tier.closeups], pricing);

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

/**
 * Detects upstream image-model content-policy / safety-filter rejections so callers can retry once with a minimal
 * neutral 2D sprite-isolation prompt instead of failing immediately with the same wording.
 */
export const isContentPolicyError = (error: unknown): boolean => {
  const parts: string[] = [];
  if (typeof error === 'string') {
    parts.push(error);
  } else if (error && typeof error === 'object') {
    const e = error as { code?: unknown; message?: unknown; name?: unknown };
    if (typeof e.message === 'string') parts.push(e.message);
    if (typeof e.code === 'string') parts.push(e.code);
    if (typeof e.name === 'string') parts.push(e.name);
  }
  const text = parts.join(' ');
  return /content\s*policy|policy\s*(?:check|violation)|safety\s*(?:filter|check|block|policy|system)|prohibited[_\s]*content|image[_\s]*safety|blocked\s*by\s*(?:safety|policy|moderation)|moderation\s*(?:block|fail|check)|sensitive\s*content|unsafe\s*(?:prompt|content)|\bnsfw\b/i.test(
    text,
  );
};

const SAFE_FALLBACK_BODY_UPPER =
  'isolate only the central upper garment sprite above the waistline from this 2D anime character artwork at its exact position, scale and colours, keeping the head, hair, sleeves, and everything below the waistline completely transparent.';
const SAFE_FALLBACK_BODY_FULL =
  'isolate only the central character outfit sprite below the head from this 2D anime character artwork at its exact position, scale and colours, keeping the head, hair, and outer sleeves completely transparent.';

/** Ultra-neutral 2D sprite-masking fallback prompts used when a primary layer prompt triggers an image safety filter. */
const SAFE_FALLBACK_LAYERS: Record<LayerId, string> = {
  ahoge: 'isolate only the single stray hair strand on top of the head from this 2D anime artwork at its exact position and scale. Keep the rest of the canvas completely transparent.',
  arm_l: 'isolate only the LEFT sleeve and hand sprite on the left side of this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  arm_r: 'isolate only the RIGHT sleeve and hand sprite on the right side of this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  back_hair: 'isolate only the back hair sprite behind the character from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  back_hair_low: 'isolate only the lower back hair sprite below shoulder level from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  body: SAFE_FALLBACK_BODY_FULL,
  cat_ear_l: 'isolate only the left animal ear sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  cat_ear_r: 'isolate only the right animal ear sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  chest_bow: 'isolate only the bow, tie, brooch or collar ornament sprite at the neckline from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  collar: 'isolate only the neckline collar trim sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  front_hair: 'isolate only the front bangs and crown hair sprite from this 2D anime artwork at its exact position, scale and colours, leaving the face area transparent. Keep the rest of the canvas completely transparent.',
  front_hair_l: 'isolate only the left front bangs lock sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  front_hair_r: 'isolate only the right front bangs lock sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  hair_ornament: 'isolate only the hair clip, ribbon or earring ornament sprites from this 2D anime artwork at their exact positions, scales and colours. Keep the rest of the canvas completely transparent.',
  hair_side_l: 'isolate only the left cheek-framing side hair lock sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  hair_side_r: 'isolate only the right cheek-framing side hair lock sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  hair_tip_l: 'isolate only the left hanging hair tip sprite below shoulder level from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  hair_tip_r: 'isolate only the right hanging hair tip sprite below shoulder level from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  headwear: 'isolate only the headwear or hat sprite worn on top of the head from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  jacket_torso: 'isolate only the outer jacket, cardigan or capelet garment sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  leg_l: 'isolate only the visible LEFT leg and footwear sprite on the left side of this 2D anime artwork at its exact position, scale and colours, with a clean smooth top edge. Keep the rest of the canvas completely transparent.',
  leg_r: 'isolate only the visible RIGHT leg and footwear sprite on the right side of this 2D anime artwork at its exact position, scale and colours, with a clean smooth top edge. Keep the rest of the canvas completely transparent.',
  neck: 'isolate only the small neck segment between the chin and neckline collar from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  skirt: 'isolate only the skirt fabric sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  tail: 'isolate only the animal tail sprite from this 2D anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.',
  waist_ornament: 'isolate only the waistline bow, tag, pouch or charm accessory sprites from this 2D anime artwork at their exact positions, scales and colours. Keep the rest of the canvas completely transparent.',
};

const SAFE_FALLBACK_CLOSEUPS: Record<CloseupId, string> = {
  blush: same('isolate only the soft pink cheek blush marks on a transparent background.'),
  brow: same('isolate only the two eyebrows on a transparent background.'),
  ears: same('isolate only the left and right human ears on a transparent background.'),
  eye_crease: same('isolate only the thin upper double-eyelid crease lines of both eyes on a transparent background.'),
  eye_highlight: same('isolate only the small white specular highlight sparkles inside both irises on a transparent background.'),
  eye_iris: same('isolate only the coloured irises and pupils of both eyes on a transparent background.'),
  eye_l: same('isolate only the left eye sprite on a transparent background.'),
  eye_lashes: same('isolate only the dark eyelashes and eyelid lines of both eyes on a transparent background.'),
  eye_r: same('isolate only the right eye sprite on a transparent background.'),
  eye_sclera: same('isolate only the white eyeball shapes of both eyes on a transparent background.'),
  eyes_closed: same('draw only the closed curved dark eyelash arcs of both eyes on a transparent background.'),
  eyes_smile: same('draw only the happy upward-curved smiling eyelash arcs of both eyes on a transparent background.'),
  eyes_starry: same('draw only both eyes open with star-shaped highlights inside the irises on a transparent background.'),
  face: same('isolate only the smooth featureless porcelain head oval shape without hair or facial features, keeping the exact colour and lighting, on a transparent background.'),
  mouth: same('isolate only the mouth and lips sprite on a transparent background.'),
  mouth_a: same('draw only a small open smiling mouth saying "ahh" on a transparent background.'),
  mouth_cavity: same('draw only the dark crimson interior shape of an open mouth on a transparent background.'),
  mouth_i: same('draw only a wide smiling mouth saying "eee" on a transparent background.'),
  mouth_lip: same('draw only the closed lip outline on a transparent background.'),
  mouth_o: same('draw only a small round mouth saying "oh" on a transparent background.'),
  mouth_open: same('draw only a small open mouth saying "eh" on a transparent background.'),
  mouth_pout: same('draw only a small closed pouting mouth on a transparent background.'),
  mouth_smile: same('draw only a gentle closed smiling mouth line on a transparent background.'),
  nose_shadow: same('isolate only the small nose shadow and highlight mark on a transparent background.'),
};

/** Returns an ultra-neutral 2D sprite-masking fallback prompt for automatic retry after a content-policy rejection. */
export const safeFallbackPrompt = (
  id: string,
  tierId: Tier['id'] = 'standard',
  extras: DetectedPart[] = [],
  activeUltraLayers: readonly LayerId[] = tierId === 'ultra_plus' ? [...ULTRA_DEFAULT, ...ULTRA_PLUS_LAYERS] : ULTRA_DEFAULT,
): string => {
  if (id === 'body') {
    const separateLower = isUltraTier(tierId) && (activeUltraLayers.includes('skirt') || activeUltraLayers.includes('leg_l') || activeUltraLayers.includes('leg_r'));
    return separateLower ? SAFE_FALLBACK_BODY_UPPER : SAFE_FALLBACK_BODY_FULL;
  }
  if (id in SAFE_FALLBACK_LAYERS) return SAFE_FALLBACK_LAYERS[id as LayerId];
  if (id in SAFE_FALLBACK_CLOSEUPS) return SAFE_FALLBACK_CLOSEUPS[id as CloseupId];
  const extra = extras.find((e) => e.id === id);
  if (extra) {
    return `isolate only ${extra.description} as a 2D sprite from this anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.`;
  }
  return `isolate only the "${id.replace(/_/g, ' ')}" 2D sprite layer from this anime artwork at its exact position, scale and colours. Keep the rest of the canvas completely transparent.`;
};

/** Previous prompt strings kept so existing splits in generation history still map back to their layer id. */
const LEGACY_PROMPTS: [string, string][] = [
  ['headwear', 'only the visible headwear worn on the head (hat, cap, beret, bonnet, lace headdress, maid headpiece, headband, hair frill, crown, mask or hood) with any lace, flowers, roses, ribbons, bows or badges attached to it, keeping its exact position, scale, tilt and lower edge from the input (do NOT output a blank transparent canvas if any headwear or lace headdress is visible). If the top crown, brim, or lace trim of the headwear is sliced flat at the upper edge of the artwork, smoothly and naturally complete the missing upper arc upward into the empty margin in matching lace, fabric, shading, and line weight (never leave a flat straight cut line). Do NOT move, enlarge or droop the headwear downward, and do NOT invent or paint a dark hidden underside or inner bowl extending down over the bangs, forehead, face or eyes. No hair, no face, no hanging ear charms.'],
  ['headwear', 'only the visible headwear worn on the head (hat, cap, beret, bonnet, lace headdress, maid headpiece, headband, hair frill, crown, mask or hood) with any lace, flowers, roses, ribbons, bows or badges attached to it, keeping its exact position, scale, tilt and lower edge from the input (do NOT output a blank transparent canvas if any headwear or lace headdress is visible). Do NOT move, enlarge or droop the headwear downward, and do NOT invent or paint a dark hidden underside or inner bowl extending down over the bangs, forehead, face or eyes. No hair, no face, no hanging ear charms.'],
  ['leg_l', 'only the leg on the LEFT side of the image, keeping its exact position, scale and pose from the input: whatever part of the thigh, knee, sock or stocking and shoe is visible in the input, plus naturally completing the upper thigh hidden behind the skirt. Blend the completed upper thigh smoothly into the visible leg with ZERO skirt-hem outline, seam line, or cast-shadow crease across the thigh. Do NOT move, shrink or compress the leg, and do NOT invent a foot or shoe if the leg is cropped off or absent in the input (output fully transparent if no left leg is visible). No skirt, no other leg, no body.'],
  ['leg_r', 'only the leg on the RIGHT side of the image, keeping its exact position, scale and pose from the input: whatever part of the thigh, knee, sock or stocking and shoe is visible in the input, plus naturally completing the upper thigh hidden behind the skirt. Blend the completed upper thigh smoothly into the visible leg with ZERO skirt-hem outline, seam line, or cast-shadow crease across the thigh. Do NOT move, shrink or compress the leg, and do NOT invent a foot or shoe if the leg is cropped off or absent in the input (output fully transparent if no right leg is visible). No skirt, no other leg, no body.'],
  ['body', 'the body and clothes below the head only, WITHOUT the arms, outer shoulder caps, off-shoulder cuffs or sleeves: collar, upper torso, any bow or tie, belt, skirt or trousers, neck, legs, stockings and shoes. Stop cleanly at the inner shoulder/armpit edge where the arms attach — do NOT paint the outer arm shoulders or off-shoulder sleeve cuffs. No head, no hair, no hat, no arms or sleeves; paint naturally and completely what the sleeves and hair covered.'],
  ['arm_l', 'only the arm on the LEFT side of the image, keeping its exact position, scale and pose from the input, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Complete the hidden inner edge of the upper arm and shoulder behind the torso, bust or hair as a solid rounded sleeve/arm volume (never leave the upper arm pinched, hollowed or cut thin along the chest). Do NOT move, shift or resize the arm. Nothing else.'],
  ['arm_r', 'only the arm on the RIGHT side of the image, keeping its exact position, scale and pose from the input, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Complete the hidden inner edge of the upper arm and shoulder behind the torso, bust or hair as a solid rounded sleeve/arm volume (never leave the upper arm pinched, hollowed or cut thin along the chest). Do NOT move, shift or resize the arm. Nothing else.'],
  ['hair_side_l', 'only the side hair locks on the LEFT side of the image: the locks that frame the cheek and jaw from the temple down to the shoulder line (stop at the shoulder line — do NOT duplicate the long loose hair tips hanging below the shoulder). Complete the rounded root tucked under the bangs/hat and any small notch occluded by an ear or earring, while keeping the open cheek and face area cleanly transparent. No bangs, no crown, no tip hair below the shoulder, no face, no skin, no clothes.'],
  ['hair_side_r', 'only the side hair locks on the RIGHT side of the image: the locks that frame the cheek and jaw from the temple down to the shoulder line (stop at the shoulder line — do NOT duplicate the long loose hair tips hanging below the shoulder). Complete the rounded root tucked under the bangs/hat and any small notch occluded by an ear or earring, while keeping the open cheek and face area cleanly transparent. No bangs, no crown, no tip hair below the shoulder, no face, no skin, no clothes.'],
  ['hair_tip_l', 'only the loose hair ends on the LEFT side of the image: the hair tips hanging below the shoulder line. Paint a generous rounded root overlapping upward behind the side hair above the shoulder (never cut flat straight across at the top), and complete the inner hair volume hidden behind the shoulder, bust or arm instead of carving a sharp diagonal cutout along the chest. No bangs, no crown, no face, no skin, no clothes.'],
  ['hair_tip_r', 'only the loose hair ends on the RIGHT side of the image: the hair tips hanging below the shoulder line. Paint a generous rounded root overlapping upward behind the side hair above the shoulder (never cut flat straight across at the top), and complete the inner hair volume hidden behind the shoulder, bust or arm instead of carving a sharp diagonal cutout along the chest. No bangs, no crown, no face, no skin, no clothes.'],
  ['back_hair', 'the back hair only: all of the hair mass behind the head and body, including any twin tails or long strands falling behind, WITHOUT the front bangs; where the face and neck were, draw the hair mass as a solid shape. No face, no skin, no clothes.'],
  ['back_hair', 'the back hair only: all of the hair mass behind the head and body, including any twin tails or long strands falling behind, WITHOUT the front bangs; where the face and neck were, draw the hair mass as a solid shape. No face, no skin, no clothes. Draw it WITHOUT the side locks and WITHOUT the loose tips below the shoulder; paint the hair behind the head, face and shoulders as one solid complete mass.'],
  ['back_hair', 'the back hair only: all of the hair mass behind the head and body, including any twin tails or long strands falling behind, WITHOUT the front bangs; where the face and neck were, draw the hair mass as a solid shape. No face, no skin, no clothes. Draw it WITHOUT the side locks and WITHOUT the loose tips below the shoulder; paint the hair behind the head, face and shoulders as one solid complete mass. Do NOT draw the lower back hair hanging below the shoulders (it is drawn as its own layer); stop smoothly around shoulder/upper-back height as a clean rounded mass.'],
  ['front_hair', 'the front hair together with any hat, hairband or other headwear worn on the head: the crown with its parting, the bangs and the locks of hair that frame the face. Keep the face opening between the bangs and side locks completely EMPTY and TRANSPARENT (do NOT fill the face cavity with hair or dark silhouette). No ribbons or tails below the head, no hair below the shoulders, no face, no skin, no clothes.'],
  ['front_hair', 'the front hair together with any hat, hairband or other headwear worn on the head: the crown with its parting, the bangs and the locks of hair that frame the face. Keep the face opening between the bangs and side locks completely EMPTY and TRANSPARENT (do NOT fill the face cavity with hair or dark silhouette). No ribbons or tails below the head, no hair below the shoulders, no face, no skin, no clothes. ONLY the crown and the bangs across the forehead, WITHOUT the long side locks that fall past the cheeks; close the outline of the bangs so each lock is a whole shape.'],
  ['tail', 'only the animal tail (for example a fox or cat tail) hanging behind the body, complete from its root to its tip, with its fur and colours. Complete the root and the part the body, skirt or hair covered. No body, no hair, no clothes, no legs.'],
  ['hair_ornament', 'only the ornaments that hang from the hair and ears, keeping their exact positions and sizes from the input: hair clips with their dangling charms, ribbons and tails, bells, tassels and earrings. Complete each one cleanly in place without shifting or resizing. No hair, no hat, no face, no clothes.'],
  ['chest_bow', 'only the bow, tie, brooch or necklace at the neck and collar, keeping its exact position and size from the input. Complete the part hidden behind crossing strands or fingers without shifting or resizing. No clothes, no skin, no hair.'],
  ['waist_ornament', 'only the things that hang at the waist and hips, keeping their exact positions and sizes from the input: bows, tags, tassels, pouches, bags, recorders, charms and their cords. Complete each one cleanly in place without shifting or resizing. No clothes, no skin, no arms.'],
  ['jacket_torso', 'only the outer jacket, coat, cardigan, capelet, bolero or shawl worn over the upper torso, keeping its exact position, scale and folds from the input (output fully transparent if the character wears no outer layer over the shirt or dress). Stop cleanly at the inner shoulder edge without duplicating sleeves or arms. No inner shirt, no skin, no arms, no hair, no head.'],
  ['collar', 'only the neckline collar, lapel, fur collar trim, choker, shoulder straps or collar piece around the neck and upper chest, keeping its exact position and scale from the input (output fully transparent if there is no distinct collar, fur trim or neckline strap). No neck skin, no chest/torso, no bow or tie, no hair, no arms.'],
  ['neck', 'only the bare neck and upper collarbone skin connecting the head to the shoulders, completing the top of the neck smoothly upward behind the chin and jawline and the base slightly behind the collar or outfit so head tilts never expose a gap. Preserve the exact skin tone and soft shading of the input. No face or chin, no hair, no clothes, no collar, no necklace or bow.'],
  ['front_hair_l', 'only the LEFT-side front bangs lock(s) hanging across the left side of the forehead and brow (left side of the image), keeping their exact position, shape and lighting, with each strand closed cleanly at the parting root and pointed tip. No center bangs, no right bangs, no long side locks below the temple, no hat, no face, no skin.'],
  ['front_hair_r', 'only the RIGHT-side front bangs lock(s) hanging across the right side of the forehead and brow (right side of the image), keeping their exact position, shape and lighting, with each strand closed cleanly at the parting root and pointed tip. No center bangs, no left bangs, no long side locks below the temple, no hat, no face, no skin.'],
  ['back_hair_low', 'only the lower flowing back hair mass hanging below the shoulders behind the body and arms (including any long twin-tail tips or rear hair volume behind the torso and waist), keeping its exact position, scale and lighting from the input. Paint a generous rounded overlap behind the upper back hair and shoulders (never cut flat straight across at the top) and complete the hair volume hidden behind the body and arms (output fully transparent if the character has short hair that ends above the shoulders). No front bangs, no cheek side locks, no face, no skin, no clothes.'],
  ['leg_l', 'only the leg on the LEFT side of the image, keeping its exact position, scale and pose from the input: whatever part of the thigh, knee, sock or stocking and shoe is visible in the input, plus naturally completing the upper thigh hidden behind the skirt. Do NOT move, shrink or compress the leg, and do NOT invent a foot or shoe if the leg is cropped off or absent in the input (output fully transparent if no left leg is visible). No skirt, no other leg, no body.'],
  ['leg_r', 'only the leg on the RIGHT side of the image, keeping its exact position, scale and pose from the input: whatever part of the thigh, knee, sock or stocking and shoe is visible in the input, plus naturally completing the upper thigh hidden behind the skirt. Do NOT move, shrink or compress the leg, and do NOT invent a foot or shoe if the leg is cropped off or absent in the input (output fully transparent if no right leg is visible). No skirt, no other leg, no body.'],
  ['body', 'the body and clothes below the head only, WITHOUT the arms and sleeves: collar, upper body, any bow or tie, belt, skirt or trousers, neck, legs, stockings and shoes. No head, no hair, no hat, no arms or sleeves; paint naturally and completely what the sleeves and hair covered.'],
  ['mouth_smile', same('only the mouth, a gentle closed-lip smile, corners turned up.')],
  ['eyes_closed', same('ONLY the dark curved closed eyelashes and delicate eyelid crease line of BOTH eyes on a completely transparent background — no iris, no white sclera, and NO opaque peach/skin eyelid block painted around the lashes. Keep the exact lash colour, thickness, position and lighting of the input.')],
  ['eyes_closed', same('both eyes gently CLOSED: relaxed closed eyelids showing a curved dark lash line, no iris visible, one closed eye in the place of each open eye.')],
  ['eyes_smile', same('both eyes closed in a happy smiling arc (like ^ ^), joyful, curved upward lash lines, one in the place of each open eye.')],
  ['eyes_starry', same('both eyes wide open and sparkling, with big bright star-shaped highlights and extra small sparkles inside the irises, shiny excited eyes, each complete with eyeball, iris and lashes.')],
  ['mouth_a', same("only the mouth, opened WIDE as if shouting 'ahh': a large open mouth with a visible pink tongue and upper teeth.")],
  ['eye_highlight', same('only the small bright white highlight sparkles inside the irises of BOTH eyes. Nothing else.')],
  [
    'face',
    same(
      'only the clean face base, head and ears from this illustration, preserving the EXACT painting style, original colour temperature, directional lighting, soft ambient shadows, chin, and delicate soft jawline edge of the input (do NOT flatten the shading, do NOT shift the colour warmer, and do NOT draw a thick dark cartoon outline). Where hair, eyes, eyebrows, blush, nose shadow, mouth or fingers were, cleanly paint them out in the exact same luminous lighting and rendering style so the head is a complete clean base underneath. Remove all residual brow strokes and brow shadows, including fragments behind bangs. No hair, no eyes, no eyebrows, no blush, no nose shadow, no mouth, no hands or fingers, no neck accessories, no collar or outfit.',
    ),
  ],
  [
    'face',
    'the bare face as one complete round head shape, keeping the exact face outline, width and proportions of the picture: plain skin, chin and ears. Do NOT widen or fatten the cheeks; where hair covered the cheeks, jaw, forehead or temples, continue the visible head outline and a slim tapered chin so the head is whole. No hair, no eyes, no eyebrows, no blush, no nose shadow, no mouth, no neck accessories, no clothes; paint plain smooth skin where those were (the face must be a clean base that blush, nose shadow, brows, eyes and mouth are laid over).',
  ],
  [
    'face',
    'the clean face base as one complete round head shape, keeping the exact face outline, width and proportions of the picture: smooth face tone, chin and ears. Do NOT widen or fatten the cheeks; where hair covered the cheeks, jaw, forehead or temples, continue the visible head outline and a slim tapered chin so the head is whole. No hair, no eyes, no eyebrows, no blush, no nose shadow, no mouth, no neck accessories, no collar or outfit; fill those areas evenly with the same smooth face tone (the face must be a clean base that blush, nose shadow, brows, eyes and mouth are laid over).',
  ],
  ['mouth', 'only the closed mouth line. Nothing else.'],
  [
    'leg_l',
    'only the leg on the LEFT side of the image, from the top of the thigh to the foot: skin, sock or stocking and the shoe, complete as one piece; paint the upper thigh that the skirt covered. No skirt, no other leg, no body.',
  ],
  [
    'leg_r',
    'only the leg on the RIGHT side of the image, from the top of the thigh to the foot: skin, sock or stocking and the shoe, complete as one piece; paint the upper thigh that the skirt covered. No skirt, no other leg, no body.',
  ],
  [
    'hair_side_l',
    'only the side hair locks on the LEFT side of the image: the long locks that frame the face and fall past the cheek and jaw down to the shoulder, down to where the tip piece begins. Complete the outline that the bangs, the face and the shoulder covered, so each lock is a whole shape with its own rounded root. No bangs, no crown, no tip hair below the shoulder, no face, no skin, no clothes.',
  ],
  [
    'hair_side_r',
    'only the side hair locks on the RIGHT side of the image: the long locks that frame the face and fall past the cheek and jaw down to the shoulder, down to where the tip piece begins. Complete the outline that the bangs, the face and the shoulder covered, so each lock is a whole shape with its own rounded root. No bangs, no crown, no tip hair below the shoulder, no face, no skin, no clothes.',
  ],
  [
    'hair_tip_l',
    'only the loose hair ends on the LEFT side of the image: everything that hangs below the shoulder line (the tips of the side locks and of the back hair on that side). Complete the outline that the body, arm and other hair covered, so each tip is a whole pointed shape with a clean root edge at the top. No bangs, no crown, no face, no skin, no clothes.',
  ],
  [
    'hair_tip_r',
    'only the loose hair ends on the RIGHT side of the image: everything that hangs below the shoulder line (the tips of the side locks and of the back hair on that side). Complete the outline that the body, arm and other hair covered, so each tip is a whole pointed shape with a clean root edge at the top. No bangs, no crown, no face, no skin, no clothes.',
  ],
  [
    'front_hair',
    'the front hair together with any hat, hairband or other headwear worn on the head: the crown with its parting, the bangs and the locks of hair that frame the face. No ribbons or tails below the head, no hair below the shoulders, no face, no skin, no clothes.',
  ],
  [
    'arm_l',
    'only the arm on the LEFT side of the image, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Nothing else.',
  ],
  [
    'arm_l',
    'only the arm on the LEFT side of the image, keeping its exact position, scale and pose from the input, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Do NOT move, shift or resize the arm. Nothing else.',
  ],
  [
    'arm_r',
    'only the arm on the RIGHT side of the image, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Nothing else.',
  ],
  [
    'arm_r',
    'only the arm on the RIGHT side of the image, keeping its exact position, scale and pose from the input, complete as one piece: the whole sleeve from the shoulder to the cuff and the hand. Do NOT move, shift or resize the arm. Nothing else.',
  ],
  [
    'skirt',
    'only the skirt or the lower part of the dress that hangs from the waist, with all its layers, frills, hem and any cloth trails; complete the part that the legs, hands and body covered. No legs, no socks, no shoes, no upper body, no bow or hanging charm at the waist.',
  ],
  [
    'headwear',
    'only the headwear: the hat, cap, headband, hair frill, mask or headdress worn on top of the head, with any bow or badge attached to it; complete the part hidden behind the hair. No hair, no face, no hanging charms.',
  ],
  [
    'headwear',
    'only the visible headwear worn on the head (hat, cap, beret, headband, hair frill, mask or headdress) with any bow or badge attached to it, keeping its exact position, scale, tilt and lower edge from the input. Do NOT move, enlarge or droop the headwear downward, and do NOT invent or paint a dark hidden underside or inner bowl extending down over the bangs, forehead, face or eyes. No hair, no face, no hanging charms.',
  ],
  [
    'hair_ornament',
    'only the ornaments that hang from the hair and ears: hair clips with their dangling charms, ribbons and tails, bells, tassels and earrings. Complete each one as a whole object. No hair, no hat, no face, no clothes.',
  ],
  [
    'chest_bow',
    'only the bow, tie, brooch or necklace at the neck and collar. Complete the part hidden behind it. No clothes, no skin, no hair.',
  ],
  [
    'waist_ornament',
    'only the things that hang at the waist and hips: bows, tags, tassels, pouches, bags, recorders, charms and their cords. Complete each one as a whole object. No clothes, no skin, no arms.',
  ],
];

/** Which layer a generation prompt drew, when it is one of the standard layer prompts (an edited prompt is not recognised). */
export const layerIdOfPrompt = (prompt: string): string | null => {
  if (!prompt.startsWith(LAYER_PREFIX)) return null;
  const rest = prompt.slice(LAYER_PREFIX.length);
  if (rest === STANDARD_FACE_PROMPT || rest === ULTRA_PLUS_FACE_PROMPT) return 'face';
  if (rest === ULTRA_PLUS_BACK_HAIR_PROMPT) return 'back_hair';
  if (rest === SAFE_FALLBACK_BODY_UPPER || rest === SAFE_FALLBACK_BODY_FULL) return 'body';
  for (const [id, text] of Object.entries(LAYERS)) if (text === rest) return id;
  for (const b of HAIR_BLOCKS) if (b.prompt === rest) return b.id;
  for (const [id, spec] of Object.entries(CLOSEUPS)) if (spec.prompt === rest) return id;
  for (const [id, text] of Object.entries(SAFE_FALLBACK_LAYERS)) if (text === rest) return id;
  for (const [id, text] of Object.entries(SAFE_FALLBACK_CLOSEUPS)) if (text === rest) return id;
  for (const [id, text] of LEGACY_PROMPTS) if (text === rest) return id;
  return null;
};

/** The smallest tier that holds every one of these layers (a layer of the fine tier only needs the fine tier). */
export const tierForLayers = (ids: string[]): Tier['id'] => {
  if (ids.some((id) => (ULTRA_PLUS_LAYERS as string[]).includes(id) || (ULTRA_PLUS_CLOSEUPS as string[]).includes(id))) return 'ultra_plus';
  if (ids.some((id) => (ULTRA_DEFAULT as string[]).includes(id) || isCustomLayer(id))) return 'ultra';
  if (ids.some((id) => (HAIR_LAYER_IDS as string[]).includes(id) && id !== 'back_hair' && id !== 'front_hair')) return 'fine';
  const std = new Set(TIERS.find((t) => t.id === 'standard')!.closeups as readonly string[]);
  return ids.some((id) => id in CLOSEUPS && !std.has(id)) ? 'fine' : ids.some((id) => id in CLOSEUPS) ? 'standard' : 'standard';
};

/** A layout (face, eyes, mouth and the drawing's extent) scaled from one canvas to another. */
export const scaleLayout = <L extends { axisX: number; bounds: Rect; eyeL: Rect; eyeR: Rect; face: Rect; mouth: Rect; neckY: number }>(l: L, k: number): L => {
  const box = (r: Rect): Rect => ({ h: r.h * k, w: r.w * k, x: r.x * k, y: r.y * k });
  return { ...l, axisX: l.axisX * k, bounds: box(l.bounds), eyeL: box(l.eyeL), eyeR: box(l.eyeR), face: box(l.face), mouth: box(l.mouth), neckY: l.neckY * k };
};

/** Normalised [0..1000] bounding boxes returned by a vision model for the character's head features. */
export interface DetectedFaceLayout {
  eyeL: Rect;
  eyeR: Rect;
  face: Rect;
  mouth: Rect;
}

const RECT_SCHEMA = {
  additionalProperties: false,
  properties: { h: { type: 'number' }, w: { type: 'number' }, x: { type: 'number' }, y: { type: 'number' } },
  required: ['x', 'y', 'w', 'h'],
  type: 'object',
} as const;

/** Asks a vision model for exact normalised [0..1000] bounding boxes of the character's face, eyes and mouth. */
export const FACE_LAYOUT_PROMPT =
  'Locate the anime character\'s REAL head/face, eyes and mouth in this image. Return bounding boxes in normalised integer coordinates from 0 to 1000 relative to the full image with origin at top-left: x is the LEFT edge, y is the TOP edge, w is the WIDTH (right - left, NOT right edge), and h is the HEIGHT (bottom - top, NOT bottom edge). "face" is the full head/face framed by hair/bangs from upper forehead to chin and from left cheek/jaw to right cheek/jaw, strictly ABOVE the neck, collar, and shoulders. "eyeL" is the eye on the LEFT side of the image, "eyeR" is the eye on the RIGHT side of the image, and "mouth" is the lips/mouth. NEVER return raised hands, fingers, neck, collar, chest, clothing, or any gap between hands as the face.';

export const FACE_LAYOUT_SCHEMA = {
  name: 'face_layout',
  schema: {
    additionalProperties: false,
    properties: { eyeL: RECT_SCHEMA, eyeR: RECT_SCHEMA, face: RECT_SCHEMA, mouth: RECT_SCHEMA },
    required: ['face', 'eyeL', 'eyeR', 'mouth'],
    type: 'object',
  },
  strict: true,
} as const;

const validNormRect = (v: unknown): Rect | null => {
  if (!v || typeof v !== 'object') return null;
  const { h, w, x, y } = v as Record<string, unknown>;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  if (w <= 0 || h <= 0 || x < -50 || y < -50 || x + w > 1050 || y + h > 1050) return null;
  const x0 = Math.max(0, Math.min(1000, x));
  const y0 = Math.max(0, Math.min(1000, y));
  const x1 = Math.max(x0, Math.min(1000, x + w));
  const y1 = Math.max(y0, Math.min(1000, y + h));
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return { h: y1 - y0, w: x1 - x0, x: x0, y: y0 };
};

/** Parses and validates a vision model's face/eye/mouth bounding-box response (in 0..1000 image coordinates). */
export const parseFaceLayout = (raw: unknown): DetectedFaceLayout | null => {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const face = validNormRect(r.face);
  const eyeL = validNormRect(r.eyeL);
  const eyeR = validNormRect(r.eyeR);
  const mouth = validNormRect(r.mouth);
  if (!face || !eyeL || !eyeR || !mouth) return null;
  if (face.w < 40 || face.h < 40 || face.w > 850 || face.h > 650) return null;
  const cx = (b: Rect) => b.x + b.w / 2;
  const cy = (b: Rect) => b.y + b.h / 2;
  // Normalise left/right eye ordering in case the model answered in character-perspective left/right
  const [leftEye, rightEye] = cx(eyeL) <= cx(eyeR) ? [eyeL, eyeR] : [eyeR, eyeL];
  const nearFace = (b: Rect) =>
    cx(b) >= face.x - face.w * 0.15 &&
    cx(b) <= face.x + face.w * 1.15 &&
    cy(b) >= face.y - face.h * 0.1 &&
    cy(b) <= face.y + face.h * 1.15;
  if (!nearFace(leftEye) || !nearFace(rightEye) || !nearFace(mouth)) return null;
  if (cx(rightEye) - cx(leftEye) < face.w * 0.12) return null;
  if (cy(mouth) <= Math.min(cy(leftEye), cy(rightEye))) return null;
  return { eyeL: leftEye, eyeR: rightEye, face, mouth };
};

/** Maps a validated [0..1000] vision face layout into pixel coordinates on a `width x height` image, checking against character `bounds`. */
export const detectedFaceToLayout = (
  detected: DetectedFaceLayout,
  width: number,
  height: number,
  bounds: Rect,
): { axisX: number; bounds: Rect; eyeL: Rect; eyeR: Rect; face: Rect; mouth: Rect; neckY: number } | null => {
  const toPx = (r: Rect): Rect => ({ h: (r.h * height) / 1000, w: (r.w * width) / 1000, x: (r.x * width) / 1000, y: (r.y * height) / 1000 });
  const face = toPx(detected.face);
  const eyeL = toPx(detected.eyeL);
  const eyeR = toPx(detected.eyeR);
  const mouth = toPx(detected.mouth);
  const fcx = face.x + face.w / 2;
  const fcy = face.y + face.h / 2;
  if (fcx < bounds.x || fcx > bounds.x + bounds.w || fcy < bounds.y || fcy > bounds.y + bounds.h * 0.58) return null;
  if (face.w < bounds.w * 0.08 || face.h < bounds.h * 0.05 || face.w > bounds.w * 0.9 || face.h > bounds.h * 0.6) return null;
  return { axisX: fcx, bounds, eyeL, eyeR, face, mouth, neckY: face.y + face.h };
};

// ---- Pre-split artwork analysis & customizable split plan ----------------------------------------------------------

export type AnalyzablePartKey =
  | 'arms'
  | 'hair_side'
  | 'hair_tip'
  | 'back_hair_low'
  | 'headwear'
  | 'hair_ornament'
  | 'ahoge'
  | 'cat_ears'
  | 'jacket_torso'
  | 'collar'
  | 'chest_bow'
  | 'skirt'
  | 'waist_ornament'
  | 'legs'
  | 'tail';

export interface AnalyzablePartGroupDef {
  key: AnalyzablePartKey;
  layerIds: readonly LayerId[];
  /** Minimum tier at which this detected part is pre-checked by default in layer-by-layer mode. */
  minTier: Tier['id'];
  name: string;
  nameZh: string;
}

export const ANALYZABLE_PART_GROUPS: readonly AnalyzablePartGroupDef[] = [
  { key: 'arms', layerIds: ['arm_l', 'arm_r'], minTier: 'standard', name: 'Arms', nameZh: '双臂' },
  { key: 'hair_side', layerIds: ['hair_side_l', 'hair_side_r'], minTier: 'fine', name: 'Side Hair', nameZh: '侧发' },
  { key: 'hair_tip', layerIds: ['hair_tip_l', 'hair_tip_r'], minTier: 'fine', name: 'Hair Tips', nameZh: '长发发梢' },
  { key: 'back_hair_low', layerIds: ['back_hair_low'], minTier: 'ultra_plus', name: 'Lower Back Hair', nameZh: '后发下摆' },
  { key: 'headwear', layerIds: ['headwear'], minTier: 'ultra', name: 'Headwear', nameZh: '头饰 / 帽子' },
  { key: 'hair_ornament', layerIds: ['hair_ornament'], minTier: 'ultra', name: 'Hair Ornaments', nameZh: '发饰挂件' },
  { key: 'ahoge', layerIds: ['ahoge'], minTier: 'ultra', name: 'Ahoge', nameZh: '呆毛' },
  { key: 'cat_ears', layerIds: ['cat_ear_l', 'cat_ear_r'], minTier: 'ultra', name: 'Animal Ears', nameZh: '兽耳' },
  { key: 'jacket_torso', layerIds: ['jacket_torso'], minTier: 'ultra_plus', name: 'Outer Jacket', nameZh: '外套 / 披肩' },
  { key: 'collar', layerIds: ['collar'], minTier: 'ultra_plus', name: 'Collar / Straps', nameZh: '衣领 / 肩带' },
  { key: 'chest_bow', layerIds: ['chest_bow'], minTier: 'ultra', name: 'Neck Bow', nameZh: '胸前饰品' },
  { key: 'skirt', layerIds: ['skirt'], minTier: 'ultra', name: 'Skirt', nameZh: '裙摆' },
  { key: 'waist_ornament', layerIds: ['waist_ornament'], minTier: 'ultra', name: 'Waist Ornaments', nameZh: '腰间挂饰' },
  { key: 'legs', layerIds: ['leg_l', 'leg_r'], minTier: 'ultra', name: 'Legs', nameZh: '双腿' },
  { key: 'tail', layerIds: ['tail'], minTier: 'ultra', name: 'Tail', nameZh: '尾巴' },
] as const;

export const ANALYZABLE_PART_KEYS: readonly AnalyzablePartKey[] = ANALYZABLE_PART_GROUPS.map((g) => g.key);

export interface AnalyzedPartPresence {
  present: boolean;
  /** Optional normalised [0..1000] bounding box on the full illustration for interactive preview highlight. */
  box?: Rect;
}

export interface DetectedPartWithBox extends DetectedPart {
  box?: Rect;
}

/** Diagnostic categories checking whether an illustration is ready for clean Live2D splitting & rigging. */
export type SuitabilityIssueCode =
  | 'pose_perspective'
  | 'limb_occlusion'
  | 'face_occlusion'
  | 'framing_crop'
  | 'backdrop_noise'
  | 'subject_readiness';

export const SUITABILITY_ISSUE_CODES: readonly SuitabilityIssueCode[] = [
  'pose_perspective',
  'limb_occlusion',
  'face_occlusion',
  'framing_crop',
  'backdrop_noise',
  'subject_readiness',
] as const;

export type SuitabilitySeverity = 'high' | 'medium';
export type SuitabilityVerdict = 'good' | 'warn' | 'recommend';
export type ArtworkFraming = 'full_body' | 'three_quarter' | 'half_body' | 'bust_up';
export type StandardizeFraming = 'full_body' | 'keep';

export interface SuitabilityIssue {
  code: SuitabilityIssueCode;
  severity: SuitabilitySeverity;
  /** Optional short English note describing what was spotted (falls back to localized label by `code`). */
  detail?: string;
  /** Optional short Chinese note describing what was spotted (falls back to localized label by `code`). */
  detailZh?: string;
  /** Optional normalised [0..1000] bounding box on the illustration highlighting the issue area. */
  box?: Rect;
}

export interface ArtworkSuitability {
  verdict: SuitabilityVerdict;
  framing: ArtworkFraming;
  /** Smart default target framing if the user chooses to standardize this artwork. */
  recommendedFraming: StandardizeFraming;
  issues: SuitabilityIssue[];
  /** Concise English description of character identity (hair, eyes, outfit, accessories, art style) for zero-prompt conversion. */
  characterSummary: string;
}

/** Deterministic 3-tier verdict so clean standing art passes silently while hard cases prompt conversion. */
export function classifySuitabilityVerdict(issues: readonly SuitabilityIssue[]): SuitabilityVerdict {
  let high = 0;
  let medium = 0;
  for (const item of issues) {
    if (item.code === 'subject_readiness' && item.severity === 'high') return 'recommend';
    if (item.severity === 'high') high++;
    else medium++;
  }
  if (high >= 2) return 'recommend';
  if (high === 1 || medium >= 2) return 'warn';
  return 'good';
}

/**
 * Recommends keeping the original framing by default for cropped illustrations so surgical editing preserves
 * full face/costume resolution and original art style without shrinking the face or inventing lower outfits;
 * already full-body illustrations keep `full_body`. Users can always opt into `full_body` in one click.
 */
export function recommendedStandardizeFraming(framing: ArtworkFraming): StandardizeFraming {
  return framing === 'full_body' ? 'full_body' : 'keep';
}

/** Result of one pre-split artwork analysis pass (cached per artwork across tier switches). */
export interface SplitArtworkAnalysis {
  /** Cropped frame edge report (left/right/top) combining pixel border detection and suitability analysis. */
  edgeCrop?: EdgeCropReport;
  groups: Record<AnalyzablePartKey, AnalyzedPartPresence>;
  extras: DetectedPartWithBox[];
  source: 'vision' | 'heuristic';
  /** Live2D rig-readiness diagnosis returned in the same single VLM pass (or heuristic fallback). */
  suitability?: ArtworkSuitability;
}

/** Stage 2 zero-cost structural subdivision switches (all operate strictly on original artwork pixels). */
export interface SplitSubdivisionOptions {
  /** Subdivide eyes into lashes (upper/lower/crease), pupil, eyelid shadow & secondary highlight. */
  eyes: boolean;
  /** Subdivide mouth into upper/lower lips + anatomical cavity/teeth/tongue for continuous speech. */
  mouth: boolean;
  /** Subdivide each visible arm into upper arm, forearm & hand joints. */
  arms: boolean;
  /** Subdivide each visible leg into thigh, calf (& foot on full-body illustrations) joints. */
  legs?: boolean;
  /** Subdivide wide skirts into waistband + independent left / center / right flowing skirt panels. */
  skirt?: boolean;
  /** Subdivide bangs & long hair tips into independent multi-strand physics locks. */
  fineHair: boolean;
  /** Recover small dropped ornaments via lossless residual diff on Basic/Standard tiers. */
  residual: boolean;
}

/** Default Stage 2 structural subdivisions pre-checked for each quality tier (non-artwork FX is always OFF). */
export function defaultSubdivisionForTier(tierId: Tier['id']): SplitSubdivisionOptions {
  if (tierId === 'standard') {
    return { arms: false, eyes: false, fineHair: false, legs: false, mouth: false, residual: true, skirt: false };
  }
  if (tierId === 'fine') {
    return { arms: false, eyes: true, fineHair: true, legs: false, mouth: true, residual: true, skirt: false };
  }
  return { arms: true, eyes: true, fineHair: true, legs: true, mouth: true, residual: true, skirt: true };
}

/** Custom user-confirmed split checklist passed when starting a split from the wizard. */
export interface SplitCustomPlan {
  /** Optional part layer IDs explicitly skipped (absent in artwork or unchecked by user). */
  skippedLayerIds: readonly string[];
  /** Stage 2 structural subdivision switches. */
  subdivisions: SplitSubdivisionOptions;
  /** Enabled dynamic expression closeups (e.g. `eyes_closed`, `mouth_open`); unchecked items are neither drawn nor billed. */
  enabledExpressions: readonly CloseupId[];
  /** Enabled custom detected accessory IDs. */
  enabledExtraIds: readonly string[];
  /** Frame edges (`left`, `right`, `top`, `bottom`) to automatically expand & outpaint before splitting. */
  outpaintEdges?: readonly CroppedEdge[];
}

export const ANALYZE_SPLIT_PROMPT =
  'You inspect ONE anime character illustration before Live2D rigging to report: (1) which optional body/outfit parts are ACTUALLY visible, (2) any extra accessories, and (3) whether the illustration is suitable for direct Live2D splitting or should first be standardized into a clean front-view A-pose standing illustration. ' +
  'For each standard group key in "groups" (arms, hair_side, hair_tip, back_hair_low, headwear, hair_ornament, ahoge, cat_ears, jacket_torso, collar, chest_bow, skirt, waist_ornament, legs, tail), return: present (boolean) and box ({x,y,w,h} in 0..1000 normalised image coordinates, or null when present is false). ' +
  'Definitions: arms = visible sleeves/arms; hair_side = distinct long side locks framing the cheeks/jaw; hair_tip = loose hair tips hanging below the shoulders; back_hair_low = long back hair hanging below the shoulders behind the body/torso (false for short hair); headwear = any hat/cap/beret/bonnet/lace headdress/maid headpiece/headband/hair frill/crown/tiara/sleep mask worn on top of or framing the head (still true even if partially cropped at the top frame edge); hair_ornament = clips/ribbons/bells/tassels/earrings on hair or ears; ahoge = single stray antenna strand sticking up from crown; cat_ears = animal ears (fox/cat/wolf/bunny); jacket_torso = distinct outer jacket/coat/cardigan/capelet/shawl worn over a shirt or dress (false for a single-layer dress/top); collar = distinct neckline collar/lapel/fur collar trim/choker/shoulder straps around the neck and upper chest; chest_bow = bow/tie/brooch/necklace at collar; skirt = skirt or dress lower flare; waist_ornament = bows/tags/pouches/charms hanging at waist; legs = visible thighs/knees/stockings/shoes (false for bust-up/waist-up crops); tail = animal tail. ' +
  'Also list up to 6 additional clearly visible independent accessories/props in "extras" NOT covered above (e.g. bag, backpack, cape, wings, glasses, scarf, halo, held item), each with name (English), nameZh (Chinese), description (English phrase with colour/position), soft (boolean), onHead (boolean), and optional box ({x,y,w,h} in 0..1000). Return an empty extras array if none. ' +
  'Also return "suitability" with: ' +
  'framing ("full_body" head-to-toe | "three_quarter" cropped at thighs/knees/shins | "half_body" cropped at waist/hips | "bust_up" chest/shoulders up); ' +
  'characterSummary (one concise English sentence <= 45 words capturing BOTH the character identity — hair colour/style, eye shape/colour, age/vibe, outfit, accessories, legwear or bare legs — AND the exact art style / rendering technique such as semi-painterly thin coloured lineart vs cel-shaded so she can be faithfully redrawn without style loss); ' +
  'and issues (array of actual Live2D rigging obstacles only — return [] for a clean front-facing neutral standing illustration!). ' +
  'Issue codes & severities: ' +
  'pose_perspective (high if strong low/high camera angle, noticeable head/body tilt > 12 deg, heavy 3/4 or side turn > 25 deg, sitting/lying or foreshortening; medium for mild tilt/turn); ' +
  'limb_occlusion (high if hand on hip, arms crossed, hands pressed over chest/waist/skirt/face, or large prop overlapping torso; medium if one arm slightly touches torso); ' +
  'face_occlusion (high if bangs/hair/hand/shadow cover eyes or eyebrows, eyes closed, or extreme shouting/tongue expression; medium for light brow overlap); ' +
  'framing_crop (high if head crown or arms are cut off by frame edges; medium if cropped at thighs/knees/waist); ' +
  'backdrop_noise (high if busy scenery, strong dramatic cast shadows/backlighting, or text/watermark touching the character; omit or medium for a plain solid dark/white background or distant corner signature); ' +
  'subject_readiness (high if multiple characters in frame, uncoloured sketch, or non-character scene). ' +
  'For each issue include concise detail (English, <= 8 words), detailZh (Chinese, <= 12 chars), and box ({x,y,w,h} in 0..1000 or null).';

const NULLABLE_RECT_SCHEMA = {
  anyOf: [RECT_SCHEMA, { type: 'null' }],
} as const;

const GROUP_ITEM_SCHEMA = {
  additionalProperties: false,
  properties: {
    box: NULLABLE_RECT_SCHEMA,
    present: { type: 'boolean' },
  },
  required: ['present', 'box'],
  type: 'object',
} as const;

const SUITABILITY_ISSUE_SCHEMA = {
  additionalProperties: false,
  properties: {
    box: NULLABLE_RECT_SCHEMA,
    code: { enum: [...SUITABILITY_ISSUE_CODES], type: 'string' },
    detail: { type: 'string' },
    detailZh: { type: 'string' },
    severity: { enum: ['high', 'medium'], type: 'string' },
  },
  required: ['code', 'severity', 'detail', 'detailZh', 'box'],
  type: 'object',
} as const;

export const ANALYZE_SPLIT_SCHEMA = {
  name: 'split_analysis',
  schema: {
    additionalProperties: false,
    properties: {
      extras: {
        items: {
          additionalProperties: false,
          properties: {
            box: NULLABLE_RECT_SCHEMA,
            description: { type: 'string' },
            name: { type: 'string' },
            nameZh: { type: 'string' },
            onHead: { type: 'boolean' },
            soft: { type: 'boolean' },
          },
          required: ['name', 'nameZh', 'description', 'soft', 'onHead', 'box'],
          type: 'object',
        },
        type: 'array',
      },
      groups: {
        additionalProperties: false,
        properties: Object.fromEntries(ANALYZABLE_PART_KEYS.map((k) => [k, GROUP_ITEM_SCHEMA])),
        required: [...ANALYZABLE_PART_KEYS],
        type: 'object',
      },
      suitability: {
        additionalProperties: false,
        properties: {
          characterSummary: { type: 'string' },
          framing: { enum: ['full_body', 'three_quarter', 'half_body', 'bust_up'], type: 'string' },
          issues: {
            items: SUITABILITY_ISSUE_SCHEMA,
            type: 'array',
          },
        },
        required: ['framing', 'characterSummary', 'issues'],
        type: 'object',
      },
    },
    required: ['groups', 'extras', 'suitability'],
    type: 'object',
  },
  strict: true,
} as const;

const SUITABILITY_CODE_SET = new Set<string>(SUITABILITY_ISSUE_CODES);
const FRAMING_SET = new Set<string>(['full_body', 'three_quarter', 'half_body', 'bust_up']);

function parseSuitability(raw: unknown): ArtworkSuitability | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const s = raw as Record<string, unknown>;
  const framing: ArtworkFraming =
    typeof s.framing === 'string' && FRAMING_SET.has(s.framing)
      ? (s.framing as ArtworkFraming)
      : 'full_body';
  const characterSummary =
    typeof s.characterSummary === 'string' ? s.characterSummary.trim().slice(0, 260) : '';

  const byCode = new Map<SuitabilityIssueCode, SuitabilityIssue>();
  const rawIssues = Array.isArray(s.issues) ? s.issues : [];
  for (const item of rawIssues) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.code !== 'string' || !SUITABILITY_CODE_SET.has(rec.code)) continue;
    const code = rec.code as SuitabilityIssueCode;
    const severity: SuitabilitySeverity = rec.severity === 'high' ? 'high' : 'medium';
    const detail = typeof rec.detail === 'string' ? rec.detail.trim().slice(0, 80) : '';
    const detailZh = typeof rec.detailZh === 'string' ? rec.detailZh.trim().slice(0, 40) : '';
    const box = validNormRect(rec.box) ?? undefined;
    const prev = byCode.get(code);
    if (!prev || (prev.severity === 'medium' && severity === 'high')) {
      byCode.set(code, {
        code,
        severity,
        ...(detail ? { detail } : {}),
        ...(detailZh ? { detailZh } : {}),
        ...(box ? { box } : {}),
      });
    }
  }

  const issues = [...byCode.values()].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));
  return {
    characterSummary,
    framing,
    issues,
    recommendedFraming: recommendedStandardizeFraming(framing),
    verdict: classifySuitabilityVerdict(issues),
  };
}

/** Parses a vision LLM's `ANALYZE_SPLIT_SCHEMA` JSON response into a clean `SplitArtworkAnalysis`, or null when invalid. */
export function parseSplitAnalysis(raw: unknown): SplitArtworkAnalysis | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rawGroups = r.groups as Record<string, unknown> | undefined;
  if (!rawGroups || typeof rawGroups !== 'object') return null;

  const groups = {} as Record<AnalyzablePartKey, AnalyzedPartPresence>;
  for (const key of ANALYZABLE_PART_KEYS) {
    const entry = rawGroups[key] as Record<string, unknown> | undefined;
    const present = entry?.present === true;
    const box = present ? validNormRect(entry?.box) ?? undefined : undefined;
    groups[key] = { present, ...(box ? { box } : {}) };
  }

  const rawExtras = Array.isArray(r.extras) ? r.extras : [];
  const parsedExtras = parseDetected({ parts: rawExtras });
  const extras: DetectedPartWithBox[] = parsedExtras.map((p, idx) => {
    const rawItem = rawExtras[idx] as Record<string, unknown> | undefined;
    const box = validNormRect(rawItem?.box) ?? undefined;
    return box ? { ...p, box } : p;
  });

  const suitability = parseSuitability(r.suitability);
  return { extras, groups, source: 'vision', ...(suitability ? { suitability } : {}) };
}

/**
 * Fast local geometric fallback analysis when vision analysis is unavailable or offline:
 * estimates bounding boxes from the detected character layout so the interactive checklist & preview highlights always work.
 */
export function fallbackSplitAnalysis(
  layout: { axisX: number; bounds: Rect; eyeL: Rect; eyeR: Rect; face: Rect; mouth: Rect; neckY: number },
  width: number,
  height: number,
  extras: DetectedPart[] = [],
): SplitArtworkAnalysis {
  const invW = 1000 / Math.max(1, width);
  const invH = 1000 / Math.max(1, height);
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const norm = (x: number, y: number, w: number, h: number): Rect => {
    const x0 = clamp(x * invW, 0, 980);
    const y0 = clamp(y * invH, 0, 980);
    const x1 = clamp((x + w) * invW, x0 + 10, 1000);
    const y1 = clamp((y + h) * invH, y0 + 10, 1000);
    return { h: Math.round(y1 - y0), w: Math.round(x1 - x0), x: Math.round(x0), y: Math.round(y0) };
  };

  const b = layout.bounds;
  const f = layout.face;
  const bodyRatio = (b.y + b.h - layout.neckY) / Math.max(1, f.h);
  const hasTorso = bodyRatio > 0.65;
  const hasLowerBody = bodyRatio > 1.75;
  const hasLegs = bodyRatio > 2.3;
  const crownRoom = (f.y - b.y) / Math.max(1, f.h);

  const groups: Record<AnalyzablePartKey, AnalyzedPartPresence> = {
    ahoge: {
      present: crownRoom > 0.42,
      ...(crownRoom > 0.42 ? { box: norm(layout.axisX - f.w * 0.25, b.y, f.w * 0.5, f.h * 0.35) } : {}),
    },
    arms: {
      present: hasTorso,
      ...(hasTorso ? { box: norm(b.x + b.w * 0.08, layout.neckY, b.w * 0.84, Math.min(b.y + b.h - layout.neckY, f.h * 1.45)) } : {}),
    },
    back_hair_low: {
      present: hasTorso,
      ...(hasTorso ? { box: norm(b.x + b.w * 0.1, layout.neckY + f.h * 0.15, b.w * 0.8, Math.min(b.y + b.h - layout.neckY, f.h * 1.5)) } : {}),
    },
    cat_ears: { present: false },
    chest_bow: {
      present: hasTorso,
      ...(hasTorso ? { box: norm(layout.axisX - f.w * 0.35, layout.neckY, f.w * 0.7, f.h * 0.45) } : {}),
    },
    collar: {
      present: hasTorso,
      ...(hasTorso ? { box: norm(layout.axisX - f.w * 0.55, layout.neckY - f.h * 0.05, f.w * 1.1, f.h * 0.45) } : {}),
    },
    hair_ornament: {
      present: true,
      box: norm(f.x - f.w * 0.35, f.y - f.h * 0.15, f.w * 1.7, f.h * 0.7),
    },
    hair_side: {
      present: true,
      box: norm(f.x - f.w * 0.38, f.y, f.w * 1.76, f.h * 1.35),
    },
    hair_tip: {
      present: hasTorso,
      ...(hasTorso ? { box: norm(b.x + b.w * 0.05, layout.neckY + f.h * 0.3, b.w * 0.9, Math.min(b.y + b.h - layout.neckY, f.h * 1.4)) } : {}),
    },
    headwear: {
      present: crownRoom > 0.28,
      ...(crownRoom > 0.28 ? { box: norm(f.x - f.w * 0.2, b.y, f.w * 1.4, Math.max(f.h * 0.45, f.y - b.y + f.h * 0.1)) } : {}),
    },
    jacket_torso: { present: false },
    legs: {
      present: hasLegs,
      ...(hasLegs ? { box: norm(layout.axisX - f.w * 0.65, layout.neckY + f.h * 2.0, f.w * 1.3, Math.max(f.h * 0.6, b.y + b.h - (layout.neckY + f.h * 2.0))) } : {}),
    },
    skirt: {
      present: hasLowerBody,
      ...(hasLowerBody ? { box: norm(layout.axisX - f.w * 0.85, layout.neckY + f.h * 1.15, f.w * 1.7, f.h * 1.05) } : {}),
    },
    tail: { present: false },
    waist_ornament: {
      present: hasLowerBody,
      ...(hasLowerBody ? { box: norm(layout.axisX - f.w * 0.7, layout.neckY + f.h * 0.95, f.w * 1.4, f.h * 0.55) } : {}),
    },
  };

  // Conservative local geometric suitability fallback (never false-positives 'recommend' on clean standing art)
  const framing: ArtworkFraming = hasLegs
    ? 'full_body'
    : hasLowerBody
      ? 'three_quarter'
      : hasTorso
        ? 'half_body'
        : 'bust_up';
  const issues: SuitabilityIssue[] = [];
  const eyeCenterLY = layout.eyeL.y + layout.eyeL.h / 2;
  const eyeCenterRY = layout.eyeR.y + layout.eyeR.h / 2;
  if (Math.abs(eyeCenterLY - eyeCenterRY) > Math.max(4, f.h * 0.14)) {
    issues.push({
      box: norm(f.x, f.y, f.w, f.h),
      code: 'pose_perspective',
      severity: 'medium',
    });
  }
  const topClipped = b.y <= height * 0.01;
  const sideClipped = b.x <= width * 0.01 || b.x + b.w >= width * 0.99;
  if (topClipped || sideClipped) {
    issues.push({
      box: norm(b.x, b.y, b.w, b.h),
      code: 'framing_crop',
      severity: topClipped ? 'high' : 'medium',
    });
  }

  const suitability: ArtworkSuitability = {
    characterSummary: '',
    framing,
    issues,
    recommendedFraming: recommendedStandardizeFraming(framing),
    verdict: classifySuitabilityVerdict(issues),
  };

  return { extras, groups, source: 'heuristic', suitability };
}

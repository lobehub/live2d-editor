export interface RawImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel */
  data: Uint8ClampedArray;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Heuristic layout of a character: all coordinates in image pixels. */
export interface Layout {
  bounds: Box;
  axisX: number;
  face: Box;
  eyeL: Box;
  eyeR: Box;
  mouth: Box;
  /** y where the chin/neck ends and the body begins */
  neckY: number;
}

export type PartId =
  | 'back_hair'
  | 'twintail_l'
  | 'twintail_r'
  | 'body'
  | 'face'
  | 'eye_l'
  | 'eye_r'
  | 'mouth'
  | 'front_hair';

export type VariantPartId = 'eye_l_closed' | 'eye_l_smile' | 'eye_r_closed' | 'eye_r_smile' | 'mouth_open' | 'mouth_o' | 'mouth_smile';
/** rig parts: the 9 base parts plus optional expression layers cross-faded by parameters */
export type AnyPartId = string;

/** Layer compositing blend mode supported by WebGL2, Canvas2D, and PSD import/export. */
export type BlendMode = 'normal' | 'multiply' | 'add';

export interface Part {
  id: AnyPartId;
  /** head-turn parallax depth override (otherwise a per-id default) */
  depth?: number;
  /** moves with the head (default: decided from the id) */
  head?: boolean;
  /** rotation pivot in canvas px (e.g. the shoulder for an arm); default: derived from the id */
  pivot?: { x: number; y: number };
  /** display names / category from the layer set's manifest */
  nameZh?: string;
  group?: string;
  /** target part id whose alpha clips this layer (Live2D Clipping Mask) */
  clippingId?: AnyPartId;
  /** compositing blend mode (default 'normal') */
  blendMode?: BlendMode;
  /** optional parent layer / group id for hierarchical organization */
  parentId?: AnyPartId;
  name: string;
  /** cropped texture (RGBA) */
  image: RawImage;
  /** top-left of the texture in the canvas */
  x: number;
  y: number;
  z: number;
}

export interface ParamDef {
  id: string;
  name: string;
  group: 'head' | 'eyes' | 'brows' | 'mouth' | 'body' | 'physics';
  /** display unit suffix, e.g. '°' */
  unit?: string;
  min: number;
  max: number;
  default: number;
  /** display step */
  step: number;
}

export interface MeshData {
  cols: number;
  rows: number;
  /** rest positions in canvas pixels, [x0,y0,x1,y1,...] */
  vertices: number[];
  /** uv in texture pixels, same layout as vertices */
  uvs: number[];
  triangles: number[];
}

export interface RigPart {
  id: AnyPartId;
  name: string;
  texture: string;
  bounds: Box;
  z: number;
  /** how far the part sits in front of the face plane for head-turn parallax (negative = behind) */
  depth: number;
  anchor: { x: number; y: number };
  head?: boolean;
  nameZh?: string;
  group?: string;
  clippingId?: AnyPartId;
  blendMode?: BlendMode;
  parentId?: AnyPartId;
  mesh: MeshData;
  /** ordered deformer ids applied to this part's vertices */
  deformers: string[];
}

export type Deformer =
  | { id: string; type: 'eyeOpen'; param: string; gazeX: string; gazeY: string; brow: string; part: string; smile?: string; pivot?: { x: number; y: number }; eyeW?: number; gazeGain?: number; masked?: boolean; jelly?: boolean; lidRole?: 'upper' | 'lower'; /** rest-pose eye-line roll angle in radians (clockwise positive in canvas coords) */ tilt?: number }
  | { id: string; type: 'brow'; y: string; angle: string; sign: 1 | -1; tilt?: number }
  | { id: string; type: 'neck' }
  | { id: string; type: 'armSwing'; param: string; sign: 1 | -1; physics: string; pivot?: { x: number; y: number } }
  | { id: string; type: 'armJoint'; param: string; sign: 1 | -1; physics: string; pivot: { x: number; y: number }; gain: number }
  | { id: string; type: 'legSwing'; param: string; sign: 1 | -1; pivot?: { x: number; y: number } }
  | { id: string; type: 'legJoint'; param: string; sign: 1 | -1; pivot: { x: number; y: number }; gain: number }
  | { id: string; type: 'catEar'; physics: string; sign: 1 | -1 }
  | { id: string; type: 'mouthOpen'; param: string; form?: string; part: PartId; pivot?: { x: number; y: number }; w?: number; h?: number; lipRole?: 'upper' | 'lower'; tilt?: number }
  | { id: string; type: 'mouthVariant'; param: string; form?: string; kind: 'open' | 'o' | 'smile' | 'cavity' | 'teethUpper' | 'teethLower' | 'tongue'; pivot?: { x: number; y: number }; w?: number; h?: number; tilt?: number }
  | { id: string; type: 'fxFloat'; kind: 'tear' | 'sweat' | 'anger' | 'sparkle' | 'heart' | 'gloom' }
  | { id: string; type: 'hairSway'; physics: string; manual: string; part: string; weightPower: number }
  | { id: string; type: 'bust'; physics: string; part: string }
  | { id: string; type: 'headTurn'; paramX: string; paramY: string; paramZ: string }
  | { id: string; type: 'breath'; param: string }
  | { id: string; type: 'bodyRotate'; paramX: string; paramZ: string };

export interface PhysicsDef {
  id: string;
  name: string;
  /** which Param drives the global multiplier for this chain */
  gainParam: string;
  stiffness: number;
  damping: number;
  inertia: number;
  idle: number;
  /** this segment hangs off another chain: it is pulled toward the parent's swing and lags behind it */
  parent?: string;
}

export interface Rig {
  format: 'lobehub-live2d-studio/rig@1';
  generator: string;
  canvas: { width: number; height: number };
  layout: Layout;
  parameters: ParamDef[];
  parts: RigPart[];
  deformers: Deformer[];
  physics: PhysicsDef[];
}

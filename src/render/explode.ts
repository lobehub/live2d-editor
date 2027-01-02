import { layerGroup, type LayerGroup } from '../core/layers.ts';
import type { Box, Rig, RigPart } from '../core/types.ts';
import type { PassPlan } from './passes.ts';
import type { Explode, ExplodeAxis, ExplodeAxisWeights, ExplodeCameraPreset, View } from './types.ts';

export type ExplodeVec3 = [number, number, number];
export type ExplodeViewPole = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export interface GizmoPoleState {
  pole: ExplodeViewPole;
  axis: ExplodeAxis;
  positive: boolean;
  label: string;
  /** projected 2D position in unit sphere coordinates (-1..1, +y down) */
  x: number;
  y: number;
  /** depth toward viewer (-1..1, +1 = facing camera) */
  z: number;
}

export interface ExplodeStratum {
  /** 0-based order from backmost to frontmost in draw order */
  index: number;
  /** 1-based display rank */
  rank: number;
  /** stable identifier for hover/focus tracking */
  id: string;
  /** representative part id for localized labelling */
  labelPartId: string;
  /** semantic group of the stratum */
  group: LayerGroup;
  /** ordered part ids belonging to this stratum (back to front) */
  partIds: string[];
  /** normalized position along the explode axis, centered on face pivot (~[-0.5, 0.5]) */
  t: number;
  /** 3D world offset for this stratum's glass slice plane */
  shift: ExplodeVec3;
  /** padded bounding box in canvas px for the stratum's slice plate */
  bounds: Box;
}

export interface ExplodeScene {
  cx: number;
  cy: number;
  dist: number;
  zoom: number;
  rot: Float32Array;
  /** camera look direction in rotated world space (3rd row of rot) */
  viewDir: ExplodeVec3;
  axis: ExplodeAxis;
  axisWeights: ExplodeAxisWeights;
  amount: number;
  bounds: Box;
  strata: ExplodeStratum[];
  /** per-part 3D offset including micro-offset within its stratum */
  shiftOf: Map<string, ExplodeVec3>;
  /** part id -> stratum index */
  stratumOf: Map<string, number>;
  /** normalized depth factor 0 (farthest back) .. 1 (frontmost) per part */
  depthNormOf: Map<string, number>;
  /** 3D endpoints of the active axis spine rail (world coords: x, y in canvas px, z in px) */
  railStart: ExplodeVec3;
  railEnd: ExplodeVec3;
  /** 3D anchor of the XYZ origin triad */
  triadOrigin: ExplodeVec3;
  triadLen: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  depth: number;
  persp: number;
}

/** Standard DCC color accents per axis (X = coral red, Y = emerald green, Z = cobalt blue). */
export const EXPLODE_AXIS_HEX: Record<ExplodeAxis, string> = {
  x: '#f87171',
  y: '#34d399',
  z: '#60a5fa',
};

export const EXPLODE_AXIS_RGB: Record<ExplodeAxis, [number, number, number]> = {
  x: [0.973, 0.443, 0.443],
  y: [0.204, 0.827, 0.600],
  z: [0.376, 0.647, 0.980],
};

/** Subtle semantic tint per layer group for slice corner brackets and callout pills. */
export const EXPLODE_GROUP_RGB: Record<LayerGroup, [number, number, number]> = {
  hair: [0.753, 0.518, 0.988], // violet
  face: [0.984, 0.443, 0.522], // rose
  body: [0.380, 0.647, 0.980], // blue
  acc: [0.984, 0.749, 0.141], // amber
};

export const EXPLODE_GROUP_HEX: Record<LayerGroup, string> = {
  hair: '#c084fc',
  face: '#fb7185',
  body: '#60a5fa',
  acc: '#fbbf24',
};

export const EXPLODE_AXES: readonly ExplodeAxis[] = ['z', 'x', 'y'];

/** Opposite pole for Blender-style click-again flip (+Z <-> -Z, +X <-> -X, +Y <-> -Y). */
export function oppositeViewPole(pole: ExplodeViewPole): ExplodeViewPole {
  return (pole[0] === '+' ? `-${pole[1]}` : `+${pole[1]}`) as ExplodeViewPole;
}

/** Exact camera yaw/pitch to look straight down a 3D editor axis pole (+X Right, -X Left, +Y Top, -Y Bottom, +Z Front, -Z Back). */
export function explodeViewAngles(pole: ExplodeViewPole): { yaw: number; pitch: number } {
  switch (pole) {
    case '+z': return { yaw: 0, pitch: 0 };
    case '-z': return { yaw: Math.PI, pitch: 0 };
    case '+x': return { yaw: -Math.PI / 2, pitch: 0 };
    case '-x': return { yaw: Math.PI / 2, pitch: 0 };
    case '+y': return { yaw: 0, pitch: -1.44 };
    case '-y': return { yaw: 0, pitch: 1.44 };
  }
}

const GIZMO_POLES: readonly { pole: ExplodeViewPole; axis: ExplodeAxis; positive: boolean; label: string; vec: ExplodeVec3 }[] = [
  { pole: '+x', axis: 'x', positive: true, label: 'X', vec: [1, 0, 0] },
  { pole: '-x', axis: 'x', positive: false, label: '-X', vec: [-1, 0, 0] },
  // Canvas +Y is down, so standard 3D-editor +Y (Up) maps to world (0, -1, 0)
  { pole: '+y', axis: 'y', positive: true, label: 'Y', vec: [0, -1, 0] },
  { pole: '-y', axis: 'y', positive: false, label: '-Y', vec: [0, 1, 0] },
  { pole: '+z', axis: 'z', positive: true, label: 'Z', vec: [0, 0, 1] },
  { pole: '-z', axis: 'z', positive: false, label: '-Z', vec: [0, 0, -1] },
];

/** Projects the 6 XYZ orientation gizmo poles using the live camera rotation matrix, sorted back-to-front for painter rendering. */
export function projectGizmoPoles(rot: Float32Array): GizmoPoleState[] {
  const out: GizmoPoleState[] = GIZMO_POLES.map(({ pole, axis, positive, label, vec }) => {
    const [vx, vy, vz] = vec;
    const x = rot[0] * vx + rot[3] * vy + rot[6] * vz;
    const y = rot[1] * vx + rot[4] * vy + rot[7] * vz;
    const z = rot[2] * vx + rot[5] * vy + rot[8] * vz;
    return { pole, axis, positive, label, x, y, z };
  });
  return out.sort((a, b) => a.z - b.z);
}

export function explodeAxisWeights(axis: ExplodeAxis): ExplodeAxisWeights {
  return {
    x: axis === 'x' ? 1 : 0,
    y: axis === 'y' ? 1 : 0,
    z: axis === 'z' ? 1 : 0,
  };
}

/** Tailored studio camera orbit angles for each explode axis and camera preset. */
export function explodeCameraPreset(axis: ExplodeAxis, preset: ExplodeCameraPreset): { yaw: number; pitch: number } {
  if (preset === 'front') return { yaw: 0, pitch: 0 };
  if (axis === 'x') {
    if (preset === 'iso') return { yaw: -0.48, pitch: -0.36 };
    if (preset === 'side') return { yaw: 0.0, pitch: 0.0 };
    return { yaw: -0.20, pitch: -0.09 };
  }
  if (axis === 'y') {
    if (preset === 'iso') return { yaw: 0.66, pitch: -0.54 };
    if (preset === 'side') return { yaw: 0.0, pitch: -0.14 };
    return { yaw: 0.42, pitch: -0.38 };
  }
  // axis === 'z'
  if (preset === 'iso') return { yaw: 0.84, pitch: -0.44 };
  if (preset === 'side') return { yaw: 1.26, pitch: -0.05 };
  return { yaw: 0.72, pitch: -0.20 };
}

/** Column-major 3x3 rotation matrix for GLSL: R = Rx(pitch) * Ry(yaw). */
export function explodeRotation(yaw: number, pitch: number): Float32Array {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Column 0: [cy, sp*sy, -cp*sy]
  // Column 1: [0, cp, sp]
  // Column 2: [sy, -sp*cy, cp*cy]
  return new Float32Array([cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy]);
}

/** Canonical base key that pairs symmetric L/R parts and expression variants onto the same stratum. */
function stratumSlotKey(id: string): string {
  const k = id.toLowerCase();
  // Strip L/R side markers so eye_l + eye_r, arm_l + arm_r, twintail_l + twintail_r sit co-planar
  const normalized = k
    .replace(/_(l|r)(_|$)/g, '_$2')
    .replace(/^(left|right)_/g, '')
    .replace(/_(closed|smile|open|o|angry|sad|shock|starry|variant\w*)$/g, '')
    .replace(/_+$/g, '');
  return normalized || k;
}

/** Broad anatomical tier within a layer group so front hair separates cleanly from back hair, etc. */
function anatomicalBand(id: string, group: LayerGroup): string {
  const k = id.toLowerCase();
  if (group === 'hair') {
    if (/back_hair|twintail|ponytail|braid_back/.test(k)) return 'hair:back';
    if (/side_hair|hair_side/.test(k)) return 'hair:side';
    if (/front_hair|bangs|ahoge/.test(k)) return 'hair:front';
    return 'hair:mid';
  }
  if (group === 'face') {
    if (/^(face|face_base|head_base|ear_)/.test(k)) return 'face:base';
    if (/^(blush|nose|hair_shadow)/.test(k)) return 'face:skin_fx';
    if (/^eye_/.test(k)) return 'face:eye';
    if (/^mouth/.test(k)) return 'face:mouth';
    if (/^brow_/.test(k)) return 'face:brow';
    return 'face:detail';
  }
  if (group === 'body') {
    if (/back_skirt|cape|coat_back|wing|tail/.test(k)) return 'body:back';
    if (/leg|foot|shoe|thigh/.test(k)) return 'body:lower';
    if (/arm|hand|sleeve/.test(k)) return 'body:limb';
    if (/neck/.test(k)) return 'body:neck';
    if (/skirt|dress|shirt|torso|chest|bust|body/.test(k)) return 'body:core';
    return 'body:other';
  }
  return 'acc:item';
}

function unionBox(a: Box | null, b: Box): Box {
  if (!a) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function clampBox(b: Box, ref: Box, padX: number, padY: number): Box {
  const minW = ref.w * 0.24;
  const minH = ref.h * 0.14;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const w = Math.max(minW, b.w + padX * 2);
  const h = Math.max(minH, b.h + padY * 2);
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function computeOffset(
  t: number,
  tSym: number,
  amount: number,
  w: ExplodeAxisWeights,
  bounds: Box,
): ExplodeVec3 {
  const spreadZ = bounds.h * 0.94 * amount;
  const spreadX = Math.max(bounds.w * 1.65, bounds.h * 1.05) * amount;
  const spreadY = bounds.h * 1.08 * amount;
  // Subtle Z stagger during X/Y explode so co-moving plates never z-fight and retain 3D depth
  const staggerZ = bounds.h * 0.12 * amount * (w.x + w.y);
  // X and Y spread symmetrically around the stack midpoint so top/bottom/sides never clip out of frame
  const dx = tSym * spreadX * w.x;
  // Canvas +Y is down; negative dy lifts front layers upward like an axonometric stack
  const dy = -tSym * spreadY * w.y;
  const dz = t * spreadZ * w.z + tSym * staggerZ;
  return [dx, dy, dz];
}

/**
 * Builds the complete 3D exploded scene layout:
 * - Groups co-planar symmetric pairs (L/R) and clipped child masks into coherent anatomical strata
 * - Computes crisp cross-group spacing while keeping strict draw-order monotonicity
 * - Supports smooth 3-axis (X / Y / Z) offset vectors and gentle auto-zoom framing
 */
export function buildExplodeScene(
  rig: Rig,
  plan: PassPlan,
  ex: Explode,
  hidden: ReadonlySet<string>,
  solo?: string | null,
): ExplodeScene {
  const b = rig.layout.bounds;
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dist = Math.max(b.w, b.h) * 2.75;
  const rot = explodeRotation(ex.yaw, ex.pitch);
  const viewDir: ExplodeVec3 = [rot[2], rot[5], rot[8]];
  const axis: ExplodeAxis = ex.axis ?? 'z';
  const rawW = ex.axisWeights ?? explodeAxisWeights(axis);
  const wSum = rawW.x + rawW.y + rawW.z;
  const axisWeights: ExplodeAxisWeights = wSum > 1e-4
    ? { x: rawW.x / wSum, y: rawW.y / wSum, z: rawW.z / wSum }
    : explodeAxisWeights(axis);
  const amount = Math.max(0, Math.min(1, ex.amount));

  // Gentle auto-zoom compensation so high X/Y/Z explode stays cleanly framed inside the stage
  const zoom = 1 / (1 + amount * (0.20 * axisWeights.z + 0.56 * axisWeights.x + 0.64 * axisWeights.y));

  // Build structural strata across all rig parts (independent of blink/expression alpha so animation never jitters)
  interface RawCluster {
    id: string;
    group: LayerGroup;
    band: string;
    parts: RigPart[];
    cursor: number;
  }

  const clusters: RawCluster[] = [];
  const partToCluster = new Map<string, number>();

  for (const part of rig.parts) {
    const grp = layerGroup(part.id, part.group);
    const band = anatomicalBand(part.id, grp);
    const slot = stratumSlotKey(part.id);
    const clipTarget = plan.clipTarget.get(part.id);

    // 1. Clipped children bond tightly onto their mask target's stratum (if already placed and close)
    if (clipTarget !== undefined) {
      const targetIdx = partToCluster.get(clipTarget);
      if (targetIdx !== undefined && clusters.length - 1 - targetIdx <= 3) {
        clusters[targetIdx].parts.push(part);
        partToCluster.set(part.id, targetIdx);
        continue;
      }
    }

    // 2. Symmetric L/R pairs & expression variants sharing the same anatomical band merge onto the last stratum
    const prev = clusters[clusters.length - 1];
    if (prev) {
      const prevSameSlot = prev.parts.some((p) => stratumSlotKey(p.id) === slot);
      const prevSameBand = prev.band === band;
      // Merge L/R pairs, expression variants, or tightly coupled facial details within the same band (e.g. eye parts)
      const isEyeOrMouthDetail = band === 'face:eye' || band === 'face:mouth' || band === 'face:brow';
      if (prevSameSlot || (prevSameBand && isEyeOrMouthDetail)) {
        prev.parts.push(part);
        partToCluster.set(part.id, clusters.length - 1);
        continue;
      }
    }

    // 3. Otherwise start a new stratum with semantic gap sizing
    let cursor = 0;
    if (prev) {
      const sameGroup = prev.group === grp;
      const sameBand = prev.band === band;
      const step = sameBand ? 0.55 : sameGroup ? 0.85 : 1.45;
      cursor = prev.cursor + step;
    }
    const idx = clusters.length;
    clusters.push({ id: part.id, group: grp, band, parts: [part], cursor });
    partToCluster.set(part.id, idx);
  }

  // Filter to strata that have at least one non-hidden (and solo-matching) part, while keeping stable normalized t
  const minCursor = clusters.length > 0 ? clusters[0].cursor : 0;
  const maxCursor = clusters.length > 0 ? clusters[clusters.length - 1].cursor : 1;
  const span = Math.max(1e-4, maxCursor - minCursor);

  // Anchor pivot around the face stratum so the face sits calmly near the orbit origin
  const facePartId = plan.face ?? rig.parts.find((p) => /^(face|face_base)$/i.test(p.id))?.id ?? null;
  const faceClusterIdx = facePartId ? (partToCluster.get(facePartId) ?? -1) : -1;
  const midCursor = (minCursor + maxCursor) / 2;
  const pivotCursor = faceClusterIdx >= 0 ? clusters[faceClusterIdx].cursor : midCursor;

  const padX = Math.max(10, b.w * 0.025);
  const padY = Math.max(10, b.h * 0.018);

  const strata: ExplodeStratum[] = [];
  const shiftOf = new Map<string, ExplodeVec3>();
  const stratumOf = new Map<string, number>();
  const depthNormOf = new Map<string, number>();

  for (let ci = 0; ci < clusters.length; ci++) {
    const cl = clusters[ci];
    const visibleParts = cl.parts.filter((p) => !hidden.has(p.id) && (!solo || solo === p.id));
    if (visibleParts.length === 0) continue;

    const t = clusters.length <= 1 ? 0 : (cl.cursor - pivotCursor) / span;
    const tSym = clusters.length <= 1 ? 0 : (cl.cursor - midCursor) / span;
    const depthNorm = clusters.length <= 1 ? 0.5 : (cl.cursor - minCursor) / span;
    const baseShift = computeOffset(t, tSym, amount, axisWeights, b);

    let box: Box | null = null;
    let largestArea = -1;
    let labelPartId = visibleParts[0].id;
    for (const vp of visibleParts) {
      box = unionBox(box, vp.bounds);
      const area = vp.bounds.w * vp.bounds.h;
      if (area > largestArea) {
        largestArea = area;
        labelPartId = vp.id;
      }
    }

    const sIdx = strata.length;
    const stratum: ExplodeStratum = {
      index: sIdx,
      rank: sIdx + 1,
      id: cl.id,
      labelPartId,
      group: cl.group,
      partIds: visibleParts.map((p) => p.id),
      t,
      shift: baseShift,
      bounds: clampBox(box!, b, padX, padY),
    };
    strata.push(stratum);

    // Assign exact per-part shift with tiny monotonic micro-offset within the stratum to prevent z-fighting
    const mCount = visibleParts.length;
    for (let mi = 0; mi < mCount; mi++) {
      const vp = visibleParts[mi];
      const microT = mCount > 1 ? ((mi / (mCount - 1)) - 0.5) * 0.012 : 0;
      const pShift = computeOffset(t + microT, tSym + microT, amount, axisWeights, b);
      shiftOf.set(vp.id, pShift);
      stratumOf.set(vp.id, sIdx);
      depthNormOf.set(vp.id, depthNorm);
    }
  }

  // Spine rail positioned cleanly along the lower-left edge of the character prism so it never obstructs the silhouette
  const minT = strata.length > 0 ? strata[0].t : -0.5;
  const maxT = strata.length > 0 ? strata[strata.length - 1].t : 0.5;
  const railPad = 0.08;
  const railStartShift = computeOffset(minT - railPad, -0.5 - railPad, amount, axisWeights, b);
  const railEndShift = computeOffset(maxT + railPad, 0.5 + railPad, amount, axisWeights, b);
  const railAnchorX = b.x - b.w * 0.06;
  const railAnchorY = b.y + b.h * 0.96;
  const railStart: ExplodeVec3 = [railAnchorX + railStartShift[0], railAnchorY + railStartShift[1], railStartShift[2]];
  const railEnd: ExplodeVec3 = [railAnchorX + railEndShift[0], railAnchorY + railEndShift[1], railEndShift[2]];

  const triadOrigin: ExplodeVec3 = [railAnchorX + railStartShift[0], railAnchorY + railStartShift[1], railStartShift[2]];
  const triadLen = Math.max(b.w, b.h) * 0.085;

  return {
    cx,
    cy,
    dist,
    zoom,
    rot,
    viewDir,
    axis,
    axisWeights,
    amount,
    bounds: b,
    strata,
    shiftOf,
    stratumOf,
    depthNormOf,
    railStart,
    railEnd,
    triadOrigin,
    triadLen,
  };
}

/** Projects a 3D world-space point (canvas px x, y and depth z) to 2D CSS coordinates matching the GLSL vertex shader. */
export function projectExplodePoint(scene: ExplodeScene, view: View, pt: ExplodeVec3): ProjectedPoint {
  const lx = pt[0] - scene.cx;
  const ly = pt[1] - scene.cy;
  const lz = pt[2];
  const r = scene.rot;
  const qx = r[0] * lx + r[3] * ly + r[6] * lz;
  const qy = r[1] * lx + r[4] * ly + r[7] * lz;
  const qz = r[2] * lx + r[5] * ly + r[8] * lz;
  const persp = 1 / Math.max(1 - qz / scene.dist, 0.08);
  const wx = scene.cx + qx * persp * scene.zoom;
  const wy = scene.cy + qy * persp * scene.zoom;
  return {
    x: wx * view.scale + view.tx,
    y: wy * view.scale + view.ty,
    depth: qz,
    persp,
  };
}

/**
 * Exact painter's order for parallel exploded strata:
 * Depth along the camera look vector depends ONLY on the stratum's 3D shift vector, never its 2D bounding-box center.
 */
export function sortExplodeStrata(scene: ExplodeScene): ExplodeStratum[] {
  const [vx, vy, vz] = scene.viewDir;
  const frontFacing = vz >= 0;
  return [...scene.strata].sort((a, b) => {
    const da = vx * a.shift[0] + vy * a.shift[1] + vz * a.shift[2];
    const db = vx * b.shift[0] + vy * b.shift[1] + vz * b.shift[2];
    if (Math.abs(da - db) > 1e-4) return da - db;
    return frontFacing ? a.index - b.index : b.index - a.index;
  });
}

function pointInQuad(px: number, py: number, quad: [ProjectedPoint, ProjectedPoint, ProjectedPoint, ProjectedPoint]): boolean {
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
    if (cross > 0) pos++;
    else if (cross < 0) neg++;
  }
  return pos === 0 || neg === 0;
}

/** Hit-tests the topmost stratum glass plate under CSS pointer coordinates (cssX, cssY). */
export function hitTestExplodeStratum(
  scene: ExplodeScene,
  view: View,
  cssX: number,
  cssY: number,
): ExplodeStratum | null {
  const ordered = sortExplodeStrata(scene);
  // Iterate front-to-back
  for (let i = ordered.length - 1; i >= 0; i--) {
    const st = ordered[i];
    const { x, y, w, h } = st.bounds;
    const [sx, sy, sz] = st.shift;
    const p0 = projectExplodePoint(scene, view, [x + sx, y + sy, sz]);
    const p1 = projectExplodePoint(scene, view, [x + w + sx, y + sy, sz]);
    const p2 = projectExplodePoint(scene, view, [x + w + sx, y + h + sy, sz]);
    const p3 = projectExplodePoint(scene, view, [x + sx, y + h + sy, sz]);
    if (pointInQuad(cssX, cssY, [p0, p1, p2, p3])) return st;
  }
  return null;
}

/** Picks up to `maxCount` evenly distributed strata for callout labels, always prioritizing the focused stratum. */
export function pickLabeledStrata(
  strata: readonly ExplodeStratum[],
  focusId: string | null,
  maxCount = 8,
): ExplodeStratum[] {
  if (strata.length <= maxCount) return [...strata];
  const picked = new Set<number>();
  picked.add(0);
  picked.add(strata.length - 1);
  if (focusId) {
    const fi = strata.findIndex((s) => s.id === focusId);
    if (fi >= 0) picked.add(fi);
  }
  // Prefer group boundaries first so major transitions (back hair -> body -> face -> front hair -> acc) always show
  for (let i = 1; i < strata.length - 1 && picked.size < maxCount; i++) {
    if (strata[i].group !== strata[i - 1].group) picked.add(i);
  }
  // Fill remaining slots evenly across indices
  const step = (strata.length - 1) / Math.max(1, maxCount - 1);
  for (let k = 1; k < maxCount - 1 && picked.size < maxCount; k++) {
    const idx = Math.round(k * step);
    if (!picked.has(idx)) picked.add(idx);
  }
  return [...picked].sort((a, b) => a - b).map((i) => strata[i]);
}

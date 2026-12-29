import { deformPart, makeCtx } from './deform.ts';
import { defaultValues, type Values } from './params.ts';
import type { ProductionGrade, ProductionIssueSeverity } from './productionQA.ts';
import { buildRig } from './rig.ts';
import { isDynamicVariantId } from './splitRefine.ts';
import type { Layout, Part, Rig, RigPart } from './types.ts';

export type MotionStressPoseId =
  | 'head_left'
  | 'head_right'
  | 'head_up'
  | 'head_roll'
  | 'gaze_extreme'
  | 'mouth_wide'
  | 'limb_swing'
  | 'wind_sway';

export type MotionStressCheckKind =
  | 'neck_crack'
  | 'ear_detach'
  | 'hair_root_detach'
  | 'iris_escape'
  | 'mouth_escape'
  | 'shoulder_crack'
  | 'elbow_crack'
  | 'hip_skirt_crack'
  | 'knee_crack';

export interface MotionStressPoseDef {
  id: MotionStressPoseId;
  /** Parameter overrides applied on top of `defaultValues()`. */
  params: Record<string, number>;
  /** Optional steady-state physics chain sway overrides (degrees) for wind/inertia stress. */
  windSway?: boolean;
}

export interface MotionStressCheck {
  kind: MotionStressCheckKind;
  poseId: MotionStressPoseId;
  childId: string;
  parentIds: string[];
  overlapPixels: number;
  overlapRatio: number;
  passed: boolean;
  severity: ProductionIssueSeverity;
}

export interface MotionStressPoseResult {
  id: MotionStressPoseId;
  params: Record<string, number>;
  phys: Record<string, number>;
  passed: boolean;
  checksTotal: number;
  checksPassed: number;
  failedChecks: MotionStressCheck[];
}

export interface MotionStressReport {
  grade: ProductionGrade;
  score: number;
  passed: boolean;
  poses: MotionStressPoseResult[];
  checks: MotionStressCheck[];
  failedChecks: MotionStressCheck[];
  gridSize: { width: number; height: number };
}

export interface MotionStressOptions {
  /** Existing assembled rig to reuse (avoids rebuilding meshes when caller already has `model.rig`). */
  rig?: Rig | null;
  /** Maximum side of the deformed occupancy rasterization grid (default 256). */
  maxSide?: number;
  /** Alpha threshold for opaque pixels (default 96). */
  alphaThreshold?: number;
}

/** Eight canonical commercial Live2D acceptance stress poses (9-point XY/Z extremes, gaze, mouth, limbs, wind). */
export const MOTION_STRESS_POSES: readonly MotionStressPoseDef[] = [
  { id: 'head_left', params: { ParamAngleX: -30, ParamAngleZ: -10 } },
  { id: 'head_right', params: { ParamAngleX: 30, ParamAngleZ: 10 } },
  { id: 'head_up', params: { ParamAngleY: 30 } },
  { id: 'head_roll', params: { ParamAngleX: 12, ParamAngleZ: 28 } },
  { id: 'gaze_extreme', params: { ParamEyeBallX: 1, ParamEyeBallY: -0.7, ParamEyeLOpen: 1, ParamEyeROpen: 1 } },
  { id: 'mouth_wide', params: { ParamMouthForm: 1, ParamMouthOpenY: 1 } },
  { id: 'limb_swing', params: { ParamArmL: 1, ParamArmR: -1, ParamBodyAngleZ: 10, ParamLegL: 1, ParamLegR: -1 } },
  {
    id: 'wind_sway',
    params: { ParamPhysicsGain: 1.6, ParamSkirtSway: 1.4, ParamTwintailSway: 1.6, ParamWind: 1 },
    windSway: true,
  },
];

interface RasterMask {
  data: Uint8Array;
  pixels: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Builds realistic steady-state wind deflection angles for every hair/skirt/accessory physics chain in the rig. */
export function buildWindStressPhysics(rig: Pick<Rig, 'physics'>): Record<string, number> {
  const phys: Record<string, number> = {};
  for (const chain of rig.physics) {
    if (chain.id === 'bust') {
      phys[chain.id] = 0.45;
    } else if (/^skirt/.test(chain.id)) {
      phys[chain.id] = 10;
    } else if (chain.parent) {
      phys[chain.id] = 20;
    } else if (/tail|tip|side/.test(chain.id)) {
      phys[chain.id] = 16;
    } else {
      phys[chain.id] = 12;
    }
  }
  return phys;
}

/**
 * Software-rasterizes one deformed `RigPart` into a compact occupancy mask at downsampled `(gw, gh)` canvas space,
 * sampling exact source texture alpha via barycentric UV interpolation inside each deformed mesh triangle.
 */
function rasterizeDeformedPart(
  rigPart: RigPart,
  srcPart: Part,
  deformedVerts: Float32Array,
  scaleX: number,
  scaleY: number,
  gw: number,
  gh: number,
  alphaThreshold: number,
): RasterMask {
  const mask = new Uint8Array(gw * gh);
  const { triangles, uvs } = rigPart.mesh;
  const { width: iw, height: ih, data: imgData } = srcPart.image;
  let pixels = 0;
  let minX = gw;
  let minY = gh;
  let maxX = -1;
  let maxY = -1;

  for (let t = 0; t < triangles.length; t += 3) {
    const i0 = triangles[t] * 2;
    const i1 = triangles[t + 1] * 2;
    const i2 = triangles[t + 2] * 2;

    const x0 = deformedVerts[i0] * scaleX;
    const y0 = deformedVerts[i0 + 1] * scaleY;
    const x1 = deformedVerts[i1] * scaleX;
    const y1 = deformedVerts[i1 + 1] * scaleY;
    const x2 = deformedVerts[i2] * scaleX;
    const y2 = deformedVerts[i2 + 1] * scaleY;

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-4) continue;
    const invArea = 1 / area;

    const u0 = uvs[i0];
    const v0 = uvs[i0 + 1];
    const u1 = uvs[i1];
    const v1 = uvs[i1 + 1];
    const u2 = uvs[i2];
    const v2 = uvs[i2 + 1];

    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const bx1 = Math.min(gw - 1, Math.ceil(Math.max(x0, x1, x2)));
    const by1 = Math.min(gh - 1, Math.ceil(Math.max(y0, y1, y2)));

    for (let py = by0; py <= by1; py++) {
      const cy = py + 0.5;
      const row = py * gw;
      for (let px = bx0; px <= bx1; px++) {
        if (mask[row + px]) continue;
        const cx = px + 0.5;

        const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invArea;
        if (w0 < -1e-4) continue;
        const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invArea;
        if (w1 < -1e-4) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -1e-4) continue;

        const tu = Math.min(iw - 1, Math.max(0, Math.floor(w0 * u0 + w1 * u1 + w2 * u2)));
        const tv = Math.min(ih - 1, Math.max(0, Math.floor(w0 * v0 + w1 * v1 + w2 * v2)));
        if (imgData[(tv * iw + tu) * 4 + 3] >= alphaThreshold) {
          mask[row + px] = 1;
          pixels++;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
      }
    }
  }

  return { data: mask, maxX, maxY, minX, minY, pixels };
}

function measureMaskOverlap(child: RasterMask, parents: readonly RasterMask[], gw: number): number {
  if (child.pixels === 0 || parents.length === 0) return 0;
  let overlap = 0;
  const active = parents.filter(
    (p) => p.pixels > 0 && p.maxX >= child.minX && p.minX <= child.maxX && p.maxY >= child.minY && p.minY <= child.maxY,
  );
  if (active.length === 0) return 0;

  for (let y = child.minY; y <= child.maxY; y++) {
    const row = y * gw;
    for (let x = child.minX; x <= child.maxX; x++) {
      const idx = row + x;
      if (!child.data[idx]) continue;
      for (let k = 0; k < active.length; k++) {
        if (active[k].data[idx]) {
          overlap++;
          break;
        }
      }
    }
  }
  return overlap;
}

/**
 * Evaluates real deformed-mesh joint & facial containment integrity across 8 extreme Live2D stress poses.
 * Unlike static rest-pose QA, every check runs `deformPart` with the character's actual rig deformers and
 * rasterizes deformed silhouettes to catch chin/neck lift, shoulder/elbow/hip/knee cracks, hair root detachments,
 * eye iris escape, and mouth spillover under motion.
 */
export function evaluateMotionStressQA(
  parts: readonly Part[],
  layout: Layout,
  canvas: { width: number; height: number },
  opts: MotionStressOptions = {},
): MotionStressReport {
  const maxSide = Math.max(64, Math.min(512, opts.maxSide ?? 256));
  const alphaThreshold = opts.alphaThreshold ?? 96;
  const cw = Math.max(1, canvas.width);
  const ch = Math.max(1, canvas.height);
  const scale = Math.min(1, maxSide / Math.max(cw, ch));
  const gw = Math.max(16, Math.round(cw * scale));
  const gh = Math.max(16, Math.round(ch * scale));
  const scaleX = gw / cw;
  const scaleY = gh / ch;

  const restParts = parts.filter((p) => !isDynamicVariantId(p.id));
  const srcById = new Map<string, Part>(restParts.map((p) => [p.id, p]));
  const rig = opts.rig ?? buildRig([...parts], layout, canvas);
  const rigById = new Map<string, RigPart>(rig.parts.map((rp) => [rp.id, rp]));

  const has = (id: string): boolean => srcById.has(id) && rigById.has(id);
  const matchingIds = (re: RegExp): string[] =>
    restParts.filter((p) => re.test(p.id) && rigById.has(p.id)).map((p) => p.id);

  const faceId = matchingIds(/^(?:face|face_base)$/i)[0] ?? null;
  const neckParentIds = matchingIds(/^(?:body|neck|collar|jacket_torso)$/i);
  const earIds = matchingIds(/^ear_[lr]$/i);
  const hairRootIds = matchingIds(/^(?:hair_side_[lr]|front_hair_[lr]|twintail_[lr]|hair_tip_[lr])$/i);
  const frontHairParentIds = matchingIds(/^(?:front_hair(?:_c)?|hair_bangs|headwear)$/i);
  const allHairParentIds = matchingIds(/^(?:front_hair(?:_c)?|hair_bangs|back_hair|headwear|hair_side_[lr])$/i);
  const torsoParentIds = matchingIds(/^(?:body|jacket_torso|collar)$/i);
  const armUpperIds = matchingIds(/^arm_[lr](?:_upper)?$/i);
  const skirtParentIds = matchingIds(/^skirt(?:_|$)/i);
  const legUpperIds = matchingIds(/^leg_[lr](?:_thigh)?$/i);
  const mouthIds = matchingIds(/^(?:mouth|mouth_lip|mouth_lip_lower|mouth_lip_upper|mouth_cavity)$/i);

  const windPhys = buildWindStressPhysics(rig);
  const allChecks: MotionStressCheck[] = [];
  const poseResults: MotionStressPoseResult[] = [];

  for (const pose of MOTION_STRESS_POSES) {
    const values: Values = { ...defaultValues(), ...pose.params };
    const phys = pose.windSway ? windPhys : {};
    const ctx = makeCtx(rig, values, phys, { stencil: true });
    const cache = new Map<string, RasterMask>();

    const getMask = (id: string): RasterMask | null => {
      const hit = cache.get(id);
      if (hit) return hit;
      const rp = rigById.get(id);
      const sp = srcById.get(id);
      if (!rp || !sp) return null;
      const verts = deformPart(ctx, rp);
      const m = rasterizeDeformedPart(rp, sp, verts, scaleX, scaleY, gw, gh, alphaThreshold);
      cache.set(id, m);
      return m;
    };

    const poseChecks: MotionStressCheck[] = [];
    const runOverlapCheck = (
      kind: MotionStressCheckKind,
      childId: string,
      parentIds: string[],
      minOverlapPx: number,
      minRatio: number,
      failSeverity: ProductionIssueSeverity,
    ) => {
      const filteredParents = parentIds.filter((pid) => pid !== childId);
      if (filteredParents.length === 0) return;
      const cm = getMask(childId);
      if (!cm || cm.pixels === 0) return;
      const pms = filteredParents.map((pid) => getMask(pid)).filter((m): m is RasterMask => !!m && m.pixels > 0);
      if (pms.length === 0) return;
      const ov = measureMaskOverlap(cm, pms, gw);
      const ratio = ov / Math.max(1, cm.pixels);
      const passed = ov >= minOverlapPx && ratio >= minRatio;
      const check: MotionStressCheck = {
        childId,
        kind,
        overlapPixels: ov,
        overlapRatio: Math.round(ratio * 1000) / 1000,
        parentIds: filteredParents,
        passed,
        poseId: pose.id,
        severity: passed ? 'info' : failSeverity,
      };
      poseChecks.push(check);
      allChecks.push(check);
    };

    if (pose.id === 'head_left' || pose.id === 'head_right' || pose.id === 'head_up' || pose.id === 'head_roll') {
      if (faceId && neckParentIds.length > 0) {
        runOverlapCheck('neck_crack', faceId, neckParentIds, 2, 0, 'error');
      }
      if (faceId && (pose.id === 'head_left' || pose.id === 'head_right')) {
        for (const earId of earIds) {
          runOverlapCheck('ear_detach', earId, [faceId], 1, 0, 'warn');
        }
      }
    }

    if (pose.id === 'head_roll' || pose.id === 'wind_sway') {
      for (const hId of hairRootIds) {
        const isFrontSide = /^(?:hair_side_[lr]|front_hair_[lr])$/i.test(hId);
        const parents = isFrontSide && frontHairParentIds.length > 0 ? frontHairParentIds : allHairParentIds;
        runOverlapCheck('hair_root_detach', hId, parents, 1, 0, 'warn');
      }
    }

    if (pose.id === 'gaze_extreme') {
      for (const side of ['l', 'r'] as const) {
        const irisId = `eye_${side}_iris`;
        const scleraId = `eye_${side}_sclera`;
        if (!has(irisId) || !has(scleraId)) continue;
        const irisRp = rigById.get(irisId);
        const isClipped = irisRp?.clippingId?.toLowerCase() === scleraId;
        // Stencil-clipped irises can intentionally travel near the sclera rim; unclipped irises must stay mostly inside.
        runOverlapCheck('iris_escape', irisId, [scleraId], 1, isClipped ? 0.25 : 0.45, 'error');
      }
    }

    if (pose.id === 'mouth_wide' && faceId) {
      for (const mId of mouthIds) {
        runOverlapCheck('mouth_escape', mId, [faceId], 1, 0.55, 'warn');
      }
    }

    if (pose.id === 'limb_swing') {
      for (const armId of armUpperIds) {
        runOverlapCheck('shoulder_crack', armId, torsoParentIds, 2, 0, 'warn');
      }
      for (const side of ['l', 'r'] as const) {
        if (has(`arm_${side}_forearm`) && has(`arm_${side}_upper`)) {
          runOverlapCheck('elbow_crack', `arm_${side}_forearm`, [`arm_${side}_upper`], 1, 0, 'warn');
        }
        if (has(`leg_${side}_calf`) && has(`leg_${side}_thigh`)) {
          runOverlapCheck('knee_crack', `leg_${side}_calf`, [`leg_${side}_thigh`], 1, 0, 'warn');
        }
      }
      if (skirtParentIds.length > 0) {
        for (const legId of legUpperIds) {
          runOverlapCheck('hip_skirt_crack', legId, skirtParentIds, 2, 0, 'warn');
        }
      }
    }

    const failedChecks = poseChecks.filter((c) => !c.passed);
    poseResults.push({
      checksPassed: poseChecks.length - failedChecks.length,
      checksTotal: poseChecks.length,
      failedChecks,
      id: pose.id,
      params: pose.params,
      passed: failedChecks.length === 0,
      phys,
    });
  }

  const failedChecks = allChecks.filter((c) => !c.passed);
  const total = allChecks.length;
  const passedCount = total - failedChecks.length;
  const score = total > 0 ? Math.round((passedCount / total) * 100) : 100;
  const hasError = failedChecks.some((c) => c.severity === 'error');
  const grade: ProductionGrade =
    score >= 92 && !hasError ? 'S' :
    score >= 80 && !hasError ? 'A' :
    score >= 65 ? 'B' : 'C';

  return {
    checks: allChecks,
    failedChecks,
    grade,
    gridSize: { height: gh, width: gw },
    passed: grade === 'S' || grade === 'A',
    poses: poseResults,
    score,
  };
}

import { evaluateMotionStressQA, type MotionStressReport } from './motionStressQA.ts';
import {
  decontaminatePartsEdges,
  evaluateProductionQA,
  type ProductionIssueCode,
  type ProductionIssueSeverity,
  type ProductionQAReport,
} from './productionQA.ts';
import {
  alignEyeScleraToPeers,
  type CompositeQAReport,
  ensureEyeIrisContainedFallback,
  ensureEyeIrisesInSclera,
  extendArmUnderBody,
  extendHairRootsUnderParent,
  extendLegUnderSkirt,
  extendNeckUnderFace,
  extendShoulderCapUnderTorso,
  healSkirtHemCreaseOnLegs,
} from './splitRefine.ts';
import type { Layout, Part, RawImage } from './types.ts';

export type AutoHealStepKind =
  | 'decontaminate_edges'
  | 'extend_neck'
  | 'extend_hair_roots'
  | 'extend_shoulder_arm'
  | 'extend_leg_skirt'
  | 'contain_eye_iris'
  | 'reanchor_joint_pivot'
  | 'prune_empty_layers';

export interface AutoHealAction {
  kind: AutoHealStepKind;
  partIds: string[];
  detail?: string;
}

export interface TargetedRedrawPlan {
  /** Drawable split layer id (e.g. `body`, `leg_l`, `eye_iris`, `brow`, `eyes_closed`). */
  layerId: string;
  /** QA issue code(s) that require this targeted redraw. */
  issueCodes: ProductionIssueCode[];
  /** Model part ids associated with these issues. */
  partIds: string[];
  /** Diagnostic repair instruction appended to the layer prompt when redrawing. */
  promptAddendum: string;
  severity: ProductionIssueSeverity;
}

export interface AutoHealOptions {
  /** Optional full-canvas source artwork used for pixel-exact iris/sclera recovery when available. */
  source?: RawImage | null;
  /** Optional static composite QA report to carry through evaluation. */
  compositeQA?: CompositeQAReport | null;
  /** Maximum closed-loop heal passes (default 2). */
  maxPasses?: number;
  /** Run dynamic 8-pose motion stress QA and heal deformed cracks / mis-anchored joint pivots (default true). */
  includeMotionStress?: boolean;
}

export interface AutoHealResult {
  parts: Part[];
  before: ProductionQAReport;
  after: ProductionQAReport;
  motionBefore?: MotionStressReport;
  motionAfter?: MotionStressReport;
  actions: AutoHealAction[];
  changedPartIds: string[];
  /** Issues that remain after deterministic healing and should be resolved via targeted AI redraw. */
  remainingRedrawTargets: TargetedRedrawPlan[];
  improved: boolean;
}

/** Maps a model part ID back to its canonical drawable SplitLayerId (or null if purely procedural). */
export function modelPartToRedrawLayerId(partId: string): string | null {
  const id = partId.toLowerCase();
  if (/^brow_[lr]$/.test(id)) return 'brow';
  if (/^ear_[lr]$/.test(id)) return 'ears';
  const eyeRole = /^eye_[lr]_(\w+)$/.exec(id);
  if (eyeRole) {
    const role = eyeRole[1];
    if (role === 'closed') return 'eyes_closed';
    if (role === 'smile') return 'eyes_smile';
    if (role === 'starry') return 'eyes_starry';
    if (role === 'eyelid_crease') return 'eye_crease';
    if (role === 'sclera' || role === 'iris' || role === 'lashes' || role === 'highlight') return `eye_${role}`;
    return null;
  }
  if (/^arm_([lr])_(?:upper|forearm|hand)$/.test(id)) return id.slice(0, 5);
  if (/^leg_([lr])_(?:thigh|calf|foot)$/.test(id)) return id.slice(0, 5);
  if (/^skirt_(?:waist|[lcr]|back)$/.test(id)) return 'skirt';
  if (id === 'face_base') return 'face';
  if (/^(?:hair_shadow_on_face|chin_shadow_on_neck|fx_)/.test(id)) return null;
  return id;
}

const REPAIR_ADDENDUM: Record<ProductionIssueCode, string> = {
  arm_shoulder_gap:
    'QA SEAM FIX: Keep the upper shoulder joint solid and rounded, extending slightly inward behind the torso seam so swinging the arm never opens a gap.',
  edge_halo:
    'QA EDGE FIX: Paint clean, crisp anti-aliased edges with zero white or grey backdrop fringe around the silhouette.',
  empty_layer:
    'QA VISIBILITY FIX: Ensure the requested layer is cleanly drawn in place on a transparent canvas (do not output a blank layer).',
  eye_iris_uncontained:
    'QA ALIGNMENT FIX: Align both coloured irises strictly inside the exact eye white positions of the input at the exact same scale.',
  hair_root_gap:
    'QA SEAM FIX: Paint a generous rounded hair root extending smoothly upward behind the bangs/crown so hair sway never detaches.',
  leg_skirt_gap:
    'QA SEAM FIX: Extend the upper leg/legwear edge smoothly upward behind the lower skirt hem with matching tone and zero horizontal hem crease.',
  low_layer_modularity:
    'QA STRUCTURE FIX: Isolate this part cleanly without merging adjacent limbs, hair locks, or accessories.',
  low_static_fidelity:
    'QA ALIGNMENT FIX: Lock strictly to the exact pixel position, silhouette, angle, and scale of the input artwork without shifting, shrinking, or rotating.',
  missing_expression_variants:
    'QA EXPRESSION FIX: Generate this expression variant cleanly aligned to the rest-pose face with transparent background.',
  missing_facial_parts:
    'QA FACIAL FIX: Extract this facial feature cleanly at the exact position, size, and style of the input.',
  neck_seam_gap:
    'QA SEAM FIX: Extend the upper neck smoothly 15–20% higher behind the chin and jawline so head tilting never reveals a seam gap.',
};

const SEV_RANK: Record<ProductionIssueSeverity, number> = { error: 3, info: 1, warn: 2 };

/**
 * Converts remaining QA issues into a deduplicated, prioritized list of targeted AI redraw plans,
 * each pairing a concrete drawable layer ID with a diagnostic repair prompt addendum.
 */
export function planTargetedRedraws(
  report: ProductionQAReport,
  parts: readonly Part[],
): TargetedRedrawPlan[] {
  const existingIds = new Set(parts.map((p) => p.id.toLowerCase()));
  const byLayer = new Map<
    string,
    { issueCodes: Set<ProductionIssueCode>; partIds: Set<string>; severity: ProductionIssueSeverity }
  >();

  const addTarget = (
    layerId: string,
    code: ProductionIssueCode,
    partId: string | null,
    severity: ProductionIssueSeverity,
  ) => {
    const cur = byLayer.get(layerId);
    if (cur) {
      cur.issueCodes.add(code);
      if (partId) cur.partIds.add(partId);
      if (SEV_RANK[severity] > SEV_RANK[cur.severity]) cur.severity = severity;
    } else {
      byLayer.set(layerId, {
        issueCodes: new Set([code]),
        partIds: new Set(partId ? [partId] : []),
        severity,
      });
    }
  };

  for (const issue of report.issues) {
    if (issue.code === 'edge_halo' || issue.code === 'empty_layer' || issue.code === 'low_layer_modularity') {
      continue;
    }

    if (issue.code === 'neck_seam_gap') {
      const targetLayer = existingIds.has('neck') ? 'neck' : 'body';
      addTarget(targetLayer, issue.code, targetLayer, issue.severity);
      continue;
    }

    if (issue.code === 'missing_expression_variants') {
      const hasEyeVar = [...existingIds].some((id) => /^eye_[lr]_(?:closed|smile|starry)$/.test(id));
      const hasMouthVar = [...existingIds].some((id) => /^mouth_(?:open|smile|a|i|o)$/.test(id));
      if (!hasEyeVar) addTarget('eyes_closed', issue.code, null, issue.severity);
      if (!hasMouthVar) addTarget('mouth_open', issue.code, null, issue.severity);
      continue;
    }

    if (issue.code === 'eye_iris_uncontained') {
      addTarget('eye_iris', issue.code, issue.partIds[0] ?? 'eye_l_iris', issue.severity);
      continue;
    }

    for (const pid of issue.partIds) {
      const lid = modelPartToRedrawLayerId(pid);
      if (!lid) continue;
      addTarget(lid, issue.code, pid, issue.severity);
    }
  }

  const plans: TargetedRedrawPlan[] = [];
  for (const [layerId, entry] of byLayer) {
    const codes = [...entry.issueCodes];
    const promptAddendum = codes.map((c) => REPAIR_ADDENDUM[c]).join(' ');
    plans.push({
      issueCodes: codes,
      layerId,
      partIds: [...entry.partIds],
      promptAddendum,
      severity: entry.severity,
    });
  }

  plans.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity] || a.layerId.localeCompare(b.layerId));
  return plans;
}

/** Appends a diagnostic repair addendum cleanly to an existing layer prompt without duplicating it. */
export function appendRepairAddendum(basePrompt: string, addendum: string): string {
  const cleanAddendum = addendum.trim();
  if (!cleanAddendum) return basePrompt;
  if (basePrompt.includes(cleanAddendum)) return basePrompt;
  const trimmed = basePrompt.trim();
  const sep = trimmed.endsWith('.') || trimmed.endsWith('!') || trimmed.endsWith('?') ? ' ' : '. ';
  return `${trimmed}${sep}${cleanAddendum}`;
}

const PROTECTED_CORE_IDS = new Set(['face', 'face_base', 'body']);

/**
 * Computes the true anatomical joint pivot where `child` meets `parents` in canvas space:
 * 1. If `child` and `parents` share opaque pixels, returns the exact overlap centroid (ideal shoulder/hip/elbow/hair-root anchor).
 * 2. Otherwise searches for the cluster of `child` opaque pixels closest to `parents` (within `maxGapPx`) so
 *    raised arms, crossed arms, or slightly detached hair locks still snap cleanly to their real joint edge.
 */
export function solveJointPivotFromContact(
  child: Part,
  parents: readonly Part[],
  opts: { alphaThreshold?: number; maxGapPx?: number } = {},
): { x: number; y: number } | null {
  if (parents.length === 0) return null;
  const alphaThr = opts.alphaThreshold ?? 96;
  const maxGapPx = opts.maxGapPx ?? 64;
  const cx0 = Math.round(child.x);
  const cy0 = Math.round(child.y);
  const cw = child.image.width;
  const ch = child.image.height;
  const cd = child.image.data;
  const step = Math.max(1, Math.floor(Math.max(cw, ch) / 180));

  // Pass 1: exact opaque overlap centroid
  let ovSumX = 0;
  let ovSumY = 0;
  let ovCount = 0;

  for (const parent of parents) {
    if (parent.id === child.id) continue;
    const px0 = Math.round(parent.x);
    const py0 = Math.round(parent.y);
    const pw = parent.image.width;
    const ph = parent.image.height;
    const pd = parent.image.data;

    const ix0 = Math.max(cx0, px0);
    const iy0 = Math.max(cy0, py0);
    const ix1 = Math.min(cx0 + cw, px0 + pw);
    const iy1 = Math.min(cy0 + ch, py0 + ph);
    if (ix1 <= ix0 || iy1 <= iy0) continue;

    for (let gy = iy0; gy < iy1; gy += step) {
      const cRow = (gy - cy0) * cw;
      const pRow = (gy - py0) * pw;
      for (let gx = ix0; gx < ix1; gx += step) {
        if (cd[(cRow + (gx - cx0)) * 4 + 3] < alphaThr) continue;
        if (pd[(pRow + (gx - px0)) * 4 + 3] < alphaThr) continue;
        ovSumX += gx;
        ovSumY += gy;
        ovCount++;
      }
    }
  }

  if (ovCount > 0) {
    return {
      x: Math.round((ovSumX / ovCount) * 10) / 10,
      y: Math.round((ovSumY / ovCount) * 10) / 10,
    };
  }

  // Pass 2: nearest-boundary contact cluster (handles flush-cut / small-gap joints)
  const samplePts = (part: Part, maxSamples: number): [number, number][] => {
    const w = part.image.width;
    const h = part.image.height;
    const d = part.image.data;
    const ox = Math.round(part.x);
    const oy = Math.round(part.y);
    const s = Math.max(1, Math.ceil(Math.sqrt((w * h) / maxSamples)));
    const pts: [number, number][] = [];
    for (let y = 0; y < h; y += s) {
      const row = y * w;
      for (let x = 0; x < w; x += s) {
        if (d[(row + x) * 4 + 3] >= alphaThr) pts.push([ox + x, oy + y]);
      }
    }
    return pts;
  };

  const cPts = samplePts(child, 600);
  const pPts: [number, number][] = [];
  for (const parent of parents) {
    if (parent.id === child.id) continue;
    pPts.push(...samplePts(parent, 600));
  }
  if (cPts.length === 0 || pPts.length === 0) return null;

  const dists = new Float32Array(cPts.length);
  let minD2 = Infinity;
  for (let i = 0; i < cPts.length; i++) {
    const [cx, cy] = cPts[i];
    let best = Infinity;
    for (let j = 0; j < pPts.length; j++) {
      const dx = cx - pPts[j][0];
      const dy = cy - pPts[j][1];
      const d2 = dx * dx + dy * dy;
      if (d2 < best) best = d2;
    }
    dists[i] = best;
    if (best < minD2) minD2 = best;
  }
  const minDist = Math.sqrt(minD2);
  if (!Number.isFinite(minDist) || minDist > maxGapPx) return null;

  const band = (minDist + Math.max(8, step * 4)) ** 2;
  let nearX = 0;
  let nearY = 0;
  let nearCount = 0;
  for (let i = 0; i < cPts.length; i++) {
    if (dists[i] <= band) {
      nearX += cPts[i][0];
      nearY += cPts[i][1];
      nearCount++;
    }
  }
  if (nearCount === 0) return null;
  return {
    x: Math.round((nearX / nearCount) * 10) / 10,
    y: Math.round((nearY / nearCount) * 10) / 10,
  };
}

function isMotionStrictlyBetter(prev: MotionStressReport, next: MotionStressReport): boolean {
  if (next.failedChecks.length < prev.failedChecks.length) return true;
  if (next.failedChecks.length > prev.failedChecks.length) return false;
  return next.score > prev.score;
}

function isStrictlyBetterOrSafe(prev: ProductionQAReport, next: ProductionQAReport): boolean {
  if (next.overall > prev.overall) return true;
  if (next.overall < prev.overall) return false;
  if (next.issues.length < prev.issues.length) return true;
  if (next.scores.seamSafety > prev.scores.seamSafety) return true;
  if (next.scores.edgePurity > prev.scores.edgePurity) return true;
  if (next.edgeHaloRatio < prev.edgeHaloRatio - 1e-4) return true;
  return false;
}

/**
 * Closed-loop Production QA Auto-Heal engine:
 * 1. Diagnoses the current layer stack with pixel-accurate 5-axis QA (`evaluateProductionQA`).
 * 2. Runs only the deterministic pixel/seam healers targeted at detected defects (edge decontamination,
 *    chin/neck extension, hair root extension, shoulder/arm cap extension, leg-under-skirt extension,
 *    iris-sclera containment, and empty-layer cleanup), monotonically verifying every step.
 * 3. Re-evaluates QA after healing and produces concrete `TargetedRedrawPlan[]` for any defects that
 *    genuinely require AI regeneration (missing parts, severe drift, or unhealed gaps).
 */
export function autoHealProductionQA(
  parts: readonly Part[],
  layout: Layout,
  canvas: { width: number; height: number },
  opts: AutoHealOptions = {},
): AutoHealResult {
  const maxPasses = Math.max(1, Math.min(3, opts.maxPasses ?? 2));
  const evalOpts = opts.compositeQA ? { compositeQA: opts.compositeQA } : {};

  const includeMotionStress = opts.includeMotionStress ?? true;
  let curParts: Part[] = [...parts];
  const before = evaluateProductionQA(curParts, layout, canvas, evalOpts);
  let curReport = before;
  const motionBefore = includeMotionStress ? evaluateMotionStressQA(curParts, layout, canvas) : undefined;

  const actions: AutoHealAction[] = [];
  const changedSet = new Set<string>();

  const tryStep = (
    kind: AutoHealStepKind,
    candidate: Part[],
    touchedIds: string[],
    detail?: string,
    allowTieWithChange = false,
  ): boolean => {
    if (touchedIds.length === 0) return false;
    const nextReport = evaluateProductionQA(candidate, layout, canvas, evalOpts);
    const accept =
      isStrictlyBetterOrSafe(curReport, nextReport) ||
      (allowTieWithChange &&
        nextReport.overall >= curReport.overall &&
        nextReport.scores.seamSafety >= curReport.scores.seamSafety &&
        nextReport.scores.edgePurity >= curReport.scores.edgePurity);
    if (!accept) return false;
    curParts = candidate;
    curReport = nextReport;
    actions.push({ ...(detail ? { detail } : {}), kind, partIds: touchedIds });
    for (const id of touchedIds) changedSet.add(id);
    return true;
  };

  for (let pass = 0; pass < maxPasses; pass++) {
    const issueCodes = new Set(curReport.issues.map((i) => i.code));
    let passChanged = false;

    // 1. Edge halo decontamination
    if (issueCodes.has('edge_halo') || curReport.edgeHaloRatio >= 0.015) {
      const dec = decontaminatePartsEdges(curParts);
      if (dec.cleanedPixels > 0) {
        const touched = dec.parts
          .filter((p, i) => p !== curParts[i])
          .map((p) => p.id);
        if (
          tryStep(
            'decontaminate_edges',
            dec.parts,
            touched,
            `${(dec.haloBefore * 100).toFixed(1)}% -> ${(dec.haloAfter * 100).toFixed(1)}%`,
          )
        ) {
          passChanged = true;
        }
      }
    }

    // 2. Chin / neck seam extension behind face
    if (issueCodes.has('neck_seam_gap')) {
      const neck = extendNeckUnderFace(curParts, layout);
      if (neck.extended) {
        const touched = neck.parts
          .filter((p, i) => p !== curParts[i])
          .map((p) => p.id);
        if (tryStep('extend_neck', neck.parts, touched, undefined, true)) {
          passChanged = true;
        }
      }
    }

    // 3. Hair root extension behind parent crown/bangs/side hair
    if (issueCodes.has('hair_root_gap')) {
      const hair = extendHairRootsUnderParent(curParts, layout);
      if (hair.extendedIds.length > 0) {
        if (tryStep('extend_hair_roots', hair.parts, hair.extendedIds, undefined, true)) {
          passChanged = true;
        }
      }
    }

    // 4. Arm / shoulder seam extension behind torso (pinched sleeves + flush-cut shoulders)
    if (issueCodes.has('arm_shoulder_gap')) {
      const armPinched = extendArmUnderBody(curParts, layout);
      const armPinchedIds = armPinched.parts
        .filter((p, i) => p !== curParts[i])
        .map((p) => p.id);
      const armCap = extendShoulderCapUnderTorso(armPinched.parts, layout);
      const touched = [...new Set([...armPinchedIds, ...armCap.extendedIds])];
      if (touched.length > 0 && tryStep('extend_shoulder_arm', armCap.parts, touched, undefined, true)) {
        passChanged = true;
      }
      if (curReport.issues.some((i) => i.code === 'arm_shoulder_gap') && opts.source) {
        const armCapSrc = extendShoulderCapUnderTorso(curParts, layout, { source: opts.source });
        if (
          armCapSrc.extendedIds.length > 0 &&
          tryStep('extend_shoulder_arm', armCapSrc.parts, armCapSrc.extendedIds, undefined, true)
        ) {
          passChanged = true;
        }
      }
    }

    // 5. Leg / skirt seam extension + hem crease healing
    if (issueCodes.has('leg_skirt_gap')) {
      const legExt = extendLegUnderSkirt(curParts, layout);
      const legCrease = healSkirtHemCreaseOnLegs(legExt.parts);
      const touched = [...new Set([...legExt.extendedIds, ...legCrease.healedIds])];
      if (touched.length > 0) {
        if (tryStep('extend_leg_skirt', legCrease.parts, touched, undefined, true)) {
          passChanged = true;
        }
      }
    }

    // 6. Eye iris containment inside sclera
    if (issueCodes.has('eye_iris_uncontained')) {
      let eyeParts = curParts;
      const touchedSet = new Set<string>();
      if (opts.source) {
        const sc = alignEyeScleraToPeers(eyeParts, opts.source);
        eyeParts = sc.parts;
        for (const s of sc.alignedSides) touchedSet.add(`eye_${s}_sclera`);
        const ir = ensureEyeIrisesInSclera(eyeParts, opts.source);
        eyeParts = ir.parts;
        for (const s of ir.recoveredSides) touchedSet.add(`eye_${s}_iris`);
      }
      const fb = ensureEyeIrisContainedFallback(eyeParts);
      eyeParts = fb.parts;
      for (const s of fb.healedSides) touchedSet.add(`eye_${s}_sclera`);
      if (touchedSet.size > 0) {
        if (tryStep('contain_eye_iris', eyeParts, [...touchedSet], undefined, true)) {
          passChanged = true;
        }
      }
    }

    // 7. Prune 0-pixel non-core degenerate layers
    if (issueCodes.has('empty_layer') && curParts.length > 1) {
      const emptyIssue = curReport.issues.find((i) => i.code === 'empty_layer');
      const removable = new Set(
        (emptyIssue?.partIds ?? []).filter((id) => !PROTECTED_CORE_IDS.has(id.toLowerCase())),
      );
      if (removable.size > 0) {
        const filtered = curParts.filter((p) => !removable.has(p.id));
        if (filtered.length > 0 && filtered.length < curParts.length) {
          if (tryStep('prune_empty_layers', filtered, [...removable])) {
            passChanged = true;
          }
        }
      }
    }

    if (!passChanged) break;
  }

  // Pass B: Dynamic 8-pose motion stress feedback loop (catches & heals deformed cracks missed by static rest-pose QA,
  // e.g. raised/crossed arms whose rotation pivot sat away from the torso shoulder joint).
  let motionAfter: MotionStressReport | undefined;
  if (includeMotionStress) {
    let curMotion = evaluateMotionStressQA(curParts, layout, canvas);
    const tryMotionStep = (kind: AutoHealStepKind, candidate: Part[], touchedIds: string[], detail?: string): boolean => {
      if (touchedIds.length === 0) return false;
      const nextStatic = evaluateProductionQA(candidate, layout, canvas, evalOpts);
      if (nextStatic.overall < curReport.overall) return false;
      const nextMotion = evaluateMotionStressQA(candidate, layout, canvas);
      if (!isMotionStrictlyBetter(curMotion, nextMotion)) return false;
      curParts = candidate;
      curReport = nextStatic;
      curMotion = nextMotion;
      actions.push({ ...(detail ? { detail } : {}), kind, partIds: touchedIds });
      for (const id of touchedIds) changedSet.add(id);
      return true;
    };

    if (curMotion.failedChecks.length > 0) {
      // 1. Re-anchor mis-placed joint pivots directly onto real anatomical contact zones
      const pivotTargets = curMotion.failedChecks.filter(
        (c) =>
          c.kind === 'shoulder_crack' ||
          c.kind === 'elbow_crack' ||
          c.kind === 'hip_skirt_crack' ||
          c.kind === 'knee_crack' ||
          c.kind === 'hair_root_detach',
      );
      if (pivotTargets.length > 0) {
        const byId = new Map(curParts.map((p) => [p.id, p]));
        const seen = new Set<string>();
        const touched: string[] = [];
        const candidate = curParts.map((p) => {
          const chk = pivotTargets.find((t) => t.childId === p.id);
          if (!chk || seen.has(p.id)) return p;
          seen.add(p.id);
          const parents = chk.parentIds.map((pid) => byId.get(pid)).filter((x): x is Part => !!x);
          const solved = solveJointPivotFromContact(p, parents);
          if (!solved) return p;
          if (p.pivot && Math.hypot(p.pivot.x - solved.x, p.pivot.y - solved.y) < 3) return p;
          touched.push(p.id);
          return { ...p, pivot: solved };
        });
        tryMotionStep('reanchor_joint_pivot', candidate, touched);
      }

      // 2. Follow-up pixel seam extensions for any dynamic crack that survived static QA
      const failedKinds = new Set(curMotion.failedChecks.map((c) => c.kind));
      if (failedKinds.has('neck_crack')) {
        const neck = extendNeckUnderFace(curParts, layout);
        if (neck.extended) {
          const touched = neck.parts.filter((p, i) => p !== curParts[i]).map((p) => p.id);
          tryMotionStep('extend_neck', neck.parts, touched);
        }
      }
      if (failedKinds.has('shoulder_crack')) {
        const armPinched = extendArmUnderBody(curParts, layout);
        const armPinchedIds = armPinched.parts
          .filter((p, i) => p !== curParts[i])
          .map((p) => p.id);
        const armCap = extendShoulderCapUnderTorso(armPinched.parts, layout);
        const touched = [...new Set([...armPinchedIds, ...armCap.extendedIds])];
        tryMotionStep('extend_shoulder_arm', armCap.parts, touched);
      }
      if (failedKinds.has('hip_skirt_crack')) {
        const legExt = extendLegUnderSkirt(curParts, layout);
        const legCrease = healSkirtHemCreaseOnLegs(legExt.parts);
        const touched = [...new Set([...legExt.extendedIds, ...legCrease.healedIds])];
        tryMotionStep('extend_leg_skirt', legCrease.parts, touched);
      }
      if (failedKinds.has('hair_root_detach')) {
        const hair = extendHairRootsUnderParent(curParts, layout);
        tryMotionStep('extend_hair_roots', hair.parts, hair.extendedIds);
      }
      if (failedKinds.has('iris_escape')) {
        const fb = ensureEyeIrisContainedFallback(curParts);
        tryMotionStep(
          'contain_eye_iris',
          fb.parts,
          fb.healedSides.map((s) => `eye_${s}_sclera`),
        );
      }
    }
    motionAfter = curMotion;
  }

  const remainingRedrawTargets = planTargetedRedraws(curReport, curParts);
  const motionImproved =
    !!motionBefore && !!motionAfter && isMotionStrictlyBetter(motionBefore, motionAfter);
  const improved =
    changedSet.size > 0 &&
    (curReport.overall > before.overall ||
      curReport.issues.length < before.issues.length ||
      curReport.scores.seamSafety > before.scores.seamSafety ||
      curReport.scores.edgePurity > before.scores.edgePurity ||
      curReport.edgeHaloRatio < before.edgeHaloRatio - 1e-4 ||
      motionImproved);

  return {
    actions,
    after: curReport,
    before,
    changedPartIds: [...changedSet],
    improved,
    ...(motionBefore ? { motionBefore } : {}),
    ...(motionAfter ? { motionAfter } : {}),
    parts: curParts,
    remainingRedrawTargets,
  };
}

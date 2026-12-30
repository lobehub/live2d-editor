import type { Deformer, Rig, RigPart } from './types.ts';
import { eyeAxisOfRig, isHeadPart } from './rig.ts';
import type { Values } from './params.ts';

const DEG = Math.PI / 180;

export interface FrameCtx {
  rig: Rig;
  v: Values;
  /** physics outputs: chain id → sway (deg for hair, normalised for bust) */
  phys: Record<string, number>;
  deformerById: Map<string, Deformer>;
  S: number;
  axis: number;
  faceCx: number;
  faceCy: number;
  neckY: number;
  bottomY: number;
  hipY: number;
  jumpPx: number;
  /** rest-pose head roll angle in radians (clockwise positive in canvas coords) */
  headRoll: number;
  /** the renderer clips eye contents with a stencil mask, so the iris may travel further */
  stencil: boolean;
}

interface RigDeformCache {
  deformerById: Map<string, Deformer>;
  headRoll: number;
  partDeformers: WeakMap<RigPart, Deformer[]>;
  partIsHead: WeakMap<RigPart, boolean>;
}

const rigDeformCache = new WeakMap<Rig, RigDeformCache>();

function getRigCache(rig: Rig): RigDeformCache {
  let c = rigDeformCache.get(rig);
  if (!c) {
    c = {
      deformerById: new Map(rig.deformers.map((d) => [d.id, d])),
      headRoll: eyeAxisOfRig(rig).roll,
      partDeformers: new WeakMap(),
      partIsHead: new WeakMap(),
    };
    rigDeformCache.set(rig, c);
  }
  return c;
}

function resolvePartDeformers(rig: Rig, deformerById: Map<string, Deformer>, part: RigPart): Deformer[] {
  const cache = getRigCache(rig);
  let list = cache.partDeformers.get(part);
  if (!list) {
    list = [];
    for (const id of part.deformers) {
      const d = deformerById.get(id);
      if (d) list.push(d);
    }
    cache.partDeformers.set(part, list);
  }
  return list;
}

function isPartHeadCached(rig: Rig, part: RigPart): boolean {
  if (part.head !== undefined) return part.head;
  const cache = getRigCache(rig);
  let h = cache.partIsHead.get(part);
  if (h === undefined) {
    h = isHeadPart(part.id);
    cache.partIsHead.set(part, h);
  }
  return h;
}

export function makeCtx(rig: Rig, v: Values, phys: Record<string, number> = {}, opts: { stencil?: boolean } = {}): FrameCtx {
  const L = rig.layout;
  const cache = getRigCache(rig);
  return {
    rig,
    v,
    phys,
    deformerById: cache.deformerById,
    S: L.face.w,
    axis: L.axisX,
    faceCx: L.face.x + L.face.w / 2,
    faceCy: L.face.y + L.face.h / 2,
    neckY: L.neckY,
    bottomY: L.bounds.y + L.bounds.h,
    hipY: L.bounds.y + L.bounds.h * 0.85,
    jumpPx: (v._jump ?? 0) * L.face.w * 0.12,
    headRoll: cache.headRoll,
    stencil: !!opts.stencil,
  };
}

function rot(x: number, y: number, px: number, py: number, deg: number, out: number[]): void {
  const a = deg * DEG;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const dx = x - px;
  const dy = y - py;
  out[0] = px + dx * c - dy * s;
  out[1] = py + dx * s + dy * c;
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Apply one deformer to a point. `out` receives the new position. */
function applyDeformer(ctx: FrameCtx, d: Deformer, part: RigPart, x: number, y: number, out: number[]): void {
  const { v, S, axis } = ctx;
  const b = part.bounds;
  out[0] = x;
  out[1] = y;
  switch (d.type) {
    case 'eyeOpen': {
      const smile = d.smile ? clamp01(v[d.smile] ?? 0) : 0;
      const o = Math.max(0.04, clamp01(v[d.param] ?? 1) * (1 - 0.35 * smile));
      const px = d.pivot ? d.pivot.x : b.x + b.w * 0.5;
      const py = d.pivot ? d.pivot.y : b.y + b.h * 0.45;
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const dx = x - px;
      const dy = y - py;
      // Work in the eye's local frame (u along the eye line, v perpendicular to it) so tilted heads blink along their eyelid angle instead of shearing horizontally
      let lx = dx * ct + dy * st;
      let ly = -dx * st + dy * ct;
      const ew = d.eyeW ?? b.w;
      if (d.lidRole === 'lower') {
        // lower lashes stay mostly anchored along the lower eyelid when open/half-open, lifting subtly on smile,
        // and tuck smoothly upward into the closed lash seam when o approaches 0 (for rigs without `eye_*_closed`)
        const closeT = Math.min(1, o / 0.35);
        ly *= (0.14 + 0.61 * closeT) + 0.25 * o;
        ly -= smile * ew * 0.04;
      } else {
        ly *= o;
        if (d.pivot) {
          // lids and lashes bend as they close: the middle sags below the corners (a ‿ curve) instead of staying a straight squash
          const c = Math.min(1, Math.abs(lx) / Math.max(1, ew / 2));
          ly += (1 - o) * (1 - c * c) * ew * 0.025;
        }
      }
      const g = d.gazeGain ?? 1;
      // with a stencil mask the eyeball clips the iris, so it can travel much further without leaving the eye
      const reach = d.masked && ctx.stencil ? 0.2 : 0.09;
      lx += (v[d.gazeX] ?? 0) * reach * ew * g;
      ly += (v[d.gazeY] ?? 0) * -reach * (d.eyeW ? d.eyeW * 0.5 : b.h) * g;
      if (d.jelly) {
        lx += (v._jellyX ?? 0) * ew;
        ly += (v._jellyY ?? 0) * ew;
      }
      if (d.brow) ly -= (v[d.brow] ?? 0) * 0.06 * b.h;
      out[0] = px + lx * ct - ly * st;
      out[1] = py + lx * st + ly * ct;
      return;
    }
    case 'brow': {
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const shift = (v[d.y] ?? 0) * -0.9 * b.h;
      const ox = -shift * st;
      const oy = shift * ct;
      const ang = (v[d.angle] ?? 0) * 12 * d.sign;
      rot(x + ox, y + oy, b.x + b.w / 2 + ox, b.y + b.h / 2 + oy, ang, out);
      return;
    }
    case 'neck': {
      // The neck and choker live in the torso layer. When the head pitches, turns, or rolls, the upper neck
      // tucked under the chin must track all three head axes smoothly (near 1.0 at the chin seam, tapering to
      // 0 above the collarbone/shoulders) so the chin never lifts off the neck to expose back_hair.
      const L = ctx.rig.layout;
      const top = L.neckY - L.face.h * 0.05;
      const bottom = L.neckY + L.face.h * 0.16;
      const k = Math.max(0, Math.min(1, (bottom - y) / Math.max(1, bottom - top)));
      const w = k * k * (3 - 2 * k);
      if (w <= 0) return;
      const az = v.ParamAngleZ ?? 0;
      const ax = (v.ParamAngleX ?? 0) / 30;
      const ay = (v.ParamAngleY ?? 0) / 30;
      // Match face's depth=0.5 translation at the chin seam and rotate about (axis, neckY) — the same pivot as headTurn
      const nx = x + (ax * 0.03 + az * DEG * 0.025) * S * w;
      const ny = y - ay * 0.032 * S * w;
      rot(nx, ny, axis, ctx.neckY, az * 0.88 * w, out);
      return;
    }
    case 'catEar': {
      // rigid tilt about the ear's base: physics sway + smile tilt + manual bounce; ears also stretch a little with the bounce
      const bounce = v.ParamCatEarBounce ?? 0;
      const smile = ((v.ParamEyeLSmile ?? 0) + (v.ParamEyeRSmile ?? 0)) * 0.5;
      const rad = ((ctx.phys[d.physics] ?? 0) * 0.014 + smile * 0.12 + bounce * 0.17) * d.sign;
      const px = b.x + b.w / 2;
      const py = b.y + b.h * 0.95;
      rot(x, py + (y - py) * (1 + bounce * 0.055), px, py, rad / DEG, out);
      return;
    }
    case 'legSwing': {
      // about the hip: the leg slider, a little weight shift with the body lean, and a kick out when the body hops
      const rad = d.sign * ((v[d.param] ?? 0) * 0.2 + (v._jump ?? 0) * 0.07) + 0.12 * (v.ParamBodyAngleZ ?? 0) * DEG;
      const piv = d.pivot ?? part.anchor;
      rot(x, y, piv.x, piv.y, rad / DEG, out);
      return;
    }
    case 'legJoint': {
      // secondary hierarchical knee / ankle bend riding on the hip swing
      const rad = d.sign * ((v[d.param] ?? 0) * 0.16 * d.gain + (v._jump ?? 0) * 0.05 * d.gain);
      rot(x, y, d.pivot.x, d.pivot.y, rad / DEG, out);
      return;
    }
    case 'armSwing': {
      // about the shoulder: the arm slider, breathing, body lean and a little inertia
      const rad = d.sign * ((v[d.param] ?? 0) * 0.25 + ((v.ParamBreath ?? 0) - 0.5) * 0.048) + 0.25 * (v.ParamBodyAngleZ ?? 0) * DEG + (ctx.phys[d.physics] ?? 0) * 0.012 * d.sign;
      const piv = d.pivot ?? part.anchor;
      rot(x, y, piv.x, piv.y, rad / DEG, out);
      return;
    }
    case 'armJoint': {
      // secondary hierarchical elbow / wrist bend with lagged forearm physics
      const rad = d.sign * ((v[d.param] ?? 0) * 0.22 * d.gain + (ctx.phys[d.physics] ?? 0) * 0.015 * d.gain);
      rot(x, y, d.pivot.x, d.pivot.y, rad / DEG, out);
      return;
    }
    case 'mouthOpen': {
      // two parameters: open (stretch along face-down) and form (corners widen and lift into a smile / drop into a frown); both continuous
      const m = clamp01(v[d.param] ?? 0);
      const f = d.form ? Math.max(-1, Math.min(1, v[d.form] ?? 0.25)) - 0.25 : 0;
      const px = d.pivot ? d.pivot.x : b.x + b.w / 2;
      const py = d.pivot ? d.pivot.y : b.y + b.h * 0.3;
      const mw = d.w ?? b.w;
      const mh = d.h ?? b.h;
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const dx = x - px;
      const dy = y - py;
      const lx0 = dx * ct + dy * st;
      const ly0 = -dx * st + dy * ct;
      const nx = Math.max(-1, Math.min(1, lx0 / Math.max(1, mw / 2)));
      let ly: number;
      if (d.lipRole === 'upper') {
        // Upper lip rises slightly in the center as the mouth opens while corners curve with smile/frown
        ly = ly0 * (1 + m * 0.25) - m * (1 - nx * nx * 0.65) * Math.max(mh, mw * 0.28) * 0.36 - f * nx * nx * Math.max(mh, 6) * 0.28;
      } else if (d.lipRole === 'lower') {
        // Lower lip drops cleanly downward to expose the clipped mouth cavity, teeth and tongue
        ly = ly0 * (1 + m * 0.45) + m * (1 - nx * nx * 0.45) * Math.max(mh, mw * 0.32) * 1.15 - f * nx * nx * Math.max(mh, 6) * 0.18 * (1 - m * 0.5);
      } else {
        ly = ly0 * (1 + m * 1.5) - f * nx * nx * mh * 0.22 * (1 - m * 0.5);
      }
      const lx = lx0 * (1 - m * 0.08 + f * 0.12);
      out[0] = px + lx * ct - ly * st;
      out[1] = py + lx * st + ly * ct;
      return;
    }
    case 'mouthVariant': {
      const m = clamp01(v[d.param] ?? 0);
      const f = d.form ? Math.max(-1, Math.min(1, v[d.form] ?? 0.25)) - 0.25 : 0;
      const px = d.pivot ? d.pivot.x : b.x + b.w / 2;
      const py = d.pivot ? d.pivot.y : b.y + b.h * 0.15;
      const mw = d.w ?? b.w;
      const mh = d.h ?? b.h;
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const dx = x - px;
      const dy = y - py;
      const lx0 = dx * ct + dy * st;
      const ly0 = -dx * st + dy * ct;
      // the cavity opens with the mouth from a thin slit (almost fully behind the lips) to full height
      const sy =
        d.kind === 'cavity'
          ? 0.25 + 0.85 * m
          : d.kind === 'teethUpper'
            ? 0.85 + 0.15 * m
            : d.kind === 'teethLower'
              ? 0.8 + 0.25 * m
              : d.kind === 'tongue'
                ? 0.65 + 0.4 * m
                : d.kind === 'open'
                  ? 0.68 + 0.28 * m
                  : d.kind === 'o'
                    ? 0.9 + 0.15 * m
                    : 1;
      const nx = Math.max(-1, Math.min(1, lx0 / Math.max(1, mw / 2)));
      let ly = ly0 * sy - f * nx * nx * mh * 0.18 * (d.kind === 'o' ? 0.3 : 1);
      if (d.kind === 'teethLower') ly += m * mh * 0.35;
      else if (d.kind === 'tongue') ly += m * mh * 0.18;
      const lx = lx0 * (1 + f * (d.kind === 'o' ? 0.03 : 0.06));
      out[0] = px + lx * ct - ly * st;
      out[1] = py + lx * st + ly * ct;
      return;
    }
    case 'fxFloat': {
      const t = v._fxTime ?? 0;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (d.kind === 'tear') {
        const drop = (Math.sin(t * 4.5) * 0.5 + 0.5) * b.h * 0.14;
        out[0] = x;
        out[1] = y + drop;
      } else if (d.kind === 'sweat') {
        const drop = (Math.sin(t * 2.6) * 0.5 + 0.5) * b.h * 0.16;
        out[0] = x;
        out[1] = y + drop;
      } else if (d.kind === 'anger') {
        const sc = 1 + Math.sin(t * 7.5) * 0.08;
        out[0] = cx + (x - cx) * sc;
        out[1] = cy + (y - cy) * sc;
      } else if (d.kind === 'sparkle' || d.kind === 'heart') {
        const bob = Math.sin(t * 3.2) * b.h * 0.1;
        const sc = 1 + Math.sin(t * 4.8) * 0.06;
        out[0] = cx + (x - cx) * sc;
        out[1] = cy + (y - cy) * sc - bob;
      }
      return;
    }
    case 'hairSway': {
      const ang = (ctx.phys[d.physics] ?? 0) + (v[d.manual] ?? 0) * 12;
      const t = Math.max(0, Math.min(1, (y - part.anchor.y) / Math.max(1, b.h)));
      const w = Math.pow(t, d.weightPower);
      rot(x, y, part.anchor.x, part.anchor.y, ang * w, out);
      return;
    }
    case 'bust': {
      const chestY = b.y + b.h * 0.2;
      const k = (y - chestY) / (b.h * 0.18);
      const w = Math.exp(-k * k);
      out[1] = y + (ctx.phys[d.physics] ?? 0) * S * 0.03 * w;
      return;
    }
    case 'headTurn': {
      const ax = (v[d.paramX] ?? 0) / 30;
      const ay = (v[d.paramY] ?? 0) / 30;
      const az = v[d.paramZ] ?? 0;
      const dep = part.depth;
      // three-axis parallax per point: the nearer a point is to the face centre, the more it bulges out of the face plane,
      // so one layer bends with the turn instead of sliding as a flat card (depth <= 0 parts keep their flat depth)
      const r = Math.min(1.2, Math.hypot(x - ctx.faceCx, (y - ctx.faceCy) * 0.8) / (S * 0.6));
      const pd = dep > 0 ? dep * (1 + 0.3 * (1 - r / 1.2)) : dep;
      let nx = x + ax * pd * 0.1 * S;
      let ny = y - ay * pd * 0.06 * S;
      // yaw also squeezes the face plane slightly; pitch squeezes it vertically about the face centre
      nx = axis + (nx - axis) * (1 - Math.abs(ax) * 0.03 * Math.max(0, pd));
      if (dep > 0) ny = ctx.faceCy + (ny - ctx.faceCy) * (1 - Math.abs(ay) * 0.02 * pd);
      // roll: points in front of the plane also slide sideways a little as the head tilts
      nx += az * DEG * pd * 0.05 * S;
      rot(nx, ny, axis, ctx.neckY, az * (dep < 0 ? 0.7 : 1), out);
      return;
    }
    case 'breath': {
      const br = clamp01(v[d.param] ?? 0);
      if (part.head ?? isHeadPart(part.id)) {
        out[1] = y - (ctx.bottomY - ctx.neckY) * 0.014 * br;
      } else {
        out[1] = ctx.bottomY + (y - ctx.bottomY) * (1 + 0.014 * br);
        out[0] = axis + (x - axis) * (1 + 0.006 * br);
      }
      return;
    }
    case 'bodyRotate': {
      const bx = v[d.paramX] ?? 0;
      const bz = v[d.paramZ] ?? 0;
      rot(x, y, axis, ctx.hipY, bz * 0.4, out);
      out[0] += bx * 0.006 * S;
      out[1] -= ctx.jumpPx;
      return;
    }
  }
}

const tmp = [0, 0];

/** transform a point in canvas space through the part's deformer chain */
export function transformPoint(ctx: FrameCtx, part: RigPart, x: number, y: number, out: number[] = [0, 0]): number[] {
  let cx = x;
  let cy = y;
  for (const id of part.deformers) {
    const d = ctx.deformerById.get(id);
    if (!d) continue;
    applyDeformer(ctx, d, part, cx, cy, tmp);
    cx = tmp[0];
    cy = tmp[1];
  }
  out[0] = cx;
  out[1] = cy;
  return out;
}

/** Apply one deformer across all vertices in `out` in-place, hoisting per-part invariants out of the vertex loop. */
function applyDeformerBatch(ctx: FrameCtx, d: Deformer, part: RigPart, out: Float32Array): void {
  const n = out.length;
  const { v, S, axis } = ctx;
  const b = part.bounds;
  switch (d.type) {
    case 'eyeOpen': {
      const smile = d.smile ? clamp01(v[d.smile] ?? 0) : 0;
      const o = Math.max(0.04, clamp01(v[d.param] ?? 1) * (1 - 0.35 * smile));
      const px = d.pivot ? d.pivot.x : b.x + b.w * 0.5;
      const py = d.pivot ? d.pivot.y : b.y + b.h * 0.45;
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const ew = d.eyeW ?? b.w;
      const isLower = d.lidRole === 'lower';
      const hasPivotBend = !isLower && !!d.pivot;
      const closeT = Math.min(1, o / 0.35);
      const lowerScale = (0.14 + 0.61 * closeT) + 0.25 * o;
      const lowerShift = smile * ew * 0.04;
      const halfEwInv = 1 / Math.max(1, ew / 2);
      const bendAmp = (1 - o) * ew * 0.025;
      const g = d.gazeGain ?? 1;
      const reach = d.masked && ctx.stencil ? 0.2 : 0.09;
      let gx = (v[d.gazeX] ?? 0) * reach * ew * g;
      let gy = (v[d.gazeY] ?? 0) * -reach * (d.eyeW ? d.eyeW * 0.5 : b.h) * g;
      if (d.jelly) {
        gx += (v._jellyX ?? 0) * ew;
        gy += (v._jellyY ?? 0) * ew;
      }
      if (d.brow) gy -= (v[d.brow] ?? 0) * 0.06 * b.h;
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        const lx0 = dx * ct + dy * st;
        let ly = -dx * st + dy * ct;
        if (isLower) {
          ly = ly * lowerScale - lowerShift;
        } else {
          ly *= o;
          if (hasPivotBend) {
            const c = Math.min(1, Math.abs(lx0) * halfEwInv);
            ly += (1 - c * c) * bendAmp;
          }
        }
        const lx = lx0 + gx;
        ly += gy;
        out[i] = px + lx * ct - ly * st;
        out[i + 1] = py + lx * st + ly * ct;
      }
      return;
    }
    case 'brow': {
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const shift = (v[d.y] ?? 0) * -0.9 * b.h;
      const ox = -shift * st;
      const oy = shift * ct;
      const rpx = b.x + b.w / 2 + ox;
      const rpy = b.y + b.h / 2 + oy;
      const a = (v[d.angle] ?? 0) * 12 * d.sign * DEG;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] + ox - rpx;
        const dy = out[i + 1] + oy - rpy;
        out[i] = rpx + dx * ca - dy * sa;
        out[i + 1] = rpy + dx * sa + dy * ca;
      }
      return;
    }
    case 'neck': {
      const L = ctx.rig.layout;
      const top = L.neckY - L.face.h * 0.05;
      const bottom = L.neckY + L.face.h * 0.16;
      const spanInv = 1 / Math.max(1, bottom - top);
      const az = v.ParamAngleZ ?? 0;
      const ax = (v.ParamAngleX ?? 0) / 30;
      const ay = (v.ParamAngleY ?? 0) / 30;
      const shiftX = (ax * 0.03 + az * DEG * 0.025) * S;
      const shiftY = ay * 0.032 * S;
      const azRad = az * 0.88 * DEG;
      const neckY = ctx.neckY;
      for (let i = 0; i < n; i += 2) {
        const y = out[i + 1];
        const k = Math.max(0, Math.min(1, (bottom - y) * spanInv));
        const w = k * k * (3 - 2 * k);
        if (w <= 0) continue;
        const nx = out[i] + shiftX * w;
        const ny = y - shiftY * w;
        const a = azRad * w;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const dx = nx - axis;
        const dy = ny - neckY;
        out[i] = axis + dx * ca - dy * sa;
        out[i + 1] = neckY + dx * sa + dy * ca;
      }
      return;
    }
    case 'catEar': {
      const bounce = v.ParamCatEarBounce ?? 0;
      const smile = ((v.ParamEyeLSmile ?? 0) + (v.ParamEyeRSmile ?? 0)) * 0.5;
      const rad = ((ctx.phys[d.physics] ?? 0) * 0.014 + smile * 0.12 + bounce * 0.17) * d.sign;
      const px = b.x + b.w / 2;
      const py = b.y + b.h * 0.95;
      const sy = 1 + bounce * 0.055;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = (out[i + 1] - py) * sy;
        out[i] = px + dx * ca - dy * sa;
        out[i + 1] = py + dx * sa + dy * ca;
      }
      return;
    }
    case 'legSwing': {
      const rad = d.sign * ((v[d.param] ?? 0) * 0.2 + (v._jump ?? 0) * 0.07) + 0.12 * (v.ParamBodyAngleZ ?? 0) * DEG;
      const piv = d.pivot ?? part.anchor;
      const px = piv.x;
      const py = piv.y;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        out[i] = px + dx * ca - dy * sa;
        out[i + 1] = py + dx * sa + dy * ca;
      }
      return;
    }
    case 'legJoint': {
      const rad = d.sign * ((v[d.param] ?? 0) * 0.16 * d.gain + (v._jump ?? 0) * 0.05 * d.gain);
      const px = d.pivot.x;
      const py = d.pivot.y;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        out[i] = px + dx * ca - dy * sa;
        out[i + 1] = py + dx * sa + dy * ca;
      }
      return;
    }
    case 'armSwing': {
      const rad = d.sign * ((v[d.param] ?? 0) * 0.25 + ((v.ParamBreath ?? 0) - 0.5) * 0.048) + 0.25 * (v.ParamBodyAngleZ ?? 0) * DEG + (ctx.phys[d.physics] ?? 0) * 0.012 * d.sign;
      const piv = d.pivot ?? part.anchor;
      const px = piv.x;
      const py = piv.y;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        out[i] = px + dx * ca - dy * sa;
        out[i + 1] = py + dx * sa + dy * ca;
      }
      return;
    }
    case 'armJoint': {
      const rad = d.sign * ((v[d.param] ?? 0) * 0.22 * d.gain + (ctx.phys[d.physics] ?? 0) * 0.015 * d.gain);
      const px = d.pivot.x;
      const py = d.pivot.y;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        out[i] = px + dx * ca - dy * sa;
        out[i + 1] = py + dx * sa + dy * ca;
      }
      return;
    }
    case 'mouthOpen': {
      const m = clamp01(v[d.param] ?? 0);
      const f = d.form ? Math.max(-1, Math.min(1, v[d.form] ?? 0.25)) - 0.25 : 0;
      const px = d.pivot ? d.pivot.x : b.x + b.w / 2;
      const py = d.pivot ? d.pivot.y : b.y + b.h * 0.3;
      const mw = d.w ?? b.w;
      const mh = d.h ?? b.h;
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const halfMwInv = 1 / Math.max(1, mw / 2);
      const lxScale = 1 - m * 0.08 + f * 0.12;
      const role = d.lipRole;
      const upperA = 1 + m * 0.25;
      const upperM = m * Math.max(mh, mw * 0.28) * 0.36;
      const upperF = f * Math.max(mh, 6) * 0.28;
      const lowerA = 1 + m * 0.45;
      const lowerM = m * Math.max(mh, mw * 0.32) * 1.15;
      const lowerF = f * Math.max(mh, 6) * 0.18 * (1 - m * 0.5);
      const defA = 1 + m * 1.5;
      const defF = f * mh * 0.22 * (1 - m * 0.5);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        const lx0 = dx * ct + dy * st;
        const ly0 = -dx * st + dy * ct;
        const nx = Math.max(-1, Math.min(1, lx0 * halfMwInv));
        const nx2 = nx * nx;
        let ly: number;
        if (role === 'upper') ly = ly0 * upperA - (1 - nx2 * 0.65) * upperM - nx2 * upperF;
        else if (role === 'lower') ly = ly0 * lowerA + (1 - nx2 * 0.45) * lowerM - nx2 * lowerF;
        else ly = ly0 * defA - nx2 * defF;
        const lx = lx0 * lxScale;
        out[i] = px + lx * ct - ly * st;
        out[i + 1] = py + lx * st + ly * ct;
      }
      return;
    }
    case 'mouthVariant': {
      const m = clamp01(v[d.param] ?? 0);
      const f = d.form ? Math.max(-1, Math.min(1, v[d.form] ?? 0.25)) - 0.25 : 0;
      const px = d.pivot ? d.pivot.x : b.x + b.w / 2;
      const py = d.pivot ? d.pivot.y : b.y + b.h * 0.15;
      const mw = d.w ?? b.w;
      const mh = d.h ?? b.h;
      const tilt = d.tilt ?? ctx.headRoll;
      const ct = tilt ? Math.cos(tilt) : 1;
      const st = tilt ? Math.sin(tilt) : 0;
      const sy =
        d.kind === 'cavity'
          ? 0.25 + 0.85 * m
          : d.kind === 'teethUpper'
            ? 0.85 + 0.15 * m
            : d.kind === 'teethLower'
              ? 0.8 + 0.25 * m
              : d.kind === 'tongue'
                ? 0.65 + 0.4 * m
                : d.kind === 'open'
                  ? 0.68 + 0.28 * m
                  : d.kind === 'o'
                    ? 0.9 + 0.15 * m
                    : 1;
      const halfMwInv = 1 / Math.max(1, mw / 2);
      const fScale = f * mh * 0.18 * (d.kind === 'o' ? 0.3 : 1);
      const extraY = d.kind === 'teethLower' ? m * mh * 0.35 : d.kind === 'tongue' ? m * mh * 0.18 : 0;
      const lxScale = 1 + f * (d.kind === 'o' ? 0.03 : 0.06);
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - px;
        const dy = out[i + 1] - py;
        const lx0 = dx * ct + dy * st;
        const ly0 = -dx * st + dy * ct;
        const nx = Math.max(-1, Math.min(1, lx0 * halfMwInv));
        const ly = ly0 * sy - nx * nx * fScale + extraY;
        const lx = lx0 * lxScale;
        out[i] = px + lx * ct - ly * st;
        out[i + 1] = py + lx * st + ly * ct;
      }
      return;
    }
    case 'fxFloat': {
      const t = v._fxTime ?? 0;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      if (d.kind === 'tear') {
        const drop = (Math.sin(t * 4.5) * 0.5 + 0.5) * b.h * 0.14;
        for (let i = 1; i < n; i += 2) out[i] += drop;
      } else if (d.kind === 'sweat') {
        const drop = (Math.sin(t * 2.6) * 0.5 + 0.5) * b.h * 0.16;
        for (let i = 1; i < n; i += 2) out[i] += drop;
      } else if (d.kind === 'anger') {
        const sc = 1 + Math.sin(t * 7.5) * 0.08;
        for (let i = 0; i < n; i += 2) {
          out[i] = cx + (out[i] - cx) * sc;
          out[i + 1] = cy + (out[i + 1] - cy) * sc;
        }
      } else if (d.kind === 'sparkle' || d.kind === 'heart') {
        const bob = Math.sin(t * 3.2) * b.h * 0.1;
        const sc = 1 + Math.sin(t * 4.8) * 0.06;
        for (let i = 0; i < n; i += 2) {
          out[i] = cx + (out[i] - cx) * sc;
          out[i + 1] = cy + (out[i + 1] - cy) * sc - bob;
        }
      }
      return;
    }
    case 'hairSway': {
      const angRad = ((ctx.phys[d.physics] ?? 0) + (v[d.manual] ?? 0) * 12) * DEG;
      const ax = part.anchor.x;
      const ay = part.anchor.y;
      const bhInv = 1 / Math.max(1, b.h);
      const wp = d.weightPower;
      for (let i = 0; i < n; i += 2) {
        const x = out[i];
        const y = out[i + 1];
        const t = Math.max(0, Math.min(1, (y - ay) * bhInv));
        const w = wp === 1 ? t : Math.pow(t, wp);
        const a = angRad * w;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const dx = x - ax;
        const dy = y - ay;
        out[i] = ax + dx * ca - dy * sa;
        out[i + 1] = ay + dx * sa + dy * ca;
      }
      return;
    }
    case 'bust': {
      const chestY = b.y + b.h * 0.2;
      const invSpan = 1 / (b.h * 0.18);
      const amp = (ctx.phys[d.physics] ?? 0) * S * 0.03;
      if (amp === 0) return;
      for (let i = 1; i < n; i += 2) {
        const k = (out[i] - chestY) * invSpan;
        out[i] += amp * Math.exp(-k * k);
      }
      return;
    }
    case 'headTurn': {
      const ax = (v[d.paramX] ?? 0) / 30;
      const ay = (v[d.paramY] ?? 0) / 30;
      const az = v[d.paramZ] ?? 0;
      const dep = part.depth;
      const rad = az * (dep < 0 ? 0.7 : 1) * DEG;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      const neckY = ctx.neckY;
      const faceCx = ctx.faceCx;
      const faceCy = ctx.faceCy;
      const absAx = Math.abs(ax);
      const absAy = Math.abs(ay);
      const axS = ax * 0.1 * S;
      const ayS = ay * 0.06 * S;
      const azS = az * DEG * 0.05 * S;
      if (dep > 0) {
        const invR = 1 / (S * 0.6);
        for (let i = 0; i < n; i += 2) {
          const x = out[i];
          const y = out[i + 1];
          const r = Math.min(1.2, Math.hypot(x - faceCx, (y - faceCy) * 0.8) * invR);
          const pd = dep * (1 + 0.3 * (1 - r / 1.2));
          let nx = x + axS * pd;
          let ny = y - ayS * pd;
          nx = axis + (nx - axis) * (1 - absAx * 0.03 * pd) + azS * pd;
          ny = faceCy + (ny - faceCy) * (1 - absAy * 0.02 * pd);
          const dx = nx - axis;
          const dy = ny - neckY;
          out[i] = axis + dx * ca - dy * sa;
          out[i + 1] = neckY + dx * sa + dy * ca;
        }
      } else {
        const offX = axS * dep + azS * dep;
        const offY = -ayS * dep;
        for (let i = 0; i < n; i += 2) {
          const dx = out[i] + offX - axis;
          const dy = out[i + 1] + offY - neckY;
          out[i] = axis + dx * ca - dy * sa;
          out[i + 1] = neckY + dx * sa + dy * ca;
        }
      }
      return;
    }
    case 'breath': {
      const br = clamp01(v[d.param] ?? 0);
      if (isPartHeadCached(ctx.rig, part)) {
        const dy = (ctx.bottomY - ctx.neckY) * 0.014 * br;
        for (let i = 1; i < n; i += 2) out[i] -= dy;
      } else {
        const sy = 1 + 0.014 * br;
        const sx = 1 + 0.006 * br;
        const by = ctx.bottomY;
        for (let i = 0; i < n; i += 2) {
          out[i] = axis + (out[i] - axis) * sx;
          out[i + 1] = by + (out[i + 1] - by) * sy;
        }
      }
      return;
    }
    case 'bodyRotate': {
      const bx = v[d.paramX] ?? 0;
      const bz = v[d.paramZ] ?? 0;
      const rad = bz * 0.4 * DEG;
      const ca = Math.cos(rad);
      const sa = Math.sin(rad);
      const hipY = ctx.hipY;
      const offX = bx * 0.006 * S;
      const jumpPx = ctx.jumpPx;
      for (let i = 0; i < n; i += 2) {
        const dx = out[i] - axis;
        const dy = out[i + 1] - hipY;
        out[i] = axis + dx * ca - dy * sa + offX;
        out[i + 1] = hipY + dx * sa + dy * ca - jumpPx;
      }
      return;
    }
  }
}

/** deform every mesh vertex of a part; returns [x0,y0,x1,y1,...] */
export function deformPart(ctx: FrameCtx, part: RigPart, into?: Float32Array): Float32Array {
  const src = part.mesh.vertices;
  const out = into && into.length === src.length ? into : new Float32Array(src.length);
  out.set(src);
  const deformers = resolvePartDeformers(ctx.rig, ctx.deformerById, part);
  for (let i = 0; i < deformers.length; i++) applyDeformerBatch(ctx, deformers[i], part, out);
  return out;
}

export function deformRig(rig: Rig, v: Values, phys: Record<string, number> = {}): { ctx: FrameCtx; positions: Map<string, Float32Array> } {
  const ctx = makeCtx(rig, v, phys);
  const positions = new Map<string, Float32Array>();
  for (const part of rig.parts) positions.set(part.id, deformPart(ctx, part));
  return { ctx, positions };
}

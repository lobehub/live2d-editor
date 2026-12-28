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

export function makeCtx(rig: Rig, v: Values, phys: Record<string, number> = {}, opts: { stencil?: boolean } = {}): FrameCtx {
  const L = rig.layout;
  return {
    rig,
    v,
    phys,
    deformerById: new Map(rig.deformers.map((d) => [d.id, d])),
    S: L.face.w,
    axis: L.axisX,
    faceCx: L.face.x + L.face.w / 2,
    faceCy: L.face.y + L.face.h / 2,
    neckY: L.neckY,
    bottomY: L.bounds.y + L.bounds.h,
    hipY: L.bounds.y + L.bounds.h * 0.85,
    jumpPx: (v._jump ?? 0) * L.face.w * 0.12,
    headRoll: eyeAxisOfRig(rig).roll,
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
        // lower lashes stay mostly anchored along the lower eyelid, lifting subtly on smile and closing gently on blink
        ly *= 0.75 + 0.25 * o;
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

/** deform every mesh vertex of a part; returns [x0,y0,x1,y1,...] */
export function deformPart(ctx: FrameCtx, part: RigPart, into?: Float32Array): Float32Array {
  const src = part.mesh.vertices;
  const out = into && into.length === src.length ? into : new Float32Array(src.length);
  const p = [0, 0];
  for (let i = 0; i < src.length; i += 2) {
    transformPoint(ctx, part, src[i], src[i + 1], p);
    out[i] = p[0];
    out[i + 1] = p[1];
  }
  return out;
}

export function deformRig(rig: Rig, v: Values, phys: Record<string, number> = {}): { ctx: FrameCtx; positions: Map<string, Float32Array> } {
  const ctx = makeCtx(rig, v, phys);
  const positions = new Map<string, Float32Array>();
  for (const part of rig.parts) positions.set(part.id, deformPart(ctx, part));
  return { ctx, positions };
}

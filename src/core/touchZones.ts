import type { Rect, TouchZoneId } from './characterPack.ts';

export interface PartBox { id: string; x: number; y: number; w: number; h: number }

const union = (bs: PartBox[]): { x0: number; y0: number; x1: number; y1: number } | null => {
  if (!bs.length) return null;
  return { x0: Math.min(...bs.map((b) => b.x)), y0: Math.min(...bs.map((b) => b.y)), x1: Math.max(...bs.map((b) => b.x + b.w)), y1: Math.max(...bs.map((b) => b.y + b.h)) };
};
const ARM_RE = /^arm_/;
const TAIL_RE = /(^|_)tail($|_)/;

/**
 * Where the touch zones are, worked out from the parts the way LobePet's default table is laid out
 * (core/touch-zones.js DEFAULT_ZONES): the head and face from the head parts, the hands from the arms, the tail from a
 * tail part, and the body below the head split into chest, belly, hips, legs and feet. Rectangles are 0..1 of the visible
 * character (the union of the parts), top left 0, as LobePet reads them.
 */
export function autoZones(parts: PartBox[]): Partial<Record<TouchZoneId, Rect[]>> {
  const all = union(parts);
  if (!all) return {};
  const W = all.x1 - all.x0;
  const H = all.y1 - all.y0;
  if (W <= 0 || H <= 0) return {};
  const norm = (x0: number, y0: number, x1: number, y1: number): Rect => {
    const c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
    const r: Rect = [c((x0 - all.x0) / W), c((y0 - all.y0) / H), c((x1 - all.x0) / W), c((y1 - all.y0) / H)];
    return r;
  };
  const out: Partial<Record<TouchZoneId, Rect[]>> = {};
  const faceParts = parts.filter((p) => /^(face|face_base)$/.test(p.id));
  // the face part is the skull's front: the head is it with the hair on top and at the sides (long hair hangs far below,
  // so the hair parts are not measured), the face is its middle
  const face = union(faceParts) ?? { x0: all.x0 + W * 0.3, y0: all.y0 + H * 0.07, x1: all.x1 - W * 0.3, y1: all.y0 + H * 0.19 };
  const fw0 = face.x1 - face.x0;
  const fh0 = face.y1 - face.y0;
  const head = { x0: face.x0 - fw0 * 0.15, x1: face.x1 + fw0 * 0.15, y0: Math.max(all.y0, face.y0 - fh0 * 0.45), y1: face.y1 };
  out.head = [norm(head.x0, head.y0, head.x1, head.y1)];
  const fw = face.x1 - face.x0;
  const fh = face.y1 - face.y0;
  out.face = [norm(face.x0 + fw * 0.15, face.y0 + fh * 0.2, face.x1 - fw * 0.15, face.y1)];
  const bodyTop = Math.max(head.y1, face.y1);
  const span = all.y1 - bodyTop;
  if (span > H * 0.1) {
    const body = union(parts.filter((p) => p.id === 'body')) ?? { x0: all.x0 + W * 0.2, x1: all.x1 - W * 0.2 };
    const bx0 = Math.max(all.x0, body.x0);
    const bx1 = Math.min(all.x1, body.x1);
    const at = (a: number) => bodyTop + span * a;
    out.chest = [norm(bx0, at(0), bx1, at(0.3))];
    out.belly = [norm(bx0, at(0.3), bx1, at(0.52))];
    out.butt = [norm(bx0, at(0.52), bx1, at(0.7))];
    out.legs = [norm(bx0, at(0.7), bx1, at(0.93))];
    out.feet = [norm(bx0, at(0.93), bx1, all.y1)];
  }
  const arms = parts.filter((p) => ARM_RE.test(p.id));
  if (arms.length) out.hands = arms.map((a) => norm(a.x, a.y + a.h * 0.45, a.x + a.w, a.y + a.h));
  const tail = parts.filter((p) => TAIL_RE.test(p.id) && !/hair/.test(p.id));
  const tb = union(tail);
  if (tb) out.tail = [norm(tb.x0, tb.y0, tb.x1, tb.y1)];
  return out;
}

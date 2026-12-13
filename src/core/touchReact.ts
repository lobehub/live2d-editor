import type { ExpressionId, MotionId } from './controller.ts';
import { TOUCH_ZONE_IDS, type Rect, type TouchZoneId } from './characterPack.ts';

/** which touch zone a point (0..1 of the visible character) falls in; the smallest zone wins so the face beats the head */
export function hitZone(zones: Partial<Record<TouchZoneId, Rect[]>>, x: number, y: number): TouchZoneId | null {
  let best: TouchZoneId | null = null;
  let area = Infinity;
  for (const z of TOUCH_ZONE_IDS) {
    for (const r of zones[z] ?? []) {
      if (x < r[0] || x > r[2] || y < r[1] || y > r[3]) continue;
      const a = (r[2] - r[0]) * (r[3] - r[1]);
      if (a < area) { area = a; best = z; }
    }
  }
  return best;
}

/** what she does on a touch, as LobePet shows it (renderer/studio.js): a move per part, an expression per mood */
export const TOUCH_MOVE: Record<TouchZoneId, MotionId> = { belly: 'shake', butt: 'jump', chest: 'shake', face: 'tilt', feet: 'jump', hands: 'cheer', head: 'nod', legs: 'tilt', tail: 'shake' };
const ZONE_MOOD: Partial<Record<TouchZoneId, ExpressionId>> = { belly: 'laugh', butt: 'shy', chest: 'shy', face: 'shy', feet: 'laugh' };

/** poking again and again turns her annoyed, then angry (taps within `STREAK_MS` of each other) */
export const STREAK_MS = 1500;
export const STREAK_ANNOYED = 4;
export const STREAK_ANGRY = 7;

export function reactionFor(zone: TouchZoneId, streak: number): { expression: ExpressionId; kind: 'angry' | 'annoyed' | null; motion: MotionId } {
  if (streak >= STREAK_ANGRY) return { expression: 'angry', kind: 'angry', motion: 'shake' };
  if (streak >= STREAK_ANNOYED) return { expression: 'tsun', kind: 'annoyed', motion: 'shake' };
  return { expression: ZONE_MOOD[zone] ?? 'happy', kind: null, motion: TOUCH_MOVE[zone] };
}

/** keyframe animation of a skeleton: per bone channel (rot / x / y) a list of keys, sampled by time */
export type Ease = 'linear' | 'smooth' | 'step';
export interface Key {
  /** seconds */
  t: number;
  v: number;
  /** how the value travels from this key to the next */
  ease: Ease;
}
export interface Clip {
  id: string;
  name: string;
  duration: number;
  loop: boolean;
  /** `<boneId>.rot|x|y` → keys by time */
  tracks: Record<string, Key[]>;
}

export const trackKey = (boneId: string, ch: 'rot' | 'x' | 'y'): string => `${boneId}.${ch}`;
const EPS = 1e-3;

function sampleTrack(keys: Key[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (keys[i + 1].t <= t) i++;
  const a = keys[i];
  const b = keys[i + 1];
  if (a.ease === 'step') return a.v;
  const u = (t - a.t) / (b.t - a.t);
  const k = a.ease === 'smooth' ? u * u * (3 - 2 * u) : u;
  return a.v + (b.v - a.v) * k;
}

/** the value of every keyed channel at time t, keyed by `<boneId>.<channel>` */
export function sampleClip(clip: Clip, t: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, keys] of Object.entries(clip.tracks)) out[k] = sampleTrack(keys, t);
  return out;
}

/** sets (or replaces) the key at time t on a channel; returns a new clip */
export function setKey(clip: Clip, track: string, t: number, v: number, ease: Ease = 'smooth'): Clip {
  const keys = (clip.tracks[track] ?? []).filter((k) => Math.abs(k.t - t) > EPS);
  keys.push({ t, v, ease });
  keys.sort((a, b) => a.t - b.t);
  return { ...clip, tracks: { ...clip.tracks, [track]: keys } };
}

/** removes the key at time t (an emptied channel goes away) */
export function removeKey(clip: Clip, track: string, t: number): Clip {
  const keys = (clip.tracks[track] ?? []).filter((k) => Math.abs(k.t - t) > EPS);
  const tracks = { ...clip.tracks };
  if (keys.length) tracks[track] = keys; else delete tracks[track];
  return { ...clip, tracks };
}

/** the times that carry a key on any of a bone's channels, or on any bone when boneId is null */
export function keyTimes(clip: Clip, boneId: string | null): number[] {
  const set = new Set<number>();
  for (const [k, keys] of Object.entries(clip.tracks)) if (boneId === null || k.startsWith(`${boneId}.`)) for (const key of keys) set.add(Math.round(key.t * 1000) / 1000);
  return [...set].sort((a, b) => a - b);
}

/** drops tracks of bones that no longer exist */
export function pruneClip(clip: Clip, boneIds: Set<string>): Clip {
  const tracks: Record<string, Key[]> = {};
  for (const [k, keys] of Object.entries(clip.tracks)) if (boneIds.has(k.slice(0, k.lastIndexOf('.')))) tracks[k] = keys;
  return { ...clip, tracks };
}

/** a clip read back from a saved work; anything that does not fit is dropped */
export function readClips(raw: unknown): Clip[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const out: Clip[] = [];
  for (const c of raw as Partial<Clip>[]) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string' || !num(c.duration) || c.duration <= 0 || !c.tracks || typeof c.tracks !== 'object') continue;
    const tracks: Record<string, Key[]> = {};
    for (const [k, keys] of Object.entries(c.tracks)) {
      if (!Array.isArray(keys)) continue;
      const ok = keys.filter((x) => x && num(x.t) && num(x.v)).map((x) => ({ t: x.t, v: x.v, ease: (x.ease === 'linear' || x.ease === 'step' ? x.ease : 'smooth') as Ease })).sort((a, b) => a.t - b.t);
      if (ok.length) tracks[k] = ok;
    }
    out.push({ id: c.id, name: c.name, duration: c.duration, loop: c.loop !== false, tracks });
  }
  return out;
}

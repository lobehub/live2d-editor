import { strToU8, zipSync } from 'fflate';
import type { Rig } from './types.ts';

/**
 * LobePet character pack (`kind: "studio"`): rig + part pictures, plus the character's voice and touch reactions.
 * Layout, field names and limits mirror LobePet's docs/pet-packs.md, docs/voice-packs.md and src/core/touch-zones.js.
 * Format notes: docs/character-pack.md.
 */

export const TOUCH_ZONE_IDS = ['head', 'face', 'chest', 'hands', 'belly', 'butt', 'legs', 'feet', 'tail'] as const;
export type TouchZoneId = (typeof TOUCH_ZONE_IDS)[number];
export const TOUCH_TIERS = ['low', 'mid', 'high'] as const;
/** [x0, y0, x1, y1], each 0..1 of the character's visible box (0, 0 = top left) */
export type Rect = [number, number, number, number];

export interface PackTouch {
  zones?: Partial<Record<TouchZoneId, Rect[]>>;
  /** reactions per zone and relationship tier, plus `streak` lines for repeated pokes */
  lines?: Partial<Record<TouchZoneId, Record<(typeof TOUCH_TIERS)[number], string[]>>> & { streak?: { annoyed: string[]; angry: string[] } };
}

export interface PackVoice {
  /** voice line text → audio file (extension decides the type: ogg / mp3 / wav) */
  lines: { text: string; file: string; bytes: Uint8Array }[];
  /** TTS voice used to record them, shown as credit */
  credit?: string;
  engine?: string;
  voiceId?: string;
}

export interface CharacterPackInput {
  id: string;
  name: string;
  version?: string;
  author?: string;
  license?: string;
  description?: string;
  /** character persona prompt (<= 1000 chars), carried into LobePet when creating a new character */
  persona?: string;
  gender?: 'female' | 'male';
  /** how she shows in LobePet by default (the user's own choice there comes first) */
  framing?: 'full' | 'half';
  /** which LobePet character's persona she inherits; "generic" makes her an independent companion */
  species?: string;
  rig: Rig;
  /** part id → PNG */
  partPngs: Record<string, Uint8Array>;
  /** whole-character picture for lists and for computers without WebGL */
  preview: Uint8Array;
  voice?: PackVoice;
  touch?: PackTouch;
  /** what the first look is called in her wardrobe (it is the `daily` outfit); only written when she has other looks */
  lookName?: string;
  /** her other looks, each an outfit of hers in LobePet's wardrobe (the first look is the pack's own rig and parts) */
  looks?: PackLook[];
}

/** another look of the character: its own rig and part pictures, shown as an outfit */
export interface PackLook {
  /** the outfit key: a-z, 0-9, `_`, `-` (1-32 characters), not `daily` */
  id: string;
  name: string;
  partPngs: Record<string, Uint8Array>;
  preview: Uint8Array;
  rig: Rig;
}

const ID_RE = /^[a-z0-9-]{3,40}$/;
const isRect = (r: unknown): r is Rect =>
  Array.isArray(r) && r.length === 4 && r.every((v) => typeof v === 'number' && v >= 0 && v <= 1) && r[0] <= r[2] && r[1] <= r[3];

/** Problems that would make LobePet reject the pack (empty = fine). */
export function validateCharacterPack(p: CharacterPackInput): string[] {
  const errs: string[] = [];
  if (!ID_RE.test(p.id) || p.id.endsWith('-clips') || p.id.endsWith('-adult')) errs.push('id must be 3-40 chars of a-z, 0-9, "-" and not end in -clips / -adult');
  if (!p.name.trim() || p.name.length > 40) errs.push('name must be 1-40 characters');
  if (p.framing !== undefined && p.framing !== 'full' && p.framing !== 'half') errs.push('framing must be full or half');
  if ((p.description?.length ?? 0) > 200) errs.push('description is at most 200 characters');
  if ((p.persona?.length ?? 0) > 1000) errs.push('persona is at most 1000 characters');
  for (const part of p.rig.parts) if (!p.partPngs[part.id]) errs.push(`part picture missing: ${part.id}`);
  const seen = new Set<string>(['daily']);
  for (const l of p.looks ?? []) {
    if (!/^[a-z0-9_-]{1,32}$/.test(l.id) || seen.has(l.id)) errs.push(`look id not allowed or used twice: ${l.id}`);
    seen.add(l.id);
    if (!l.name.trim() || l.name.length > 40) errs.push(`look ${l.id}: name must be 1-40 characters`);
    for (const part of l.rig.parts) if (!l.partPngs[part.id]) errs.push(`look ${l.id}: part picture missing: ${part.id}`);
  }
  const t = p.touch;
  if (t?.zones) {
    for (const [id, rects] of Object.entries(t.zones)) {
      if (!(TOUCH_ZONE_IDS as readonly string[]).includes(id)) errs.push(`touch.zones.${id} is not a zone`);
      else if (!Array.isArray(rects) || !rects.every(isRect)) errs.push(`touch.zones.${id} must be a list of [x0, y0, x1, y1] in 0..1`);
    }
  }
  const strs = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === 'string' && s.trim());
  if (t?.lines) {
    for (const [k, v] of Object.entries(t.lines)) {
      if (k === 'streak') {
        for (const m of ['annoyed', 'angry']) if (!strs((v as Record<string, unknown>)?.[m])) errs.push(`touch.lines.streak.${m} needs at least one line`);
      } else if (!(TOUCH_ZONE_IDS as readonly string[]).includes(k)) errs.push(`touch.lines.${k} is not a zone`);
      else for (const tier of TOUCH_TIERS) if (!strs((v as Record<string, unknown>)?.[tier])) errs.push(`touch.lines.${k}.${tier} needs at least one line`);
    }
  }
  const files = new Set<string>();
  for (const l of p.voice?.lines ?? []) {
    if (!l.text.trim()) errs.push('voice line text is empty');
    if (!/^[A-Za-z0-9_-]+\.(ogg|mp3|wav)$/.test(l.file)) errs.push(`voice file name not allowed: ${l.file}`);
    if (files.has(l.file)) errs.push(`voice file used twice: ${l.file}`);
    files.add(l.file);
  }
  return errs;
}

/** pack.json as LobePet reads it */
export function packJson(p: CharacterPackInput): Record<string, unknown> {
  return {
    schema: 2,
    id: p.id,
    name: p.name,
    version: p.version ?? '1.0.0',
    ...(p.author ? { author: p.author } : {}),
    ...(p.license ? { license: p.license } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.persona ? { persona: p.persona } : {}),
    species: p.species ?? 'generic',
    ...(p.gender ? { gender: p.gender } : {}),
    ...(p.framing ? { framing: p.framing } : {}),
    kind: 'studio',
    studio: {
      rig: 'rig.json',
      parts: 'parts/',
      format: p.rig.format,
      ...(p.looks?.length ? { looks: { daily: { name: p.lookName?.trim() || p.name }, ...Object.fromEntries(p.looks.map((l) => [l.id, { name: l.name, rig: `looks/${l.id}/rig.json`, parts: `looks/${l.id}/parts/` }])) } } : {}),
    },
    outfits: { daily: 'preview.png', ...Object.fromEntries((p.looks ?? []).map((l) => [l.id, `looks/${l.id}/preview.png`])) },
    ...(p.touch ? { touch: p.touch } : {}),
    ...(p.voice ? { voicePack: 'voice/manifest.json' } : {}),
  };
}

/** a LobePet `character` voice pack manifest (format 1) for this character */
export function voiceManifest(p: CharacterPackInput): Record<string, unknown> | null {
  if (!p.voice) return null;
  return {
    format: 1,
    id: `${p.id}-voice`,
    name: `${p.name} 的语音`,
    character: p.id,
    ...(p.voice.engine ? { engine: p.voice.engine } : {}),
    ...(p.voice.voiceId ? { voiceId: p.voice.voiceId } : {}),
    ...(p.voice.credit ? { credit: p.voice.credit } : {}),
    lines: Object.fromEntries(p.voice.lines.map((l) => [l.text, l.file])),
  };
}

/** Builds the pack zip. Throws with every problem listed when the input would be rejected by LobePet. */
export function buildCharacterPack(p: CharacterPackInput): Uint8Array {
  const errs = validateCharacterPack(p);
  if (errs.length) throw new Error(`character pack invalid:\n- ${errs.join('\n- ')}`);
  const files: Record<string, Uint8Array> = {
    'pack.json': strToU8(JSON.stringify(packJson(p), null, 2)),
    'rig.json': strToU8(JSON.stringify(p.rig)),
    'preview.png': p.preview,
  };
  for (const [id, png] of Object.entries(p.partPngs)) files[`parts/${id}.png`] = png;
  for (const l of p.looks ?? []) {
    files[`looks/${l.id}/rig.json`] = strToU8(JSON.stringify(l.rig));
    files[`looks/${l.id}/preview.png`] = l.preview;
    for (const [id, png] of Object.entries(l.partPngs)) files[`looks/${l.id}/parts/${id}.png`] = png;
  }
  const vm = voiceManifest(p);
  if (vm) {
    files['voice/manifest.json'] = strToU8(JSON.stringify(vm, null, 2));
    for (const l of p.voice!.lines) files[`voice/${l.file}`] = l.bytes;
  }
  return zipSync(files, { level: 0 });
}

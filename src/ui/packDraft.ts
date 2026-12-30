import { useSyncExternalStore } from 'react';

import { TOUCH_TIERS, TOUCH_ZONE_IDS, buildCharacterPack, type CharacterPackInput, type PackTouch, type Rect, type TouchZoneId } from '../core/characterPack.ts';
import type { Controller } from '../core/controller.ts';
import { buildLinesPrompt, LINES_SCHEMA, parseGeneratedLines } from '../core/lineGen.ts';
import { VOICE_PRESETS, presetBase, type VoicePresetId } from '../core/voicePresets.ts';
import { PRESET_STREAK, PRESET_TOUCH, PRESET_VOICE_LINES } from '../core/presetLines.ts';
import { autoZones } from '../core/touchZones.ts';
import { askAssistant, synthesizeSpeech, type SpeechOptions } from '../platform/index.ts';
import { getLang } from './i18n.ts';
import { canvasToPngBytes } from './imageio.ts';
import type { Model } from './model.ts';
import { projectThumbnail } from './model.ts';

export interface VoiceLine { blob: Blob; ext: 'mp3' | 'ogg' | 'wav'; id: string; text: string }
export type Tier = (typeof TOUCH_TIERS)[number];
export type StreakKind = 'annoyed' | 'angry';

/** the voice and touch the character is given in Studio, until she is exported as a LobePet character pack */
export interface PackState {
  /** the TTS model and voice used to read lines, written to the pack so LobePet reads new lines in the same voice */
  speech: SpeechOptions;
  id: string;
  lines: VoiceLine[];
  /** lines per zone and tier, one per row */
  touchLines: Partial<Record<TouchZoneId, Partial<Record<Tier, string[]>>>>;
  streak: Record<StreakKind, string[]>;
  zones: Partial<Record<TouchZoneId, Rect[]>>;
  playing: string | null;
  /** who she is, in the user's words: the touch lines are written from it */
  persona: string;
  generating: boolean;
  /** who she is in the pack: shown in LobePet's list and written to pack.json */
  profile: Profile;
}

export interface Profile { author: string; description: string; framing: '' | 'full' | 'half'; gender: '' | 'female' | 'male'; name: string }

/** what is kept with a work so she comes back as she was left (the recordings are not: the work store holds pictures only) */
export interface CharacterConfig {
  id: string;
  persona: string;
  profile: Profile;
  speech: SpeechOptions;
  streak: Record<StreakKind, string[]>;
  touchLines: PackState['touchLines'];
  zones: PackState['zones'];
}

/** LobePet's own touch lines to start from: every zone and tier is filled, so nothing is missing and the user edits what she says */
const presetTouch = (): PackState['touchLines'] => Object.fromEntries(Object.entries(PRESET_TOUCH).map(([z, tiers]) => [z, { high: [...tiers.high], low: [...tiers.low], mid: [...tiers.mid] }]));
const emptyProfile = (): Profile => ({ author: '', description: '', framing: '', gender: '', name: '' });
const empty = (): PackState => ({ generating: false, id: '', lines: [], persona: '', playing: null, profile: emptyProfile(), speech: {}, streak: { angry: [...PRESET_STREAK.angry], annoyed: [...PRESET_STREAK.annoyed] }, touchLines: presetTouch(), zones: {} });

export const slugId = (name: string): string => {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return s.length >= 3 ? s : `${s ? `${s}-` : 'character-'}${Math.random().toString(36).slice(2, 6)}`.slice(0, 40);
};

/** Holds the character's voice lines and touch reactions, plays lines through the mouth, and builds the pack. */
export class PackDraft {
  private listeners = new Set<() => void>();
  private state: PackState = empty();
  private audio: HTMLAudioElement | null = null;
  private raf = 0;
  private seq = 0;

  /** called when something kept with the work was edited (not when she was opened), so the work can be autosaved */
  onEdit: (() => void) | null = null;
  private static readonly KEPT: (keyof PackState)[] = ['id', 'lines', 'persona', 'profile', 'speech', 'streak', 'touchLines', 'zones'];

  constructor(private controller: Controller) {}

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => this.listeners.delete(cb); };
  get = (): PackState => this.state;
  private set(patch: Partial<PackState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
    if (PackDraft.KEPT.some((k) => k in patch)) this.onEdit?.();
  }

  /** the part of her that is kept with the work */
  config = (): CharacterConfig => {
    const { id, persona, profile, speech, streak, touchLines, zones } = this.state;
    return { id, persona, profile, speech, streak, touchLines, zones };
  };

  /** puts back what `config` kept; anything missing or of the wrong shape stays at its preset */
  restore = (raw: unknown): void => {
    this.stop();
    const base = empty();
    const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<CharacterConfig>;
    const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
    const lines = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : null);
    const pr = (c.profile ?? {}) as Partial<Profile>;
    const touchLines = { ...base.touchLines };
    for (const z of TOUCH_ZONE_IDS) for (const tier of TOUCH_TIERS) {
      const l = lines((c.touchLines as Record<string, Record<string, unknown>> | undefined)?.[z]?.[tier]);
      if (l) touchLines[z] = { ...touchLines[z], [tier]: l };
    }
    const zones: PackState['zones'] = {};
    for (const z of TOUCH_ZONE_IDS) {
      const r = (c.zones as Record<string, unknown> | undefined)?.[z];
      if (Array.isArray(r)) zones[z] = r.filter((x): x is Rect => Array.isArray(x) && x.length === 4 && x.every((n) => typeof n === 'number'));
    }
    const sp = (c.speech ?? {}) as SpeechOptions;
    this.state = {
      ...base,
      id: str(c.id),
      persona: str(c.persona),
      profile: { author: str(pr.author), description: str(pr.description), framing: pr.framing === 'full' || pr.framing === 'half' ? pr.framing : '', gender: pr.gender === 'female' || pr.gender === 'male' ? pr.gender : '', name: str(pr.name) },
      speech: { ...(typeof sp.credit === 'string' ? { credit: sp.credit } : {}), ...(typeof sp.provider === 'string' ? { provider: sp.provider } : {}), ...(typeof sp.model === 'string' ? { model: sp.model } : {}), ...(typeof sp.voice === 'string' ? { voice: sp.voice } : {}) },
      streak: { angry: lines(c.streak?.angry) ?? base.streak.angry, annoyed: lines(c.streak?.annoyed) ?? base.streak.annoyed },
      touchLines,
      zones,
    };
    this.listeners.forEach((l) => l());
  };
  /** her recorded lines as files for the work store, and what the manifest says about them */
  voiceFiles = (): { files: { blob: Blob; name: string }[]; manifest: { file: string; text: string }[] } => {
    const files = this.state.lines.map((l, i) => ({ blob: l.blob, name: `line-${String(i + 1).padStart(3, '0')}.${l.ext}` }));
    return { files, manifest: this.state.lines.map((l, i) => ({ file: files[i].name, text: l.text })) };
  };
  /** puts back the recordings read from a saved work (not an edit: it is what was already saved) */
  restoreLines = (lines: { blob: Blob; ext: VoiceLine['ext']; text: string }[]): void => {
    this.state = { ...this.state, lines: lines.map((l) => ({ ...l, id: `v${++this.seq}` })) };
    this.listeners.forEach((l) => l());
  };
  setProfile = (patch: Partial<Profile>): void => this.set({ profile: { ...this.state.profile, ...patch } });

  /** a different character was opened: her voice and touch do not carry over */
  reset = (): void => { this.stop(); this.state = empty(); this.listeners.forEach((l) => l()); };

  setSpeech = (speech: SpeechOptions): void => this.set({ speech });
  setId = (id: string): void => this.set({ id });
  setPersona = (persona: string): void => this.set({ persona });

  /** Writes the touch lines from the persona with a LobeHub text model, replacing the lines now there (the user edits them after). */
  generateTouchLines = async (name: string): Promise<void> => {
    const persona = this.state.persona.trim();
    if (!persona) return;
    this.set({ generating: true });
    try {
      const data = await askAssistant([{ content: buildLinesPrompt(persona, name, getLang()), role: 'system' }, { content: persona, role: 'user' }], LINES_SCHEMA);
      const got = parseGeneratedLines(data);
      const touchLines = { ...this.state.touchLines };
      for (const [z, tiers] of Object.entries(got.touch)) touchLines[z as TouchZoneId] = { ...touchLines[z as TouchZoneId], ...tiers };
      this.set({ streak: { angry: got.streak.angry.length ? got.streak.angry : this.state.streak.angry, annoyed: got.streak.annoyed.length ? got.streak.annoyed : this.state.streak.annoyed }, touchLines });
    } finally {
      this.set({ generating: false });
    }
  };

  /** every line LobePet may say for her that has no recording yet: her touch lines first, then the preset everyday lines */
  missingLines = (): { preset: string[]; touch: string[] } => {
    const have = new Set(this.state.lines.map((l) => l.text));
    const touch = new Set<string>();
    for (const tiers of Object.values(this.state.touchLines)) for (const ls of Object.values(tiers ?? {})) for (const l of ls ?? []) if (l.trim()) touch.add(l.trim());
    for (const l of [...this.state.streak.annoyed, ...this.state.streak.angry]) if (l.trim()) touch.add(l.trim());
    const t = [...touch].filter((l) => !have.has(l));
    return { preset: PRESET_VOICE_LINES.filter((l) => !have.has(l) && !touch.has(l)), touch: t };
  };

  addLine = (text: string, blob: Blob, ext: VoiceLine['ext']): void => {
    const line: VoiceLine = { blob, ext, id: `v${++this.seq}`, text: text.trim() };
    // a line said again replaces the older recording
    this.set({ lines: [...this.state.lines.filter((l) => l.text !== line.text), line] });
  };
  removeLine = (id: string): void => { if (this.state.playing === id) this.stop(); this.set({ lines: this.state.lines.filter((l) => l.id !== id) }); };
  /** records new lines with a LobePet voice (online text-to-speech); null goes back to the default model */
  setVoicePreset = (id: VoicePresetId | null): void => {
    if (!id) return this.set({ speech: {} });
    const v = VOICE_PRESETS[id];
    this.set({ speech: { credit: v.credit, model: v.model, provider: v.provider, voice: v.voice } });
  };
  /** which voice preset the speech settings are, if any */
  presetOf = (): VoicePresetId | null => (Object.values(VOICE_PRESETS).find((v) => v.voice === this.state.speech.voice && v.provider === this.state.speech.provider)?.id ?? null);
  /** adds LobePet's bundled recordings of its everyday lines; lines she already has a recording for are kept; returns how many were added */
  applyGeneric = async (id: VoicePresetId, onProgress?: (done: number, total: number) => void, isCurrent = () => true): Promise<number> => {
    const base = presetBase(id);
    const manRes = await fetch(`${base}manifest.json`);
    if (!manRes.ok) throw new Error(`manifest.json: HTTP ${manRes.status}`);
    const man = (await manRes.json()) as { lines: Record<string, string> };
    const have = new Set(this.state.lines.map((l) => l.text));
    const todo = Object.entries(man.lines).filter(([text]) => !have.has(text.trim()));
    const pending: { blob: Blob; text: string }[] = [];
    let done = 0;
    if (todo.length > 0 && isCurrent()) onProgress?.(0, todo.length);
    for (let i = 0; i < todo.length; i += 8) {
      const got = await Promise.all(todo.slice(i, i + 8).map(async ([text, file]) => {
        const r = await fetch(`${base}${file}`);
        if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
        const blob = new Blob([await r.arrayBuffer()], { type: 'audio/ogg' });
        done += 1;
        if (isCurrent()) onProgress?.(done, todo.length);
        return { blob, text };
      }));
      if (!isCurrent()) throw new DOMException('Character changed', 'AbortError');
      pending.push(...got);
    }
    // Commit only after every download succeeds, preserving recordings added meanwhile.
    const existing = new Set(this.state.lines.map((line) => line.text.trim()));
    const added = pending.filter((g) => !existing.has(g.text.trim())).map((g) => ({
      blob: g.blob, ext: 'ogg' as const, id: `v${++this.seq}`, text: g.text.trim(),
    }));
    if (!isCurrent()) throw new DOMException('Character changed', 'AbortError');
    this.set({ lines: [...this.state.lines, ...added] });
    this.setVoicePreset(id);
    return added.length;
  };
  generateLine = async (text: string): Promise<void> => {
    const r = await synthesizeSpeech(text.trim(), this.state.speech);
    this.addLine(text, r.blob, r.ext);
  };

  /** plays one line; the mouth opens with the loudness */
  play = async (id: string): Promise<void> => {
    const line = this.state.lines.find((l) => l.id === id);
    if (!line) return;
    this.stop();
    const url = URL.createObjectURL(line.blob);
    const el = new Audio(url);
    this.audio = el;
    this.set({ playing: id });
    let analyser: AnalyserNode | null = null;
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioContext();
      const src = ctx.createMediaElementSource(el);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      analyser.connect(ctx.destination);
    } catch { analyser = null; }
    const buf = analyser ? new Uint8Array(analyser.fftSize) : null;
    const tick = () => {
      if (this.audio !== el) return;
      if (analyser && buf) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (const b of buf) sum += ((b - 128) / 128) ** 2;
        // root-mean-square loudness, stretched so normal speech opens the mouth well
        const target = Math.min(1, Math.sqrt(sum / buf.length) * 4);
        this.controller.speechLevel += (target - this.controller.speechLevel) * 0.5;
      }
      this.raf = requestAnimationFrame(tick);
    };
    const done = () => { if (this.audio === el) this.stop(); URL.revokeObjectURL(url); void ctx?.close(); };
    el.addEventListener('ended', done, { once: true });
    el.addEventListener('error', done, { once: true });
    try { await el.play(); tick(); } catch { done(); }
  };
  stop = (): void => {
    cancelAnimationFrame(this.raf);
    this.audio?.pause();
    this.audio = null;
    this.controller.speechLevel = 0;
    if (this.state.playing) this.set({ playing: null });
  };

  addZone = (zone: TouchZoneId, rect: Rect): void => this.set({ zones: { ...this.state.zones, [zone]: [...(this.state.zones[zone] ?? []), rect] } });
  clearZone = (zone: TouchZoneId): void => { const { [zone]: _, ...rest } = this.state.zones; this.set({ zones: rest }); };
  setTouchLines = (zone: TouchZoneId, tier: Tier, lines: string[]): void =>
    this.set({ touchLines: { ...this.state.touchLines, [zone]: { ...this.state.touchLines[zone], [tier]: lines } } });
  setStreak = (kind: StreakKind, lines: string[]): void => this.set({ streak: { ...this.state.streak, [kind]: lines } });

  /** the zones she drew (the parts she did not draw one for are recognised from her parts) */
  zones = (): PackState['zones'] => this.state.zones;
  /** a line she says when touched on `zone` (at the favour `tier`, or a streak line), picked at random; '' when none is written */
  touchLine = (zone: TouchZoneId, tier: Tier, streak: 'angry' | 'annoyed' | null, preferAudio = false): string => {
    const have = this.state.touchLines[zone] ?? {};
    const pool = streak ? this.state.streak[streak] : have[tier]?.length ? have[tier]! : have[TOUCH_TIERS.find((x) => have[x]?.length)!] ?? [];
    const ok = pool.map((l) => l.trim()).filter(Boolean);
    if (preferAudio) {
      const recorded = ok.filter((text) => this.state.lines.some((line) => line.text.trim() === text));
      if (recorded.length) return recorded[Math.floor(Math.random() * recorded.length)];
    }
    return ok.length ? ok[Math.floor(Math.random() * ok.length)] : '';
  };
  /** plays the recording of a line when there is one */
  playText = (text: string): void => {
    const l = this.state.lines.find((x) => x.text.trim() === text.trim());
    if (l) void this.play(l.id);
  };

  /** the touch part of the pack: zones with their lines (a missing tier borrows the nearest one that has lines), none when nothing was drawn */
  touch(m?: Model | null): PackTouch | undefined {
    const { touchLines, streak } = this.state;
    // parts the user drew a zone for keep theirs; every other part is recognised from the character's parts
    const zones = { ...(m ? autoZones(m.parts.map((p) => ({ h: p.image.height, id: p.id, w: p.image.width, x: p.x, y: p.y }))) : {}), ...this.state.zones };
    const outZones: PackTouch['zones'] = {};
    const outLines: NonNullable<PackTouch['lines']> = {};
    for (const z of TOUCH_ZONE_IDS) {
      if (zones[z]?.length) outZones[z] = zones[z];
      const have = touchLines[z] ?? {};
      const any = TOUCH_TIERS.find((tier) => have[tier]?.length);
      if (!any) continue;
      const pick = (tier: Tier) => have[tier]?.length ? have[tier]! : have[TOUCH_TIERS.find((x) => have[x]?.length)!]!;
      outLines[z] = { high: pick('high'), low: pick('low'), mid: pick('mid') };
    }
    if (streak.annoyed.length && streak.angry.length) outLines.streak = { angry: streak.angry, annoyed: streak.annoyed };
    const hasZones = Object.keys(outZones).length > 0;
    const hasLines = Object.keys(outLines).length > 0;
    if (!hasZones && !hasLines) return undefined;
    return { ...(hasZones ? { zones: outZones } : {}), ...(hasLines ? { lines: outLines } : {}) };
  }

  /** the pack input for this model (problems come out of `buildCharacterPack`) */
  async input(
    m: Model,
    meta: { author?: string; description?: string; id: string; license?: string; name: string; version?: string },
    more: { id: string; model: Model; name: string }[] = [],
    baseName = '',
  ): Promise<CharacterPackInput> {
    const partPngs: Record<string, Uint8Array> = {};
    for (const p of m.parts) partPngs[p.id] = await canvasToPngBytes(m.textures.get(p.id)!);
    const preview = new Uint8Array(await (await projectThumbnail(m, 512)).arrayBuffer());
    const looks = await Promise.all(more.map(async (l) => {
      const png: Record<string, Uint8Array> = {};
      for (const p of l.model.parts) png[p.id] = await canvasToPngBytes(l.model.textures.get(p.id)!);
      return { id: l.id, name: l.name, partPngs: png, preview: new Uint8Array(await (await projectThumbnail(l.model, 512)).arrayBuffer()), rig: l.model.rig };
    }));
    const lines = await Promise.all(this.state.lines.map(async (l, i) => ({ bytes: new Uint8Array(await l.blob.arrayBuffer()), file: `line-${String(i + 1).padStart(3, '0')}.${l.ext}`, text: l.text })));
    const { credit: presetCredit, model, voice } = this.state.speech;
    const desc = (meta.description ?? this.state.profile.description).trim().slice(0, 200);
    const persona = this.state.persona.trim().slice(0, 1000);
    return {
      ...(meta.author ? { author: meta.author } : {}),
      ...(meta.license?.trim() ? { license: meta.license.trim() } : {}),
      ...(meta.version?.trim() ? { version: meta.version.trim() } : {}),
      ...(desc ? { description: desc } : {}),
      ...(persona ? { persona } : {}),
      ...(this.state.profile.gender ? { gender: this.state.profile.gender } : {}),
      ...(this.state.profile.framing ? { framing: this.state.profile.framing } : {}),
      id: meta.id,
      ...(looks.length ? { lookName: baseName, looks } : {}),
      name: meta.name,
      partPngs,
      preview,
      rig: m.rig,
      touch: this.touch(m),
      // the engine names differ from LobeHub's models, so only a credit is written, not a LobePet voice id
      voice: lines.length ? { ...(presetCredit ? { credit: presetCredit } : model ? { credit: `${model}${voice ? ` · ${voice}` : ''}` } : {}), lines } : undefined,
    };
  }

  async build(
    m: Model,
    meta: { author?: string; description?: string; id: string; license?: string; name: string; version?: string },
    more: { id: string; model: Model; name: string }[] = [],
    baseName = '',
  ): Promise<Uint8Array> {
    return buildCharacterPack(await this.input(m, meta, more, baseName));
  }
}

export function hasTouchAudio(state: PackState): boolean {
  const recorded = new Set(state.lines.map((line) => line.text.trim()).filter(Boolean));
  const matches = (lines: string[]) => lines.some((text) => recorded.has(text.trim()));
  return Object.values(state.streak).some(matches) ||
    Object.values(state.touchLines).some((tiers) => Object.values(tiers).some(matches));
}

export const usePack = (pack: PackDraft): PackState => useSyncExternalStore(pack.subscribe, pack.get);

import { useSyncExternalStore } from 'react';

import { TOUCH_TIERS, TOUCH_ZONE_IDS, buildCharacterPack, type CharacterPackInput, type PackTouch, type Rect, type TouchZoneId } from '../core/characterPack.ts';
import type { Controller } from '../core/controller.ts';
import { buildLinesPrompt, LINES_SCHEMA, parseGeneratedLines } from '../core/lineGen.ts';
import { PRESET_STREAK, PRESET_TOUCH, PRESET_VOICE_LINES } from '../core/presetLines.ts';
import { autoZones } from '../core/touchZones.ts';
import { askAssistant, synthesizeSpeech, type SpeechOptions } from '../lib/lobehub.ts';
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
}

/** LobePet's own touch lines to start from: every zone and tier is filled, so nothing is missing and the user edits what she says */
const presetTouch = (): PackState['touchLines'] => Object.fromEntries(Object.entries(PRESET_TOUCH).map(([z, tiers]) => [z, { high: [...tiers.high], low: [...tiers.low], mid: [...tiers.mid] }]));
const empty = (): PackState => ({ generating: false, id: '', lines: [], persona: '', playing: null, speech: {}, streak: { angry: [...PRESET_STREAK.angry], annoyed: [...PRESET_STREAK.annoyed] }, touchLines: presetTouch(), zones: {} });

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

  constructor(private controller: Controller) {}

  subscribe = (cb: () => void): (() => void) => { this.listeners.add(cb); return () => this.listeners.delete(cb); };
  get = (): PackState => this.state;
  private set(patch: Partial<PackState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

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
  async input(m: Model, meta: { author?: string; id: string; name: string }): Promise<CharacterPackInput> {
    const partPngs: Record<string, Uint8Array> = {};
    for (const p of m.parts) partPngs[p.id] = await canvasToPngBytes(m.textures.get(p.id)!);
    const preview = new Uint8Array(await (await projectThumbnail(m, 512)).arrayBuffer());
    const lines = await Promise.all(this.state.lines.map(async (l, i) => ({ bytes: new Uint8Array(await l.blob.arrayBuffer()), file: `line-${String(i + 1).padStart(3, '0')}.${l.ext}`, text: l.text })));
    const { model, voice } = this.state.speech;
    return {
      ...(meta.author ? { author: meta.author } : {}),
      id: meta.id,
      name: meta.name,
      partPngs,
      preview,
      rig: m.rig,
      touch: this.touch(m),
      // the engine names differ from LobeHub's models, so only a credit is written, not a LobePet voice id
      voice: lines.length ? { ...(model ? { credit: `${model}${voice ? ` · ${voice}` : ''}` } : {}), lines } : undefined,
    };
  }

  async build(m: Model, meta: { author?: string; id: string; name: string }): Promise<Uint8Array> {
    return buildCharacterPack(await this.input(m, meta));
  }
}

export const usePack = (pack: PackDraft): PackState => useSyncExternalStore(pack.subscribe, pack.get);

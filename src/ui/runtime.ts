import { type Framing, framedView } from '../core/framing.ts';
import { STREAK_MS, hitZone, reactionFor } from '../core/touchReact.ts';
import { autoZones } from '../core/touchZones.ts';
import { Controller, type ExpressionId, type MotionId } from '../core/controller.ts';
import { PhysicsSimulator } from '../core/physics.ts';
import { detectLayout } from '../core/segmentation.ts';
import { pruneClip, removeKey, sampleClip, setKey, trackKey, type Clip } from '../core/clip.ts';
import { generateSkeleton, bindAll } from '../core/autoRig.ts';
import { applySkeleton, boneEnds, boneTail, paintWeights, poseKey, type BrushMode, type Skeleton } from '../core/skeleton.ts';
import type { Bone, Layout, RawImage } from '../core/types.ts';
import type { PartManifest } from '../core/zip.ts';
import { GLRenderer } from '../render/gl.ts';
import { Renderer } from '../render/renderer.ts';
import type { MeshRenderer, View } from '../render/types.ts';
import { getLang, initLang, setLang, t, type Lang } from './i18n.ts';
import { readThemeMode, rememberThemeMode, resolveTheme, type Theme, type ThemeMode } from './themeMode.ts';
import { blobToRaw, downloadBytes } from './imageio.ts';
import { canvasToPngBytes } from './imageio.ts';
import { deleteDraft, deleteProject, fetchProjectFile, getDraft, listDrafts, listProjects, getProject, newProjectId, saveDraft, saveProject, type SplitMeta } from '../lib/projects.ts';
import { fetchSamples, layoutHintOf, readSampleSplit, type SplitLayoutHint } from '../lib/samples.ts';
import { PackDraft, type Tier } from './packDraft.ts';
import { withSkeleton, makeModel, exportPartsZip, projectManifest, projectThumbnail, exportRigJson, importLayered, layeredModel, loadLayeredFromUrl, rebuildFromLayout, splitLocal, type Model } from './model.ts';

export type { Theme } from './themeMode.ts';
export type StageBg = 'grid' | 'alpha' | 'green' | 'dark';
export const STAGE_BGS: StageBg[] = ['grid', 'alpha', 'green', 'dark'];

/** everything the React tree needs to re-render on; replaced (never mutated) so useSyncExternalStore sees a change */
export type BoneTool = 'create' | 'off' | 'rotate' | 'select' | 'translate' | 'weights';

export interface Snapshot {
  lang: Lang;
  theme: Theme;
  /** the choice behind `theme`: a fixed one, or following the system */
  themeMode: ThemeMode;
  model: Model | null;
  /** bumps when the model's layers change (re-draw thumbnails) */
  modelId: number;
  toggles: Controller['toggles'];
  mesh: boolean;
  /** 取景 of the stage: 全身 or 半身 (head to waist), as LobePet frames her */
  framing: Framing;
  /** 试触摸: a click on her is a touch (her reaction and line), not just a hop */
  touch: boolean;
  /** a touch also plays the recording of the line she says; off until the user turns it on */
  touchVoice: boolean;
  /** which favour tier the touch lines are tried at */
  touchTier: Tier;
  /** what she just said to a touch */
  bubble: { key: number; text: string } | null;
  /** the stage background: grid lines on the theme colour, a transparency checkerboard, a green screen, or plain dark */
  stageBg: StageBg;
  expression: ExpressionId;
  playing: MotionId[];
  fps: number;
  triangles: number;
  loading: boolean;
  message: { text: string; id: number } | null;
  inspector: boolean;
  /** the loaded model has changes that were never saved or exported */
  unsaved: boolean;
  /** the saved project this model is (set after saving or opening one), so saving again replaces it */
  /** counts the models opened from outside a split (a project, a draft, a sample, a file): what the split pane shows is then out of date */
  loadRev: number;
  projectId: string | null;
  projectName: string;
  /** the id the model's autosaved draft is stored under (the project id once it is saved), and when it was last stored */
  draftId: string | null;
  draftAt: number | null;
  /** a save is running (`done / total` pictures stored) */
  saving: { done: number; total: number } | null;
  /** bumps whenever the saved list changes, so lists reload */
  projectsRev: number;
  /** a load is waiting for the user to decide what happens to the unsaved model */
  confirmLoad: boolean;
  /** layer view state */
  hidden: ReadonlySet<string>;
  opacity: ReadonlyMap<string, number>;
  solo: string | null;
  rev: number;
  /** the looks of the character when she has more than the one she is made of, and the one on the stage */
  looks: { id: string; name: string }[];
  lookId: string;
  /** the skeleton editor: which tool the stage pointer has (off = the usual touch / pan), the bones of the look on stage, the selected one */
  boneTool: BoneTool;
  /** Setup edits the bones and weights; Animate only poses them */
  boneMode: 'animate' | 'setup';
  brush: { mode: BrushMode; radius: number; strength: number };
  hiddenBones: string[];
  /** the animations of the bones, the one being edited, where its playhead is, and whether it plays */
  clips: Clip[];
  clipId: string | null;
  clipTime: number;
  clipPlaying: boolean;
  autoKey: boolean;
  bones: Bone[];
  boneId: string | null;
}


/** The studio: controller + physics + renderer + model + render loop. No React in here. */
export class Studio {
  readonly controller = new Controller();
  /** the voice lines and touch reactions of the character on the stage, exported with her as a LobePet character pack */
  readonly pack = new PackDraft(this.controller);
  /** what is kept with the work for her voice and touch (the manifest's `character`) */
  private characterOf = (): { character: unknown } => ({ character: this.pack.config() });
  /** the character kept with the work being opened, put back once the model is in place */
  private pendingCharacter: unknown;
  private pendingVoice: Promise<{ blob: Blob; ext: 'mp3' | 'ogg' | 'wav'; text: string }[]> = Promise.resolve([]);
  /** reads the recorded lines a saved work holds (an unreadable one is left out: the work still opens) */
  private readVoice(id: string, manifest: unknown, version: number | undefined, draft: boolean): Promise<{ blob: Blob; ext: 'mp3' | 'ogg' | 'wav'; text: string }[]> {
    const list = (manifest as { voice?: { file: string; text: string }[] }).voice;
    if (!Array.isArray(list)) return Promise.resolve([]);
    return Promise.all(list.map(async (l) => {
      try {
        const ext = l.file.split('.').pop() as 'mp3' | 'ogg' | 'wav';
        return { blob: await fetchProjectFile(id, l.file, version, draft), ext, text: l.text };
      } catch { return null; }
    })).then((r) => r.filter((x): x is NonNullable<typeof x> => !!x));
  }
  private physics = new PhysicsSimulator();
  private renderer: MeshRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private view: View = { scale: 1, tx: 0, ty: 0 };
  private hidden = new Set<string>();
  private opacity = new Map<string, number>();
  private solo: string | null = null;
  private listeners = new Set<() => void>();
  private valueListeners = new Set<() => void>();
  private raf = 0;
  private snap: Snapshot;
  private msgId = 0;
  private modelId = 0;
  private frames = 0;
  private fpsAt = 0;
  private tick = 0;
  private disposed = false;

  constructor() {
    initLang();
    // an edit of her settings is a change of the work: it is autosaved like a change of the pictures
    this.pack.onEdit = () => {
      if (!this.snap.model) return;
      this.set({ unsaved: true });
      this.scheduleDraft();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && this.draftTimer) void this.flushDraft(); });
    const mode = readThemeMode();
    this.snap = {
      lang: getLang(), theme: resolveTheme(mode), themeMode: mode, model: null, modelId: 0, toggles: { ...this.controller.toggles }, mesh: false, framing: 'full', touch: true, touchVoice: false, touchTier: 'mid', bubble: null, stageBg: 'grid',
      expression: 'normal', playing: [], fps: 0, triangles: 0, loading: false, message: null, inspector: false, unsaved: false, loadRev: 0, projectId: null, projectName: '', draftId: null, draftAt: null, saving: null, projectsRev: 0, confirmLoad: false,
      hidden: this.hidden, opacity: this.opacity, solo: null, rev: 0, looks: [], lookId: 'main', boneTool: 'off', boneMode: 'setup', brush: { mode: 'add', radius: 60, strength: 0.35 }, hiddenBones: [], clips: [], clipId: null, clipTime: 0, clipPlaying: false, autoKey: true, bones: [], boneId: null,
    };
  }

  // ---- store -------------------------------------------------------------------------
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getSnapshot = (): Snapshot => this.snap;
  /** continuously changing parameter values (sliders), ticked a few times a second */
  subscribeValues = (cb: () => void): (() => void) => {
    this.valueListeners.add(cb);
    return () => this.valueListeners.delete(cb);
  };

  private set(patch: Partial<Snapshot>): void {
    this.snap = { ...this.snap, ...patch, rev: this.snap.rev + 1 };
    for (const l of this.listeners) l();
  }

  say(text: string): void {
    this.set({ message: { text, id: ++this.msgId } });
  }

  // ---- canvas / loop -----------------------------------------------------------------
  attach(canvas: HTMLCanvasElement): () => void {
    this.canvas = canvas;
    try {
      if (new URLSearchParams(location.search).get('renderer') === '2d') throw new Error('forced 2d');
      this.renderer = new GLRenderer(canvas);
    } catch {
      this.renderer = new Renderer(canvas);
    }
    const onResize = () => {
      this.resize();
      if (this.snap.model) this.fitView();
    };
    window.addEventListener('resize', onResize);
    let last = performance.now();
    this.fpsAt = last;
    const loop = (now: number) => {
      if (this.disposed) return;
      const dt = (now - last) / 1000;
      last = now;
      this.resize();
      this.stepClip(dt);
      const v = this.controller.update(dt);
      const m = this.snap.model;
      if (m && this.renderer) {
        const ph = this.physics.step(dt, m.rig.physics, v, this.controller.toggles.physics, this.controller.settings);
        this.renderer.render(v, ph, { view: this.view, mesh: this.snap.mesh, hidden: this.hidden, opacity: this.opacity, solo: this.solo });
      } else if (this.renderer && this.blank) {
        // the work on the stage was deleted: one empty frame wipes the last picture
        this.blank = false;
        this.renderer.render(v, {}, { view: this.view, mesh: false, hidden: this.hidden, opacity: this.opacity, solo: null });
      }
      this.frames++;
      if (now - this.fpsAt >= 500) {
        this.set({ fps: Math.round((this.frames * 1000) / (now - this.fpsAt)), triangles: this.renderer?.triangleCount ?? 0 });
        this.frames = 0;
        this.fpsAt = now;
      }
      if (++this.tick % 3 === 0) {
        for (const l of this.valueListeners) l();
        const act = this.controller.activeMotions();
        const cur = this.snap.playing;
        if (act.length !== cur.length || act.some((a, i) => a !== cur[i])) this.set({ playing: act });
      }
      this.drawBones();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    const self = this;
    (window as unknown as Record<string, unknown>).__live2d = {
      controller: self.controller,
      studio: self,
      get model() { return self.snap.model; },
      get values() { return self.controller.values; },
      get fps() { return self.snap.fps; },
    };
    return () => {
      this.disposed = true;
      cancelAnimationFrame(this.raf);
      window.removeEventListener('resize', onResize);
    };
  }

  private resize(): void {
    const c = this.canvas;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
  }

  fitView = (): void => {
    if (this.canvas && this.renderer) this.view = framedView(this.snap.model?.rig ?? null, this.canvas.clientWidth, this.canvas.clientHeight, this.snap.framing);
  };

  /** Saves what the stage shows right now (the current pose, transparent background) as a PNG. */
  takeSnapshot = async (): Promise<void> => {
    const c = this.canvas;
    const m = this.snap.model;
    if (!c || !m) return;
    try {
      const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      downloadBytes(await canvasToPngBytes(c), `${m.name}-${stamp}.png`, 'image/png');
      this.say(t('snapshotDone'));
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  // pointer / wheel handlers for the stage
  private panning = false;
  private last = { x: 0, y: 0 };
  private downAt = { x: 0, y: 0 };
  // touch: one finger taps (jump); two fingers pinch to zoom and drag to pan
  private touches = new Map<number, { x: number; y: number }>();
  private gesture = false;
  private pinch(): { cx: number; cy: number; d: number } {
    const [a, b] = [...this.touches.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
  onPointerMove = (e: PointerEvent): void => {
    const c = this.canvas!;
    const r = c.getBoundingClientRect();
    if (this.boneDrag) { this.boneMove(e); return; }
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      const before = this.touches.size >= 2 ? this.pinch() : null;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (before) {
        const now = this.pinch();
        const ns = Math.max(0.15, Math.min(6, this.view.scale * (now.d / before.d)));
        const f = ns / this.view.scale;
        const mx = before.cx - r.left;
        const my = before.cy - r.top;
        this.view.tx = mx - (mx - this.view.tx) * f + (now.cx - before.cx);
        this.view.ty = my - (my - this.view.ty) * f + (now.cy - before.cy);
        this.view.scale = ns;
        return;
      }
    }
    if (this.panning) {
      this.view.tx += e.clientX - this.last.x;
      this.view.ty += e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      return;
    }
    this.controller.pointer = {
      x: Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2)),
      y: Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2)),
    };
  };
  onPointerLeave = (): void => {
    if (!this.panning) this.controller.pointer = null;
  };
  onPointerDown = (e: PointerEvent): void => {
    this.canvas!.setPointerCapture(e.pointerId);
    this.downAt = { x: e.clientX, y: e.clientY };
    if (e.button === 0 && e.pointerType !== 'touch' && this.snap.boneTool !== 'off' && this.snap.model) { this.boneDown(e); return; }
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size >= 2) this.gesture = true;
    }
    if (e.button === 2) {
      this.panning = true;
      this.last = { x: e.clientX, y: e.clientY };
    }
  };
  onPointerUp = (e: PointerEvent): void => {
    this.panning = false;
    if (this.boneDrag) { this.boneUp(); return; }
    if (e.button === 0 && this.snap.boneTool !== 'off') return;
    const wasGesture = this.gesture;
    if (this.touches.delete(e.pointerId) && this.touches.size === 0) this.gesture = false;
    if (e.button === 0 && !wasGesture && Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) < 4 && !this.touchAt(e.clientX, e.clientY)) this.controller.triggerMotion('jump');
  };
  onWheel = (e: WheelEvent): void => {
    const r = this.canvas!.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const ns = Math.max(0.15, Math.min(6, this.view.scale * Math.exp(-e.deltaY * 0.0015)));
    const f = ns / this.view.scale;
    this.view.tx = mx - (mx - this.view.tx) * f;
    this.view.ty = my - (my - this.view.ty) * f;
    this.view.scale = ns;
  };

  // ---- skeleton ---------------------------------------------------------------------------
  private boneDrag: { mode: 'create' | 'rotate' | 'translate' | 'paint'; id: string; from?: [number, number]; at?: [number, number] } | null = null;
  private overlay: HTMLCanvasElement | null = null;
  attachOverlay(c: HTMLCanvasElement | null): void {
    this.overlay = c;
  }
  private world(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas!.getBoundingClientRect();
    return [(e.clientX - r.left - this.view.tx) / this.view.scale, (e.clientY - r.top - this.view.ty) / this.view.scale];
  }
  private skeleton(): Skeleton | null {
    const m = this.snap.model;
    if (!m) return null;
    return (m.skeleton ??= { bones: [], skins: {} });
  }
  /** a change of the bones (or of how the parts follow them): put on the rig, shown, and kept as an edit of the work */
  private bonesChanged(): void {
    const m = this.snap.model;
    const sk = m?.skeleton;
    if (!m || !sk) return;
    applySkeleton(m.rig, sk);
    this.set({ bones: sk.bones.slice(), clips: sk.clips ?? [], unsaved: true });
    this.scheduleDraft();
  }
  setBoneTool = (tool: BoneTool): void => {
    this.boneDrag = null;
    if (this.snap.boneTool !== tool) this.set({ boneTool: tool });
  };
  setBoneMode = (mode: 'animate' | 'setup'): void => {
    if (mode === 'animate' && (this.snap.boneTool === 'create' || this.snap.boneTool === 'weights')) this.setBoneTool('rotate');
    this.set({ boneMode: mode });
  };
  setBrush = (p: Partial<Snapshot['brush']>): void => this.set({ brush: { ...this.snap.brush, ...p } });
  selectBone = (id: string | null): void => {
    if (this.snap.boneId !== id) this.set({ boneId: id });
  };
  toggleBoneHidden = (id: string): void => {
    const h = this.snap.hiddenBones;
    this.set({ hiddenBones: h.includes(id) ? h.filter((x) => x !== id) : [...h, id] });
  };
  /** moves a bone under another one (or to the top); the bones stay where they are on the stage */
  reparentBone = (id: string, parent: string | null): void => {
    const sk = this.snap.model?.skeleton;
    if (!sk || id === parent) return;
    // a bone cannot go under its own descendant
    for (let p = parent; p; p = sk.bones.find((x) => x.id === p)?.parent ?? null) if (p === id) return;
    const b = sk.bones.find((x) => x.id === id);
    if (!b || b.parent === parent) return;
    sk.bones = sk.bones.map((x) => (x.id === id ? { ...x, parent } : x));
    this.bonesChanged();
  };
  private pickBone(p: [number, number], tailOnly = false): Bone | null {
    const sk = this.snap.model?.skeleton;
    if (!sk) return null;
    const ends = boneEnds(sk.bones, this.controller.values);
    const near = 22 / this.view.scale;
    let best: Bone | null = null;
    let bd = Infinity;
    for (const b of sk.bones) {
      if (this.snap.hiddenBones.includes(b.id)) continue;
      const e = ends.get(b.id);
      if (!e) continue;
      let d = Math.hypot(p[0] - e.tail[0], p[1] - e.tail[1]);
      if (!tailOnly) {
        const [hx, hy] = e.head;
        const dx = e.tail[0] - hx;
        const dy = e.tail[1] - hy;
        const l2 = dx * dx + dy * dy || 1;
        const k = Math.max(0, Math.min(1, ((p[0] - hx) * dx + (p[1] - hy) * dy) / l2));
        d = Math.min(d, Math.hypot(p[0] - (hx + dx * k), p[1] - (hy + dy * k)));
      }
      if (d < near && d < bd) { best = b; bd = d; }
    }
    return best;
  }
  private boneDown(e: PointerEvent): void {
    const sk = this.skeleton()!;
    const p = this.world(e);
    const tool = this.snap.boneTool;
    if (tool === 'create') {
      // a new bone grows from the tip of the bone it is dropped near (or from the point itself)
      const parent = this.pickBone(p, true) ?? null;
      const from = parent ? boneTail(parent) : p;
      const id = `b${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
      sk.bones = [...sk.bones, { id, name: `${t('bones.bone')} ${sk.bones.length + 1}`, parent: parent?.id ?? null, x: from[0], y: from[1], angle: 0, length: 0 }];
      this.boneDrag = { mode: 'create', id };
      this.set({ bones: sk.bones.slice(), boneId: id });
      return;
    }
    if (tool === 'weights') {
      const id = this.snap.boneId;
      if (!id) { this.say(t('bones.pickFirst')); return; }
      this.boneDrag = { mode: 'paint', id };
      this.paintAt(p);
      return;
    }
    const hit = this.pickBone(p);
    this.selectBone(hit?.id ?? null);
    if (!hit || tool === 'select') return;
    this.boneDrag = { mode: tool === 'translate' ? 'translate' : 'rotate', id: hit.id, from: p, at: p };
  }
  private paintAt(p: [number, number]): void {
    const m = this.snap.model;
    const sk = m?.skeleton;
    const id = this.snap.boneId;
    if (!m || !sk || !id) return;
    const { mode, radius, strength } = this.snap.brush;
    let any = false;
    for (const part of m.rig.parts) {
      const r = paintWeights(part.mesh.vertices, sk.skins[part.id], id, p[0], p[1], radius / this.view.scale, strength, mode);
      if (r.touched) { sk.skins[part.id] = r.skin; any = true; }
    }
    if (any) this.bonesChanged();
  }
  private boneMove(e: PointerEvent): void {
    const sk = this.snap.model?.skeleton;
    const drag = this.boneDrag;
    if (!sk || !drag) return;
    const p = this.world(e);
    if (drag.mode === 'paint') { this.paintAt(p); return; }
    const b = sk.bones.find((x) => x.id === drag.id);
    if (!b) return;
    const setup = this.snap.boneMode === 'setup';
    if (drag.mode === 'create') {
      b.angle = (Math.atan2(p[1] - b.y, p[0] - b.x) * 180) / Math.PI;
      b.length = Math.hypot(p[0] - b.x, p[1] - b.y);
      this.set({ bones: sk.bones.slice() });
      return;
    }
    if (drag.mode === 'translate') {
      const dx = p[0] - drag.at![0];
      const dy = p[1] - drag.at![1];
      drag.at = p;
      if (setup) {
        // Setup: the joint moves (and the bones below it follow, as in Spine)
        const move = new Set<string>([b.id]);
        for (let grew = true; grew; ) { grew = false; for (const x of sk.bones) if (x.parent && move.has(x.parent) && !move.has(x.id)) { move.add(x.id); grew = true; } }
        sk.bones = sk.bones.map((x) => (move.has(x.id) ? { ...x, x: x.x + dx, y: x.y + dy } : x));
        this.set({ bones: sk.bones.slice(), unsaved: true });
      } else {
        const k = (a: 'x' | 'y') => poseKey(b.id, a);
        this.controller.setBase(k('x'), (this.controller.base[k('x')] ?? 0) + dx);
        this.controller.setBase(k('y'), (this.controller.base[k('y')] ?? 0) + dy);
        this.set({});
        this.autoKeyBone(b.id);
      }
      return;
    }
    // rotate: turn the bone to point at the pointer
    if (setup) {
      b.angle = (Math.atan2(p[1] - b.y, p[0] - b.x) * 180) / Math.PI;
      this.set({ bones: sk.bones.slice(), unsaved: true });
      return;
    }
    const cur = boneEnds(sk.bones, this.controller.values).get(b.id);
    if (!cur) return;
    const now = Math.atan2(cur.tail[1] - cur.head[1], cur.tail[0] - cur.head[0]);
    const want = Math.atan2(p[1] - cur.head[1], p[0] - cur.head[0]);
    let d = ((want - now) * 180) / Math.PI;
    d = ((((d + 180) % 360) + 360) % 360) - 180;
    this.setBoneRot(b.id, (this.controller.base[poseKey(b.id, 'rot')] ?? 0) + d);
  }
  private boneUp(): void {
    const drag = this.boneDrag;
    this.boneDrag = null;
    const sk = this.snap.model?.skeleton;
    if (!drag || !sk) return;
    if (drag.mode === 'paint') return;
    if (drag.mode !== 'create') {
      if (this.snap.boneMode === 'setup') this.bonesChanged();
      return;
    }
    const b = sk.bones.find((x) => x.id === drag.id);
    if (!b) return;
    if (b.length < 6) {
      sk.bones = sk.bones.filter((x) => x.id !== b.id);
      this.set({ bones: sk.bones.slice(), boneId: b.parent });
      return;
    }
    this.bonesChanged();
  }
  setBoneRot = (id: string, deg: number): void => {
    const v = Math.max(-180, Math.min(180, deg));
    this.controller.setBase(poseKey(id, 'rot'), Math.round(v * 10) / 10);
    this.set({});
    this.autoKeyBone(id);
  };
  // ---- animation clips --------------------------------------------------------------------
  private clip(): Clip | null {
    return this.snap.model?.skeleton?.clips?.find((c) => c.id === this.snap.clipId) ?? null;
  }
  private updateClip(fn: (c: Clip) => Clip): void {
    const sk = this.snap.model?.skeleton;
    const cur = this.clip();
    if (!sk || !cur) return;
    sk.clips = (sk.clips ?? []).map((c) => (c.id === cur.id ? fn(c) : c));
    this.bonesChanged();
  }
  /** puts the clip's value at time t on the pose */
  private applyClip(t: number): void {
    const c = this.clip();
    if (!c) return;
    for (const [k, v] of Object.entries(sampleClip(c, t))) {
      const i = k.lastIndexOf('.');
      this.controller.setBase(poseKey(k.slice(0, i), k.slice(i + 1) as 'rot' | 'x' | 'y'), v);
    }
  }
  private stepClip(dt: number): void {
    const c = this.clip();
    if (!c || !this.snap.clipPlaying) return;
    let t = this.snap.clipTime + Math.min(dt, 0.1);
    let playing = true;
    if (t >= c.duration) {
      if (c.loop) t %= c.duration; else { t = c.duration; playing = false; }
    }
    this.applyClip(t);
    this.clipSince = ++this.clipSince % 2;
    if (this.clipSince === 0 || !playing) this.set({ clipTime: t, clipPlaying: playing });
    else this.snap = { ...this.snap, clipTime: t };
  }
  private clipSince = 0;
  addClip = (name?: string): void => {
    const sk = this.skeleton();
    if (!sk) return;
    const id = `c${Date.now().toString(36)}`;
    sk.clips = [...(sk.clips ?? []), { id, name: name ?? `${t('bones.clip')} ${(sk.clips?.length ?? 0) + 1}`, duration: 2, loop: true, tracks: {} }];
    this.set({ clipId: id, clipTime: 0, clipPlaying: false });
    this.bonesChanged();
  };
  removeClip = (id: string): void => {
    const sk = this.snap.model?.skeleton;
    if (!sk) return;
    sk.clips = (sk.clips ?? []).filter((c) => c.id !== id);
    this.set({ clipId: this.snap.clipId === id ? sk.clips[0]?.id ?? null : this.snap.clipId, clipPlaying: false });
    this.bonesChanged();
  };
  selectClip = (id: string | null): void => this.set({ clipId: id, clipTime: 0, clipPlaying: false });
  setClipTime = (t: number): void => {
    const c = this.clip();
    if (!c) return;
    const v = Math.max(0, Math.min(c.duration, t));
    this.set({ clipTime: v, clipPlaying: false });
    this.applyClip(v);
  };
  playClip = (on: boolean): void => {
    const c = this.clip();
    if (!c) return;
    this.set({ clipPlaying: on, clipTime: on && this.snap.clipTime >= c.duration ? 0 : this.snap.clipTime });
  };
  setClipProps = (p: Partial<Pick<Clip, 'duration' | 'loop' | 'name'>>): void => {
    this.updateClip((c) => ({ ...c, ...p, duration: Math.max(0.2, Math.min(60, p.duration ?? c.duration)) }));
  };
  setAutoKey = (on: boolean): void => this.set({ autoKey: on });
  /** keys the selected bone's pose at the playhead */
  keyBone = (id?: string): void => {
    const bid = id ?? this.snap.boneId;
    const c = this.clip();
    if (!bid || !c) return;
    const t = this.snap.clipTime;
    const val = (ch: 'rot' | 'x' | 'y') => this.controller.base[poseKey(bid, ch)] ?? 0;
    this.updateClip((cur) => {
      let n = setKey(cur, trackKey(bid, 'rot'), t, val('rot'));
      for (const ch of ['x', 'y'] as const) if (val(ch) !== 0 || n.tracks[trackKey(bid, ch)]) n = setKey(n, trackKey(bid, ch), t, val(ch));
      return n;
    });
  };
  private autoKeyBone(id: string): void {
    if (this.snap.autoKey && this.snap.boneMode === 'animate' && this.clip()) this.keyBone(id);
  }
  unkeyBone = (id: string, t: number): void => {
    this.updateClip((c) => (['rot', 'x', 'y'] as const).reduce((n, ch) => removeKey(n, trackKey(id, ch), t), c));
  };
  /** Setup: the angle a bone rests at (degrees) */
  setBoneAngle = (id: string, deg: number): void => {
    const b = this.snap.model?.skeleton?.bones.find((x) => x.id === id);
    if (!b) return;
    b.angle = Math.max(-180, Math.min(180, deg));
    this.bonesChanged();
  };
  resetPose = (): void => {
    for (const b of this.snap.bones) for (const k of ['rot', 'x', 'y'] as const) this.controller.setBase(poseKey(b.id, k), 0);
    this.set({});
  };
  renameBone = (id: string, name: string): void => {
    const b = this.snap.model?.skeleton?.bones.find((x) => x.id === id);
    if (!b || !name.trim()) return;
    b.name = name.trim();
    this.bonesChanged();
  };
  removeBone = (id: string): void => {
    const sk = this.snap.model?.skeleton;
    const b = sk?.bones.find((x) => x.id === id);
    if (!sk || !b) return;
    sk.bones = sk.bones.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent: b.parent } : x));
    this.controller.setBase(poseKey(id, 'rot'), 0);
    this.set({ boneId: this.snap.boneId === id ? null : this.snap.boneId });
    for (const [pid, skin] of Object.entries(sk.skins)) {
      const col = skin.bones.indexOf(id);
      if (col < 0) continue;
      const m = skin.bones.length;
      const bones = skin.bones.filter((x) => x !== id);
      const weights: number[] = [];
      for (let i = 0; i * m < skin.weights.length; i++) for (let j = 0; j < m; j++) if (j !== col) weights.push(skin.weights[i * m + j]);
      if (bones.length) sk.skins[pid] = { bones, weights }; else delete sk.skins[pid];
    }
    if (sk.clips) { const ids = new Set(sk.bones.map((x) => x.id)); sk.clips = sk.clips.map((c) => pruneClip(c, ids)); }
    this.bonesChanged();
  };
  /** lays out a humanoid skeleton from where the parts are and binds every part to it */
  generateBones = (): void => {
    const m = this.snap.model;
    if (!m) return;
    const sk = generateSkeleton(m.rig);
    if (!sk) { this.say(t('bones.genFail')); return; }
    bindAll(m.rig, sk);
    m.skeleton = sk;
    this.resetPose();
    this.bonesChanged();
    this.set({ boneId: null });
    this.say(t('bones.generated').replace('{n}', String(sk.bones.length)));
  };
  /** weights from the distance to the bones, for every part */
  autoBind = (): void => {
    const m = this.snap.model;
    const sk = m?.skeleton;
    if (!m || !sk?.bones.length) return;
    bindAll(m.rig, sk);
    this.bonesChanged();
    this.say(t('bones.bound').replace('{n}', String(Object.keys(sk.skins).length)));
  };
  /** the bones on the overlay: posed, the selected one marked */
  private drawBones(): void {
    const o = this.overlay;
    const c = this.canvas;
    if (!o || !c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (o.width !== w || o.height !== h) { o.width = w; o.height = h; }
    const g = o.getContext('2d');
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, o.width, o.height);
    const bones = this.snap.model?.skeleton?.bones;
    if (this.snap.boneTool === 'off' || !bones?.length) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const ends = boneEnds(bones, this.controller.values);
    const sx = (x: number) => x * this.view.scale + this.view.tx;
    const sy = (y: number) => y * this.view.scale + this.view.ty;
    if (this.snap.boneTool === 'weights' && this.snap.boneId) {
      // weight of the selected bone on every vertex: blue none, red all
      const m = this.snap.model!;
      for (const part of m.rig.parts) {
        const sk = part.skin;
        const col = sk ? sk.bones.indexOf(this.snap.boneId) : -1;
        const vs = part.mesh.vertices;
        for (let i = 0; i * 2 < vs.length; i++) {
          const w = col >= 0 ? sk!.weights[i * sk!.bones.length + col] : 0;
          g.fillStyle = `hsla(${240 - 240 * w}, 90%, 50%, ${0.25 + 0.5 * w})`;
          g.fillRect(sx(vs[i * 2]) - 1.5, sy(vs[i * 2 + 1]) - 1.5, 3, 3);
        }
      }
    }
    for (const b of bones) {
      if (this.snap.hiddenBones.includes(b.id)) continue;
      const e = ends.get(b.id);
      if (!e) continue;
      const sel = b.id === this.snap.boneId;
      const [hx, hy, tx, ty] = [sx(e.head[0]), sy(e.head[1]), sx(e.tail[0]), sy(e.tail[1])];
      const len = Math.hypot(tx - hx, ty - hy);
      const nx = len ? (-(ty - hy) / len) * Math.min(7, len * 0.18) : 0;
      const ny = len ? ((tx - hx) / len) * Math.min(7, len * 0.18) : 0;
      const mx = hx + (tx - hx) * 0.2;
      const my = hy + (ty - hy) * 0.2;
      g.beginPath();
      g.moveTo(hx, hy); g.lineTo(mx + nx, my + ny); g.lineTo(tx, ty); g.lineTo(mx - nx, my - ny); g.closePath();
      g.fillStyle = sel ? 'rgba(255,180,40,0.75)' : 'rgba(60,140,255,0.6)';
      g.fill();
      g.lineWidth = 1.5;
      g.strokeStyle = sel ? '#ff9a00' : '#1d5fd1';
      g.stroke();
      g.beginPath();
      g.arc(hx, hy, 4, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
      g.stroke();
    }
  }

  // ---- model ------------------------------------------------------------------------------
  /** `keepState` swaps the layers but keeps the pose, expression and layer view as they are (a model being refined live). */
  setModel(m: Model, resetView = true, unsaved = true, keepState = false): void {
    this.renderer?.setRig(m.rig, m.textures);
    if (!keepState) {
      this.physics.reset();
      this.controller.reset();
      this.hidden = new Set();
      this.opacity = new Map();
      this.solo = null;
    }
    // any change makes the stored draft out of date until the next autosave
    this.set({ model: m, modelId: ++this.modelId, unsaved, draftAt: null, bones: m.skeleton?.bones ?? [], boneId: null, clips: m.skeleton?.clips ?? [], clipId: m.skeleton?.clips?.[0]?.id ?? null, clipTime: 0, clipPlaying: false, ...(keepState ? {} : { expression: 'normal', hidden: this.hidden, opacity: this.opacity, solo: null, projectId: null, projectName: '', draftId: null, draftAt: null }) });
    // the view fits the model that is now on the stage
    if (resetView) this.fitView();
    this.scheduleDraft();
  }

  private pendingLoad: (() => Promise<void>) | null = null;

  /** Runs a load now, or first asks what to do with a model that was never exported. */
  private ask(run: () => Promise<void>): Promise<void> {
    if (!this.snap.model || !this.snap.unsaved) return run();
    this.pendingLoad = run;
    this.set({ confirmLoad: true });
    return Promise.resolve();
  }

  /** The user's answer to the unsaved-model prompt: export first, drop it, or keep working. */
  resolveLoad = async (choice: 'export' | 'discard' | 'cancel'): Promise<void> => {
    const run = this.pendingLoad;
    this.pendingLoad = null;
    this.set({ confirmLoad: false });
    if (choice === 'cancel' || !run) return;
    if (choice === 'export') await this.exportZip();
    await run();
  };

  private async guard(label: string, fn: () => Promise<Model> | Model, openInspector: boolean, pristine = false, after?: (m: Model) => void): Promise<void> {
    this.heldSplit = null;
    this.set({ loading: true });
    this.say(t('loading'));
    await new Promise((r) => setTimeout(r, 30));
    try {
      const m = await fn();
      this.setModel(m, true, !pristine);
      this.set({ loadRev: this.snap.loadRev + 1 });
      this.pack.reset();
      this.resetLooks();
      after?.(m);
      this.say(`${t('done')}: ${label || m.name} (${m.parts.length} ${t('parts')})`);
      if (openInspector) this.set({ inspector: true });
    } catch (e) {
      const msg = (e as Error).message;
      this.say(`${t('failed')}: ${msg === 'noForeground' ? t('noForeground') : msg}`);
    } finally {
      this.set({ loading: false });
    }
  }

  loadSample = (id?: string): Promise<void> =>
    this.ask(() =>
      this.guard('sample', async () => {
        const samples = await fetchSamples();
        const entry = samples.find((x) => x.id === id) ?? samples[0];
        // the split kept with the pack is read alongside its parts, so the layer list is there once the sample is open
        const manifest = await fetch(`${entry.base}manifest.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const [model, split] = await Promise.all([loadLayeredFromUrl(entry.id, entry.base), readSampleSplit(entry.base, manifest)]);
        this.holdSplit(split);
        return model;
      }, false, true),
    );
  loadImageFile = (f: File): Promise<void> => this.ask(() => this.guard(f.name, async () => splitLocal(f.name.replace(/\.[^.]+$/, ''), await blobToRaw(f)), true));
  loadLayered = (files: File[]): Promise<void> => this.ask(() => this.guard(files[0].name, () => importLayered(files), true));

  // ---- several looks under one character ---------------------------------------------------------------------------------
  /** the looks of the character: the first is the model the project is made of, the others are stored beside it; the one on the stage has no model here (it is the stage's) */
  private lookSet: { id: string; model: Model | null; name: string }[] = [];
  private pendingLooks: { id: string; model: Model; name: string }[] = [];
  private pendingLookName = '';

  private resetLooks(): void {
    this.lookSet = [];
    this.pendingLooks = [];
    this.set({ lookId: 'main', looks: [] });
  }
  private publishLooks(): void {
    this.set({ looks: this.lookSet.length > 1 ? this.lookSet.map((l) => ({ id: l.id, name: l.name })) : [] });
  }
  private ensureLooks(m: Model): void {
    if (this.lookSet.length === 0) this.lookSet = [{ id: 'main', model: null, name: this.pendingLookName || t('looks.main') }];
    void m;
  }

  /** Reads the other looks a saved work holds (one that cannot be read is left out: the work still opens). */
  private async readLooks(id: string, manifest: unknown, version: number | undefined, draft: boolean): Promise<void> {
    this.pendingLooks = [];
    this.pendingLookName = (manifest as { lookName?: string }).lookName ?? '';
    const list = (manifest as { looks?: (PartManifest & { id: string; name: string })[] }).looks;
    if (!Array.isArray(list)) return;
    const out = await Promise.all(list.map(async (l) => {
      try {
        const entries = await Promise.all(l.parts.map(async (p) => ({ image: await blobToRaw(await fetchProjectFile(id, p.file, version, draft), 4096), name: p.file })));
        return { id: l.id, model: withSkeleton(layeredModel(l.name, entries, l as unknown as PartManifest), (l as { skeleton?: unknown }).skeleton), name: l.name };
      } catch (e) {
        console.warn('[live2d-studio] a look could not be read', e);
        return null;
      }
    }));
    this.pendingLooks = out.filter((x): x is NonNullable<typeof x> => !!x);
  }
  /** puts back the looks read with the work, once its first model is on the stage */
  private restoreLooks(): void {
    if (this.pendingLooks.length === 0) return;
    this.lookSet = [{ id: 'main', model: null, name: this.pendingLookName || t('looks.main') }, ...this.pendingLooks.map((l) => ({ ...l }))];
    this.pendingLooks = [];
    this.set({ lookId: 'main' });
    this.publishLooks();
  }

  private showLook(m: Model): void {
    this.physics.reset();
    this.controller.reset();
    this.hidden = new Set();
    this.opacity = new Map();
    this.solo = null;
    this.setModel(m, true, this.snap.unsaved, true);
    this.set({ expression: 'normal', hidden: this.hidden, opacity: this.opacity, solo: null });
  }
  /** Shows another look of the character on the stage; her voice, lines and touch settings stay (they belong to her, not to a look). */
  switchLook = (id: string): void => {
    const m = this.snap.model;
    const to = this.lookSet.find((l) => l.id === id);
    const from = this.lookSet.find((l) => l.id === this.snap.lookId);
    if (!m || !to || !from || to === from || !to.model) return;
    from.model = m;
    const next = to.model;
    to.model = null;
    this.set({ lookId: id });
    this.showLook(next);
  };
  /** Adds a model as another look of the character and shows it. */
  addLook = (m: Model, name?: string): void => {
    const cur = this.snap.model;
    if (!cur || this.lookSet.length >= 12) return;
    this.ensureLooks(cur);
    const from = this.lookSet.find((l) => l.id === this.snap.lookId)!;
    from.model = cur;
    const id = `l${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    this.lookSet.push({ id, model: null, name: name?.trim() || `${t('looks.look')} ${this.lookSet.length + 1}` });
    this.set({ lookId: id, unsaved: true });
    this.publishLooks();
    this.showLook(m);
    this.scheduleDraft();
  };
  addLookFromImage = (f: File): Promise<void> => this.addLookFrom(f.name, async () => splitLocal(f.name.replace(/\.[^.]+$/, ''), await blobToRaw(f)));
  addLookFromLayers = (files: File[]): Promise<void> => this.addLookFrom(files[0].name, () => importLayered(files));
  private async addLookFrom(label: string, make: () => Promise<Model> | Model): Promise<void> {
    this.set({ loading: true });
    this.say(t('loading'));
    try {
      const m = await make();
      this.addLook(m, label.replace(/\.[^.]+$/, ''));
      this.say(`${t('done')}: ${label}`);
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      this.set({ loading: false });
    }
  }
  renameLook = (id: string, name: string): void => {
    const l = this.lookSet.find((x) => x.id === id);
    if (!l || !name.trim()) return;
    l.name = name.trim();
    this.publishLooks();
    this.set({ unsaved: true });
    this.scheduleDraft();
  };
  removeLook = (id: string): void => {
    if (this.lookSet.length <= 1) return;
    const i = this.lookSet.findIndex((l) => l.id === id);
    if (i < 0) return;
    if (id === this.snap.lookId) this.switchLook(this.lookSet[i === 0 ? 1 : 0].id);
    this.lookSet = this.lookSet.filter((l) => l.id !== id);
    this.publishLooks();
    this.set({ unsaved: true });
    this.scheduleDraft();
  };
  /** the name she goes by when she has none of her own: that of the model her project is made of, whichever look is on the stage */
  /** her own picture: the model her project is made of, whichever look is on the stage */
  characterModel = (): Model | null => this.looksWithModels()[0]?.model ?? null;
  /** the name of the look on the stage, when she has several */
  currentLookName = (): string => (this.snap.looks.length ? (this.snap.looks.find((l) => l.id === this.snap.lookId)?.name ?? '') : '');
  characterName = (): string => this.looksWithModels()[0]?.model.name ?? '';
  /** the models of all looks, the one on the stage included, in order */
  looksWithModels(): { id: string; model: Model; name: string }[] {
    const m = this.snap.model;
    if (!m) return [];
    if (this.lookSet.length === 0) return [{ id: 'main', model: m, name: this.snap.projectName || m.name }];
    return this.lookSet.map((l) => ({ id: l.id, model: l.model ?? m, name: l.name }));
  }

  /** The pictures and manifest a save keeps for the work on the stage: the first look as the project's own parts, the other looks beside them. */
  private async compose(name: string): Promise<{ files: { blob: Blob; name: string }[]; manifest: never; thumb: Blob }> {
    const all = this.looksWithModels();
    const first = all[0].model;
    const png = async (m: Model, prefix: string) => Promise.all(m.parts.map(async (p) => ({ blob: new Blob([await canvasToPngBytes(m.textures.get(p.id)!) as BlobPart], { type: 'image/png' }), name: `${prefix}${p.id}.png` })));
    const files = [...(await png(first, ''))];
    const looks: unknown[] = [];
    for (const l of all.slice(1)) {
      files.push(...(await png(l.model, `${l.id}-`)));
      const thumbFile = `${l.id}-thumb.png`;
      files.push({ blob: await projectThumbnail(l.model, 240), name: thumbFile });
      looks.push({ ...projectManifest(l.model), ...(l.model.skeleton?.bones.length ? { skeleton: l.model.skeleton } : {}), id: l.id, name: l.name, parts: projectManifest(l.model).parts.map((p) => ({ ...p, file: `${l.id}-${p.file}` })), thumb: thumbFile });
    }
    const sp = this.splitFiles();
    const voice = this.pack.voiceFiles();
    files.push(...sp.files, ...voice.files);
    const manifest = { ...projectManifest({ ...first, name }), ...(sp.meta ? { split: sp.meta } : {}), ...this.characterOf(), ...(voice.manifest.length ? { voice: voice.manifest } : {}), ...(looks.length ? { lookName: all[0].name, looks } : {}), ...(first.skeleton?.bones.length ? { skeleton: first.skeleton } : {}) };
    return { files, manifest: manifest as never, thumb: await projectThumbnail(first) };
  }

  /** Stores the model on the account (its part pictures and a record), as a new project or over the one it already is. */
  saveProject = async (name: string, note = ''): Promise<boolean> => {
    const m = this.snap.model;
    if (!m) return false;
    this.set({ saving: { done: 0, total: this.looksWithModels().reduce((n, l) => n + l.model.parts.length + 1, 0) } });
    try {
      const c = await this.compose(name);
      const row = await saveProject({
        ...c,
        id: this.snap.projectId ?? this.snap.draftId ?? undefined,
        name,
        note,
        onProgress: (done, total) => this.set({ saving: { done, total } }),
      });
      this.clearDraftTimer();
      this.set({ draftAt: null, draftId: null, projectId: row.id, projectName: row.name, projectsRev: this.snap.projectsRev + 1, saving: null, unsaved: false });
      this.say(`${t('projectSaved')}: ${row.name}`);
      return true;
    } catch (e) {
      this.set({ saving: null });
      this.say(`${t('failed')}: ${(e as Error).message}`);
      return false;
    }
  };

  // ---- the raw split kept with a work ----------------------------------------------------------------------------------
  /** set by the split panel: what is needed to open its split again (the picture it started from and the layers drawn) */
  splitProvider: (() => { layers: { file: File; id: string }[]; source: Blob; tierId: string } | null) | null = null;
  /** a split read back from a saved work, waiting for the split panel to take it */
  pendingSplit: { layers: Map<string, File>; layout?: SplitLayoutHint; source: Blob; tierId: string } | null = null;

  /** the split read from the work that is open, kept until the split panel has taken it over: an autosave in between must not drop it */
  private heldSplit: { layers: { file: File; id: string }[]; source: Blob; tierId: string } | null = null;

  private splitFiles(): { files: { blob: Blob; name: string }[]; meta: SplitMeta | null } {
    const live = this.splitProvider?.();
    // a split with nothing drawn yet is kept too: its picture and tier are what the work comes back to
    const st = live ?? this.heldSplit;
    if (!st) return { files: [], meta: null };
    const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_');
    return {
      files: [{ blob: st.source, name: 'split-source.png' }, ...st.layers.map((l) => ({ blob: l.file, name: `split-${safe(l.id)}.png` }))],
      meta: { layers: st.layers.map((l) => ({ file: `split-${safe(l.id)}.png`, id: l.id })), source: { file: 'split-source.png' }, tier: st.tierId },
    };
  }

  /** A work saved before its split was kept cannot go back to the split panel: say so once it is open. */
  private hintNoSplit(): void {
    if (this.snap.model && !this.pendingSplit) this.say(t('noSplitData'));
  }

  /** Keeps a split read from somewhere other than a saved work (a built-in sample) for the split panel; null clears it. */
  private holdSplit(split: { layers: Map<string, File>; layout?: SplitLayoutHint; source: Blob; tierId: string } | null): void {
    this.pendingSplit = split;
    this.heldSplit = split ? { layers: [...split.layers].map(([id, file]) => ({ file, id })), source: split.source, tierId: split.tierId } : null;
  }

  /** Reads the split kept with a saved work; an unreadable one is the same as none, so the work still opens. */
  private async readSplit(id: string, split: SplitMeta | undefined, version: number | undefined, draft: boolean, manifest?: unknown): Promise<void> {
    this.pendingSplit = null;
    this.heldSplit = null;
    if (!split) return;
    try {
      const source = await fetchProjectFile(id, split.source.file, version, draft);
      const layers = new Map<string, File>();
      await Promise.all(split.layers.map(async (l) => { layers.set(l.id, new File([await fetchProjectFile(id, l.file, version, draft)], `${l.id}.png`, { type: 'image/png' })); }));
      this.pendingSplit = { layers, layout: layoutHintOf(manifest), source, tierId: split.tier };
      this.heldSplit = { layers: [...layers].map(([id, file]) => ({ file, id })), source, tierId: split.tier };
    } catch (e) {
      console.warn('[live2d-studio] the saved split could not be read', e);
    }
  }

  // ---- autosaved drafts ------------------------------------------------------------------------------------------------
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private draftsOn = false;
  private drafting = false;

  /** Autosave runs only for a signed-in account in a space it may write to. */
  setDraftsEnabled = (on: boolean): void => {
    this.draftsOn = on;
    if (!on) this.clearDraftTimer();
    else this.scheduleDraft();
  };

  private clearDraftTimer(): void {
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = null;
  }

  /** A little after the model last changed (the pictures of a model being split change in bursts), its draft is stored. */
  private scheduleDraft(): void {
    this.clearDraftTimer();
    if (!this.draftsOn || !this.snap.model || !this.snap.unsaved || this.snap.model.parts.length === 0) return;
    // a saved work is stored as a version, which is heavier than a draft, so it waits a little longer
    this.draftTimer = setTimeout(() => void this.flushDraft(), this.snap.projectId ? 30_000 : 10_000);
  }

  /** Stores the draft now (also when the tab is hidden, so closing it right after a change loses nothing). */
  flushDraft = async (): Promise<void> => {
    this.clearDraftTimer();
    const m = this.snap.model;
    if (!this.draftsOn || !m || !this.snap.unsaved || this.snap.saving || m.parts.length === 0) return;
    if (this.drafting) { this.scheduleDraft(); return; }
    this.drafting = true;
    const id = this.snap.projectId ?? this.snap.draftId ?? newProjectId();
    const name = this.snap.projectName || m.name;
    try {
      const c = await this.compose(name);
      // a work that is already saved is kept up to date in the work itself: the autosave replaces the autosave before it, never an explicit version
      if (this.snap.projectId) {
        const row = await saveProject({ ...c, auto: true, id, name });
        // the work was deleted while this was saving: the autosave must not bring it back
        if (!this.snap.model) { await deleteProject(id).catch(() => undefined); this.set({ projectsRev: this.snap.projectsRev + 1 }); return; }
        // changed again while this ran: it stays unsaved and the next autosave follows
        this.set({ projectId: row.id, projectName: row.name, projectsRev: this.snap.projectsRev + 1, ...(this.snap.model === m ? { draftAt: null, draftId: null, unsaved: false } : {}) });
        return;
      }
      await saveDraft({ ...c, id, name });
      // the work was deleted while this was saving: the draft just stored must not bring it back
      if (!this.snap.model) { await deleteDraft(id).catch(() => undefined); this.set({ projectsRev: this.snap.projectsRev + 1 }); return; }
      // saved explicitly while this ran: the draft was just deleted by that save, so it must not be marked as stored
      if (this.snap.unsaved) this.set({ draftAt: this.snap.model === m ? Date.now() : null, draftId: this.snap.projectId ?? id, projectsRev: this.snap.projectsRev + 1 });
    } catch (e) {
      console.warn('[live2d-studio] autosave failed', e);
    } finally {
      this.drafting = false;
      if (this.snap.model !== m && this.snap.unsaved) this.scheduleDraft();
    }
  };

  /** Opens an autosaved draft so work can go on from where it stopped. */
  openDraft = (id: string, ofProject = false): Promise<void> =>
    this.ask(() => this.guard('', async () => {
      const detail = await getDraft(id);
      this.pendingCharacter = (detail.manifest as { character?: unknown }).character;
      this.pendingVoice = this.readVoice(id, detail.manifest, undefined, true);
      await this.readSplit(id, detail.manifest.split, undefined, true, detail.manifest);
      await this.readLooks(id, detail.manifest, undefined, true);
      const entries = await Promise.all(detail.manifest.parts.map(async (p) => ({ image: await blobToRaw(await fetchProjectFile(id, p.file, undefined, true), 4096), name: p.file })));
      return withSkeleton(layeredModel(detail.name, entries, detail.manifest as unknown as PartManifest), (detail.manifest as { skeleton?: unknown }).skeleton);
    }, false, false, (m) => { this.restoreLooks(); this.pack.restore(this.pendingCharacter); void this.pendingVoice.then((l) => { if (this.snap.model === m && l.length) this.pack.restoreLines(l); }); this.set({ draftAt: Date.now(), draftId: id, inspector: false, projectName: m.name, ...(ofProject ? { projectId: id } : {}) }); }).then(() => this.hintNoSplit()));

  removeDraft = async (id: string): Promise<void> => {
    this.clearDraftTimer();
    await deleteDraft(id);
    if (this.snap.draftId === id || this.snap.projectId === id) await this.afterRemoval(id);
    this.set({ projectsRev: this.snap.projectsRev + 1 });
  };

  /** The work on the stage is gone: the stage shows the most recent of the others, and is empty only when none is left. */
  private async afterRemoval(removed: string): Promise<void> {
    this.clearStage();
    try {
      const [projects, drafts] = await Promise.all([listProjects(), listDrafts()]);
      const ids = new Set(projects.map((p) => p.id));
      const next = [...projects.map((p) => ({ at: p.updatedAt, draft: drafts.some((d) => d.id === p.id), id: p.id, project: true })), ...drafts.filter((d) => !ids.has(d.id)).map((d) => ({ at: d.updatedAt, draft: true, id: d.id, project: false }))]
        .filter((x) => x.id !== removed)
        .sort((a, b) => (a.at < b.at ? 1 : -1))[0];
      if (!next) return;
      if (next.draft) await this.openDraft(next.id, next.project);
      else await this.openProject(next.id);
    } catch (e) {
      console.warn('[live2d-studio] could not open the next work', e);
    }
  }

  /** Empties the stage after the work on it was deleted; left there, its unsaved state would autosave it straight back into the list. */
  private blank = false;
  private clearStage(): void {
    this.blank = true;
    this.clearDraftTimer();
    this.renderer?.setRig(null, new Map());
    this.pendingSplit = null;
    this.heldSplit = null;
    this.resetLooks();
    this.hidden = new Set();
    this.opacity = new Map();
    this.solo = null;
    this.set({ draftAt: null, draftId: null, hidden: this.hidden, model: null, modelId: ++this.modelId, opacity: this.opacity, projectId: null, projectName: '', solo: null, unsaved: false });
  }

  /** Opens a saved project: its pictures come back from the account and the model is rebuilt from them. */
  openProject = (id: string, version?: number): Promise<void> =>
    this.ask(() => this.guard('', async () => {
      const detail = await getProject(id, version);
      this.pendingCharacter = (detail.manifest as { character?: unknown }).character;
      this.pendingVoice = this.readVoice(id, detail.manifest, version, false);
      await this.readSplit(id, detail.manifest.split, version, false, detail.manifest);
      await this.readLooks(id, detail.manifest, version, false);
      const entries = await Promise.all(detail.manifest.parts.map(async (p) => ({ image: await blobToRaw(await fetchProjectFile(id, p.file, version), 4096), name: p.file })));
      return withSkeleton(layeredModel(detail.name, entries, detail.manifest as unknown as PartManifest), (detail.manifest as { skeleton?: unknown }).skeleton);
    }, false, true, (m) => { this.restoreLooks(); this.pack.restore(this.pendingCharacter); void this.pendingVoice.then((l) => { if (this.snap.model === m && l.length) this.pack.restoreLines(l); }); this.set({ inspector: false, projectId: id, projectName: m.name }); }).then(() => this.hintNoSplit()));

  removeProject = async (id: string): Promise<void> => {
    this.clearDraftTimer();
    await deleteProject(id);
    // an autosave that was already running when the work was deleted would store it again; the draft of this id goes too
    await deleteDraft(id).catch(() => undefined);
    if (this.snap.projectId === id || this.snap.draftId === id) await this.afterRemoval(id);
    this.set({ projectsRev: this.snap.projectsRev + 1 });
  };

  /** Tells the lists a project changed (a version was added, restored or removed). */
  touchProjects = (): void => this.set({ projectsRev: this.snap.projectsRev + 1 });

  /**
   * Starting a new work (a split from the gallery, an upload, a generated picture). Works are the top level, so the one on the stage is not
   * thrown away: when autosave is on its changes are stored as a draft first and the new work starts at once. Without autosave (signed out,
   * or no write access) nothing keeps the old one, so it still asks.
   */
  startNewWork = async (run: () => Promise<void> | void): Promise<void> => {
    if (this.draftsOn && this.snap.model && this.snap.unsaved && !this.snap.saving) {
      await this.flushDraft();
      // the draft could not be stored (it fails quietly): fall back to asking rather than losing the work
      if (this.snap.unsaved && this.snap.draftAt === null && this.snap.model.parts.length > 0) { await this.confirmReplace(run); return; }
    }
    if (this.draftsOn) { await run(); return; }
    await this.confirmReplace(run);
  };

  /** Runs `run` now, or first asks what to do with a model that was never exported. */
  confirmReplace = (run: () => Promise<void> | void): Promise<void> => this.ask(async () => { await run(); });

  /** Puts the layers of a split in progress on the stage, keeping the pose; the first one also fits the view. */
  /** set when the split being made is another look of the character: its first assembly is added as that look instead of replacing her */
  private lookPending: string | null = null;
  /** or it re-splits the look on the stage: the first assembly takes its place and the character stays */
  private lookReplace = false;
  expectLook = (name: string | null, replace = false): void => { this.lookPending = name; this.lookReplace = replace; };

  applySplit = (split: { entries: { image: RawImage; name: string }[]; manifest: PartManifest }, first: boolean): void => {
    try {
      if (first && this.lookReplace && this.snap.model) {
        this.lookReplace = false;
        this.showLook(layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest));
        this.set({ unsaved: true });
        return;
      }
      if (first && this.lookPending !== null && this.snap.model) {
        const name = this.lookPending;
        this.lookPending = null;
        this.addLook(layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest), name);
        return;
      }
      // The view is fitted once, on the first assembly. Later assemblies may change the canvas size (the image model answers at its own
      // size) and the extent of the drawing; fitting again would make the character jump in size and position every time a layer lands.
      // So the view is only compensated for the canvas size change, and the character stays where it is on the screen.
      const prevW = this.snap.model?.canvas.width;
      const next = layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest);
      this.setModel(next, first, true, !first);
      // the first split of a picture is a new work: keep it from the start, so it is in the list and can be come back to
      if (first && this.draftsOn && !this.snap.projectId) void this.saveProject(this.snap.projectName || next.name);
      if (!first && prevW && next.canvas.width !== prevW) {
        // screen = world * scale + translate: a world scaled by k keeps its place on screen when scale / k and the translate stay
        this.view = { ...this.view, scale: this.view.scale * (prevW / next.canvas.width) };
      }
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  /** Loads layers that are already pixels in memory (the Nano Banana 3 split). */
  loadSplit = (split: { entries: { image: RawImage; name: string }[]; manifest: PartManifest }): Promise<void> =>
    this.ask(() => this.guard(split.manifest.name ?? 'split', () => layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest), true));
  loadFiles = async (files: File[]): Promise<void> => {
    if (!files.length) return;
    const layered = files.length > 1 || /\.zip$/i.test(files[0].name) || /^(.*[_-])?(face|body|front_hair|back_hair|eye_[lr]|mouth)\.png$/i.test(files[0].name);
    if (layered) await this.loadLayered(files);
    else await this.loadImageFile(files[0]);
  };

  exportJson = (): void => {
    const m = this.snap.model;
    if (!m) return;
    const name = `${m.name}.rig.json`;
    downloadBytes(exportRigJson(m), name, 'application/json');
    this.set({ unsaved: false });
    this.say(`${t('saved')}: ${name}`);
  };
  /** Downloads her LobePet pack; with several looks, `lookIds` are the ones to include (the first of them is her default look). */
  exportPack = async (meta: { author?: string; id: string; name: string }, lookIds?: string[]): Promise<void> => {
    const m = this.snap.model;
    if (!m) return;
    try {
      const all = this.looksWithModels();
      const chosen = lookIds?.length ? all.filter((l) => lookIds.includes(l.id)) : all;
      const [base, ...more] = chosen.length ? chosen : all;
      const z = await this.pack.build(base.model, meta, more, base.name);
      downloadBytes(z, `${meta.id}.lobepet.zip`, 'application/zip');
      this.say(`${t('saved')}: ${meta.id}.lobepet.zip (${(z.length / 1024).toFixed(0)} KB)`);
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    }
  };
  exportZip = async (): Promise<void> => {
    const m = this.snap.model;
    if (!m) return;
    const name = `${m.name}.parts.zip`;
    const z = await exportPartsZip(m);
    downloadBytes(z, name, 'application/zip');
    this.set({ unsaved: false });
    this.say(`${t('saved')}: ${name} (${(z.length / 1024).toFixed(0)} KB)`);
  };

  /** Puts a new picture on one layer (same place, size and order), keeping the view and the controls as they are. */
  replacePartImage = (id: string, image: RawImage): void => {
    const m = this.snap.model;
    if (!m) return;
    const parts = m.parts.map((p) => (p.id === id ? { ...p, image } : p));
    this.setModel(makeModel(m.name, m.source, parts, m.layout, m.owner, m.mode, m.notes), false, true, true);
  };

  // inspector
  openInspector = (): void => { if (this.snap.model) this.set({ inspector: true }); };
  closeInspector = (): void => this.set({ inspector: false });
  relayout = (layout: Layout): void => this.setModel(rebuildFromLayout(this.snap.model!, layout), false);
  redetect = (): void => {
    const l = detectLayout(this.snap.model!.source);
    if (l) this.setModel(rebuildFromLayout(this.snap.model!, l), false);
  };

  // ---- controls ------------------------------------------------------------------------------
  setExpression = (id: ExpressionId): void => {
    this.controller.setExpression(id);
    this.set({ expression: id });
  };
  triggerMotion = (id: MotionId): void => this.controller.triggerMotion(id);
  setToggle = (key: keyof Controller['toggles'], on: boolean): void => {
    this.controller.toggles[key] = on;
    this.set({ toggles: { ...this.controller.toggles } });
  };
  /** the breath slider takes over from the automatic breathing */
  syncToggles = (): void => this.set({ toggles: { ...this.controller.toggles } });
  resetParams = (): void => {
    this.controller.reset();
    this.controller.toggles.breath = true;
    this.syncToggles();
    this.set({ expression: 'normal' });
  };
  setMesh = (on: boolean): void => this.set({ mesh: on });
  setTouch = (touch: boolean): void => this.set({ touch });
  setTouchVoice = (touchVoice: boolean): void => { if (!touchVoice) this.pack.stop(); this.set({ touchVoice }); };
  setTouchTier = (touchTier: Tier): void => this.set({ touchTier });
  private taps: number[] = [];
  private exprTimer: ReturnType<typeof setTimeout> | null = null;
  private bubbleTimer: ReturnType<typeof setTimeout> | null = null;
  /** a click at client (x, y): the part she was touched on, her reaction and what she says; false when it was not on a touch zone */
  private touchAt = (clientX: number, clientY: number): boolean => {
    const m = this.snap.model;
    const c = this.canvas;
    if (!m || !c || !this.snap.touch) return false;
    const r = c.getBoundingClientRect();
    const boxes = m.parts.map((p) => ({ h: p.image.height, id: p.id, w: p.image.width, x: p.x, y: p.y }));
    const x0 = Math.min(...boxes.map((b) => b.x));
    const y0 = Math.min(...boxes.map((b) => b.y));
    const W = Math.max(...boxes.map((b) => b.x + b.w)) - x0;
    const H = Math.max(...boxes.map((b) => b.y + b.h)) - y0;
    if (W <= 0 || H <= 0) return false;
    const nx = ((clientX - r.left - this.view.tx) / this.view.scale - x0) / W;
    const ny = ((clientY - r.top - this.view.ty) / this.view.scale - y0) / H;
    const zone = hitZone({ ...autoZones(boxes), ...this.pack.zones() }, nx, ny);
    if (!zone) return false;
    const now = performance.now();
    this.taps = [...this.taps.filter((t0) => now - t0 < STREAK_MS), now];
    const re = reactionFor(zone, this.taps.length);
    this.controller.setExpression(re.expression);
    this.controller.triggerMotion(re.motion);
    this.set({ expression: re.expression });
    if (this.exprTimer) clearTimeout(this.exprTimer);
    this.exprTimer = setTimeout(() => { if (this.snap.expression === re.expression) this.setExpression('normal'); }, 2600);
    const text = this.pack.touchLine(zone, this.snap.touchTier, re.kind);
    if (text) {
      this.set({ bubble: { key: now, text } });
      if (this.snap.touchVoice) this.pack.playText(text);
      if (this.bubbleTimer) clearTimeout(this.bubbleTimer);
      this.bubbleTimer = setTimeout(() => this.set({ bubble: null }), 3500);
    }
    return true;
  };
  setFraming = (framing: Framing): void => { this.set({ framing }); this.fitView(); };
  /** the next stage background in the cycle Grid, Alpha, Green, Dark */
  cycleStageBg = (): void => this.set({ stageBg: STAGE_BGS[(STAGE_BGS.indexOf(this.snap.stageBg) + 1) % STAGE_BGS.length] });
  setThemeMode = (mode: ThemeMode): void => {
    rememberThemeMode(mode);
    this.set({ theme: resolveTheme(mode), themeMode: mode });
  };
  setLanguage = (l: Lang): void => {
    setLang(l);
    document.documentElement.lang = l === 'zh' ? 'zh-CN' : l;
    this.set({ lang: l });
  };
  toggleHidden = (id: string): void => {
    const next = new Set(this.hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.hidden = next;
    this.set({ hidden: next });
  };
  setOpacity = (id: string, v: number): void => {
    const next = new Map(this.opacity);
    next.set(id, v);
    this.opacity = next;
    this.set({ opacity: next });
  };
  setSolo = (id: string | null): void => {
    this.solo = id;
    this.set({ solo: id });
  };
}

import { type Framing, framedView } from '../core/framing.ts';
import { STREAK_MS, hitZone, reactionFor } from '../core/touchReact.ts';
import { autoZones } from '../core/touchZones.ts';
import { Controller, type ExpressionId, type MotionId } from '../core/controller.ts';
import { PhysicsSimulator } from '../core/physics.ts';
import { detectLayout } from '../core/segmentation.ts';
import { FX_PARAM_BY_KIND, hasExpressionFx, toggleExpressionFx } from '../core/commercialSplit.ts';
import type { FxKind } from '../core/variants.ts';
import { deletePart, findMergeDownTarget, mergeParts, reorderPartZ, updatePartProps, type PartPropsPatch } from '../core/layerEdit.ts';
import { mergeIncrementalSplitParts } from '../core/incrementalSplit.ts';
import { splitPartAtPoint, splitPartByLine, type LineSplitOptions, type LocalSplitResult, type PointSplitOptions } from '../core/layerSplit.ts';
import { decontaminatePartsEdges } from '../core/productionQA.ts';
import { buildCubism5Bundle, type CubismBundleOptions } from '../core/cubismBundle.ts';
import { defaultValues, type Values } from '../core/params.ts';
import { autoHealProductionQA, type AutoHealResult } from '../core/qaAutoHeal.ts';
import type { BuildPartsPsdOptions } from '../core/psd.ts';
import { syncRefinedPsd as syncRefinedPsdBytes, type SyncRefinedPsdResult } from '../core/psdSync.ts';
import type { Layout, Part, RawImage } from '../core/types.ts';
import type { PartManifest } from '../core/zip.ts';
import {
  buildExplodeScene,
  explodeAxisWeights,
  explodeCameraPreset,
  explodeViewAngles,
  hitTestExplodeStratum,
  oppositeViewPole,
  type ExplodeScene,
  type ExplodeViewPole,
} from '../render/explode.ts';
import { GLRenderer } from '../render/gl.ts';
import { planPasses, type PassPlan } from '../render/passes.ts';
import { Renderer } from '../render/renderer.ts';
import type { ExplodeAxis, ExplodeAxisWeights, ExplodeCameraPreset, MeshRenderer, View } from '../render/types.ts';
import { getLang, initLang, setLang, t, type Lang } from './i18n.ts';
import { forgetLastWork, readLastLook, readLastWork, writeLastWork } from './lastWork.ts';
import { readThemeMode, rememberThemeMode, resolveTheme, type Theme, type ThemeMode } from './themeMode.ts';
import { blobToRaw, downloadBytes } from './imageio.ts';
import { canvasToPngBytes } from './imageio.ts';
import { deleteDraft, deleteProject, fetchProjectFile, getDraft, listDrafts, listProjects, getProject, newProjectId, primaryLookIdOf, ProjectError, renameProject as renamePlatformProject, saveDraft, saveProject, type DraftDetail, type ProjectDetail, type ProjectRow, type SaveFile, type SplitMeta } from '../platform/index.ts';

const SHA256_HEX = /^[a-f0-9]{64}$/;

const isNotFoundError = (e: unknown): boolean =>
  (e instanceof ProjectError && e.status === 404) || (typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 404);

const FILE_FETCH_CONCURRENCY = 16;

async function mapConcurrent<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}
import { fetchSamples, layoutHintOf, readSampleSplit, splitCropsOf, splitSourceFrameOf, type SplitLayoutHint } from '../lib/samples.ts';
import type { CloseupGeom, Rect } from '../lib/splitPlan.ts';
import { PackDraft, type Tier } from './packDraft.ts';
import { clearWorksCache, readWorksCache, removeWorkFromCache, renameWorkInCache, writeWorksCache } from './worksCache.ts';
import { blobThumbnail, compositeRestParts, makeModel, exportPartsPsd, exportPartsZip, projectManifest, projectThumbnail, exportRigJson, importLayered, layeredModel, loadLayeredFromUrl, rebuildFromLayout, splitLocal, type Model } from './model.ts';

export type { Theme } from './themeMode.ts';
export type StageBg = 'grid' | 'alpha' | 'green' | 'dark';
export const STAGE_BGS: StageBg[] = ['grid', 'alpha', 'green', 'dark'];

/** Per-frame 3D explode projection data delivered to ExplodeOverlay without triggering React snapshot renders. */
export interface ExplodeOverlayFrame {
  scene: ExplodeScene;
  view: View;
  canvasW: number;
  canvasH: number;
  darkStage: boolean;
  focusId: string | null;
  pinnedId: string | null;
}

export interface StageLoadingState {
  done: number;
  name?: string;
  phase: 'meta' | 'parts' | 'build';
  total: number;
}

/** everything the React tree needs to re-render on; replaced (never mutated) so useSyncExternalStore sees a change */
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
  /** draw eyebrows subtly over bangs so expressions read through hair */
  browOverlay: boolean;
  /** 3D 拆层: pull the layers apart along X / Y / Z and orbit them in perspective */
  explode: boolean;
  /** 0..1, how far apart */
  explodeAmount: number;
  /** active 3D explode axis */
  explodeAxis: ExplodeAxis;
  /** active camera angle preset, or null when manually orbited */
  explodePreset: ExplodeCameraPreset | null;
  /** active snapped 6-way orientation pole from the 3D viewport gizmo, or null */
  explodeView: ExplodeViewPole | null;
  /** show glass slice plates, corner ticks, and 3D axis spine rail */
  explodeGuides: boolean;
  /** show smart floating stratum labels and axis tip pill */
  explodeLabels: boolean;
  /** currently hovered stratum id on the 3D stage */
  explodeHover: string | null;
  /** click-pinned stratum id on the 3D stage */
  explodeFocus: string | null;
  /** 取景 of the stage: 全身 or 半身 (head to waist), as LobePet frames her */
  framing: Framing;
  /** 试触摸: a click on her is a touch (her reaction and line), not just a hop */
  touch: boolean;
  /** master toggle for stage character audio; independent of touch reactions */
  voice: boolean;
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
  stageLoading: StageLoadingState | null;
  message: { text: string; id: number } | null;
  inspector: boolean;
  /** the loaded model has changes that were never saved or exported */
  unsaved: boolean;
  /** the saved project this model is (set after saving or opening one), so saving again replaces it */
  /** counts the models opened from outside a split (a project, a draft, a sample, a file): what the split pane shows is then out of date */
  loadRev: number;
  /** bumps when the look owning the active split session is deleted or the stage is cleared, so the split pane disposes it */
  splitCancelRev: number;
  /** bumps when a project's saved split finishes hydrating in the background, so the split pane attaches it without blocking stage load */
  splitReadyRev: number;
  /** background split hydration progress (`done / total` files downloaded) while a saved split is loading */
  splitLoading: { done: number; total: number } | null;
  projectId: string | null;
  projectName: string;
  /** the id the model's autosaved draft is stored under (the project id once it is saved), and when it was last stored */
  draftId: string | null;
  draftAt: number | null;
  /** a save is running (`done / total` pictures stored; `auto` when triggered by background autosave) */
  saving: { auto?: boolean; done: number; total: number } | null;
  /** bumps whenever the saved list changes, so lists reload */
  projectsRev: number;
  /** a load is waiting for the user to decide what happens to the unsaved model */
  confirmLoad: boolean;
  /** layer view state */
  hidden: ReadonlySet<string>;
  opacity: ReadonlyMap<string, number>;
  solo: string | null;
  canUndo: boolean;
  canRedo: boolean;
  rev: number;
  /** the looks of the character when she has more than the one she is made of, and the one on the stage */
  looks: { id: string; name: string }[];
  lookId: string;
  /** custom name of the primary look (empty when using the default label) */
  lookName: string;
  /** bumps when parameters are explicitly reset so slider UIs clear any transient drag state immediately */
  paramResetRev: number;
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
  /** reads the recorded lines a saved work holds (an unreadable one is left out: the work still opens) */
  private readVoice(id: string, manifest: unknown, version: number | undefined, draft: boolean): Promise<{ blob: Blob; ext: 'mp3' | 'ogg' | 'wav'; text: string }[]> {
    const list = (manifest as { voice?: { file: string; hash?: string; text: string }[] }).voice;
    if (!Array.isArray(list)) return Promise.resolve([]);
    return mapConcurrent(list, FILE_FETCH_CONCURRENCY, async (l) => {
      try {
        const ext = l.file.split('.').pop() as 'mp3' | 'ogg' | 'wav';
        const blob = await fetchProjectFile(id, l.file, version, draft);
        if (l.hash && SHA256_HEX.test(l.hash)) this.blobHashes.set(blob, l.hash);
        return { blob, ext, text: l.text };
      } catch { return null; }
    }).then((r) => r.filter((x): x is NonNullable<typeof x> => !!x));
  }
  private physics = new PhysicsSimulator();
  private renderer: MeshRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private view: View = { scale: 1, tx: 0, ty: 0 };
  private hidden = new Set<string>();
  private opacity = new Map<string, number>();
  private solo: string | null = null;
  private undoStack: { layout: Layout; parts: Part[] }[] = [];
  private redoStack: { layout: Layout; parts: Part[] }[] = [];
  private listeners = new Set<() => void>();
  private perfListeners = new Set<() => void>();
  private valueListeners = new Set<() => void>();
  private explodeFrameListeners = new Set<(frame: ExplodeOverlayFrame | null) => void>();
  private cachedPlanRig: Model['rig'] | null = null;
  private cachedPlan: PassPlan | null = null;
  private lastExplodeScene: ExplodeScene | null = null;
  private perf: { fps: number; triangles: number } = { fps: 0, triangles: 0 };
  private lastNotifiedValues: Record<string, number> = {};
  /** Bounded LRU cache of decoded project/draft parts keyed by SHA-256 content hash for instant version switches & rollbacks. */
  private partCache = new Map<string, { blob?: Blob; canvas?: HTMLCanvasElement; raw: RawImage }>();
  /** Encoded PNG/WebP blob (and optional verified server hash) per immutable part canvas so unchanged parts skip PNG re-encoding & re-hashing on save. */
  private textureBlobs = new WeakMap<HTMLCanvasElement, { blob: Blob; hash?: string }>();
  /** Canvases already persisted to the current account in this session (used to estimate remaining uploads accurately). */
  private savedCanvases = new WeakSet<HTMLCanvasElement>();
  /** Verified server SHA-256 hashes for raw split/voice blobs fetched from projects/drafts. */
  private blobHashes = new WeakMap<Blob, string>();
  /** Cached thumbnail blob and/or verified server hash per immutable Model instance. */
  private modelThumbs = new WeakMap<Model, { blob?: Blob; hash?: string; source?: { draft: boolean; id: string; name: string; version?: number } }>();
  private raf = 0;
  private snap: Snapshot;
  private msgId = 0;
  private modelId = 0;
  private editRev = 0;
  /** monotonic sequence for guarded loads; rejects stale completions and prevents older loads from clearing loading */
  private loadSeq = 0;
  /** background hydration promise (looks + split) for the current model; awaited by compose() so saving never drops hydrating data */
  private pendingHydrate: Promise<void> | null = null;
  /** true when the currently opened project/draft carries split metadata (even while split layers are hydrating in the background) */
  private hasSplitMeta = false;
  /** true once the user manually switches/adds/removes a look on the current model, preventing late targetLook auto-switch */
  private userSwitchedLook = false;
  private removedLookIds = new Set<string>();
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
      lang: getLang(), theme: resolveTheme(mode), themeMode: mode, model: null, modelId: 0, toggles: { ...this.controller.toggles }, mesh: false, browOverlay: true, explode: false, explodeAmount: 0.62, explodeAxis: 'z', explodePreset: 'perspective', explodeView: null, explodeGuides: true, explodeLabels: true, explodeHover: null, explodeFocus: null, framing: 'full', touch: true, voice: false, touchTier: 'mid', bubble: null, stageBg: 'grid',
      expression: 'normal', playing: [], fps: 0, triangles: 0, loading: false, stageLoading: null, message: null, inspector: false, unsaved: false, loadRev: 0, splitCancelRev: 0, splitReadyRev: 0, splitLoading: null, projectId: null, projectName: '', draftId: null, draftAt: null, saving: null, projectsRev: 0, confirmLoad: false,
      hidden: this.hidden, opacity: this.opacity, solo: null, canUndo: false, canRedo: false, rev: 0, looks: [], lookId: 'main', lookName: '', paramResetRev: 0,
    };
  }

  // ---- store -------------------------------------------------------------------------
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getSnapshot = (): Snapshot => this.snap;
  /** high-frequency render telemetry (fps / triangles), isolated from global Snapshot so the 500ms tick never re-renders the whole UI */
  subscribePerf = (cb: () => void): (() => void) => {
    this.perfListeners.add(cb);
    return () => this.perfListeners.delete(cb);
  };
  getPerf = (): { fps: number; triangles: number } => this.perf;
  /** continuously changing parameter values (sliders), ticked a few times a second */
  subscribeValues = (cb: () => void): (() => void) => {
    this.valueListeners.add(cb);
    return () => this.valueListeners.delete(cb);
  };
  /** 60fps 3D explode spatial projection feed for lightweight overlay positioning without global React re-renders */
  subscribeExplodeFrame = (cb: (frame: ExplodeOverlayFrame | null) => void): (() => void) => {
    this.explodeFrameListeners.add(cb);
    return () => this.explodeFrameListeners.delete(cb);
  };
  /** Current computed 3D explode scene (used by ExplodePanel readout & hit-testing) */
  getExplodeScene = (): ExplodeScene | null => this.lastExplodeScene;
  private isDarkStage(): boolean {
    return this.snap.stageBg === 'dark' || (this.snap.stageBg === 'grid' && this.snap.theme === 'dark');
  }
  private getPassPlan(rig: Model['rig']): PassPlan {
    if (this.cachedPlanRig !== rig || !this.cachedPlan) {
      this.cachedPlanRig = rig;
      this.cachedPlan = planPasses(rig.parts);
    }
    return this.cachedPlan;
  }

  private static readonly PART_CACHE_MAX = 180;
  private getCachedPart(hash: string | undefined): { blob?: Blob; canvas?: HTMLCanvasElement; raw: RawImage } | undefined {
    if (!hash || hash.length < 32) return undefined;
    const hit = this.partCache.get(hash);
    if (!hit) return undefined;
    // Refresh LRU recency
    this.partCache.delete(hash);
    this.partCache.set(hash, hit);
    return hit;
  }
  private setCachedPart(hash: string | undefined, entry: { blob?: Blob; canvas?: HTMLCanvasElement; raw: RawImage }): void {
    if (!hash || hash.length < 32) return;
    this.partCache.delete(hash);
    this.partCache.set(hash, entry);
    if (this.partCache.size > Studio.PART_CACHE_MAX) {
      const oldest = this.partCache.keys().next().value;
      if (oldest !== undefined) this.partCache.delete(oldest);
    }
  }
  private rememberModelTextures(
    parts: { hash?: string; id: string }[],
    model: Model,
    fetchedById?: Map<string, { blob?: Blob; hash?: string; raw: RawImage }>,
  ): boolean {
    const partById = new Map(model.parts.map((p) => [p.id, p]));
    let matchedSaved = 0;
    for (const p of parts) {
      const canvas = model.textures.get(p.id);
      if (!canvas) continue;
      const modelPart = partById.get(p.id);
      const fetched = fetchedById?.get(p.id);
      // Only attach cached original blob/hash when reopen guards did not modify this part's pixels.
      const unmodified = !fetched || (!!modelPart && modelPart.image === fetched.raw);
      if (!unmodified) continue;
      if (p.hash && p.hash.length >= 32) {
        const entry = this.partCache.get(p.hash);
        if (entry && !entry.canvas) entry.canvas = canvas;
      }
      const blob = fetched?.blob ?? (p.hash ? this.partCache.get(p.hash)?.blob : undefined);
      const validHash = p.hash && SHA256_HEX.test(p.hash) ? p.hash : undefined;
      if (blob) {
        this.textureBlobs.set(canvas, { blob, ...(validHash ? { hash: validHash } : {}) });
      }
      if (validHash) {
        this.savedCanvases.add(canvas);
        matchedSaved++;
      }
    }
    return model.parts.length > 0 && matchedSaved === model.parts.length;
  }
  private setStageLoading(seq: number, state: StageLoadingState | null): void {
    if (seq !== this.loadSeq) return;
    this.set({ stageLoading: state });
  }

  private async fetchDecodedParts(
    id: string,
    parts: { file: string; hash?: string; id: string }[],
    version: number | undefined,
    draft: boolean,
    lookId?: string,
    onProgress?: (done: number, total: number) => void,
  ): Promise<{
    entries: { image: RawImage; name: string }[];
    fetchedById: Map<string, { blob?: Blob; hash?: string; raw: RawImage }>;
    textures: Map<string, HTMLCanvasElement>;
  }> {
    const textures = new Map<string, HTMLCanvasElement>();
    const fetchedById = new Map<string, { blob?: Blob; hash?: string; raw: RawImage }>();
    const total = parts.length;
    let done = 0;
    onProgress?.(0, total);
    const entries = await mapConcurrent(parts, FILE_FETCH_CONCURRENCY, async (p) => {
      const hit = this.getCachedPart(p.hash);
      if (hit) {
        if (hit.canvas) textures.set(p.id, hit.canvas);
        fetchedById.set(p.id, { blob: hit.blob, hash: p.hash, raw: hit.raw });
        onProgress?.(++done, total);
        return { image: hit.raw, name: p.file };
      }
      const blob = await fetchProjectFile(id, p.file, version, draft, lookId, p.hash);
      const raw = await blobToRaw(blob, 4096);
      this.setCachedPart(p.hash, { blob, raw });
      fetchedById.set(p.id, { blob, hash: p.hash, raw });
      onProgress?.(++done, total);
      return { image: raw, name: p.file };
    });
    return { entries, fetchedById, textures };
  }

  /** Reuses existing part canvases (and their cached encoded blobs/hashes) whenever a part's RawImage reference did not change. */
  private reusePartTextures(prev: Model, nextParts: readonly Part[]): Map<string, HTMLCanvasElement> {
    const prevById = new Map(prev.parts.map((p) => [p.id, p]));
    const reused = new Map<string, HTMLCanvasElement>();
    for (const p of nextParts) {
      if (prevById.get(p.id)?.image === p.image) {
        const tex = prev.textures.get(p.id);
        if (tex) reused.set(p.id, tex);
      }
    }
    return reused;
  }

  /** Merges a freshly assembled split model against the previous model of the same look so untouched parts keep their textures and hashes. */
  private mergeSplitModel(prev: Model | null | undefined, next: Model, changedLayerIds?: readonly string[]): Model {
    if (!prev || prev.canvas.width !== next.canvas.width || prev.canvas.height !== next.canvas.height) return next;
    const merged = mergeIncrementalSplitParts(prev.parts, next.parts, changedLayerIds);
    if (merged.reusedIds.size === 0) return next;
    const textures = new Map<string, HTMLCanvasElement>();
    for (const id of merged.reusedIds) {
      const tex = prev.textures.get(id);
      if (tex) textures.set(id, tex);
    }
    for (const p of merged.parts) {
      if (!textures.has(p.id)) {
        const tex = next.textures.get(p.id);
        if (tex) textures.set(p.id, tex);
      }
    }
    return makeModel(next.name, next.source, merged.parts, next.layout, next.owner, next.mode, next.notes, textures);
  }

  /** Estimates how many part/thumbnail files still need uploading before `compose()` + hash-check finishes. */
  private estimatePendingUploads(): number {
    const all = this.looksWithModels();
    let count = 0;
    for (const l of all) {
      let lookDirty = false;
      for (const p of l.model.parts) {
        const canvas = l.model.textures.get(p.id);
        const cached = canvas ? this.textureBlobs.get(canvas) : undefined;
        const knownSaved = !!canvas && (!!cached?.hash || this.savedCanvases.has(canvas));
        if (!knownSaved) {
          count++;
          lookDirty = true;
        }
      }
      if (lookDirty || !this.modelThumbs.get(l.model)?.hash) count++;
    }
    return count;
  }

  /** Marks all current look canvases as persisted so later incremental edits estimate remaining uploads accurately. */
  private markModelsSaved(all: readonly { model: Model }[], thumbBlob?: Blob, thumbHash?: string | null): void {
    for (const l of all) {
      for (const canvas of l.model.textures.values()) this.savedCanvases.add(canvas);
    }
    const first = all[0]?.model;
    if (first && thumbBlob) {
      const validHash = thumbHash && SHA256_HEX.test(thumbHash) ? thumbHash : undefined;
      this.modelThumbs.set(first, { blob: thumbBlob, ...(validHash ? { hash: validHash } : {}) });
    }
  }

  private set(patch: Partial<Snapshot>): void {
    if (patch.unsaved) this.editRev++;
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (this.undo()) e.preventDefault();
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        if (this.redo()) e.preventDefault();
      }
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('keydown', onKeyDown);
    this.resize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => this.resize());
      ro.observe(canvas);
    }
    let last = performance.now();
    this.fpsAt = last;
    let paused = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const loop = (now: number) => {
      if (this.disposed || paused) {
        this.raf = 0;
        return;
      }
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (!ro) this.resize();
      const v = this.stressPoseOverride ? this.stressPoseOverride.params : this.controller.update(dt);
      const m = this.snap.model;
      if (m && this.renderer) {
        const ph = this.stressPoseOverride
          ? this.stressPoseOverride.phys
          : this.physics.step(dt, m.rig.physics, v, this.controller.toggles.physics, this.controller.settings);
        let explodeOpt: Parameters<MeshRenderer['render']>[2]['explode'] = null;
        if (this.snap.explode) {
          const ease = 1 - Math.exp(-Math.max(dt, 0.001) * 11);
          this.animExplodeAmount += (this.snap.explodeAmount - this.animExplodeAmount) * ease;
          if (Math.abs(this.snap.explodeAmount - this.animExplodeAmount) < 0.0005) {
            this.animExplodeAmount = this.snap.explodeAmount;
          }
          const tw = explodeAxisWeights(this.snap.explodeAxis);
          this.animAxisWeights.x += (tw.x - this.animAxisWeights.x) * ease;
          this.animAxisWeights.y += (tw.y - this.animAxisWeights.y) * ease;
          this.animAxisWeights.z += (tw.z - this.animAxisWeights.z) * ease;
          if (this.orbitTarget) {
            const camEase = 1 - Math.exp(-Math.max(dt, 0.001) * 10);
            const dYaw = Math.atan2(
              Math.sin(this.orbitTarget.yaw - this.orbit.yaw),
              Math.cos(this.orbitTarget.yaw - this.orbit.yaw),
            );
            const dPitch = this.orbitTarget.pitch - this.orbit.pitch;
            this.orbit.yaw += dYaw * camEase;
            this.orbit.pitch += dPitch * camEase;
            if (Math.abs(dYaw) < 0.002 && Math.abs(dPitch) < 0.002) {
              this.orbit.yaw = this.orbitTarget.yaw;
              this.orbit.pitch = this.orbitTarget.pitch;
              this.orbitTarget = null;
            }
          }
          const darkStage = this.isDarkStage();
          const focusId = this.snap.explodeHover ?? this.snap.explodeFocus;
          explodeOpt = {
            amount: this.animExplodeAmount,
            yaw: this.orbit.yaw,
            pitch: this.orbit.pitch,
            axis: this.snap.explodeAxis,
            axisWeights: { ...this.animAxisWeights },
            guides: this.snap.explodeGuides,
            focusStratum: focusId,
            darkStage,
          };
          const scene = buildExplodeScene(m.rig, this.getPassPlan(m.rig), explodeOpt, this.hidden, this.solo);
          this.lastExplodeScene = scene;
          if (this.explodeFrameListeners.size > 0 && this.canvas) {
            const frame: ExplodeOverlayFrame = {
              scene,
              view: this.view,
              canvasW: this.canvas.clientWidth,
              canvasH: this.canvas.clientHeight,
              darkStage,
              focusId,
              pinnedId: this.snap.explodeFocus,
            };
            for (const l of this.explodeFrameListeners) l(frame);
          }
        } else if (this.lastExplodeScene) {
          this.lastExplodeScene = null;
          for (const l of this.explodeFrameListeners) l(null);
        }
        this.renderer.render(v, ph, { view: this.view, mesh: this.snap.mesh, browOverlay: this.snap.browOverlay, hidden: this.hidden, opacity: this.opacity, solo: this.solo, explode: explodeOpt });
      } else if (this.renderer && this.blank) {
        // the work on the stage was deleted: one empty frame wipes the last picture
        this.blank = false;
        this.lastExplodeScene = null;
        for (const l of this.explodeFrameListeners) l(null);
        this.renderer.render(v, {}, { view: this.view, mesh: false, hidden: this.hidden, opacity: this.opacity, solo: null });
      }
      this.frames++;
      if (now - this.fpsAt >= 500) {
        const nextFps = Math.round((this.frames * 1000) / (now - this.fpsAt));
        const nextTris = this.renderer?.triangleCount ?? 0;
        if (nextFps !== this.perf.fps || nextTris !== this.perf.triangles) {
          this.perf = { fps: nextFps, triangles: nextTris };
          for (const l of this.perfListeners) l();
        }
        this.frames = 0;
        this.fpsAt = now;
      }
      if (++this.tick % 6 === 0) {
        if (this.valueListeners.size > 0) {
          const vals = this.controller.values;
          let changed = false;
          for (const k in vals) {
            if (Math.abs((vals[k] ?? 0) - (this.lastNotifiedValues[k] ?? NaN)) >= 0.002) {
              changed = true;
              break;
            }
          }
          if (changed) {
            this.lastNotifiedValues = { ...vals };
            for (const l of this.valueListeners) l();
          }
        }
        const act = this.controller.activeMotions();
        const cur = this.snap.playing;
        if (act.length !== cur.length || act.some((a, i) => a !== cur[i])) this.set({ playing: act });
      }
      this.raf = requestAnimationFrame(loop);
    };
    const onVisibility = () => {
      paused = document.visibilityState === 'hidden';
      if (paused) {
        if (this.raf) {
          cancelAnimationFrame(this.raf);
          this.raf = 0;
        }
      } else if (!this.disposed && !this.raf) {
        last = performance.now();
        this.frames = 0;
        this.fpsAt = last;
        this.raf = requestAnimationFrame(loop);
      }
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    if (!paused) this.raf = requestAnimationFrame(loop);
    const self = this;
    (window as unknown as Record<string, unknown>).__live2d = {
      controller: self.controller,
      studio: self,
      get model() { return self.snap.model; },
      get values() { return self.controller.values; },
      get fps() { return self.perf.fps; },
    };
    return () => {
      this.disposed = true;
      cancelAnimationFrame(this.raf);
      ro?.disconnect();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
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

  private stageBottomInset = 0;

  /** Reserves bottom viewport space (e.g. an open mobile drawer) so `fitView` frames the character in the visible upper area. */
  setStageBottomInset = (px: number): void => {
    const next = Math.max(0, Math.round(px));
    if (next === this.stageBottomInset) return;
    this.stageBottomInset = next;
    if (this.snap.model) this.fitView();
  };

  fitView = (): void => {
    if (!this.canvas || !this.renderer) return;
    const availH = Math.max(160, this.canvas.clientHeight - this.stageBottomInset);
    this.view = framedView(this.snap.model?.rig ?? null, this.canvas.clientWidth, availH, this.snap.framing);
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
  /** the 3D 拆层 camera: dragging orbits it */
  private orbit = explodeCameraPreset('z', 'perspective');
  private orbitTarget: { yaw: number; pitch: number } | null = null;
  private animExplodeAmount = 0;
  private animAxisWeights: ExplodeAxisWeights = { x: 0, y: 0, z: 1 };
  private orbiting = false;
  private panning = false;
  private last = { x: 0, y: 0 };
  private downAt = { x: 0, y: 0 };
  // touch: one finger taps (jump) or orbits in 3D explode; two fingers pinch to zoom and drag to pan
  private touches = new Map<number, { x: number; y: number }>();
  private gesture = false;
  private pinch(): { cx: number; cy: number; d: number } {
    const [a, b] = [...this.touches.values()];
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }
  onPointerMove = (e: PointerEvent): void => {
    const c = this.canvas!;
    const r = c.getBoundingClientRect();
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      const before = this.touches.size >= 2 ? this.pinch() : null;
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (before) {
        this.orbiting = false;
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
    if (this.orbiting) {
      this.orbitTarget = null;
      if (this.snap.explodePreset !== null || this.snap.explodeView !== null) {
        this.set({ explodePreset: null, explodeView: null });
      }
      this.orbit.yaw += (e.clientX - this.last.x) * 0.008;
      this.orbit.pitch = Math.max(-1.48, Math.min(1.48, this.orbit.pitch + (e.clientY - this.last.y) * 0.008));
      this.last = { x: e.clientX, y: e.clientY };
      return;
    }
    if (this.panning) {
      this.view.tx += e.clientX - this.last.x;
      this.view.ty += e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      return;
    }
    if (this.snap.explode && this.lastExplodeScene && e.pointerType !== 'touch') {
      const hit = hitTestExplodeStratum(this.lastExplodeScene, this.view, e.clientX - r.left, e.clientY - r.top);
      const nextHover = hit?.id ?? null;
      if (nextHover !== this.snap.explodeHover) this.set({ explodeHover: nextHover });
    }
    this.controller.pointer = {
      x: Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2)),
      y: Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2)),
    };
  };
  onPointerLeave = (): void => {
    if (!this.panning) this.controller.pointer = null;
    if (this.snap.explodeHover !== null) this.set({ explodeHover: null });
  };
  onPointerDown = (e: PointerEvent): void => {
    this.canvas!.setPointerCapture(e.pointerId);
    this.downAt = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.touches.size >= 2) {
        this.gesture = true;
        this.orbiting = false;
      } else if (this.snap.explode) {
        this.orbiting = true;
        this.last = { x: e.clientX, y: e.clientY };
      }
    }
    if (e.button === 0 && e.pointerType !== 'touch' && this.snap.explode) {
      this.orbiting = true;
      this.last = { x: e.clientX, y: e.clientY };
    }
    if (e.button === 2) {
      this.panning = true;
      this.last = { x: e.clientX, y: e.clientY };
    }
  };
  onPointerUp = (e: PointerEvent): void => {
    this.panning = false;
    const moved = Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y);
    const wasOrbit = this.orbiting && moved >= 4;
    this.orbiting = false;
    const wasGesture = this.gesture;
    if (this.touches.delete(e.pointerId) && this.touches.size === 0) this.gesture = false;
    if (this.snap.explode && e.button === 0 && !wasGesture && !wasOrbit && moved < 4 && this.lastExplodeScene && this.canvas) {
      const r = this.canvas.getBoundingClientRect();
      const hit = hitTestExplodeStratum(this.lastExplodeScene, this.view, e.clientX - r.left, e.clientY - r.top);
      const nextFocus = hit ? (this.snap.explodeFocus === hit.id ? null : hit.id) : null;
      if (nextFocus !== this.snap.explodeFocus) this.set({ explodeFocus: nextFocus });
      return;
    }
    if (e.button === 0 && !wasGesture && !wasOrbit && !this.snap.explode && moved < 4 && !this.touchAt(e.clientX, e.clientY)) this.controller.triggerMotion('jump');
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
      this.undoStack = [];
      this.redoStack = [];
    }
    // any change makes the stored draft out of date until the next autosave
    this.set({ model: m, modelId: ++this.modelId, unsaved, draftAt: null, canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0, ...(keepState ? {} : { expression: 'normal', hidden: this.hidden, opacity: this.opacity, solo: null, explodeHover: null, explodeFocus: null, projectId: null, projectName: '', draftId: null, draftAt: null }) });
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

  /** The user's answer to the unsaved-model prompt: save to project, export first, drop it, or keep working. */
  resolveLoad = async (choice: 'save' | 'export' | 'discard' | 'cancel'): Promise<void> => {
    const run = this.pendingLoad;
    this.pendingLoad = null;
    this.set({ confirmLoad: false });
    if (choice === 'cancel' || !run) return;
    if (choice === 'save') {
      const m = this.snap.model;
      if (!m) return;
      const ok = await this.saveProject(this.snap.projectName || m.name);
      if (!ok) return;
    } else if (choice === 'export') {
      await this.exportZip();
    }
    await run();
  };

  private async guard(
    label: string,
    fn: (seq: number) => Promise<Model> | Model,
    openInspector: boolean,
    pristine = false,
    after?: (m: Model) => void,
    hintName?: string,
  ): Promise<void> {
    const seq = ++this.loadSeq;
    this.pendingHydrate = null;
    this.hasSplitMeta = false;
    this.userSwitchedLook = false;
    this.removedLookIds.clear();
    this.heldSplit = null;
    this.pendingSplit = null;
    this.pendingLooks = [];
    this.pendingLookName = '';
    this.pendingPrimaryLookId = 'main';
    this.set({ loading: true, splitLoading: null, stageLoading: { done: 0, ...(hintName ? { name: hintName } : {}), phase: 'meta', total: 0 } });
    await (typeof requestAnimationFrame === 'function' ? new Promise<void>((r) => requestAnimationFrame(() => r())) : Promise.resolve());
    if (seq !== this.loadSeq) return;
    try {
      const m = await fn(seq);
      if (seq !== this.loadSeq) return;
      this.splitToken++;
      this.lookPending = null;
      this.lookReplace = false;
      this.activeSplitLookId = null;
      this.splitInvalidated = false;
      this.setModel(m, true, !pristine);
      this.set({ loadRev: this.snap.loadRev + 1 });
      this.pack.reset();
      this.resetLooks(false);
      after?.(m);
      this.say(`${t('done')}: ${label || m.name} (${m.parts.length} ${t('parts')})`);
      if (openInspector) this.set({ inspector: true });
    } catch (e) {
      if (seq !== this.loadSeq) return;
      const msg = (e as Error).message;
      this.say(`${t('failed')}: ${msg === 'noForeground' ? t('noForeground') : msg}`);
    } finally {
      if (seq === this.loadSeq) this.set({ loading: false, stageLoading: null });
    }
  }

  /** Hydrates a built-in sample's raw split layers in the background after the stage renders so cold boot never stalls behind ~8 MB of split WebPs. */
  private startSampleSplitHydrate(seq: number, base: string, manifest: unknown): void {
    const split = (manifest as { split?: { layers?: unknown[]; source?: { file?: string } } } | null)?.split;
    if (!split?.source?.file || !Array.isArray(split.layers) || split.layers.length === 0) return;
    this.hasSplitMeta = true;
    const total = 1 + split.layers.length;
    if (seq === this.loadSeq && this.snap.model) {
      this.set({ splitLoading: { done: 0, total } });
    }
    const task = (async () => {
      // Yield one frame so the newly loaded WebGL stage paints cleanly before background split fetches begin.
      if (typeof requestAnimationFrame === 'function') {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        if (seq !== this.loadSeq || !this.snap.model) return;
      }
      const loaded = await readSampleSplit(base, manifest, (done, tot) => {
        if (seq !== this.loadSeq || !this.snap.model) return;
        this.set({ splitLoading: { done, total: tot } });
      });
      if (seq !== this.loadSeq || !this.snap.model) return;
      if (loaded) this.holdSplit(loaded);
      this.set({
        splitLoading: null,
        ...(loaded ? { splitReadyRev: this.snap.splitReadyRev + 1 } : {}),
      });
    })();
    this.pendingHydrate = task;
    void task.finally(() => {
      if (this.pendingHydrate === task) this.pendingHydrate = null;
    });
  }

  loadSample = (id?: string, hintName?: string): Promise<void> =>
    this.guardUnsaved(() => {
      let resolvedId: string | null = null;
      let resolvedBase = '';
      let resolvedManifest: PartManifest | null = null;
      return this.guard('sample', async (seq) => {
        const samples = await fetchSamples();
        const entry = samples.find((x) => x.id === id) ?? samples[0];
        resolvedId = entry.id;
        resolvedBase = entry.base;
        const displayName = hintName || (this.snap.lang === 'zh' && entry.nameZh ? entry.nameZh : entry.name);
        this.setStageLoading(seq, { done: 0, name: displayName, phase: 'meta', total: 0 });
        const manifest = (await fetch(`${entry.base}manifest.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null)) as PartManifest | null;
        resolvedManifest = manifest;
        const model = await loadLayeredFromUrl(entry.id, entry.base, {
          manifest,
          onProgress: (done, total) => {
            this.setStageLoading(seq, {
              done,
              name: displayName,
              phase: done >= total && total > 0 ? 'build' : 'parts',
              total,
            });
          },
        });
        return model;
      }, false, true, () => {
        const seq = this.loadSeq;
        this.loadedSampleId = resolvedId;
        this.rememberCurrentWork();
        if (resolvedBase && resolvedManifest) this.startSampleSplitHydrate(seq, resolvedBase, resolvedManifest);
      }, hintName);
    });
  loadImageFile = (f: File): Promise<void> => this.ask(() => this.guard(f.name, async () => { this.loadedSampleId = null; return splitLocal(f.name.replace(/\.[^.]+$/, ''), await blobToRaw(f)); }, true));
  loadLayered = (files: File[]): Promise<void> => this.ask(() => this.guard(files[0].name, () => { this.loadedSampleId = null; return importLayered(files); }, true));

  // ---- several looks under one character ---------------------------------------------------------------------------------
  /** the looks of the character: the first is the model the project is made of, the others are stored beside it; the one on the stage has no model here (it is the stage's) */
  private lookSet: { id: string; model: Model | null; name: string }[] = [];
  private pendingLooks: { id: string; model: Model; name: string }[] = [];
  private pendingLookName = '';
  private pendingPrimaryLookId = 'main';

  primaryLookId = (): string => this.lookSet[0]?.id ?? this.pendingPrimaryLookId ?? 'main';

  private resetLooks(clearPending = true): void {
    this.lookSet = [];
    if (clearPending) {
      this.pendingLooks = [];
      this.pendingLookName = '';
      this.pendingPrimaryLookId = 'main';
    }
    this.set({ lookId: clearPending ? 'main' : this.pendingPrimaryLookId, lookName: clearPending ? '' : this.pendingLookName, looks: [] });
  }
  private publishLooks(): void {
    this.set({ looks: this.lookSet.length > 1 ? this.lookSet.map((l) => ({ id: l.id, name: l.name })) : [] });
  }
  private ensureLooks(m: Model): void {
    if (this.lookSet.length === 0) this.lookSet = [{ id: this.pendingPrimaryLookId || 'main', model: null, name: this.pendingLookName || t('looks.main') }];
    void m;
  }

  /** Reads the other looks a saved work holds (one that cannot be read is left out: the work still opens). */
  private async readLooks(id: string, manifest: unknown, version: number | undefined, draft: boolean): Promise<{ id: string; model: Model; name: string }[]> {
    this.pendingLooks = [];
    if (!this.pendingLookName) this.pendingLookName = (manifest as { lookName?: string }).lookName ?? '';
    const list = (manifest as { looks?: (PartManifest & { id: string; name: string })[] }).looks;
    if (!Array.isArray(list)) return [];
    const out: ({ id: string; model: Model; name: string } | null)[] = [];
    // Load secondary looks one look at a time with bounded part concurrency so we never flood the network
    for (const l of list) {
      try {
        const lookParts = l.parts as { file: string; hash?: string; id: string }[];
        const rawLookThumb = (l as { thumb?: unknown }).thumb;
        const lookThumbHash = typeof rawLookThumb === 'string' && SHA256_HEX.test(rawLookThumb) ? rawLookThumb : undefined;
        const { entries, fetchedById, textures } = await this.fetchDecodedParts(id, lookParts, version, draft);
        const model = layeredModel(l.name, entries, l as unknown as PartManifest, { refine: false, textures });
        const allUnmodified = this.rememberModelTextures(lookParts, model, fetchedById);
        if (allUnmodified && lookThumbHash) {
          this.modelThumbs.set(model, { hash: lookThumbHash, source: { draft, id, name: `${l.id}-thumb.png`, version } });
        }
        out.push({ id: l.id, model, name: l.name });
      } catch (e) {
        console.warn('[live2d-studio] a look could not be read', e);
        out.push(null);
      }
    }
    const loaded = out.filter((x): x is NonNullable<typeof x> => !!x);
    this.pendingLooks = loaded;
    return loaded;
  }
  /** puts back the looks read with the work, once its first model is on the stage */
  private restoreLooks(): void {
    if (this.pendingLooks.length === 0) return;
    const primaryId = this.pendingPrimaryLookId || 'main';
    this.lookSet = [{ id: primaryId, model: null, name: this.pendingLookName || t('looks.main') }, ...this.pendingLooks.map((l) => ({ ...l }))];
    this.pendingLooks = [];
    this.set({ lookId: primaryId });
    this.publishLooks();
  }
  /** Merges secondary looks hydrated in the background into the active character without disrupting any user edits. */
  private attachHydratedLooks(loaded: { id: string; model: Model; name: string }[], targetLook?: string): void {
    if (!this.snap.model || loaded.length === 0) return;
    this.ensureLooks(this.snap.model);
    let added = false;
    for (const l of loaded) {
      if (this.removedLookIds.has(l.id) || this.lookSet.some((x) => x.id === l.id)) continue;
      this.lookSet.push({ ...l });
      added = true;
    }
    if (added) this.publishLooks();
    const primaryId = this.primaryLookId();
    if (targetLook && targetLook !== primaryId && !this.userSwitchedLook && this.snap.lookId === primaryId && this.lookSet.some((x) => x.id === targetLook)) {
      this.switchLook(targetLook);
    }
  }

  private showLook(m: Model, unsaved = this.snap.unsaved): void {
    this.physics.reset();
    this.controller.reset();
    this.hidden = new Set();
    this.opacity = new Map();
    this.solo = null;
    this.setModel(m, true, unsaved, true);
    this.set({ expression: 'normal', hidden: this.hidden, opacity: this.opacity, solo: null });
  }
  /** Shows another look of the character on the stage; her voice, lines and touch settings stay (they belong to her, not to a look). */
  switchLook = (id: string): void => {
    const m = this.snap.model;
    const to = this.lookSet.find((l) => l.id === id);
    const from = this.lookSet.find((l) => l.id === this.snap.lookId);
    if (!m || !to || !from || to === from || !to.model) return;
    this.userSwitchedLook = true;
    from.model = m;
    const next = to.model;
    to.model = null;
    this.set({ lookId: id });
    this.showLook(next);
    this.rememberCurrentWork();
  };
  /** Adds a model as another look of the character and shows it. */
  addLook = (m: Model, name?: string): string | null => {
    const cur = this.snap.model;
    if (!cur || this.lookSet.length >= 12) return null;
    this.userSwitchedLook = true;
    this.ensureLooks(cur);
    const from = this.lookSet.find((l) => l.id === this.snap.lookId)!;
    from.model = cur;
    const id = `l${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    this.lookSet.push({ id, model: null, name: name?.trim() || `${t('looks.look')} ${this.lookSet.length + 1}` });
    this.set({ lookId: id, unsaved: true });
    this.publishLooks();
    this.showLook(m);
    this.rememberCurrentWork();
    this.scheduleDraft();
    return id;
  };
  addLookFromImage = (f: File): Promise<void> => this.addLookFrom(f.name, async () => splitLocal(f.name.replace(/\.[^.]+$/, ''), await blobToRaw(f)));
  addLookFromLayers = (files: File[]): Promise<void> => this.addLookFrom(files[0].name, () => importLayered(files));
  private async addLookFrom(label: string, make: () => Promise<Model> | Model): Promise<void> {
    this.set({ loading: true, splitLoading: null, stageLoading: { done: 0, name: label.replace(/\.[^.]+$/, ''), phase: 'build', total: 0 } });
    try {
      const m = await make();
      this.addLook(m, label.replace(/\.[^.]+$/, ''));
      this.say(`${t('done')}: ${label}`);
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      this.set({ loading: false, stageLoading: null });
    }
  }
  renameLook = (id: string, name: string): void => {
    const trimmed = name.trim();
    if (!trimmed || !this.snap.model) return;
    if (this.lookSet.length === 0) {
      if (id !== (this.snap.lookId || 'main')) return;
      if (this.snap.lookName === trimmed) return;
      this.pendingLookName = trimmed;
      this.set({ lookName: trimmed, unsaved: true });
      this.scheduleDraft();
      return;
    }
    const l = this.lookSet.find((x) => x.id === id);
    if (!l || l.name === trimmed) return;
    l.name = trimmed;
    const isPrimary = this.lookSet[0]?.id === id;
    if (isPrimary) this.pendingLookName = trimmed;
    this.publishLooks();
    this.set({ ...(isPrimary ? { lookName: trimmed } : {}), unsaved: true });
    this.scheduleDraft();
  };
  removeLook = (id: string): void => {
    if (this.lookSet.length <= 1) return;
    const i = this.lookSet.findIndex((l) => l.id === id);
    if (i < 0) return;
    this.userSwitchedLook = true;
    this.removedLookIds.add(id);
    if (id === this.snap.lookId) this.switchLook(this.lookSet[i === 0 ? 1 : 0].id);
    this.lookSet = this.lookSet.filter((l) => l.id !== id);
    if (this.activeSplitLookId === id) this.invalidateActiveSplit(true);
    let nextLookName: string | undefined;
    if (i === 0 && this.lookSet[0]) {
      this.pendingLookName = this.lookSet[0].name;
      nextLookName = this.lookSet[0].name;
    }
    this.publishLooks();
    this.set({ ...(nextLookName !== undefined ? { lookName: nextLookName } : {}), unsaved: true });
    this.rememberCurrentWork();
    this.scheduleDraft();
  };
  /** Promotes a look to index 0 (the character's default look and primary cover model). */
  setDefaultLook = (id: string): void => {
    if (this.lookSet.length <= 1) return;
    const i = this.lookSet.findIndex((l) => l.id === id);
    if (i <= 0) return;
    const [picked] = this.lookSet.splice(i, 1);
    this.lookSet.unshift(picked);
    this.pendingPrimaryLookId = picked.id;
    this.pendingLookName = picked.name;
    if (this.activeSplitLookId !== picked.id) {
      this.heldSplit = null;
      this.pendingSplit = null;
      this.hasSplitMeta = false;
    }
    this.publishLooks();
    this.set({ lookName: picked.name, unsaved: true });
    this.rememberCurrentWork();
    this.scheduleDraft();
  };
  /** her own picture: the model her project is made of, whichever look is on the stage */
  characterModel = (): Model | null => this.looksWithModels()[0]?.model ?? null;
  /** the name of the look on the stage (custom name if renamed, or empty when on the default unnamed look) */
  currentLookName = (): string => {
    if (this.snap.looks.length) {
      const cur = this.snap.looks.find((l) => l.id === this.snap.lookId);
      if (!cur) return '';
      if (cur.id === this.snap.looks[0].id && !this.snap.lookName && cur.name === t('looks.main')) return '';
      return cur.name;
    }
    return this.snap.lookName;
  };
  /** the name she goes by when she has none of her own: the project's name, or that of her primary model */
  characterName = (): string => this.snap.projectName || this.looksWithModels()[0]?.model.name || '';
  /** the models of all looks, the one on the stage included, in order */
  looksWithModels(): { id: string; model: Model; name: string }[] {
    const m = this.snap.model;
    if (!m) return [];
    if (this.lookSet.length === 0) return [{ id: this.snap.lookId || this.pendingPrimaryLookId || 'main', model: m, name: this.snap.lookName || t('looks.main') }];
    return this.lookSet.map((l) => ({ id: l.id, model: l.model ?? m, name: l.name }));
  }

  /** Resolves a model's thumbnail blob + optional verified hash, reusing the stored server thumbnail when pixels did not change. */
  private async resolveModelThumb(model: Model, size?: number): Promise<{ blob: Blob; hash?: string }> {
    const cached = this.modelThumbs.get(model);
    if (cached?.blob) return { blob: cached.blob, ...(cached.hash ? { hash: cached.hash } : {}) };
    if (cached?.hash && cached.source) {
      try {
        const blob = await fetchProjectFile(cached.source.id, cached.source.name, cached.source.version, cached.source.draft);
        this.modelThumbs.set(model, { blob, hash: cached.hash, source: cached.source });
        return { blob, hash: cached.hash };
      } catch {
        // Fall through to regenerate thumbnail if remote fetch fails
      }
    }
    const blob = await projectThumbnail(model, size);
    this.modelThumbs.set(model, { blob });
    return { blob };
  }

  /** The pictures and manifest a save keeps for the work on the stage: the first look as the project's own parts, the other looks beside them. */
  private async compose(name: string): Promise<{ files: SaveFile[]; manifest: never; thumb: Blob; thumbHash?: string }> {
    if (this.pendingHydrate) await this.pendingHydrate;
    const all = this.looksWithModels();
    const first = all[0].model;
    const png = async (m: Model, prefix: string): Promise<SaveFile[]> => Promise.all(m.parts.map(async (p) => {
      const canvas = m.textures.get(p.id)!;
      const cached = this.textureBlobs.get(canvas);
      if (cached) {
        return { blob: cached.blob, ...(cached.hash ? { hash: cached.hash } : {}), name: `${prefix}${p.id}.png` };
      }
      const blob = new Blob([await canvasToPngBytes(canvas) as BlobPart], { type: 'image/png' });
      this.textureBlobs.set(canvas, { blob });
      return { blob, name: `${prefix}${p.id}.png` };
    }));
    const files: SaveFile[] = [...(await png(first, ''))];
    const looks: unknown[] = [];
    for (const l of all.slice(1)) {
      files.push(...(await png(l.model, `${l.id}-`)));
      const thumbFile = `${l.id}-thumb.png`;
      const lookThumb = await this.resolveModelThumb(l.model, 240);
      files.push({ blob: lookThumb.blob, ...(lookThumb.hash ? { hash: lookThumb.hash } : {}), name: thumbFile });
      looks.push({ ...projectManifest(l.model), id: l.id, name: l.name, parts: projectManifest(l.model).parts.map((p) => ({ ...p, file: `${l.id}-${p.file}` })), thumb: thumbFile });
    }
    const sp = this.splitFiles();
    const voice = this.pack.voiceFiles();
    files.push(
      ...sp.files,
      ...voice.files.map((v): SaveFile => {
        const hash = this.blobHashes.get(v.blob);
        return hash ? { ...v, hash } : v;
      }),
    );
    const manifest = { ...projectManifest({ ...first, name }), ...(sp.meta ? { split: sp.meta } : {}), ...(sp.crops ? { splitCrops: sp.crops } : {}), ...(sp.sourceFrame ? { splitSourceFrame: sp.sourceFrame } : {}), ...this.characterOf(), ...(voice.manifest.length ? { voice: voice.manifest } : {}), ...(all[0].id !== 'main' ? { lookId: all[0].id } : {}), ...(looks.length ? { lookName: all[0].name, looks } : this.snap.lookName ? { lookName: this.snap.lookName } : {}) };
    // Before any AI layer has landed (saving at 0/N when generation begins), use the clean original artwork as cover instead of the rough local cut.
    const rawSource = sp.meta?.layers.length === 0 ? sp.files.find((f) => f.name === 'split-source.png')?.blob : undefined;
    let thumb: Blob;
    let thumbHash: string | undefined;
    if (rawSource) {
      thumb = await blobThumbnail(rawSource).catch(() => projectThumbnail(first));
    } else {
      const resolved = await this.resolveModelThumb(first);
      thumb = resolved.blob;
      thumbHash = resolved.hash;
    }
    return { files, manifest: manifest as never, thumb, ...(thumbHash ? { thumbHash } : {}) };
  }

  /** Stores the model on the account (its part pictures and a record), as a new project or over the one it already is. */
  saveProject = async (name: string, note = ''): Promise<boolean> => {
    const m = this.snap.model;
    if (!m || this.activeSave) return false;
    // Wait for an in-flight rename triggered by input blur before saving so we never overwrite the new name with a stale snapshot.
    if (this.activeRename) {
      const prevName = this.snap.projectName;
      await this.activeRename.catch(() => undefined);
      if (this.snap.model !== m || this.activeSave) return false;
      if (name === prevName && this.snap.projectName) name = this.snap.projectName;
    }
    // Coalesce with an in-flight autosave so manual clicks never launch duplicate parallel uploads of the same model.
    if (this.activeDraft) {
      await this.activeDraft;
      if (this.snap.model !== m || this.activeSave) return false;
      if (this.snap.projectId && !this.snap.unsaved && !note && (!name || name === this.snap.projectName)) {
        this.say(`${t('projectSaved')}: ${this.snap.projectName}`);
        return true;
      }
    }
    if (this.snap.saving) return false;
    const editRev = this.editRev;
    const targetId = this.snap.projectId ?? this.snap.draftId ?? undefined;
    if (targetId && this.deletedIds.has(targetId)) return false;
    const allLooks = this.looksWithModels();
    this.set({ saving: { done: 0, total: this.estimatePendingUploads() } });
    const job = (async (): Promise<boolean> => {
      try {
        const c = await this.compose(name);
        if (targetId && this.deletedIds.has(targetId)) {
          this.set({ saving: null });
          return false;
        }
        const row = await saveProject({
          ...c,
          id: targetId,
          lookId: this.snap.lookId,
          name,
          note,
          onProgress: (done, total) => this.set({ saving: { done, total } }),
        });
        this.markModelsSaved(allLooks, c.thumb, row.thumb);
        this.clearDraftTimer();
        this.draftRetryCount = 0;
        // If the work was deleted while this save was in flight (even if another work has since opened on stage), clean it up so it does not resurrect.
        if (this.deletedIds.has(row.id) || (targetId && this.deletedIds.has(targetId)) || !this.snap.model) {
          await deleteProject(row.id).catch(() => undefined);
          await deleteDraft(row.id).catch(() => undefined);
          this.set({ projectsRev: this.snap.projectsRev + 1, saving: null });
          return false;
        }
        // User switched to another character while this explicit save ran: keep the saved record but do not overwrite the new stage's identity.
        if (this.snap.model !== m) {
          this.set({ projectsRev: this.snap.projectsRev + 1, saving: null });
          this.say(`${t('projectSaved')}: ${row.name}`);
          return true;
        }
        const changed = this.editRev !== editRev;
        this.set({
          projectId: row.id,
          projectName: row.name,
          projectsRev: this.snap.projectsRev + 1,
          saving: null,
          ...(changed ? {} : { draftAt: null, draftId: null, unsaved: false }),
        });
        this.loadedSampleId = null;
        this.rememberCurrentWork();
        if (changed) {
          if (this.flushAfterSave) {
            this.flushAfterSave = false;
            void this.flushDraft();
          } else {
            this.scheduleDraft();
          }
        } else {
          this.flushAfterSave = false;
        }
        this.say(`${t('projectSaved')}: ${row.name}`);
        return true;
      } catch (e) {
        this.set({ saving: null });
        this.say(`${t('failed')}: ${(e as Error).message}`);
        return false;
      }
    })();
    this.activeSave = job;
    try {
      return await job;
    } finally {
      if (this.activeSave === job) this.activeSave = null;
    }
  };

  // ---- the raw split kept with a work ----------------------------------------------------------------------------------
  /** set by the split panel: what is needed to open its split again (the picture it started from, the layers drawn, and their close-up crop geometries) */
  splitProvider: (() => { crops?: Record<string, CloseupGeom>; layers: { file: File; id: string }[]; source: Blob; sourceFrame?: Rect; tierId: string } | null) | null = null;
  /** a split read back from a saved work, waiting for the split panel to take it */
  pendingSplit: { geoms?: Record<string, CloseupGeom>; layers: Map<string, File>; layout?: SplitLayoutHint; source: Blob; sourceFrame?: Rect; tierId: string } | null = null;

  /** the split read from the work that is open, kept until the split panel has taken it over: an autosave in between must not drop it */
  private heldSplit: { crops?: Record<string, CloseupGeom>; layers: { file: File; id: string }[]; source: Blob; sourceFrame?: Rect; tierId: string } | null = null;

  private splitFiles(): { crops?: Record<string, CloseupGeom>; files: SaveFile[]; meta: SplitMeta | null; sourceFrame?: Rect } {
    const primaryLookId = this.lookSet[0]?.id ?? 'main';
    const liveBelongsToPrimary = !this.splitInvalidated && (!this.activeSplitLookId || this.activeSplitLookId === primaryLookId);
    const live = liveBelongsToPrimary ? this.splitProvider?.() : null;
    // a split with nothing drawn yet is kept too, unless a reopened work's stored split has not finished restoring into the panel yet
    const st = live && (live.layers.length > 0 || !this.heldSplit?.layers.length) ? live : this.heldSplit;
    if (!st) return { files: [], meta: null };
    const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_');
    const tag = (blob: Blob, name: string): SaveFile => {
      const hash = this.blobHashes.get(blob);
      return hash ? { blob, hash, name } : { blob, name };
    };
    return {
      ...(st.crops && Object.keys(st.crops).length > 0 ? { crops: st.crops } : {}),
      files: [tag(st.source, 'split-source.png'), ...st.layers.map((l) => tag(l.file, `split-${safe(l.id)}.png`))],
      meta: { layers: st.layers.map((l) => ({ file: `split-${safe(l.id)}.png`, id: l.id })), source: { file: 'split-source.png' }, tier: st.tierId },
      ...(st.sourceFrame ? { sourceFrame: st.sourceFrame } : {}),
    };
  }

  /** A work saved before its split was kept cannot go back to the split panel: say so once it is open. */
  private hintNoSplit(): void {
    if (this.snap.model && !this.pendingSplit && !this.hasSplitMeta) this.say(t('noSplitData'));
  }

  /** Keeps a split read from somewhere other than a saved work (a built-in sample) for the split panel; null clears it. */
  private holdSplit(split: { geoms?: Record<string, CloseupGeom>; layers: Map<string, File>; layout?: SplitLayoutHint; source: Blob; sourceFrame?: Rect; tierId: string } | null): void {
    this.pendingSplit = split;
    this.heldSplit = split
      ? {
          ...(split.geoms ? { crops: split.geoms } : {}),
          layers: [...split.layers].map(([id, file]) => ({ file, id })),
          source: split.source,
          ...(split.sourceFrame ? { sourceFrame: split.sourceFrame } : {}),
          tierId: split.tierId,
        }
      : null;
  }

  /** Reads the split kept with a saved work; an unreadable one is the same as none, so the work still opens. */
  private async readSplit(
    id: string,
    split: SplitMeta | undefined,
    version: number | undefined,
    draft: boolean,
    manifest?: unknown,
    seq?: number,
    onProgress?: (done: number, total: number) => void,
    lookId?: string,
  ): Promise<boolean> {
    if (seq === undefined) {
      this.pendingSplit = null;
      this.heldSplit = null;
    }
    if (!split) return false;
    const total = 1 + split.layers.length;
    let done = 0;
    try {
      const source = await fetchProjectFile(id, split.source.file, version, draft, lookId, (split.source as { hash?: string }).hash);
      if (seq !== undefined && seq !== this.loadSeq) return false;
      const sourceHash = (split.source as { hash?: string }).hash;
      if (sourceHash && SHA256_HEX.test(sourceHash)) this.blobHashes.set(source, sourceHash);
      onProgress?.(++done, total);
      const layers = new Map<string, File>();
      await mapConcurrent(split.layers, FILE_FETCH_CONCURRENCY, async (l) => {
        const blob = await fetchProjectFile(id, l.file, version, draft, lookId, (l as { hash?: string }).hash);
        if (seq !== undefined && seq !== this.loadSeq) return;
        const file = new File([blob], `${l.id}.png`, { type: 'image/png' });
        const layerHash = (l as { hash?: string }).hash;
        if (layerHash && SHA256_HEX.test(layerHash)) this.blobHashes.set(file, layerHash);
        layers.set(l.id, file);
        onProgress?.(++done, total);
      });
      if (seq !== undefined && seq !== this.loadSeq) return false;
      const geoms = splitCropsOf(manifest);
      const sourceFrame = splitSourceFrameOf(manifest);
      this.pendingSplit = { ...(geoms ? { geoms } : {}), layers, layout: layoutHintOf(manifest), source, ...(sourceFrame ? { sourceFrame } : {}), tierId: split.tier };
      this.heldSplit = { ...(geoms ? { crops: geoms } : {}), layers: [...layers].map(([id, file]) => ({ file, id })), source, ...(sourceFrame ? { sourceFrame } : {}), tierId: split.tier };
      return true;
    } catch (e) {
      console.warn('[live2d-studio] the saved split could not be read', e);
      return false;
    }
  }

  /** Hydrates secondary looks, raw split layers, and voice lines in the background so opening a character or historical version never stalls behind them. */
  private startBackgroundHydrate(seq: number, id: string, manifest: { looks?: unknown; lookName?: string; split?: SplitMeta; voice?: unknown }, version: number | undefined, draft: boolean, targetLook?: string): void {
    const looksTask = (async () => {
      const loaded = await this.readLooks(id, manifest, version, draft);
      if (seq !== this.loadSeq) return;
      this.attachHydratedLooks(loaded, targetLook);
    })();
    if (manifest.split && seq === this.loadSeq && this.snap.model) {
      this.set({ splitLoading: { done: 0, total: 1 + manifest.split.layers.length } });
    }
    const splitTask = (async () => {
      if (!manifest.split) return;
      const ok = await this.readSplit(id, manifest.split, version, draft, manifest, seq, (done, total) => {
        if (seq !== this.loadSeq || !this.snap.model) return;
        this.set({ splitLoading: { done, total } });
      });
      if (seq !== this.loadSeq || !this.snap.model) return;
      this.set({
        splitLoading: null,
        ...(ok ? { splitReadyRev: this.snap.splitReadyRev + 1 } : {}),
      });
    })();
    const voiceTask = this.readVoice(id, manifest, version, draft).then((l) => {
      if (seq !== this.loadSeq) return;
      if ((this.snap.projectId === id || this.snap.draftId === id) && l.length) this.pack.restoreLines(l);
    });
    const combined = Promise.all([looksTask, splitTask]).then(() => undefined);
    this.pendingHydrate = combined;
    void combined.finally(() => {
      if (this.pendingHydrate === combined) this.pendingHydrate = null;
    });
    void voiceTask;
  }

  // ---- autosaved drafts ------------------------------------------------------------------------------------------------
  private static readonly MAX_DRAFT_RETRIES = 3;
  private draftTimer: ReturnType<typeof setTimeout> | null = null;
  private draftsOn = false;
  private drafting = false;
  private draftRetryCount = 0;
  private activeSave: Promise<unknown> | null = null;
  private activeDraft: Promise<void> | null = null;
  private activeRename: Promise<unknown> | null = null;
  private flushAfterSave = false;
  /** ids deleted in this session; guards against in-flight saves/autosaves resurrecting a character after deletion */
  private deletedIds = new Set<string>();
  /** signed-in user id (null when signed out), used to scope remembered last character & look in localStorage */
  private activeUserId: string | null = null;
  /** sample id currently previewed on stage (null when a project, draft, or uploaded work is open) */
  private loadedSampleId: string | null = null;

  setActiveUser = (userId: string | null): void => {
    if (userId !== this.activeUserId) clearWorksCache();
    this.activeUserId = userId;
  };

  setBootLoading = (loading: boolean, name?: string): void => {
    if (!this.snap.model && (this.snap.loading !== loading || (loading && name && this.snap.stageLoading?.name !== name))) {
      this.set({
        loading,
        stageLoading: loading ? { done: 0, ...(name ? { name } : {}), phase: 'meta', total: 0 } : null,
      });
    }
  };

  private rememberCurrentWork(): void {
    const lookId = this.snap.lookId || 'main';
    if (this.snap.projectId) {
      writeLastWork(this.activeUserId, { id: this.snap.projectId, kind: 'project', lookId });
    } else if (this.snap.draftId) {
      writeLastWork(this.activeUserId, { id: this.snap.draftId, kind: 'draft', lookId });
    } else if (this.loadedSampleId) {
      writeLastWork(this.activeUserId, { id: this.loadedSampleId, kind: 'sample', lookId });
    }
  }

  /**
   * Restores the character and look the user was last editing.
   * When signed in with no saved preference (or if the remembered work was removed elsewhere), opens their most recently updated character;
   * falls back to the default built-in sample if none exist or loading fails.
   */
  restoreLastWork = async (userId: string | null): Promise<void> => {
    this.activeUserId = userId;
    const saved = readLastWork(userId);
    const cachedWorks = userId ? readWorksCache(userId) : null;
    const cachedName = saved && cachedWorks
      ? (cachedWorks.items.find((p) => p.id === saved.id)?.name ?? cachedWorks.drafts.find((d) => d.id === saved.id)?.name)
      : undefined;
    this.setBootLoading(true, cachedName);
    try {
      if (userId) {
        if (saved?.kind === 'sample') {
          await this.loadSample(saved.id);
          if (this.snap.model) return;
        } else {
          // Warm the samples index in the background so opening the character switcher does not wait for it later.
          void fetchSamples();
          // Speculatively prefetch the remembered character's manifest in parallel with the works list to save one full RTT.
          const prefetchedDraft = saved?.kind === 'draft' ? getDraft(saved.id).catch(() => null) : null;
          const prefetchedProject = saved?.kind === 'project' ? getProject(saved.id).catch(() => null) : null;
          let projectsOk = true;
          let draftsOk = true;
          const [projects, drafts] = await Promise.all([
            listProjects().catch(() => { projectsOk = false; return [] as Awaited<ReturnType<typeof listProjects>>; }),
            listDrafts().catch(() => { draftsOk = false; return [] as Awaited<ReturnType<typeof listDrafts>>; }),
          ]);
          if (projectsOk && draftsOk) writeWorksCache(userId, projects, drafts);
          const projIds = new Set(projects.map((p) => p.id));
          const draftIds = new Set(drafts.map((d) => d.id));
          if (saved && (saved.kind === 'project' || saved.kind === 'draft')) {
            const name = projects.find((p) => p.id === saved.id)?.name ?? drafts.find((d) => d.id === saved.id)?.name ?? cachedName;
            if (draftIds.has(saved.id)) {
              const detail = prefetchedDraft ? (await prefetchedDraft) ?? undefined : undefined;
              await this.openDraft(saved.id, projIds.has(saved.id), saved.lookId, { detail, name });
            } else if (projIds.has(saved.id)) {
              const detail = prefetchedProject ? (await prefetchedProject) ?? undefined : undefined;
              await this.openProject(saved.id, undefined, saved.lookId, { detail, name });
            }
          }
          if (this.snap.model) return;
          const newest = [
            ...projects.map((p) => ({ at: p.updatedAt, draft: draftIds.has(p.id), id: p.id, name: p.name, project: true })),
            ...drafts.filter((d) => !projIds.has(d.id)).map((d) => ({ at: d.updatedAt, draft: true, id: d.id, name: d.name, project: false })),
          ].sort((a, b) => (a.at < b.at ? 1 : -1))[0];
          if (newest) {
            const lookId = readLastLook(userId, newest.id);
            if (newest.draft) await this.openDraft(newest.id, newest.project, lookId, { name: newest.name });
            else await this.openProject(newest.id, undefined, lookId, { name: newest.name });
            if (this.snap.model) return;
          }
        }
      } else if (saved?.kind === 'sample') {
        await this.loadSample(saved.id);
        if (this.snap.model) return;
      }
    } catch (e) {
      console.warn('[live2d-studio] could not restore last character', e);
    }
    await this.loadSample();
  };

  /** Autosave runs only for a signed-in account in a space it may write to. */
  setDraftsEnabled = (on: boolean): void => {
    this.draftsOn = on;
    if (!on) this.clearDraftTimer();
    else this.scheduleDraft();
  };

  /** Called the moment AI layer generation starts so a brand-new work enters the character list immediately at 0/N (with the original artwork as cover). */
  startSplit = (token?: number): void => {
    if (!this.isSplitTokenActive(token)) return;
    if (!this.draftsOn || !this.snap.model || this.snap.projectId || this.snap.saving || this.snap.model.parts.length === 0) return;
    void this.saveProject(this.snap.projectName || this.snap.model.name);
  };

  /** Called right after a split batch or reassembly finishes so the result is saved immediately instead of waiting 30s. */
  settleSplit = (token?: number): void => {
    if (!this.isSplitTokenActive(token)) return;
    if (!this.draftsOn || !this.snap.model || !this.snap.unsaved || this.snap.model.parts.length === 0) return;
    if (this.snap.saving || this.drafting) {
      this.flushAfterSave = true;
      return;
    }
    void this.flushDraft();
  };

  private clearDraftTimer(): void {
    if (this.draftTimer) clearTimeout(this.draftTimer);
    this.draftTimer = null;
  }

  /** A little after the model last changed (the pictures of a model being split change in bursts), its draft is stored. */
  private scheduleDraft(delayMs?: number): void {
    this.clearDraftTimer();
    if (!this.draftsOn || !this.snap.model || !this.snap.unsaved || this.snap.model.parts.length === 0) return;
    if (delayMs === undefined) this.draftRetryCount = 0;
    this.draftTimer = setTimeout(() => void this.flushDraft(), delayMs ?? (this.snap.projectId ? 8_000 : 5_000));
  }

  /** Stores the draft now (also when the tab is hidden, so closing it right after a change loses nothing). */
  flushDraft = async (): Promise<void> => {
    this.clearDraftTimer();
    const m = this.snap.model;
    if (!this.draftsOn || !m || !this.snap.unsaved || m.parts.length === 0) return;
    if (this.drafting) {
      this.flushAfterSave = true;
      if (this.activeDraft) await this.activeDraft;
      return;
    }
    if (this.snap.saving) return;
    this.drafting = true;
    const editRev = this.editRev;
    const id = this.snap.projectId ?? this.snap.draftId ?? newProjectId();
    const isProject = !!this.snap.projectId;
    const name = this.snap.projectName || m.name;
    const allLooks = this.looksWithModels();
    const initialTotal = this.estimatePendingUploads();
    this.set({ saving: { auto: true, done: 0, total: initialTotal } });
    const onProgress = (done: number, total: number) => {
      if (this.drafting && this.snap.model === m) this.set({ saving: { auto: true, done, total } });
    };
    const job = (async () => {
      let failed = false;
      try {
        if (this.deletedIds.has(id)) return;
        const c = await this.compose(name);
        if (this.deletedIds.has(id)) return;
        // a work that is already saved is kept up to date in the work itself: the autosave replaces the autosave before it, never an explicit version
        if (isProject) {
          const row = await saveProject({ ...c, auto: true, id, name, onProgress });
          this.markModelsSaved(allLooks, c.thumb, row.thumb);
          // the work was deleted while this was saving: the autosave must not bring it back
          if (!this.snap.model || this.deletedIds.has(id)) {
            await deleteProject(id).catch(() => undefined);
            await deleteDraft(id).catch(() => undefined);
            this.set({ projectsRev: this.snap.projectsRev + 1 });
            return;
          }
          if (this.snap.model !== m) {
            this.set({ projectsRev: this.snap.projectsRev + 1 });
            return;
          }
          // changed again while this ran: it stays unsaved and the next autosave follows
          const changed = this.editRev !== editRev;
          this.draftRetryCount = 0;
          this.set({ projectId: row.id, projectName: row.name, projectsRev: this.snap.projectsRev + 1, ...(changed ? {} : { draftAt: null, draftId: null, unsaved: false }) });
          this.loadedSampleId = null;
          this.rememberCurrentWork();
          return;
        }
        const draftRow = await saveDraft({ ...c, id, name, onProgress });
        this.markModelsSaved(allLooks, c.thumb, draftRow?.thumb);
        // the work was deleted while this was saving: the draft just stored must not bring it back
        if (!this.snap.model || this.deletedIds.has(id)) {
          await deleteDraft(id).catch(() => undefined);
          this.set({ projectsRev: this.snap.projectsRev + 1 });
          return;
        }
        if (this.snap.model !== m) {
          this.set({ projectsRev: this.snap.projectsRev + 1 });
          return;
        }
        this.draftRetryCount = 0;
        // saved explicitly while this ran: the draft was just deleted by that save, so it must not be marked as stored
        if (this.snap.unsaved) {
          this.set({ draftAt: this.editRev === editRev ? Date.now() : null, draftId: this.snap.projectId ?? id, projectsRev: this.snap.projectsRev + 1 });
          this.loadedSampleId = null;
          this.rememberCurrentWork();
        }
      } catch (e) {
        failed = true;
        console.warn('[live2d-studio] autosave failed', e);
      } finally {
        if (this.snap.saving?.auto) this.set({ saving: null });
        this.drafting = false;
        if ((this.editRev !== editRev || this.snap.model !== m) && this.snap.unsaved) {
          this.draftRetryCount = 0;
          if (this.flushAfterSave) {
            this.flushAfterSave = false;
            void this.flushDraft();
          } else {
            this.scheduleDraft();
          }
        } else if (failed && this.snap.model === m && this.snap.unsaved && this.draftsOn && this.draftRetryCount < Studio.MAX_DRAFT_RETRIES) {
          this.flushAfterSave = false;
          const delay = 10_000 * 2 ** this.draftRetryCount;
          this.draftRetryCount++;
          this.scheduleDraft(delay);
        } else {
          this.flushAfterSave = false;
        }
      }
    })();
    this.activeDraft = job;
    try {
      await job;
    } finally {
      if (this.activeDraft === job) this.activeDraft = null;
    }
  };

  /** Opens an autosaved draft so work can go on from where it stopped. */
  openDraft = (id: string, ofProject = false, lookId?: string, opts?: { detail?: DraftDetail; name?: string }): Promise<void> =>
    this.guardUnsaved(() => {
      let loadedManifest: { looks?: unknown; lookName?: string; split?: SplitMeta; voice?: unknown } | null = null;
      return this.guard('', async (seq) => {
        const detail = opts?.detail ?? (await getDraft(id));
        loadedManifest = detail.manifest as { looks?: unknown; lookName?: string; split?: SplitMeta; voice?: unknown };
        this.pendingCharacter = (detail.manifest as { character?: unknown }).character;
        this.pendingLookName = (detail.manifest as { lookName?: string }).lookName ?? '';
        this.pendingPrimaryLookId = primaryLookIdOf(detail.manifest);
        this.hasSplitMeta = !!detail.manifest.split;
        const draftParts = detail.manifest.parts as { file: string; hash?: string; id: string }[];
        const draftThumbHash = detail.thumb && SHA256_HEX.test(detail.thumb) ? detail.thumb : undefined;
        const displayName = opts?.name || detail.name;
        const { entries, fetchedById, textures } = await this.fetchDecodedParts(id, draftParts, undefined, true, undefined, (done, total) => {
          this.setStageLoading(seq, { done, name: displayName, phase: done >= total && total > 0 ? 'build' : 'parts', total });
        });
        this.setStageLoading(seq, { done: draftParts.length, name: displayName, phase: 'build', total: draftParts.length });
        const model = layeredModel(detail.name, entries, detail.manifest as unknown as PartManifest, { refine: false, textures });
        const allUnmodified = this.rememberModelTextures(draftParts, model, fetchedById);
        if (allUnmodified && draftThumbHash) {
          this.modelThumbs.set(model, { hash: draftThumbHash, source: { draft: true, id, name: 'thumb.png' } });
        }
        return model;
      }, false, false, (m) => {
        const seq = this.loadSeq;
        this.loadedSampleId = null;
        this.restoreLooks();
        this.pack.restore(this.pendingCharacter, id);
        this.set({ draftAt: Date.now(), draftId: id, inspector: false, projectName: m.name, ...(ofProject ? { projectId: id } : {}) });
        const targetLook = lookId ?? readLastLook(this.activeUserId, id);
        if (targetLook && targetLook !== this.primaryLookId()) this.switchLook(targetLook);
        this.rememberCurrentWork();
        if (loadedManifest) this.startBackgroundHydrate(seq, id, loadedManifest, undefined, true, targetLook);
      }, opts?.name).then(() => this.hintNoSplit());
    });

  removeDraft = async (id: string): Promise<void> => {
    this.clearDraftTimer();
    this.deletedIds.add(id);
    try {
      await deleteDraft(id);
    } catch (e) {
      if (!isNotFoundError(e)) {
        this.deletedIds.delete(id);
        throw e;
      }
    }
    forgetLastWork(this.activeUserId, id);
    removeWorkFromCache(this.activeUserId, id);
    const wasOnStage = this.snap.draftId === id || this.snap.projectId === id;
    if (wasOnStage) this.clearStage();
    // Refresh character lists right away instead of blocking behind downloading the next character on stage.
    this.set({ projectsRev: this.snap.projectsRev + 1 });
    if (wasOnStage) void this.afterRemoval(id, this.modelId);
  };

  /** The work on the stage is gone: the stage shows the most recent of the others, and is empty only when none is left. */
  private async afterRemoval(removed: string, stageRev = this.modelId): Promise<void> {
    if (this.snap.model) {
      this.clearStage();
      stageRev = this.modelId;
    }
    try {
      const [projects, drafts] = await Promise.all([listProjects(), listDrafts()]);
      writeWorksCache(this.activeUserId, projects, drafts);
      // User already picked another character (or started creating one) while we were listing; do not overwrite their choice.
      if (this.modelId !== stageRev || this.snap.model) return;
      const ids = new Set(projects.map((p) => p.id));
      const next = [...projects.map((p) => ({ at: p.updatedAt, draft: drafts.some((d) => d.id === p.id), id: p.id, project: true })), ...drafts.filter((d) => !ids.has(d.id)).map((d) => ({ at: d.updatedAt, draft: true, id: d.id, project: false }))]
        .filter((x) => x.id !== removed && !this.deletedIds.has(x.id))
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
    this.loadSeq++;
    this.pendingHydrate = null;
    this.hasSplitMeta = false;
    this.blank = true;
    this.loadedSampleId = null;
    this.draftRetryCount = 0;
    this.clearDraftTimer();
    this.renderer?.setRig(null, new Map());
    this.pendingSplit = null;
    this.heldSplit = null;
    this.invalidateActiveSplit(false);
    this.resetLooks();
    this.hidden = new Set();
    this.opacity = new Map();
    this.solo = null;
    this.undoStack = [];
    this.redoStack = [];
    this.set({ canRedo: false, canUndo: false, draftAt: null, draftId: null, hidden: this.hidden, model: null, modelId: ++this.modelId, opacity: this.opacity, projectId: null, projectName: '', ...(this.snap.saving?.auto ? { saving: null } : {}), solo: null, splitCancelRev: this.snap.splitCancelRev + 1, splitLoading: null, unsaved: false });
  }

  /** Opens a saved project: its pictures come back from the account and the model is rebuilt from them. */
  openProject = (id: string, version?: number, lookId?: string, opts?: { detail?: ProjectDetail; name?: string }): Promise<void> =>
    this.guardUnsaved(() => {
      let loadedManifest: { looks?: unknown; lookName?: string; split?: SplitMeta; voice?: unknown } | null = null;
      return this.guard('', async (seq) => {
        const detail = opts?.detail ?? (await getProject(id, version));
        loadedManifest = detail.manifest as { looks?: unknown; lookName?: string; split?: SplitMeta; voice?: unknown };
        this.pendingCharacter = (detail.manifest as { character?: unknown }).character;
        this.pendingLookName = (detail.manifest as { lookName?: string }).lookName ?? '';
        this.pendingPrimaryLookId = primaryLookIdOf(detail.manifest);
        this.hasSplitMeta = !!detail.manifest.split;
        const projParts = detail.manifest.parts as { file: string; hash?: string; id: string }[];
        const projThumbHash = detail.thumb && SHA256_HEX.test(detail.thumb) ? detail.thumb : undefined;
        const displayName = opts?.name || detail.name;
        const { entries, fetchedById, textures } = await this.fetchDecodedParts(id, projParts, version, false, undefined, (done, total) => {
          this.setStageLoading(seq, { done, name: displayName, phase: done >= total && total > 0 ? 'build' : 'parts', total });
        });
        this.setStageLoading(seq, { done: projParts.length, name: displayName, phase: 'build', total: projParts.length });
        const model = layeredModel(detail.name, entries, detail.manifest as unknown as PartManifest, { refine: false, textures });
        const allUnmodified = this.rememberModelTextures(projParts, model, fetchedById);
        if (allUnmodified && projThumbHash) {
          this.modelThumbs.set(model, { hash: projThumbHash, source: { draft: false, id, name: 'thumb.png', version } });
        }
        return model;
      }, false, true, (m) => {
        const seq = this.loadSeq;
        this.loadedSampleId = null;
        this.restoreLooks();
        this.pack.restore(this.pendingCharacter, id);
        this.set({ inspector: false, projectId: id, projectName: m.name });
        const targetLook = lookId ?? (version === undefined ? readLastLook(this.activeUserId, id) : undefined);
        if (targetLook && targetLook !== this.primaryLookId()) this.switchLook(targetLook);
        this.rememberCurrentWork();
        if (loadedManifest) this.startBackgroundHydrate(seq, id, loadedManifest, version, false, targetLook);
      }, opts?.name).then(() => this.hintNoSplit());
    });

  /**
   * Opens one historical version of a single look (`形象`) on the currently open character without touching other looks,
   * character name/profile, voice, lines, or touch settings.
   */
  openLookVersion = (id: string, lookId: string, version: number, opts?: { skipGuard?: boolean }): Promise<void> => {
    const run = async (): Promise<void> => {
      if (this.snap.projectId !== id || !this.snap.model) {
        await this.openProject(id, undefined, lookId);
        if (this.snap.projectId !== id || !this.snap.model) return;
      }
      if (this.pendingHydrate) await this.pendingHydrate;
      const seq = ++this.loadSeq;
      const hintName = this.snap.projectName || undefined;
      this.set({ loading: true, splitLoading: null, stageLoading: { done: 0, ...(hintName ? { name: hintName } : {}), phase: 'meta', total: 0 } });
      try {
        const detail = await getProject(id, version, lookId);
        if (seq !== this.loadSeq) return;
        const projParts = detail.manifest.parts as { file: string; hash?: string; id: string }[];
        const displayName = this.snap.projectName || detail.name;
        const { entries, fetchedById, textures } = await this.fetchDecodedParts(id, projParts, version, false, lookId, (done, total) => {
          this.setStageLoading(seq, { done, name: displayName, phase: done >= total && total > 0 ? 'build' : 'parts', total });
        });
        if (seq !== this.loadSeq) return;
        this.setStageLoading(seq, { done: projParts.length, name: displayName, phase: 'build', total: projParts.length });
        const nextModel = layeredModel(displayName, entries, detail.manifest as unknown as PartManifest, { refine: false, textures });
        this.rememberModelTextures(projParts, nextModel, fetchedById);
        if (seq !== this.loadSeq) return;

        const curModel = this.snap.model;
        if (curModel && this.snap.lookId !== lookId) {
          this.ensureLooks(curModel);
          const from = this.lookSet.find((l) => l.id === this.snap.lookId);
          const to = this.lookSet.find((l) => l.id === lookId);
          if (from && to) {
            this.userSwitchedLook = true;
            from.model = curModel;
            to.model = null;
            this.set({ lookId });
          }
        }
        this.showLook(nextModel, false);
        this.rememberCurrentWork();

        const isPrimary = lookId === this.primaryLookId();
        if (isPrimary) {
          this.hasSplitMeta = !!detail.manifest.split;
          if (detail.manifest.split) {
            const split = detail.manifest.split;
            this.set({ splitLoading: { done: 0, total: 1 + split.layers.length } });
            const splitTask = (async () => {
              const ok = await this.readSplit(id, split, version, false, detail.manifest, seq, (done, total) => {
                if (seq !== this.loadSeq || !this.snap.model) return;
                this.set({ splitLoading: { done, total } });
              }, lookId);
              if (seq !== this.loadSeq || !this.snap.model) return;
              this.set({
                splitLoading: null,
                ...(ok ? { splitReadyRev: this.snap.splitReadyRev + 1 } : {}),
              });
            })();
            this.pendingHydrate = splitTask;
            void splitTask.finally(() => {
              if (this.pendingHydrate === splitTask) this.pendingHydrate = null;
            });
          } else {
            this.pendingSplit = null;
            this.heldSplit = null;
          }
        }
        this.say(`${t('done')}: ${this.currentLookName() || displayName} v${version} (${nextModel.parts.length} ${t('parts')})`);
      } catch (e) {
        if (seq !== this.loadSeq) return;
        this.say(`${t('failed')}: ${(e as Error).message}`);
      } finally {
        if (seq === this.loadSeq) this.set({ loading: false, stageLoading: null });
      }
    };
    return opts?.skipGuard ? run() : this.guardUnsaved(run);
  };

  removeProject = async (id: string): Promise<void> => {
    this.clearDraftTimer();
    this.deletedIds.add(id);
    try {
      await deleteProject(id);
    } catch (e) {
      if (!isNotFoundError(e)) {
        this.deletedIds.delete(id);
        throw e;
      }
    }
    // an autosave that was already running when the work was deleted would store it again; the draft of this id goes too
    await deleteDraft(id).catch(() => undefined);
    forgetLastWork(this.activeUserId, id);
    removeWorkFromCache(this.activeUserId, id);
    const wasOnStage = this.snap.projectId === id || this.snap.draftId === id;
    if (wasOnStage) this.clearStage();
    // Refresh character lists right away instead of blocking behind downloading the next character on stage.
    this.set({ projectsRev: this.snap.projectsRev + 1 });
    if (wasOnStage) void this.afterRemoval(id, this.modelId);
  };

  /** Renames a saved project and keeps the active stage, model name, pack profile name, and works cache in sync. */
  renameProject = async (id: string, name: string): Promise<ProjectRow> => {
    const trimmed = name.trim();
    const job = (async (): Promise<ProjectRow> => {
      const row = await renamePlatformProject(id, trimmed);
      const nextName = row.name || trimmed;
      renameWorkInCache(this.activeUserId, id, nextName);
      if (this.snap.projectId === id || this.snap.draftId === id) {
        const primary = this.characterModel();
        if (primary) primary.name = nextName;
        if (this.snap.model && this.snap.model === primary) this.snap.model.name = nextName;
        if (this.pack.get().profile.name.trim()) this.pack.syncProfileName(nextName);
        this.set({ projectName: nextName, projectsRev: this.snap.projectsRev + 1 });
        if (this.snap.draftId === id || this.snap.unsaved) this.scheduleDraft();
      } else {
        this.touchProjects();
      }
      return row;
    })();
    this.activeRename = job;
    try {
      return await job;
    } finally {
      if (this.activeRename === job) this.activeRename = null;
    }
  };

  /** Renames the active character from the character panel, syncing saved project name and draft/model name. */
  renameCharacter = async (name: string): Promise<void> => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (this.snap.projectId) {
      if (trimmed !== this.snap.projectName) {
        try {
          const row = await this.renameProject(this.snap.projectId, trimmed);
          this.pack.syncProfileName(row.name || trimmed);
        } catch (e) {
          this.pack.syncProfileName(this.snap.projectName);
          throw e;
        }
      } else {
        this.pack.syncProfileName(trimmed);
      }
      return;
    }
    const primary = this.characterModel();
    if (primary) primary.name = trimmed;
    if (this.snap.model && this.snap.model === primary) this.snap.model.name = trimmed;
    this.pack.syncProfileName(trimmed);
    if (this.snap.projectName !== trimmed) {
      this.set({ projectName: trimmed, unsaved: true });
      this.scheduleDraft();
    }
  };

  /** Tells the lists a project changed (a version was added, restored or removed). */
  touchProjects = (): void => this.set({ projectsRev: this.snap.projectsRev + 1 });

  /**
   * Flushes any pending autosave before replacing the work on stage when signed in; falls back to asking only when signed out
   * or when autosaving could not store the changes.
   */
  private guardUnsaved = async (run: () => Promise<void> | void): Promise<void> => {
    if (this.draftsOn && this.snap.model && this.snap.unsaved) {
      if (this.activeSave) await this.activeSave;
      if (this.activeDraft) await this.activeDraft;
      if (this.snap.model && this.snap.unsaved && !this.snap.saving) await this.flushDraft();
      if (this.snap.model && this.snap.unsaved && this.snap.draftAt === null && this.snap.model.parts.length > 0) {
        await this.confirmReplace(run);
        return;
      }
    }
    if (this.draftsOn) { await run(); return; }
    await this.confirmReplace(run);
  };

  /**
   * Starting a new work (a split from the gallery, an upload, a generated picture). Works are the top level, so the one on the stage is not
   * thrown away: when autosave is on its changes are stored as a draft first and the new work starts at once. Without autosave (signed out,
   * or no write access) nothing keeps the old one, so it still asks.
   */
  startNewWork = (run: () => Promise<void> | void): Promise<void> => this.guardUnsaved(run);

  /** Runs `run` now, or first asks what to do with a model that was never exported. */
  confirmReplace = (run: () => Promise<void> | void): Promise<void> => this.ask(async () => { await run(); });

  /** Puts the layers of a split in progress on the stage, keeping the pose; the first one also fits the view. */
  /** set when the split being made is another look of the character: its first assembly is added as that look instead of replacing her */
  private lookPending: string | null = null;
  /** or it re-splits the look on the stage: the first assembly takes its place and the character stays */
  private lookReplace = false;
  /** monotonic token for the active split session; invalidated when another split starts, stage clears, or the target look is deleted */
  private splitToken = 0;
  /** the look id that the active split session belongs to (`null` while waiting for `addLook` to create it) */
  private activeSplitLookId: string | null = null;
  /** true after the active split's target look was deleted or stage cleared, rejecting late un-tokened assemblies too */
  private splitInvalidated = false;

  private isSplitTokenActive(token?: number): boolean {
    return token !== undefined ? token === this.splitToken : !this.splitInvalidated;
  }

  private invalidateActiveSplit(notifyUi = true): void {
    this.splitToken++;
    this.lookPending = null;
    this.lookReplace = false;
    this.activeSplitLookId = null;
    this.splitInvalidated = true;
    if (notifyUi) this.set({ splitCancelRev: this.snap.splitCancelRev + 1 });
  }

  /** True when the active split session belongs to the look currently shown on the stage. */
  isSplitForCurrentLook = (): boolean =>
    !this.splitInvalidated && (!this.activeSplitLookId || this.activeSplitLookId === this.snap.lookId);

  /** Binds a restored split session (loaded with a saved project/sample) to its look and returns its session token. */
  bindSplitToLook = (lookId = 'main'): number => {
    this.splitToken++;
    this.lookPending = null;
    this.lookReplace = false;
    this.activeSplitLookId = lookId;
    this.splitInvalidated = false;
    return this.splitToken;
  };

  expectLook = (name: string | null, replace = false): number => {
    this.splitToken++;
    this.lookPending = name;
    this.lookReplace = replace;
    this.activeSplitLookId = replace ? this.snap.lookId : (name === null ? 'main' : null);
    this.splitInvalidated = false;
    return this.splitToken;
  };

  applySplit = (split: { entries: { image: RawImage; name: string }[]; manifest: PartManifest }, first: boolean, hasDrawn = true, token?: number, changedLayerIds?: string[]): void => {
    if (!this.isSplitTokenActive(token)) return;
    try {
      if (first && this.lookReplace && this.snap.model) {
        this.lookReplace = false;
        const targetId = this.activeSplitLookId ?? this.snap.lookId;
        if (this.lookSet.length > 0 && !this.lookSet.some((l) => l.id === targetId)) return;
        const next = layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest);
        if (targetId !== this.snap.lookId) {
          const entry = this.lookSet.find((l) => l.id === targetId);
          if (!entry) return;
          entry.model = next;
          if (hasDrawn) {
            this.set({ unsaved: true });
            this.scheduleDraft();
          }
          return;
        }
        this.showLook(next);
        if (hasDrawn) {
          this.set({ unsaved: true });
          this.scheduleDraft();
        }
        return;
      }
      if (first && this.lookPending !== null && this.snap.model) {
        const name = this.lookPending;
        this.lookPending = null;
        const addedId = this.addLook(layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest), name);
        if (addedId) this.activeSplitLookId = addedId;
        return;
      }
      if (first) {
        this.loadedSampleId = null;
        this.pack.reset();
        this.resetLooks();
        this.activeSplitLookId = 'main';
      } else if (this.activeSplitLookId !== null && this.lookSet.length > 0) {
        const owner = this.lookSet.find((l) => l.id === this.activeSplitLookId);
        // The look this split belonged to was deleted: never overwrite a surviving look.
        if (!owner) return;
        // User switched to another look while this split was running: update its stored look in the background without touching the stage.
        if (owner.id !== this.snap.lookId) {
          const assembled = layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest);
          owner.model = this.mergeSplitModel(owner.model, assembled, changedLayerIds);
          if (hasDrawn) {
            this.set({ unsaved: true });
            this.scheduleDraft();
          }
          return;
        }
      }
      // The view is fitted once, on the first assembly. Later assemblies may change the canvas size (the image model answers at its own
      // size) and the extent of the drawing; fitting again would make the character jump in size and position every time a layer lands.
      // So the view is only compensated for the canvas size change, and the character stays where it is on the screen.
      const prevModel = first ? null : this.snap.model;
      const assembled = layeredModel(split.manifest.name ?? 'split', split.entries, split.manifest);
      const next = first ? assembled : this.mergeSplitModel(prevModel, assembled, changedLayerIds);
      // Before any AI layer has been drawn, the local heuristic cut is only a preview and must not create a saved work yet.
      this.setModel(next, first, hasDrawn, !first);
      // Once real AI split layers exist on a new work, save it immediately so it enters the character list once and later layers update it.
      if (hasDrawn && this.draftsOn && !this.snap.projectId && !this.snap.saving) {
        void this.saveProject(this.snap.projectName || next.name);
      }
      if (!first && prevModel && (next.canvas.width !== prevModel.canvas.width || next.canvas.height !== prevModel.canvas.height)) {
        // Keep the character anchored at the exact same screen position and size across both resolution scaling and
        // canvas padding expansion (e.g. when a single regenerated headwear layer grows upward above y=0).
        const pf = prevModel.layout.face;
        const nf = next.layout.face;
        if (pf.w > 1 && nf.w > 1) {
          const worldScale = nf.w / pf.w;
          const nextScale = this.view.scale / worldScale;
          const prevScreenX = (pf.x + pf.w / 2) * this.view.scale + this.view.tx;
          const prevScreenY = (pf.y + pf.h / 2) * this.view.scale + this.view.ty;
          this.view = {
            scale: nextScale,
            tx: prevScreenX - (nf.x + nf.w / 2) * nextScale,
            ty: prevScreenY - (nf.y + nf.h / 2) * nextScale,
          };
        } else if (prevModel.canvas.width && next.canvas.width !== prevModel.canvas.width) {
          this.view = { ...this.view, scale: this.view.scale * (prevModel.canvas.width / next.canvas.width) };
        }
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
    const layered = files.length > 1 || /\.(zip|psd)$/i.test(files[0].name) || /^(.*[_-])?(face|body|front_hair|back_hair|eye_[lr]|mouth)\.png$/i.test(files[0].name);
    if (layered) await this.loadLayered(files);
    else await this.loadImageFile(files[0]);
  };

  exportJson = (): void => {
    const m = this.snap.model;
    if (!m) return;
    const name = `${m.name}.rig.json`;
    downloadBytes(exportRigJson(m), name, 'application/json');
    if (!this.snap.projectId) this.set({ unsaved: false });
    this.say(`${t('saved')}: ${name}`);
  };
  /** Builds her LobePet pack; with several looks, `lookIds` are the ones to include (the first of them is her default look). */
  buildPackZip = async (
    meta: { author?: string; description?: string; id: string; license?: string; name: string; version?: string },
    lookIds?: string[],
  ): Promise<Uint8Array | null> => {
    const m = this.snap.model;
    if (!m) return null;
    const all = this.looksWithModels();
    const chosen = lookIds?.length ? all.filter((l) => lookIds.includes(l.id)) : all;
    const [base, ...more] = chosen.length ? chosen : all;
    return this.pack.build(base.model, meta, more, base.name);
  };
  /** Downloads her LobePet pack; with several looks, `lookIds` are the ones to include (the first of them is her default look). */
  exportPack = async (
    meta: { author?: string; description?: string; id: string; license?: string; name: string; version?: string },
    lookIds?: string[],
  ): Promise<void> => {
    try {
      const z = await this.buildPackZip(meta, lookIds);
      if (!z) return;
      downloadBytes(z, `${meta.id}.lobepet.zip`, 'application/zip');
      this.say(`${t('saved')}: ${meta.id}.lobepet.zip (${(z.length / 1024).toFixed(0)} KB)`);
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    }
  };
  /**
   * Closed-loop Production QA Auto-Heal (undoable): diagnoses edge halos, neck/hair/shoulder/skirt
   * seam gaps, eye iris containment, and empty layers, runs targeted zero-cost healers, and re-verifies QA.
   */
  autoHealModel = (): AutoHealResult | null => {
    const m = this.snap.model;
    if (!m) return null;
    const res = autoHealProductionQA(m.parts, m.layout, m.canvas, { source: m.source });
    if (res.changedPartIds.length > 0) {
      this.commitPartsEdit(res.parts);
      this.say(
        t('prodQa.autoHealDone')
          .replace('{beforeGrade}', res.before.grade)
          .replace('{beforeScore}', String(res.before.overall))
          .replace('{afterGrade}', res.after.grade)
          .replace('{afterScore}', String(res.after.overall))
          .replace('{count}', String(res.actions.length)),
      );
    } else if (res.after.issues.some((i) => i.autoHealable) || (res.motionAfter?.failedChecks.length ?? 0) > 0) {
      this.say(t('prodQa.autoHealUnresolved'));
    } else {
      this.say(t('prodQa.autoHealClean'));
    }
    return res;
  };

  /** Runs edge color decontamination across all non-soft layers (undoable), removing white/backdrop halos. */
  decontaminateEdges = (): { cleanedLayers: number; cleanedPixels: number; haloBefore: number; haloAfter: number } | null => {
    const m = this.snap.model;
    if (!m) return null;
    const res = decontaminatePartsEdges(m.parts);
    if (res.cleanedPixels > 0) {
      this.commitPartsEdit(res.parts);
      this.say(
        t('prodQa.decontamDone')
          .replace('{layers}', String(res.cleanedLayers))
          .replace('{before}', `${(res.haloBefore * 100).toFixed(1)}%`)
          .replace('{after}', `${(res.haloAfter * 100).toFixed(1)}%`),
      );
    } else {
      this.say(t('prodQa.decontamClean'));
    }
    return {
      cleanedLayers: res.cleanedLayers,
      cleanedPixels: res.cleanedPixels,
      haloAfter: res.haloAfter,
      haloBefore: res.haloBefore,
    };
  };

  /**
   * Re-imports an externally refined PSD (from Photoshop / Clip Studio Paint / Cubism) into the active
   * character as a single undoable edit, preserving tuned rig layout/pivots, character settings, voice,
   * touch zones, and other looks while updating changed/added layers and rebuilding the live rig.
   */
  syncRefinedPsd = async (
    file: File,
    opts?: { autoHeal?: boolean },
  ): Promise<SyncRefinedPsdResult | null> => {
    const m = this.snap.model;
    if (!m) return null;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const res = syncRefinedPsdBytes(bytes, {
        autoHeal: opts?.autoHeal ?? false,
        existing: {
          canvas: m.canvas,
          layout: m.layout,
          parts: m.parts,
          source: m.source,
        },
      });
      this.pushUndo(m);
      const nextSource =
        res.referenceGuide && res.referenceGuide.width === res.canvas.width && res.referenceGuide.height === res.canvas.height
          ? res.referenceGuide
          : compositeRestParts(res.parts, res.canvas);
      const nextModel = makeModel(m.name, nextSource, res.parts, res.layout, null, 'layered', res.warnings);
      this.setModel(nextModel, false, true, true);
      const { summary } = res;
      this.say(
        t('prodQa.syncDone')
          .replace('{layers}', String(summary.totalLayers))
          .replace('{updated}', String(summary.updatedLayers.length))
          .replace('{added}', String(summary.addedLayers.length))
          .replace('{grade}', summary.qaAfter.grade)
          .replace('{score}', String(summary.qaAfter.overall)),
      );
      return res;
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
      return null;
    }
  };

  /** Active deterministic stress-test pose lock (used during live motion stress QA inspection). */
  private stressPoseOverride: { params: Values; phys: Record<string, number> } | null = null;

  /** Locks the live WebGL stage into a specific extreme motion stress pose for visual crack inspection. */
  previewStressPose = (params: Record<string, number>, phys: Record<string, number> = {}): void => {
    const merged: Values = { ...defaultValues(), ...params };
    this.stressPoseOverride = { params: merged, phys: { ...phys } };
    this.controller.values = merged;
    this.notifyValues();
  };

  /** Releases any active stress-test pose lock and resumes live interactive animation. */
  clearStressPose = (): void => {
    if (!this.stressPoseOverride) return;
    this.stressPoseOverride = null;
    this.physics.reset();
    this.controller.update(0);
    this.notifyValues();
  };

  /** Exports a complete Cubism 5 commercial delivery kit (.cubism5.zip: PSD + cdi3 + physics3 + exp3 + QA certificate). */
  exportCubismBundle = (
    opts?: Omit<CubismBundleOptions, 'name' | 'rig' | 'referenceGuide' | 'hidden' | 'opacity'> & {
      includeReferenceGuide?: boolean;
    },
  ): void => {
    const m = this.snap.model;
    if (!m) return;
    try {
      const res = buildCubism5Bundle(m.parts, m.layout, m.canvas, {
        decontaminate: opts?.decontaminate ?? true,
        folderScheme: opts?.folderScheme ?? 'cubism',
        hidden: this.snap.hidden,
        hideDynamicVariants: opts?.hideDynamicVariants ?? true,
        name: m.name,
        naming: opts?.naming ?? 'cubism',
        opacity: this.snap.opacity,
        padToCanvas: opts?.padToCanvas ?? false,
        rig: m.rig,
        ...(opts?.includeReferenceGuide ? { referenceGuide: m.source } : {}),
      });
      downloadBytes(res.bytes, res.fileName, 'application/zip');
      if (!this.snap.projectId) this.set({ unsaved: false });
      const size = res.bytes.length >= 1024 * 1024 ? `${(res.bytes.length / (1024 * 1024)).toFixed(1)} MB` : `${(res.bytes.length / 1024).toFixed(0)} KB`;
      this.say(
        t('prodQa.bundleDone')
          .replace('{file}', res.fileName)
          .replace('{size}', size)
          .replace('{staticGrade}', res.staticQA.grade)
          .replace('{motionGrade}', res.motionQA.grade),
      );
    } catch (e) {
      this.say(`${t('failed')}: ${(e as Error).message}`);
    }
  };

  exportPsd = (
    opts?: Pick<BuildPartsPsdOptions, 'folderScheme' | 'hideDynamicVariants' | 'naming' | 'padToCanvas'> & {
      decontaminate?: boolean;
      includeReferenceGuide?: boolean;
    },
  ): void => {
    const m = this.snap.model;
    if (!m) return;
    try {
      const targetModel = opts?.decontaminate ? { ...m, parts: decontaminatePartsEdges(m.parts).parts } : m;
      const suffix = opts?.folderScheme === 'cubism' ? '.cubism.psd' : '.psd';
      const name = `${m.name}${suffix}`;
      const psd = exportPartsPsd(targetModel, {
        folderScheme: opts?.folderScheme ?? 'cubism',
        groupFolders: true,
        hidden: this.snap.hidden,
        hideDynamicVariants: opts?.hideDynamicVariants ?? true,
        naming: opts?.naming ?? 'id',
        opacity: this.snap.opacity,
        padToCanvas: opts?.padToCanvas ?? false,
        ...(opts?.includeReferenceGuide ? { referenceGuide: m.source } : {}),
      });
      downloadBytes(psd, name, 'image/vnd.adobe.photoshop');
      if (!this.snap.projectId) this.set({ unsaved: false });
      const size = psd.length >= 1024 * 1024 ? `${(psd.length / (1024 * 1024)).toFixed(1)} MB` : `${(psd.length / 1024).toFixed(0)} KB`;
      this.say(`${t('saved')}: ${name} (${size})`);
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
    if (!this.snap.projectId) this.set({ unsaved: false });
    this.say(`${t('saved')}: ${name} (${(z.length / 1024).toFixed(0)} KB)`);
  };

  private pushUndo(m: Model): void {
    this.undoStack.push({ layout: m.layout, parts: m.parts });
    if (this.undoStack.length > 25) this.undoStack.shift();
    this.redoStack = [];
  }

  private commitPartsEdit(parts: Part[]): boolean {
    const m = this.snap.model;
    if (!m) return false;
    this.pushUndo(m);
    this.setModel(makeModel(m.name, m.source, parts, m.layout, m.owner, m.mode, m.notes, this.reusePartTextures(m, parts)), false, true, true);
    return true;
  }

  /** Undoes the last layer edit (split, paint/heal, reorder, clipping/blend change, merge, or delete). */
  undo = (): boolean => {
    const m = this.snap.model;
    const prev = this.undoStack.pop();
    if (!m || !prev) return false;
    this.redoStack.push({ layout: m.layout, parts: m.parts });
    this.setModel(makeModel(m.name, m.source, prev.parts, prev.layout, m.owner, m.mode, m.notes, this.reusePartTextures(m, prev.parts)), false, true, true);
    return true;
  };

  /** Redoes the most recently undone layer edit. */
  redo = (): boolean => {
    const m = this.snap.model;
    const next = this.redoStack.pop();
    if (!m || !next) return false;
    this.undoStack.push({ layout: m.layout, parts: m.parts });
    this.setModel(makeModel(m.name, m.source, next.parts, next.layout, m.owner, m.mode, m.notes, this.reusePartTextures(m, next.parts)), false, true, true);
    return true;
  };

  /** Puts a new picture on one layer (same place, size and order), keeping the view and the controls as they are. */
  replacePartImage = (id: string, image: RawImage): void => {
    const m = this.snap.model;
    if (!m) return;
    const parts = m.parts.map((p) => (p.id === id ? { ...p, image } : p));
    this.commitPartsEdit(parts);
  };

  /** Replaces a single part with a painted/healed version (which may have updated bounds) and rebuilds the rig. */
  applyPartEdit = (id: string, nextPart: Part): boolean => {
    const m = this.snap.model;
    if (!m || !m.parts.some((p) => p.id === id)) return false;
    return this.commitPartsEdit(m.parts.map((p) => (p.id === id ? nextPart : p)));
  };

  /** Moves one layer up (toward front) or down (toward back) by swapping Z with its adjacent neighbor. */
  reorderPart = (id: string, direction: 'up' | 'down'): boolean => {
    const m = this.snap.model;
    if (!m) return false;
    const next = reorderPartZ(m.parts, id, direction);
    if (!next) return false;
    return this.commitPartsEdit(next);
  };

  /** Updates blend mode, clipping mask target, or display name on one layer. */
  updatePartProps = (id: string, patch: PartPropsPatch): boolean => {
    const m = this.snap.model;
    if (!m) return false;
    const next = updatePartProps(m.parts, id, patch);
    if (!next) return false;
    return this.commitPartsEdit(next);
  };

  /** Merges one layer down onto the layer directly beneath it in Z order. */
  mergePartDown = (id: string): boolean => {
    const m = this.snap.model;
    if (!m) return false;
    const target = findMergeDownTarget(m.parts, id);
    if (!target) return false;
    const next = mergeParts(m.parts, id, target.id);
    if (!next) return false;
    if (this.solo === id) this.solo = target.id;
    this.hidden.delete(id);
    this.opacity.delete(id);
    return this.commitPartsEdit(next);
  };

  /** Removes a layer from the model (refuses if it is the last remaining layer). */
  deletePart = (id: string): boolean => {
    const m = this.snap.model;
    if (!m) return false;
    const next = deletePart(m.parts, id);
    if (!next) return false;
    if (this.solo === id) this.solo = null;
    this.hidden.delete(id);
    this.opacity.delete(id);
    return this.commitPartsEdit(next);
  };

  /** Returns whether the live model currently has the optional procedural expression FX add-on mounted. */
  hasExpressionFx = (kind: FxKind): boolean => {
    const m = this.snap.model;
    return m ? hasExpressionFx(m.parts, kind) : false;
  };

  /**
   * Mounts or removes an optional non-artwork procedural expression FX overlay (`tear`, `sweat`, `anger`,
   * `sparkle`, `heart`, `gloom`) on demand in the editor with zero GPU/API cost, immediately previewing it on stage.
   */
  toggleExpressionFx = (kind: FxKind, enabled: boolean): boolean => {
    const m = this.snap.model;
    if (!m) return false;
    const next = toggleExpressionFx(m.parts, m.layout, kind, enabled);
    if (next.length === m.parts.length && next.every((p, i) => p === m.parts[i])) return false;
    const ok = this.commitPartsEdit(next);
    if (ok) {
      const paramId = FX_PARAM_BY_KIND[kind];
      this.controller.setBase(paramId, enabled ? 1 : 0);
    }
    return ok;
  };

  /** Replaces a single part with a locally split `{ parent, child }` pair and rebuilds the rig without disturbing camera or pose. */
  applyLocalPartSplit = (id: string, result: LocalSplitResult): boolean => {
    const m = this.snap.model;
    if (!m) return false;
    const idx = m.parts.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    const parts = [...m.parts.slice(0, idx), result.parent, result.child, ...m.parts.slice(idx + 1)];
    return this.commitPartsEdit(parts);
  };

  /** Splits one layer into two by clicking a part-local coordinate (island or edge-aware color region). */
  splitPartByPoint = (id: string, localX: number, localY: number, opts?: PointSplitOptions): LocalSplitResult | null => {
    const m = this.snap.model;
    const part = m?.parts.find((p) => p.id === id);
    if (!m || !part) return null;
    const res = splitPartAtPoint(part, localX, localY, { ...opts, existingIds: m.parts.map((p) => p.id) });
    if (!res) return null;
    this.applyLocalPartSplit(id, res);
    return res;
  };

  /** Splits one layer into two along a part-local cut line with zero-gap asymmetric crossfade feathering. */
  splitPartByLine = (id: string, p0: { x: number; y: number }, p1: { x: number; y: number }, opts?: LineSplitOptions): LocalSplitResult | null => {
    const m = this.snap.model;
    const part = m?.parts.find((p) => p.id === id);
    if (!m || !part) return null;
    const res = splitPartByLine(part, p0, p1, { ...opts, existingIds: m.parts.map((p) => p.id) });
    if (!res) return null;
    this.applyLocalPartSplit(id, res);
    return res;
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
  private notifyValues(): void {
    this.lastNotifiedValues = { ...this.controller.values };
    for (const l of this.valueListeners) l();
  }

  /** Sets a manual parameter slider value and notifies subscribers synchronously so UI readouts stay locked in sync. */
  setParamBase = (id: string, value: number): void => {
    if (this.stressPoseOverride) this.stressPoseOverride = null;
    this.controller.setBase(id, value);
    this.controller.values[id] = this.controller.base[id];
    if (id === 'ParamBreath') this.syncToggles();
    this.notifyValues();
  };

  /** the breath slider takes over from the automatic breathing */
  syncToggles = (): void => this.set({ toggles: { ...this.controller.toggles } });
  resetParams = (): void => {
    this.stressPoseOverride = null;
    this.controller.reset();
    this.controller.toggles.breath = true;
    this.controller.update(0);
    this.notifyValues();
    this.set({ expression: 'normal', paramResetRev: this.snap.paramResetRev + 1, toggles: { ...this.controller.toggles } });
  };
  setMesh = (on: boolean): void => this.set({ mesh: on });
  setBrowOverlay = (on: boolean): void => this.set({ browOverlay: on });
  setExplode = (on: boolean): void => {
    if (on === this.snap.explode) return;
    if (on) {
      this.animExplodeAmount = 0;
      this.animAxisWeights = explodeAxisWeights(this.snap.explodeAxis);
      this.orbit = { yaw: 0, pitch: 0 };
      const preset = this.snap.explodePreset ?? 'perspective';
      this.orbitTarget = explodeCameraPreset(this.snap.explodeAxis, preset);
      this.set({ explode: true, explodePreset: preset, explodeView: preset === 'front' ? '+z' : null, explodeHover: null, explodeFocus: null });
    } else {
      this.orbitTarget = null;
      this.lastExplodeScene = null;
      for (const l of this.explodeFrameListeners) l(null);
      this.set({ explode: false, explodeView: null, explodeHover: null, explodeFocus: null });
    }
  };
  setExplodeAmount = (v: number): void => this.set({ explodeAmount: Math.max(0, Math.min(1, v)) });
  setExplodeAxis = (axis: ExplodeAxis): void => {
    const preset = this.snap.explodePreset ?? 'perspective';
    this.orbitTarget = explodeCameraPreset(axis, preset);
    if (!this.snap.explode) {
      this.animAxisWeights = explodeAxisWeights(axis);
      this.orbit = { ...this.orbitTarget };
      this.orbitTarget = null;
    }
    this.set({ explodeAxis: axis, explodePreset: preset, explodeView: preset === 'front' ? '+z' : null });
  };
  setExplodePreset = (preset: ExplodeCameraPreset): void => {
    this.orbitTarget = explodeCameraPreset(this.snap.explodeAxis, preset);
    if (!this.snap.explode) {
      this.orbit = { ...this.orbitTarget };
      this.orbitTarget = null;
    }
    this.set({ explodePreset: preset, explodeView: preset === 'front' ? '+z' : null });
  };
  /** Snaps the 3D viewport camera to look down a 3D editor axis pole (+X/-X/+Y/-Y/+Z/-Z); clicking the active pole flips to the opposite side. */
  snapExplodeView = (pole: ExplodeViewPole): void => {
    const nextPole = this.snap.explodeView === pole ? oppositeViewPole(pole) : pole;
    const target = explodeViewAngles(nextPole);
    this.orbitTarget = this.snap.explode ? target : null;
    if (!this.snap.explode) this.orbit = target;
    this.set({ explodeView: nextPole, explodePreset: nextPole === '+z' ? 'front' : null });
  };
  /** Incremental camera orbit driven by dragging the 3D viewport orientation gizmo. */
  orbitExplodeBy = (dYaw: number, dPitch: number): void => {
    this.orbitTarget = null;
    this.orbit.yaw += dYaw;
    this.orbit.pitch = Math.max(-1.48, Math.min(1.48, this.orbit.pitch + dPitch));
    if (this.snap.explodePreset !== null || this.snap.explodeView !== null) {
      this.set({ explodePreset: null, explodeView: null });
    }
  };
  setExplodeGuides = (on: boolean): void => this.set({ explodeGuides: on });
  setExplodeLabels = (on: boolean): void => this.set({ explodeLabels: on });
  setExplodeFocus = (stratumId: string | null): void => this.set({ explodeFocus: stratumId });
  resetOrbit = (): void => {
    const target = explodeCameraPreset(this.snap.explodeAxis, 'perspective');
    this.orbitTarget = this.snap.explode ? target : null;
    if (!this.snap.explode) this.orbit = target;
    this.fitView();
    this.set({ explodePreset: 'perspective', explodeView: null, explodeFocus: null });
  };
  setTouch = (touch: boolean): void => this.set({ touch });
  setVoice = (voice: boolean): void => { if (!voice) this.pack.stop(); this.set({ voice }); };
  playVoiceLine = async (id: string): Promise<void> => {
    if (!this.snap.voice) this.set({ voice: true });
    await this.pack.play(id);
  };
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
    const text = this.pack.touchLine(zone, this.snap.touchTier, re.kind, this.snap.voice);
    if (text) {
      this.set({ bubble: { key: now, text } });
      if (this.snap.voice) this.pack.playText(text);
      if (this.bubbleTimer) clearTimeout(this.bubbleTimer);
      this.bubbleTimer = setTimeout(() => this.set({ bubble: null }), 3500);
    }
    return true;
  };
  setFraming = (framing: Framing): void => { this.set({ framing }); this.fitView(); };
  /** set the stage background directly (Grid, Alpha, Green, Dark) */
  setStageBg = (stageBg: StageBg): void => this.set({ stageBg });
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
  /** Restores visibility of all layers by clearing hidden toggles and exiting solo mode. */
  resetLayerVisibility = (): void => {
    if (this.hidden.size === 0 && this.solo === null) return;
    this.hidden = new Set();
    this.solo = null;
    this.set({ hidden: this.hidden, solo: null });
  };
}

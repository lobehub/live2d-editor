import type { HybridBackboneStats } from '../core/hybridSplit.ts';
import type { CompositeQAReport } from '../core/splitRefine.ts';
import { isInsufficientCredits } from '../lib/billing.ts';
import { checkBackboneStatus, NotSignedInError } from '../platform/index.ts';
import { scaleLayoutHint, type SplitLayoutHint } from '../lib/samples.ts';
import { type DetectedPart, isCustomLayer, LAYERS, PACK_EXTRAS, TIERS, type Tier, tierForLayers } from '../lib/splitPlan.ts';
import { type Assembled, assembleSplit, cropGeomOf, type DoneLayer, detectExtras, drawLayer, layerDefaultPrompt, type PlacedCache, prepareSplit, refineSplitCrops, runBackboneSplit, type SplitCtx, type SplitEnhancementSummary, type SplitLayerId, startVisionFaceLayout } from './nbSplit.ts';
import { rawToCanvas } from './imageio.ts';

export type LayerStatus = 'idle' | 'queued' | 'running' | 'done' | 'error';

export interface SplitLayerState {
  edited: boolean;
  error: string;
  id: SplitLayerId;
  /** name of a detected accessory, which has no built-in label */
  label?: string;
  labelZh?: string;
  /** the layer is drawn but something about it needs a look (a front hair that covers the face) */
  warn: string;
  /** the part of the prompt a person can edit */
  prompt: string;
  status: LayerStatus;
  thumb: string | null;
  version: number;
}

export interface ExtraPart { checked: boolean; id: string; name: string; nameZh: string }

export interface BackboneRunState {
  available: boolean;
  error: string;
  provider: string | null;
  stats: HybridBackboneStats | null;
  status: 'idle' | 'running' | 'done' | 'error' | 'unavailable';
}

export interface SplitSnapshot {
  assembling: boolean;
  /** Dedicated multi-layer GPU backbone (See-through V3 + hybrid assembly) state. */
  backbone: BackboneRunState;
  /** Structured billing/quota error that paused the split batch, cleared on next run. */
  billingError: unknown;
  /** a vision model is looking for accessories */
  detecting: boolean;
  /** Zero-GPU Phase 2 automatic enhancements added during the latest Nano Banana assembly. */
  enhancement: SplitEnhancementSummary | null;
  error: string;
  /** accessories found in the picture (ultra tier): each can be drawn as its own layer */
  extras: ExtraPart[];
  /** the ids of the chosen tier, in the order they are listed */
  ids: SplitLayerId[];
  layers: SplitLayerState[];
  name: string;
  phase: 'preparing' | 'ready' | 'error';
  /** Latest static composite Auto-QA report across assembled rest-pose layers. */
  qa: CompositeQAReport | null;
  sourceUrl: string;
  tierId: Tier['id'];
  /** the lowest tier this split can still be switched to: what is drawn already belongs to it or a higher one */
  floorTierId: Tier['id'];
}

async function sourceSize(blob: Blob): Promise<{ height: number; width: number }> {
  const bmp = await createImageBitmap(blob);
  const size = { height: bmp.height, width: bmp.width };
  bmp.close();
  return size;
}

interface Hooks {
  /** a new assembly of the layers drawn so far; `first` is the very first one of the session, `hasDrawn` is true once at least one AI layer exists */
  onAssemble: (split: Assembled, first: boolean, hasDrawn: boolean) => void;
  onAuthError: () => void;
  /** called when a layer draw hits an insufficient-credits or plan-access error so account billing can refresh */
  onBillingError?: (error: unknown) => void;
  /** called once a batch of drawn layers or a reassembly has finished assembling on stage */
  onSettle?: () => void;
  /** called when AI layer generation is kicked off by the user so a brand-new work can be persisted immediately at 0/N */
  onStart?: () => void;
}

/** Five at once: the five full-canvas layers go out together, the close-ups follow while the first result is already on stage. */
const PARALLEL = 5;
/** A failed draw is tried once more (transient upstream errors, rate limits); a sign-in problem or a stop is not retried. */
const RETRIES = 1;

/** Full-canvas layers whose silhouettes locate the head opening cleanly before face/eye/mouth close-ups are cropped. */
const FACE_ANCHOR_LAYERS = new Set<SplitLayerId>(['back_hair', 'front_hair', 'hair_side_l', 'hair_side_r', 'body', 'arm_l', 'arm_r']);
const isCloseupLayer = (id: SplitLayerId): boolean => !(id in LAYERS) && !isCustomLayer(id);

/** Reconstructs a custom detected accessory (`acc_<soft|hard>_<head|body>_<slug>`) when reopening a saved ultra split. */
const customExtraOf = (id: string): DetectedPart | null => {
  const m = /^acc_(soft|hard)_(head|body)_([a-z0-9]{1,20})$/.exec(id);
  if (!m) return null;
  const slug = m[3];
  return { description: slug, id, name: slug, nameZh: slug, onHead: m[2] === 'head', soft: m[1] === 'soft' };
};

/**
 * One picture being split with Nano Banana 3, kept open so it can be looked at and changed: layers are drawn one at a time or
 * together, each can be redrawn (with an edited prompt), and after every change the layers drawn so far are assembled again so the
 * studio's preview is always the current result. Nothing here knows about React.
 */
export class SplitSession {
  private abort = new AbortController();
  private backboneAbort: AbortController | null = null;
  private readonly cache: PlacedCache = new Map();
  private ctx: SplitCtx | null = null;
  private dirty = false;
  private assembledOnce = false;
  private assembling = false;
  private batchDrew = false;
  private settlePending = false;
  private startNotified = false;
  private startRequested = false;
  private disposed = false;
  private readonly done = new Map<SplitLayerId, DoneLayer>();
  /** the other reading of the layers that are drawn differently in the ultra tier (the body and front hair), kept while the tier is not the one they belong to */
  private readonly otherReading = new Map<SplitLayerId, { done?: DoneLayer; state?: Omit<SplitLayerState, 'id'> }>();
  private readonly listeners = new Set<() => void>();
  private active = 0;
  private readonly runningIds = new Set<SplitLayerId>();
  private readonly queue: { id: SplitLayerId; run: () => Promise<void> }[] = [];
  private refinedAnchorSig = '';
  private refineInFlight: Promise<void> | null = null;
  private cleanedFaceSig = '';
  private readonly states = new Map<SplitLayerId, Omit<SplitLayerState, 'id'>>();
  private snap: SplitSnapshot;
  private tier: Tier = TIERS[0];
  private extras: DetectedPart[] = [];
  private readonly chosen = new Set<string>();
  private detected = false;
  /** while a split is being opened again, nothing may replace the model on the stage: its fine-tuning is kept until a layer is redrawn */
  private muted = false;

  constructor(private readonly source: Blob, name: string, private readonly hooks: Hooks) {
    this.snap = {
      assembling: false,
      backbone: { available: false, error: '', provider: null, stats: null, status: 'idle' },
      billingError: null,
      detecting: false,
      enhancement: null,
      error: '',
      extras: [],
      ids: [],
      layers: [],
      name,
      phase: 'preparing',
      qa: null,
      sourceUrl: URL.createObjectURL(source),
      tierId: this.tier.id,
      floorTierId: 'standard',
    };
    this.refresh();
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getSnapshot = (): SplitSnapshot => this.snap;

  /** Reads the picture and puts the local split on the stage, so there is something to see before anything is drawn. */
  async init(opts: { assemble?: boolean; layout?: SplitLayoutHint } = {}): Promise<void> {
    try {
      const [ctx, bbStatus] = await Promise.all([
        prepareSplit(this.source, opts.layout ? scaleLayoutHint(opts.layout, (await sourceSize(this.source)).width) : undefined),
        checkBackboneStatus().catch(() => ({ available: false, provider: null })),
      ]);
      if (this.disposed) return;
      this.ctx = ctx;
      this.snap = {
        ...this.snap,
        backbone: {
          ...this.snap.backbone,
          available: bbStatus.available,
          provider: bbStatus.provider,
          status: bbStatus.available ? 'idle' : 'unavailable',
        },
        phase: 'ready',
      };
      this.refresh();
      if (opts.assemble !== false) void this.assemble();
    } catch (e) {
      this.snap = { ...this.snap, error: (e as Error).message, phase: 'error' };
      this.refresh();
    }
  }

  /** Puts layers that were drawn earlier (read back from the history) in place, so nothing is drawn or paid for again. */
  async restore(layers: Map<SplitLayerId, File>, opts: { assemble?: boolean; tierId?: string } = {}): Promise<void> {
    if (!this.ctx) return;
    // the accessories of an ultra split are not looked for again: that would be another paid call over what was already drawn
    this.detected = true;
    this.muted = opts.assemble === false;
    this.setTier((opts.tierId as Tier['id'] | undefined) ?? tierForLayers([...layers.keys()]));
    // accessories that came with the layers (a sample pack's ahoge, ears, tail, or detected custom accessories) are listed and kept
    if (this.tier.id === 'ultra') {
      for (const id of layers.keys()) {
        const part = PACK_EXTRAS[id] ?? customExtraOf(id);
        if (part && !this.extras.some((e) => e.id === id)) { this.extras.push(part); this.chosen.add(id); }
      }
      this.syncPrompts();
    }
    for (const [id, file] of layers) {
      if (!this.ids().includes(id)) continue;
      this.done.set(id, { file, version: 1 });
      this.patch(id, { status: 'done', thumb: URL.createObjectURL(file), version: 1 });
    }
    this.muted = false;
    if (opts.assemble === false) this.assembledOnce = true;
    else await this.assemble();
  }

  /** What is needed to open this split again later: the picture it started from and the layers drawn so far. */
  exportState(): { layers: { file: File; id: SplitLayerId }[]; source: Blob; tierId: string } {
    return { layers: [...this.done].map(([id, d]) => ({ file: d.file, id })), source: this.source, tierId: this.tier.id };
  }

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.backboneAbort?.abort();
    this.backboneAbort = null;
    this.queue.length = 0;
    for (const s of this.states.values()) if (s.thumb) URL.revokeObjectURL(s.thumb);
    URL.revokeObjectURL(this.snap.sourceUrl);
    this.listeners.clear();
  }

  setTier(id: Tier['id']): void {
    const next = TIERS.find((t) => t.id === id);
    if (!next || !next.available || next.id === this.tier.id) return;
    // drawn layers are not thrown away by going down a tier: the lower tiers are no use once the higher one has been drawn
    if (TIERS.indexOf(next) < TIERS.findIndex((t) => t.id === this.floorTier())) return;
    const crossesUltra = (next.id === 'ultra') !== (this.tier.id === 'ultra');
    this.tier = next;
    if (crossesUltra) this.swapReadings();
    this.syncPrompts();
    this.refresh();
    if (next.id === 'ultra' && !this.detected) void this.detect();
    void this.assemble();
  }

  private floorTier(): Tier['id'] {
    return tierForLayers([...this.done.keys()]);
  }

  /**
   * The ultra tier redraws the body and front hair without the skirt, legs and headwear that have their own layers there. Those drawings
   * are not the body and front hair of the other tiers (which must carry all of it), so each reading is kept apart: moving between ultra
   * and the rest puts the other one back, and a layer with none yet waits to be drawn (the local split stands in for it until then).
   */
  private swapReadings(): void {
    for (const id of ['body', 'front_hair'] as const) {
      const kept = this.otherReading.get(id);
      this.otherReading.set(id, { done: this.done.get(id), state: this.states.get(id) });
      if (kept?.done) this.done.set(id, kept.done);
      else this.done.delete(id);
      if (kept?.state) this.states.set(id, kept.state);
      else this.states.delete(id);
    }
  }

  /** body, front hair and detected accessories read differently in the ultra tier: an unedited prompt follows the tier and the choice */
  private syncPrompts(): void {
    for (const id of ['body', 'front_hair', ...this.extras.map((e) => e.id)]) {
      const st = this.states.get(id);
      if (st && !st.edited) this.states.set(id, { ...st, prompt: layerDefaultPrompt(id, this.tier.id, this.chosenExtras()) });
    }
  }

  private chosenExtras(): DetectedPart[] {
    return this.extras.filter((e) => this.chosen.has(e.id));
  }

  /** Looks for accessories once, when the ultra tier is first chosen. A failure just means there are none to offer. */
  private async detect(): Promise<void> {
    if (!this.ctx || this.detected || this.snap.detecting) return;
    this.snap = { ...this.snap, detecting: true };
    this.refresh();
    const found = await detectExtras(this.ctx);
    this.detected = true;
    this.extras = found;
    for (const e of found) this.chosen.add(e.id);
    this.snap = { ...this.snap, detecting: false };
    this.syncPrompts();
    this.refresh();
    void this.assemble();
  }

  /** Includes or leaves out a detected accessory (and so whether it is drawn and paid for). */
  toggleExtra(id: string): void {
    if (!this.extras.some((e) => e.id === id)) return;
    if (this.chosen.has(id)) this.chosen.delete(id);
    else this.chosen.add(id);
    this.syncPrompts();
    this.refresh();
    void this.assemble();
  }

  setPrompt(id: SplitLayerId, text: string): void {
    const s = this.state(id);
    this.states.set(id, { ...s, edited: text !== layerDefaultPrompt(id, this.tier.id, this.chosenExtras()), prompt: text });
    this.refresh();
  }

  resetPrompt(id: SplitLayerId): void {
    this.setPrompt(id, layerDefaultPrompt(id, this.tier.id, this.chosenExtras()));
  }

  /** the layers of the chosen tier that are not drawn yet (or failed) */
  pending(): SplitLayerId[] {
    return this.ids().filter((id) => {
      const st = this.state(id).status;
      return st === 'idle' || st === 'error';
    });
  }

  /** Draws the layers (the missing ones by default). A layer already queued or running is left alone. */
  run(ids: SplitLayerId[] = this.pending()): void {
    if (!this.ctx) return;
    if (this.snap.billingError) {
      this.snap = { ...this.snap, billingError: null };
    }
    let added = 0;
    for (const id of ids) {
      const cur = this.state(id).status;
      if (cur === 'running' || cur === 'queued') continue;
      this.patch(id, { error: '', status: 'queued' });
      this.queue.push({ id, run: () => this.draw(id) });
      added++;
    }
    if (added > 0 && !this.startNotified) {
      this.startRequested = true;
      if (this.assembledOnce) {
        this.startNotified = true;
        this.hooks.onStart?.();
      }
    }
    this.pump();
  }

  /** Pauses remaining queued layers immediately after a billing/quota error so we never spam LobeHub with doomed requests. */
  private pauseQueuedForBilling(error: unknown): void {
    this.queue.length = 0;
    this.snap = { ...this.snap, billingError: error };
    for (const [id, st] of [...this.states]) {
      if (st.status === 'queued') this.states.set(id, { ...st, status: this.done.has(id) ? 'done' : 'idle' });
    }
    this.refresh();
  }

  /** Stops what is being drawn: layers not finished go back to waiting. Images already requested from LobeHub may still be billed. */
  stop(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.stopBackbone();
    this.queue.length = 0;
    for (const [id, st] of [...this.states]) {
      if (st.status === 'running' || st.status === 'queued') this.patch(id, { status: this.done.has(id) ? 'done' : 'idle' });
    }
  }

  /** Cancels an in-flight hybrid backbone decomposition. */
  stopBackbone(): void {
    if (!this.backboneAbort) return;
    this.backboneAbort.abort();
    this.backboneAbort = null;
    if (this.snap.backbone.status === 'running') {
      this.snap = {
        ...this.snap,
        backbone: { ...this.snap.backbone, error: '', status: this.snap.backbone.stats ? 'done' : 'idle' },
      };
      this.refresh();
    }
  }

  /**
   * Runs one-click hybrid backbone decomposition (See-through V3 + hair subdivision + residual accessories +
   * occlusion DAG + lossless source restoration + procedural lighting) and applies the assembled rig to stage.
   * Returns `true` when applied, or `false` when cancelled/unavailable/failed.
   */
  async runBackbone(): Promise<boolean> {
    if (!this.ctx || this.disposed || this.snap.backbone.status === 'running') return false;
    this.backboneAbort?.abort();
    const ctl = new AbortController();
    this.backboneAbort = ctl;
    this.snap = {
      ...this.snap,
      backbone: { ...this.snap.backbone, error: '', status: 'running' },
      billingError: null,
    };
    this.refresh();

    if (!this.startNotified) {
      this.startRequested = true;
      if (this.assembledOnce) {
        this.startNotified = true;
        this.hooks.onStart?.();
      }
    }

    try {
      const split = await runBackboneSplit(this.ctx, this.snap.name, ctl.signal);
      if (ctl.signal.aborted || this.disposed) return false;
      if (!split) {
        this.snap = {
          ...this.snap,
          backbone: { ...this.snap.backbone, available: false, error: '', status: 'unavailable' },
        };
        this.refresh();
        return false;
      }
      const isFirst = !this.assembledOnce;
      this.snap = {
        ...this.snap,
        backbone: {
          available: true,
          error: '',
          provider: split.provider ?? this.snap.backbone.provider,
          stats: split.stats,
          status: 'done',
        },
        qa: split.qa ?? null,
      };
      this.hooks.onAssemble(split, isFirst, true);
      this.assembledOnce = true;
      if (isFirst && this.startRequested && !this.startNotified) {
        this.startNotified = true;
        this.hooks.onStart?.();
      }
      this.refresh();
      this.hooks.onSettle?.();
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError' || this.disposed) return false;
      if (e instanceof NotSignedInError) {
        this.hooks.onAuthError();
      } else if (isInsufficientCredits(e)) {
        this.snap = { ...this.snap, billingError: e };
        this.hooks.onBillingError?.(e);
      }
      this.snap = {
        ...this.snap,
        backbone: { ...this.snap.backbone, error: (e as Error).message, status: 'error' },
      };
      this.refresh();
      return false;
    } finally {
      if (this.backboneAbort === ctl) this.backboneAbort = null;
    }
  }

  /** Draws one layer again, with the prompt as it is now. */
  regenerate(id: SplitLayerId): void {
    this.run([id]);
  }

  /** Draws every layer in a group again (or generates them if not drawn yet), leaving other groups untouched. */
  regenerateGroup(ids: SplitLayerId[]): void {
    const valid = new Set(this.ids());
    const targets = ids.filter((id) => valid.has(id));
    if (targets.length > 0) this.run(targets);
  }

  /** Re-runs placement, scaling, refinement and z-order on already-drawn layers without redrawing or spending credits. */
  reassemble(): void {
    if (!this.ctx || this.done.size === 0) return;
    this.cache.clear();
    this.cleanedFaceSig = '';
    this.settlePending = true;
    void this.assemble();
  }

  private ids(): SplitLayerId[] {
    return [...this.tier.layers, ...(this.tier.id === 'ultra' ? this.chosenExtras().map((e) => e.id) : []), ...this.tier.closeups];
  }

  private state(id: SplitLayerId): Omit<SplitLayerState, 'id'> {
    let s = this.states.get(id);
    if (!s) {
      s = { edited: false, error: '', prompt: layerDefaultPrompt(id, this.tier.id, this.chosenExtras()), status: 'idle', thumb: null, version: 0, warn: '' };
      this.states.set(id, s);
    }
    return s;
  }

  private patch(id: SplitLayerId, change: Partial<Omit<SplitLayerState, 'id'>>): void {
    this.states.set(id, { ...this.state(id), ...change });
    this.refresh();
  }

  private hasPendingAnchors(): boolean {
    for (const id of this.runningIds) if (FACE_ANCHOR_LAYERS.has(id)) return true;
    return this.queue.some((q) => FACE_ANCHOR_LAYERS.has(q.id));
  }

  private anchorSig(): string {
    return `${this.tier.id}|` + [...FACE_ANCHOR_LAYERS]
      .sort()
      .map((id) => `${id}:${this.done.get(id)?.version ?? 0}`)
      .join(',');
  }

  /** Refines face/eye close-up crops once the full-canvas anchor layers are drawn, serialised across parallel close-up jobs. */
  private async ensureRefinedCrops(): Promise<void> {
    if (!this.ctx) return;
    const sig = this.anchorSig();
    if (sig === this.refinedAnchorSig) return;
    if (!this.refineInFlight) {
      this.refineInFlight = (async () => {
        try {
          if (typeof refineSplitCrops === 'function') await refineSplitCrops(this.ctx!, this.done);
        } catch {
          // keep the initial layout crops if refinement fails
        } finally {
          this.refinedAnchorSig = sig;
          this.refineInFlight = null;
        }
      })();
    }
    await this.refineInFlight;
  }

  private pump(): void {
    while (this.active < PARALLEL && this.queue.length) {
      const anchorsPending = this.hasPendingAnchors();
      const idx = anchorsPending ? this.queue.findIndex((q) => !isCloseupLayer(q.id)) : 0;
      if (idx < 0) break;
      const job = this.queue.splice(idx, 1)[0];
      this.active++;
      this.runningIds.add(job.id);
      void job.run().finally(() => {
        this.runningIds.delete(job.id);
        this.active--;
        this.pump();
        if (this.active === 0 && this.queue.length === 0 && this.batchDrew) {
          this.batchDrew = false;
          this.settlePending = true;
          if (!this.assembling && !this.disposed) {
            this.settlePending = false;
            this.hooks.onSettle?.();
          }
        }
      });
    }
  }

  private async draw(id: SplitLayerId): Promise<void> {
    try {
      const signal = this.abort.signal;
      if (isCloseupLayer(id)) await this.ensureRefinedCrops();
      else if (typeof startVisionFaceLayout === 'function') startVisionFaceLayout(this.ctx!);
      if (signal.aborted) return;
      const geom = typeof cropGeomOf === 'function' ? cropGeomOf(this.ctx!, id) : undefined;
      // our own slot is free: from here on LobeHub may still hold the image in its queue (pending) before it starts drawing
      this.patch(id, { status: 'running' });
      const onStatus = (s: string) => {
        const cur = this.state(id).status;
        if (signal.aborted || (cur !== 'running' && cur !== 'queued')) return;
        const next = s === 'pending' ? 'queued' : 'running';
        if (next !== cur) this.patch(id, { status: next });
      };
      let file: File;
      for (let attempt = 0; ; attempt++) {
        try {
          file = await drawLayer(this.ctx!, id, this.state(id).prompt, signal, onStatus);
          break;
        } catch (e) {
          if (attempt >= RETRIES || signal.aborted || (e as Error).name === 'AbortError' || e instanceof NotSignedInError || isInsufficientCredits(e)) throw e;
        }
      }
      if (signal.aborted) return;
      const prev = this.state(id);
      if (prev.thumb) URL.revokeObjectURL(prev.thumb);
      const version = prev.version + 1;
      this.done.set(id, { file, ...(geom ? { geom } : {}), version });
      this.batchDrew = true;
      this.patch(id, { error: '', status: 'done', thumb: URL.createObjectURL(file), version, warn: '' });
      void this.assemble();
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      if (e instanceof NotSignedInError) {
        this.queue.length = 0;
        this.hooks.onAuthError();
      } else if (isInsufficientCredits(e)) {
        this.pauseQueuedForBilling(e);
        this.hooks.onBillingError?.(e);
      }
      // a layer that was drawn before keeps showing while its redraw failed
      this.patch(id, { error: (e as Error).message, status: this.done.has(id) ? 'done' : 'error' });
    }
  }

  /** Assembles the layers drawn so far into the studio. Calls made while one is running are folded into one more pass. */
  private async assemble(): Promise<void> {
    if (!this.ctx || this.muted) return;
    if (this.assembling) {
      this.dirty = true;
      return;
    }
    this.assembling = true;
    this.snap = { ...this.snap, assembling: true };
    this.refresh();
    do {
      this.dirty = false;
      try {
        const ids = this.ids();
        const usable = new Map([...this.done].filter(([id]) => ids.includes(id)));
        const split = await assembleSplit(this.ctx, this.snap.name, ids, usable, this.cache);
        if (this.abort.signal.aborted) break;
        this.snap = { ...this.snap, enhancement: split.enhancement ?? null, qa: split.qa ?? null };
        for (const id of ids) {
          const s = this.states.get(id);
          if (s && s.status === 'done') this.states.set(id, { ...s, warn: split.warnings[id] ?? '' });
        }
        const faceVer = this.done.get('face')?.version ?? 0;
        const browVer = this.done.get('brow')?.version ?? 0;
        const faceSig = `${faceVer}:${browVer}`;
        if (split.cleanedFace && faceVer > 0 && faceSig !== this.cleanedFaceSig && typeof document !== 'undefined') {
          this.cleanedFaceSig = faceSig;
          try {
            const c = rawToCanvas(split.cleanedFace);
            const blob = await new Promise<Blob | null>((ok) => (typeof c.toBlob === 'function' ? c.toBlob(ok, 'image/png') : ok(null)));
            if (blob && !this.abort.signal.aborted && this.done.get('face')?.version === faceVer) {
              const prev = this.states.get('face');
              if (prev) {
                if (prev.thumb) URL.revokeObjectURL(prev.thumb);
                this.states.set('face', { ...prev, thumb: URL.createObjectURL(blob) });
              }
            }
          } catch {
            // keep the raw thumbnail if browser canvas encoding is unavailable
          }
        }
        const isFirst = !this.assembledOnce;
        this.hooks.onAssemble(split, isFirst, usable.size > 0);
        this.assembledOnce = true;
        if (isFirst && this.startRequested && !this.startNotified) {
          this.startNotified = true;
          this.hooks.onStart?.();
        }
      } catch (e) {
        this.snap = { ...this.snap, error: (e as Error).message };
      }
    } while (this.dirty && !this.abort.signal.aborted);
    this.assembling = false;
    this.snap = { ...this.snap, assembling: false };
    this.refresh();
    if (this.settlePending && this.active === 0 && this.queue.length === 0 && !this.disposed) {
      this.settlePending = false;
      this.hooks.onSettle?.();
    }
  }

  private refresh(): void {
    const ids = this.ids();
    const extrasById = new Map(this.extras.map((e) => [e.id, e]));
    this.snap = {
      ...this.snap,
      extras: this.tier.id === 'ultra' ? this.extras.map((e) => ({ checked: this.chosen.has(e.id), id: e.id, name: e.name, nameZh: e.nameZh })) : [],
      ids,
      layers: ids.map((id) => {
        const extra = extrasById.get(id);
        return { id, ...this.state(id), ...(extra ? { label: extra.name, labelZh: extra.nameZh } : {}) };
      }),
      tierId: this.tier.id,
      floorTierId: this.floorTier(),
    };
    for (const l of [...this.listeners]) l();
  }
}

import type { CroppedEdge, EdgeCropReport } from '../core/edgeOutpaint.ts';
import type { HybridBackboneStats } from '../core/hybridSplit.ts';
import { appendRepairAddendum, type TargetedRedrawPlan } from '../core/qaAutoHeal.ts';
import type { CompositeQAReport } from '../core/splitRefine.ts';
import { isInsufficientCredits } from '../lib/billing.ts';
import {
  addToGallery,
  buildStandardizePrompt,
  checkBackboneStatus,
  fetchGeneratedBlob,
  generateImage,
  NotSignedInError,
  uploadReference,
} from '../platform/index.ts';
import { scaleLayoutHint, type SplitLayoutHint } from '../lib/samples.ts';
import {
  ALL_EXPRESSION_IDS,
  BACKBONE_EXPRESSION_IDS,
  backboneRedrawIdOf,
  backboneTierExpressions,
  CLOSEUPS,
  type CloseupGeom,
  type CloseupId,
  defaultSubdivisionForTier,
  type DetectedPart,
  isContentPolicyError,
  isCustomLayer,
  isUltraTier,
  type LayerId,
  LAYERS,
  PACK_EXTRAS,
  resolveBackbonePriceUsd,
  safeFallbackPrompt,
  type SplitArtworkAnalysis,
  type SplitCustomPlan,
  type SplitSubdivisionOptions,
  type StandardizeFraming,
  TIERS,
  type Tier,
  tierForLayers,
  ULTRA_DEFAULT,
  ULTRA_PLUS_LAYERS,
} from '../lib/splitPlan.ts';
import { buildForegroundCutout, prepareStandardizeReference } from './cutout.ts';
import {
  analyzeArtwork,
  type Assembled,
  assembleSplit,
  type BackboneAssembled,
  cropGeomOf,
  type DoneLayer,
  detectExtras,
  drawLayer,
  layerDefaultPrompt,
  mergeBackboneOverlays,
  outpaintCroppedEdges,
  type OutpaintTransportStage,
  type PlacedCache,
  prepareSplit,
  refineSplitCrops,
  runBackboneSplit,
  type SplitCtx,
  type SplitEnhancementSummary,
  type SplitLayerId,
  startVisionFaceLayout,
  syncCtxLayout,
} from './nbSplit.ts';
import { rawToCanvas } from './imageio.ts';

export type LayerStatus = 'idle' | 'queued' | 'running' | 'done' | 'error';
export type SplitMode = 'backbone' | 'layers';
export type BackboneStage = 'idle' | 'uploading' | 'queued' | 'running' | 'downloading' | 'assembling' | 'done' | 'error';
export type OutpaintStage = 'idle' | OutpaintTransportStage | 'done' | 'error';

export interface OutpaintState {
  applied: boolean;
  edges: CroppedEdge[];
  error: string;
  stage: OutpaintStage;
  startedAt: number | null;
  status: 'idle' | 'running' | 'done' | 'error';
}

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

export interface BackboneLayerItem {
  group: string;
  id: string;
  name: string;
  nameZh: string;
  /** True when this backbone layer has been redrawn/replaced via Nano Banana 3. */
  overridden: boolean;
  /** Matching Nano Banana layer id when this backbone part supports single-layer redraw, else null. */
  redrawId: SplitLayerId | null;
  /** Live Nano Banana redraw state (prompt, status, error, warn) when `redrawId` is non-null. */
  redrawLayer: SplitLayerState | null;
  thumb: string | null;
  z: number;
}

export interface BackboneRunState {
  available: boolean;
  error: string;
  layers: BackboneLayerItem[];
  /** Optional per-resolution USD pricing map returned by the host (e.g. `{ '1024': 0.15, '1280': 0.25 }`). */
  pricing: Record<string, number> | null;
  /** True while the host backbone availability probe is still in flight. */
  probing: boolean;
  provider: string | null;
  stage: BackboneStage;
  startedAt: number | null;
  stats: HybridBackboneStats | null;
  status: 'idle' | 'running' | 'done' | 'error' | 'unavailable';
  /** Selected quality tier for See-through mode (`standard` backbone only, `fine` +4 core expressions, `ultra` +9 expressions). */
  tierId: Tier['id'];
  /** Resolved per-call USD price for the editor's default 1024px backbone pass, or null when unavailable. */
  unitPriceUsd: number | null;
}

export type SplitSourceInput = Blob | (() => Promise<Blob>);

export interface SplitSessionOptions {
  /** Known full-resolution pixel dimensions of the source artwork (avoids flashing thumbnail dimensions). */
  initialDim?: { height: number; width: number };
  /** Immediate preview URL (e.g. already-loaded gallery thumbnail) shown while a deferred full-res source downloads. */
  previewUrl?: string;
}

export interface StandardizeState {
  /** True once a standardized standing illustration has been adopted as the active split source. */
  applied: boolean;
  /** Resolution of the current generated candidate awaiting user confirmation. */
  candidateQuality: '1K' | '2K' | '4K';
  /** Transparent foreground cutout object URL of the candidate preview when available. */
  candidateCutoutUrl: string | null;
  /** Preview object URL of the newly generated standard illustration awaiting confirmation. */
  candidateUrl: string | null;
  /** Human-readable error message from the last conversion attempt. */
  error: string;
  /** Raw error object for billing/quota handling (`CreditNotice`). */
  errorObj: unknown;
  /** Preserved transparent cutout URL of the original uploaded artwork when available. */
  originalCutoutUrl: string | null;
  /** Preserved object URL of the original uploaded artwork so the user can compare or revert at any time. */
  originalSourceUrl: string | null;
  /** True while Nano Banana 3 is generating a standardized version. */
  running: boolean;
  /** Live transport status from `generateImage` (e.g. `upload`, `running`). */
  status: string;
}

export interface SplitSnapshot {
  /** Cached pre-split artwork analysis (detected standard parts + extras + bounding boxes). */
  analysis: SplitArtworkAnalysis | null;
  /** True while pre-split artwork analysis is running. */
  analyzing: boolean;
  assembling: boolean;
  /** Dedicated multi-layer GPU backbone (See-through V3 + hybrid assembly) state. */
  backbone: BackboneRunState;
  /** Structured billing/quota error that paused the split batch, cleared on next run. */
  billingError: unknown;
  /** Latest custom plan confirmed by the user in the analysis step (null until confirmed). */
  customPlan: SplitCustomPlan | null;
  /** Transparent RGBA foreground cutout object URL of the active artwork (null if original already has alpha or full-bleed backdrop). */
  cutoutUrl: string | null;
  /** Deterministic cropped-edge report measured on the unpadded original artwork (available as soon as prepare finishes). */
  edgeCrop: EdgeCropReport | null;
  /** a vision model is looking for accessories */
  detecting: boolean;
  /** Zero-GPU Phase 2 automatic enhancements added during the latest Nano Banana assembly. */
  enhancement: SplitEnhancementSummary | null;
  error: string;
  /** Dynamic expression variants (Nano Banana 3 closeups) available to layer on top of a completed backbone rig. */
  expressionLayers: SplitLayerState[];
  /** accessories found in the picture (ultra tier): each can be drawn as its own layer */
  extras: ExtraPart[];
  /** the ids of the chosen tier, in the order they are listed */
  ids: SplitLayerId[];
  layers: SplitLayerState[];
  /** Active split workflow mode: fused GPU backbone (with Nano Banana expression add-ons) vs legacy layer-by-layer. */
  mode: SplitMode;
  name: string;
  /** Automatic pre-split cropped-edge outpainting state (only active when clipped edges are enabled in plan). */
  outpaint: OutpaintState;
  phase: 'preparing' | 'ready' | 'error';
  /** Latest static composite Auto-QA report across assembled rest-pose layers. */
  qa: CompositeQAReport | null;
  /** True original pixel dimensions of the active source image (preserved even when rendering a scaled preview cutout). */
  sourceDim: { height: number; width: number } | null;
  /** True while a deferred full-resolution source artwork is still downloading in the background. */
  sourceLoading: boolean;
  sourceUrl: string;
  /** Pre-split illustration standardization state (convert tilted/occluded art to front-view A-pose white background). */
  standardize: StandardizeState;
  /** True once a split run or restored session has begun (pre-start wizard configuration keeps this false). */
  started: boolean;
  tierId: Tier['id'];
  /** the lowest tier this split can still be switched to: what is drawn already belongs to it or a higher one */
  floorTierId: Tier['id'];
}

async function sourceSize(blob: Blob): Promise<{ height: number; width: number }> {
  if (typeof createImageBitmap === 'undefined') throw new Error('createImageBitmap unavailable');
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
/** Normalises raw backbone transport/worker statuses into a stable UI progress stage. */
function normalizeBackboneStage(raw: string): BackboneStage {
  const s = raw.trim().toLowerCase();
  if (s === 'uploading') return 'uploading';
  if (s === 'queued' || s === 'pending') return 'queued';
  if (s === 'downloading') return 'downloading';
  if (s === 'assembling') return 'assembling';
  if (s === 'done') return 'done';
  if (s === 'error' || s === 'failed') return 'error';
  return 'running';
}

const BACKBONE_EXPRESSION_SET = new Set<string>(ALL_EXPRESSION_IDS);

export class SplitSession {
  private abort = new AbortController();
  private backboneAbort: AbortController | null = null;
  private outpaintAbort: AbortController | null = null;
  private outpaintApplied = false;
  /** Cached GPU backbone assembly so switching modes/tiers or adding Nano Banana overlays never loses or re-bills the backbone. */
  private backboneBase: BackboneAssembled | null = null;
  private backboneTier: Tier['id'] = 'standard';
  private readonly backboneThumbs = new Map<string, string>();
  private readonly cache: PlacedCache = new Map();
  private ctx: SplitCtx | null = null;
  private dirty = false;
  private assembledOnce = false;
  private assembling = false;
  private batchDrew = false;
  private settlePending = false;
  private startNotified = false;
  private startRequested = false;
  private started = false;
  private disposed = false;
  private readonly done = new Map<SplitLayerId, DoneLayer>();
  /** True once the user has actively drawn or restored layers in legacy layer-by-layer mode. */
  private layersModeTouched = false;
  private mode: SplitMode = 'layers';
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
  private analysis: SplitArtworkAnalysis | null = null;
  private analysisPromise: Promise<SplitArtworkAnalysis | null> | null = null;
  private customPlan: SplitCustomPlan | null = null;
  private skippedLayerIds = new Set<string>();
  private enabledExpressions: Set<CloseupId> | null = null;
  private subdivisions: SplitSubdivisionOptions | undefined = undefined;
  /** Pre-split standardization state: keeps original source + analysis intact so conversion is lossless & reversible. */
  private standardizeAbort: AbortController | null = null;
  private candidateBlob: Blob | null = null;
  private originalSource: Blob | null = null;
  private originalCutoutUrl: string | null = null;
  private originalAnalysis: SplitArtworkAnalysis | null = null;
  private originalRefUpload: Promise<string> | null = null;
  /** while a split is being opened again, nothing may replace the model on the stage: its fine-tuning is kept until a layer is redrawn */
  private muted = false;
  private source: Blob | null;
  private sourceLoader: (() => Promise<Blob>) | null;
  private sourcePromise: Promise<Blob> | null = null;
  private preparePromise: Promise<SplitCtx> | null = null;
  private sourceUrlOwned: boolean;

  constructor(source: SplitSourceInput, name: string, private readonly hooks: Hooks, opts: SplitSessionOptions = {}) {
    const isBlob = typeof source !== 'function';
    this.source = isBlob ? source : null;
    this.sourceLoader = isBlob ? null : source;
    this.sourceUrlOwned = isBlob;
    this.snap = {
      analysis: null,
      analyzing: false,
      assembling: false,
      backbone: {
        available: false,
        error: '',
        layers: [],
        pricing: null,
        probing: false,
        provider: null,
        stage: 'idle',
        startedAt: null,
        stats: null,
        status: 'idle',
        tierId: this.backboneTier,
        unitPriceUsd: null,
      },
      billingError: null,
      customPlan: null,
      cutoutUrl: null,
      detecting: false,
      edgeCrop: null,
      enhancement: null,
      error: '',
      expressionLayers: [],
      extras: [],
      ids: [],
      layers: [],
      mode: 'layers',
      name,
      outpaint: {
        applied: false,
        edges: [],
        error: '',
        stage: 'idle',
        startedAt: null,
        status: 'idle',
      },
      phase: 'preparing',
      qa: null,
      sourceDim: opts.initialDim ?? null,
      sourceLoading: !isBlob,
      sourceUrl: isBlob ? URL.createObjectURL(source) : (opts.previewUrl ?? ''),
      standardize: {
        applied: false,
        candidateCutoutUrl: null,
        candidateQuality: '2K',
        candidateUrl: null,
        error: '',
        errorObj: null,
        originalCutoutUrl: null,
        originalSourceUrl: null,
        running: false,
        status: '',
      },
      started: false,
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

  /** Resolves the full-resolution source blob (deduplicated across callers) and upgrades `sourceUrl` seamlessly. */
  private async ensureSource(): Promise<Blob> {
    if (this.source) return this.source;
    if (!this.sourceLoader) throw new Error('Source artwork is unavailable');
    if (!this.sourcePromise) {
      const loader = this.sourceLoader;
      this.sourcePromise = (async () => {
        const blob = await loader();
        if (this.disposed) return blob;
        this.source = blob;
        const prevUrl = this.snap.sourceUrl;
        const nextUrl = URL.createObjectURL(blob);
        if (this.sourceUrlOwned && prevUrl) URL.revokeObjectURL(prevUrl);
        this.sourceUrlOwned = true;
        const dim = await sourceSize(blob).catch(() => this.snap.sourceDim);
        if (this.disposed) {
          URL.revokeObjectURL(nextUrl);
          return blob;
        }
        this.snap = {
          ...this.snap,
          sourceDim: dim ?? this.snap.sourceDim,
          sourceLoading: false,
          sourceUrl: nextUrl,
        };
        this.refresh();
        return blob;
      })();
      this.sourcePromise.catch(() => {
        this.sourcePromise = null;
      });
    }
    return this.sourcePromise;
  }

  /** Ensures the full source blob is downloaded and `prepareSplit` has produced `this.ctx`. */
  private async ensurePrepared(opts: { layout?: SplitLayoutHint; withCutout?: boolean; yieldFrame?: boolean } = {}): Promise<SplitCtx> {
    if (this.ctx) return this.ctx;
    if (!this.preparePromise) {
      this.preparePromise = (async () => {
        const hadSyncSource = this.source !== null;
        const blob = await this.ensureSource();
        if (this.disposed) throw new Error('disposed');
        // Yield one tick after an instant synchronous open so the modal commits & paints before heavy canvas/segmentation work.
        if (opts.yieldFrame && hadSyncSource) {
          await new Promise<void>((r) => setTimeout(r, 0));
          if (this.disposed) throw new Error('disposed');
        }
        const dim = await sourceSize(blob).catch(() => this.snap.sourceDim);
        if (this.disposed) throw new Error('disposed');
        const cutoutTask =
          opts.withCutout && typeof buildForegroundCutout === 'function'
            ? buildForegroundCutout(blob).catch(() => null)
            : Promise.resolve(null);
        const ctx = await prepareSplit(blob, opts.layout && dim ? scaleLayoutHint(opts.layout, dim.width) : undefined);
        if (this.disposed) throw new Error('disposed');
        this.ctx = ctx;
        const nextEdgeCrop = ctx.edgeCrop ?? this.snap.edgeCrop;
        if ((dim && !this.snap.sourceDim) || nextEdgeCrop !== this.snap.edgeCrop) {
          this.snap = { ...this.snap, edgeCrop: nextEdgeCrop, ...(dim && !this.snap.sourceDim ? { sourceDim: dim } : {}) };
          this.refresh();
        }
        if (opts.withCutout) {
          void cutoutTask.then((cutoutBlob) => {
            if (!cutoutBlob || this.disposed) return;
            const prevCutout = this.snap.cutoutUrl;
            const nextCutout = URL.createObjectURL(cutoutBlob);
            if (prevCutout && prevCutout !== this.originalCutoutUrl) URL.revokeObjectURL(prevCutout);
            this.snap = { ...this.snap, cutoutUrl: nextCutout };
            this.refresh();
          });
        }
        return ctx;
      })();
      this.preparePromise.catch(() => {
        this.preparePromise = null;
      });
    }
    return this.preparePromise;
  }

  /** Reads the picture and puts the local split on the stage, so there is something to see before anything is drawn. */
  async init(opts: {
    assemble?: boolean;
    /** When true (pre-start interactive wizard), enters `ready` immediately so Step 1 renders on frame 1 while source/ctx/backbone prepare in the background. */
    eagerConfigure?: boolean;
    layout?: SplitLayoutHint;
    probeBackbone?: boolean;
    restore?: { assemble?: boolean; geoms?: Record<string, CloseupGeom>; layers: Map<SplitLayerId, File>; tierId?: string };
  } = {}): Promise<void> {
    const shouldProbe = opts.probeBackbone !== false;
    if (opts.eagerConfigure && !opts.restore) {
      this.snap = {
        ...this.snap,
        backbone: {
          ...this.snap.backbone,
          probing: shouldProbe,
          status: shouldProbe ? 'idle' : 'unavailable',
        },
        error: '',
        phase: 'ready',
        sourceLoading: !this.source,
      };
      this.refresh();

      const bbTask = (
        shouldProbe
          ? checkBackboneStatus().catch(() => ({ available: false, pricing: null, provider: null }))
          : Promise.resolve({ available: false, pricing: null, provider: null })
      ).then((bbStatus) => {
        if (this.disposed) return;
        if (bbStatus.available && !this.layersModeTouched && !this.started) {
          this.mode = 'backbone';
        }
        const bbPricing = bbStatus.pricing ?? null;
        this.snap = {
          ...this.snap,
          backbone: {
            ...this.snap.backbone,
            available: bbStatus.available,
            pricing: bbPricing,
            probing: false,
            provider: bbStatus.provider,
            stage: this.snap.backbone.status === 'running' ? this.snap.backbone.stage : 'idle',
            status:
              this.snap.backbone.status === 'running' || this.snap.backbone.status === 'done'
                ? this.snap.backbone.status
                : bbStatus.available
                  ? 'idle'
                  : 'unavailable',
            unitPriceUsd: resolveBackbonePriceUsd(bbPricing),
          },
          mode: this.mode,
        };
        this.refresh();
      });

      const prepTask = this.ensurePrepared({
        layout: opts.layout,
        withCutout: true,
        yieldFrame: true,
      })
        .then(() => {
          if (this.disposed) return;
          if (opts.assemble !== false) void this.assemble();
        })
        .catch((e) => {
          if (this.disposed) return;
          this.snap = {
            ...this.snap,
            analyzing: false,
            error: (e as Error).message,
            phase: 'error',
            sourceLoading: false,
          };
          this.refresh();
        });

      await Promise.all([bbTask, prepTask]);
      return;
    }

    try {
      const blob = await this.ensureSource();
      if (this.disposed) return;
      const dim = await sourceSize(blob).catch(() => null);
      const [ctx, bbStatus, cutoutBlob] = await Promise.all([
        prepareSplit(blob, opts.layout && dim ? scaleLayoutHint(opts.layout, dim.width) : undefined),
        !shouldProbe
          ? Promise.resolve({ available: false, pricing: null, provider: null })
          : checkBackboneStatus().catch(() => ({ available: false, pricing: null, provider: null })),
        !opts.restore && typeof buildForegroundCutout === 'function' ? buildForegroundCutout(blob).catch(() => null) : Promise.resolve(null),
      ]);
      if (this.disposed) return;
      this.ctx = ctx;
      if (opts.restore) {
        await this.restore(opts.restore.layers, { ...opts.restore, assemble: false });
        if (this.disposed) return;
      } else if (bbStatus.available && !this.layersModeTouched) {
        this.mode = 'backbone';
      }
      const bbPricing = bbStatus.pricing ?? null;
      const cutoutUrl = cutoutBlob ? URL.createObjectURL(cutoutBlob) : null;
      this.snap = {
        ...this.snap,
        backbone: {
          ...this.snap.backbone,
          available: bbStatus.available,
          pricing: bbPricing,
          probing: false,
          provider: bbStatus.provider,
          stage: 'idle',
          status: bbStatus.available ? 'idle' : 'unavailable',
          unitPriceUsd: resolveBackbonePriceUsd(bbPricing),
        },
        cutoutUrl,
        edgeCrop: ctx.edgeCrop ?? null,
        error: '',
        mode: this.mode,
        phase: 'ready',
        sourceDim: dim,
        sourceLoading: false,
      };
      this.refresh();
      if (opts.restore) {
        if (opts.restore.assemble !== false) void this.assemble();
      } else if (opts.assemble !== false) {
        void this.assemble();
      }
    } catch (e) {
      if (this.disposed) return;
      this.snap = { ...this.snap, error: (e as Error).message, phase: 'error', sourceLoading: false };
      this.refresh();
    }
  }

  /** Puts layers that were drawn earlier (read back from the history) in place, so nothing is drawn or paid for again. */
  async restore(layers: Map<SplitLayerId, File>, opts: { assemble?: boolean; geoms?: Record<string, CloseupGeom>; tierId?: string } = {}): Promise<void> {
    if (!this.ctx) return;
    // the accessories of an ultra split are not looked for again: that would be another paid call over what was already drawn
    this.detected = true;
    this.layersModeTouched = true;
    this.started = true;
    this.mode = 'layers';
    this.muted = opts.assemble === false;
    this.setTier((opts.tierId as Tier['id'] | undefined) ?? tierForLayers([...layers.keys()]));
    // accessories that came with the layers (a sample pack's ahoge, ears, tail, or detected custom accessories) are listed and kept
    if (isUltraTier(this.tier.id)) {
      for (const id of layers.keys()) {
        const part = PACK_EXTRAS[id] ?? customExtraOf(id);
        if (part && !this.extras.some((e) => e.id === id)) { this.extras.push(part); this.chosen.add(id); }
      }
      this.syncPrompts();
    }
    for (const [id, file] of layers) {
      if (!this.ids().includes(id)) continue;
      // Pin each restored close-up's crop geometry immediately (preferring persisted per-layer geom, falling back
      // to the restored manifest crop) so later crop refinement or single-layer redraws can never shift untouched layers.
      const geom = opts.geoms?.[id] ?? (typeof cropGeomOf === 'function' ? cropGeomOf(this.ctx, id) : undefined);
      this.done.set(id, { file, ...(geom ? { geom } : {}), version: 1 });
      this.patch(id, { status: 'done', thumb: URL.createObjectURL(file), version: 1 });
    }
    this.muted = false;
    if (opts.assemble === false) this.assembledOnce = true;
    else await this.assemble();
  }

  /** What is needed to open this split again later: the picture it started from, the layers drawn so far, and their close-up crop geometries. */
  exportState(): { crops?: Record<string, CloseupGeom>; layers: { file: File; id: SplitLayerId }[]; source: Blob; tierId: string } {
    const crops: Record<string, CloseupGeom> = {};
    let hasCrops = false;
    for (const [id, d] of this.done) {
      if (d.geom) {
        crops[id] = d.geom;
        hasCrops = true;
      }
    }
    return {
      ...(hasCrops ? { crops } : {}),
      layers: [...this.done].map(([id, d]) => ({ file: d.file, id })),
      source: this.source ?? new Blob(),
      tierId: this.tier.id,
    };
  }

  dispose(): void {
    this.disposed = true;
    this.abort.abort();
    this.outpaintAbort?.abort();
    this.outpaintAbort = null;
    this.backboneAbort?.abort();
    this.backboneAbort = null;
    this.standardizeAbort?.abort();
    this.standardizeAbort = null;
    this.queue.length = 0;
    for (const s of this.states.values()) if (s.thumb) URL.revokeObjectURL(s.thumb);
    for (const url of this.backboneThumbs.values()) URL.revokeObjectURL(url);
    this.backboneThumbs.clear();
    if (this.snap.standardize.candidateUrl) URL.revokeObjectURL(this.snap.standardize.candidateUrl);
    if (this.snap.standardize.candidateCutoutUrl) URL.revokeObjectURL(this.snap.standardize.candidateCutoutUrl);
    if (this.snap.standardize.originalSourceUrl && this.snap.standardize.originalSourceUrl !== this.snap.sourceUrl) {
      URL.revokeObjectURL(this.snap.standardize.originalSourceUrl);
    }
    if (this.snap.cutoutUrl && this.snap.cutoutUrl !== this.originalCutoutUrl) {
      URL.revokeObjectURL(this.snap.cutoutUrl);
    }
    if (this.originalCutoutUrl) URL.revokeObjectURL(this.originalCutoutUrl);
    if (this.sourceUrlOwned && this.snap.sourceUrl) URL.revokeObjectURL(this.snap.sourceUrl);
    this.listeners.clear();
  }

  /**
   * Switches between fused GPU backbone mode and legacy Nano Banana layer-by-layer mode.
   * Switching to `layers` never wipes an active backbone stage until layers are actually drawn in `layers` mode;
   * switching back to `backbone` restores the cached backbone rig (plus any overlays) immediately with zero cost.
   */
  setMode(mode: SplitMode): void {
    if (mode === this.mode) return;
    if (mode === 'backbone' && !this.snap.backbone.available && !this.backboneBase && this.snap.backbone.status !== 'running') return;
    this.mode = mode;
    this.refresh();
    if (mode === 'backbone') {
      if (this.backboneBase) void this.assemble();
    } else if (this.assembledOnce && (this.layersModeTouched || !this.backboneBase)) {
      void this.assemble();
    }
  }

  /** Selects the See-through quality tier (`standard`: backbone only, `fine`: +4 core expressions, `ultra`: +9 expressions). */
  setBackboneTier(id: Tier['id']): void {
    if (this.backboneTier === id) return;
    this.backboneTier = id;
    this.refresh();
  }

  setTier(id: Tier['id']): void {
    const next = TIERS.find((t) => t.id === id);
    if (!next || !next.available || next.id === this.tier.id) return;
    // drawn layers are not thrown away by going down a tier: the lower tiers are no use once the higher one has been drawn
    if (TIERS.indexOf(next) < TIERS.findIndex((t) => t.id === this.floorTier())) return;
    const crossesUltra = isUltraTier(next.id) !== isUltraTier(this.tier.id);
    this.tier = next;
    if (crossesUltra) this.swapReadings();
    this.syncPrompts();
    this.refresh();
    if (isUltraTier(next.id) && !this.detected) void this.detect();
    // Never overwrite a cached GPU backbone stage or untouched pre-start stage when merely browsing tier options.
    if (this.assembledOnce && this.mode === 'layers' && (this.layersModeTouched || !this.backboneBase)) {
      void this.assemble();
    }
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

  /** Active (non-skipped) ultra optional layers so `body`, `front_hair`, and `back_hair` prompts keep skipped parts cleanly intact. */
  private activeUltraLayers(): LayerId[] {
    const pool = this.tier.id === 'ultra_plus' ? [...ULTRA_DEFAULT, ...ULTRA_PLUS_LAYERS] : ULTRA_DEFAULT;
    return pool.filter((id) => !this.skippedLayerIds.has(id));
  }

  /** body, front hair, back hair, face and detected accessories read differently across ultra tiers: an unedited prompt follows the tier and the choice */
  private syncPrompts(): void {
    const activeUltra = this.activeUltraLayers();
    for (const id of ['body', 'front_hair', 'back_hair', 'face', ...this.extras.map((e) => e.id)]) {
      const st = this.states.get(id);
      if (st && !st.edited) this.states.set(id, { ...st, prompt: layerDefaultPrompt(id, this.tier.id, this.chosenExtras(), activeUltra) });
    }
  }

  private chosenExtras(): DetectedPart[] {
    return this.extras.filter((e) => this.chosen.has(e.id));
  }

  /**
   * Runs one pre-split artwork analysis pass (vision + geometric layout) and caches it for the session so switching
   * tiers or modes never re-runs analysis. Also seeds `extras` so ultra mode does not perform a duplicate vision call.
   */
  async analyze(): Promise<SplitArtworkAnalysis | null> {
    if (this.disposed) return null;
    if (!this.ctx && !this.preparePromise && !this.sourceLoader) return null;
    if (this.analysis) return this.analysis;
    if (this.analysisPromise) return this.analysisPromise;
    this.snap = { ...this.snap, analyzing: true };
    this.refresh();
    this.analysisPromise = (async () => {
      try {
        const ctx = this.ctx ?? (await this.ensurePrepared());
        if (this.disposed) return null;
        const res = await analyzeArtwork(ctx);
        if (this.disposed) return null;
        this.analysis = res;
        if (!this.detected) {
          this.detected = true;
          this.extras = res.extras;
          for (const e of res.extras) this.chosen.add(e.id);
          this.syncPrompts();
        }
        return res;
      } catch (e) {
        if (!this.disposed && !this.ctx) {
          this.snap = { ...this.snap, analyzing: false, error: (e as Error).message, phase: 'error', sourceLoading: false };
          this.refresh();
        }
        return null;
      } finally {
        this.analysisPromise = null;
        if (!this.disposed) {
          this.snap = { ...this.snap, analysis: this.analysis, analyzing: false };
          this.refresh();
        }
      }
    })();
    return this.analysisPromise;
  }

  /**
   * Converts the original uploaded artwork into a clean Live2D-ready front-facing A-pose standing illustration
   * using Nano Banana 3, keeping the candidate ready for side-by-side comparison before the user adopts it.
   */
  async standardize(opts: { framing: StandardizeFraming; quality: '1K' | '2K' | '4K'; userNote?: string }): Promise<boolean> {
    if (this.disposed || this.started) return false;
    if (!this.ctx && !this.preparePromise && !this.sourceLoader) return false;
    this.standardizeAbort?.abort();
    const ctl = new AbortController();
    this.standardizeAbort = ctl;

    const patchStd = (patch: Partial<StandardizeState>) => {
      this.snap = { ...this.snap, standardize: { ...this.snap.standardize, ...patch } };
      this.refresh();
    };
    patchStd({ candidateQuality: opts.quality, error: '', errorObj: null, running: true, status: 'upload' });

    try {
      await this.ensurePrepared();
      if (ctl.signal.aborted || this.disposed || !this.source) return false;
      // Always draw from the true original artwork so retries never compound generational drift.
      const baseBlob = this.originalSource ?? this.source;
      const baseAnalysis = this.originalAnalysis ?? this.analysis;
      if (!this.originalRefUpload) {
        this.originalRefUpload = (async () => {
          const prepared =
            typeof prepareStandardizeReference === 'function' ? await prepareStandardizeReference(baseBlob) : baseBlob;
          const ext = prepared.type === 'image/png' ? 'png' : prepared.type === 'image/webp' ? 'webp' : 'jpg';
          return uploadReference(prepared, `standardize-source.${ext}`);
        })();
        this.originalRefUpload.catch(() => {
          this.originalRefUpload = null;
        });
      }
      const refUrl = await this.originalRefUpload;
      if (ctl.signal.aborted || this.disposed) return false;

      // Keep native aspect ratio (`auto`, i.e. omit `aspectRatio`) when preserving framing so 9:16 portraits
      // are never widened to 2:3; use tall standing `2:3` when extending to full body.
      const aspectRatio = opts.framing === 'full_body' ? '2:3' : undefined;

      const suit = baseAnalysis?.suitability;
      const prompt = buildStandardizePrompt({
        framing: opts.framing,
        issues: suit?.issues.map((i) => i.code),
        userNote: opts.userNote,
      });

      const img = await generateImage(
        {
          ...(aspectRatio ? { aspectRatio } : {}),
          imageUrls: [refUrl],
          prompt,
          resolution: opts.quality,
        },
        {
          onStatus: (s) => {
            if (!ctl.signal.aborted && !this.disposed) patchStd({ status: s });
          },
          signal: ctl.signal,
        },
      );
      if (ctl.signal.aborted || this.disposed) return false;

      patchStd({ status: 'downloading' });
      const blob = await fetchGeneratedBlob(img.url);
      if (ctl.signal.aborted || this.disposed) return false;

      if (this.snap.standardize.candidateUrl) URL.revokeObjectURL(this.snap.standardize.candidateUrl);
      if (this.snap.standardize.candidateCutoutUrl) URL.revokeObjectURL(this.snap.standardize.candidateCutoutUrl);
      this.candidateBlob = blob;
      const candidateUrl = URL.createObjectURL(blob);
      const candCutout =
        typeof buildForegroundCutout === 'function' ? await buildForegroundCutout(blob).catch(() => null) : null;
      const candidateCutoutUrl = candCutout ? URL.createObjectURL(candCutout) : null;
      patchStd({
        candidateCutoutUrl,
        candidateQuality: opts.quality,
        candidateUrl,
        error: '',
        errorObj: null,
        originalCutoutUrl: this.originalCutoutUrl ?? this.snap.cutoutUrl,
        running: false,
        status: '',
      });

      // Save the generated standard illustration to the user's gallery in the background so it is never lost.
      void addToGallery(blob, {
        description: suit?.characterSummary || `${this.snap.name} (standardized)`,
        name: `${this.snap.name} (Standard)`,
        origin: 'generated',
        sourceId: img.generationId,
      }).catch((e: Error) => console.warn('[live2d-studio] could not keep standardized artwork in gallery', e));

      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError' || this.disposed) return false;
      if (e instanceof NotSignedInError) this.hooks.onAuthError();
      else if (isInsufficientCredits(e)) this.hooks.onBillingError?.(e);
      patchStd({ error: (e as Error).message, errorObj: e, running: false, status: '' });
      return false;
    } finally {
      if (this.standardizeAbort === ctl) this.standardizeAbort = null;
    }
  }

  /** Cancels any in-flight standardization and discards the unapplied preview candidate. */
  clearStandardizeCandidate(): void {
    this.standardizeAbort?.abort();
    this.standardizeAbort = null;
    if (this.snap.standardize.candidateUrl) URL.revokeObjectURL(this.snap.standardize.candidateUrl);
    if (this.snap.standardize.candidateCutoutUrl) URL.revokeObjectURL(this.snap.standardize.candidateCutoutUrl);
    this.candidateBlob = null;
    this.snap = {
      ...this.snap,
      standardize: {
        ...this.snap.standardize,
        candidateCutoutUrl: null,
        candidateUrl: null,
        error: '',
        errorObj: null,
        running: false,
        status: '',
      },
    };
    this.refresh();
  }

  /**
   * Adopts the generated standardized illustration as the active split source, preserving the original artwork
   * for instant revert, and immediately triggers a fresh free Step 2 analysis to refresh the part checklist.
   */
  async applyStandardized(): Promise<boolean> {
    if (!this.candidateBlob || this.started || this.disposed) return false;
    const nextBlob = this.candidateBlob;
    const prevSourceUrl = this.snap.sourceUrl;
    const originalUrl = this.snap.standardize.originalSourceUrl ?? prevSourceUrl;
    if (!this.originalSource) {
      this.originalSource = this.source;
      this.originalCutoutUrl = this.snap.cutoutUrl;
      this.originalAnalysis = this.analysis;
    } else if (this.snap.cutoutUrl && this.snap.cutoutUrl !== this.originalCutoutUrl) {
      URL.revokeObjectURL(this.snap.cutoutUrl);
    }
    const reusedCutoutUrl = this.snap.standardize.candidateCutoutUrl;
    if (this.snap.standardize.candidateUrl) URL.revokeObjectURL(this.snap.standardize.candidateUrl);
    this.candidateBlob = null;

    // Revoke a previously applied standardized URL if the user converts more than once, but keep originalUrl intact.
    if (this.sourceUrlOwned && prevSourceUrl !== originalUrl) URL.revokeObjectURL(prevSourceUrl);

    this.source = nextBlob;
    this.sourceUrlOwned = true;
    this.outpaintApplied = false;
    const nextSourceUrl = URL.createObjectURL(nextBlob);
    const nextDim = await sourceSize(nextBlob).catch(() => null);
    this.analysis = null;
    this.analysisPromise = null;
    this.detected = false;
    this.extras = [];
    this.chosen.clear();
    this.cache.clear();

    this.snap = {
      ...this.snap,
      analysis: null,
      analyzing: true,
      cutoutUrl: reusedCutoutUrl,
      edgeCrop: null,
      outpaint: { applied: false, edges: [], error: '', stage: 'idle', startedAt: null, status: 'idle' },
      sourceDim: nextDim,
      sourceUrl: nextSourceUrl,
      standardize: {
        ...this.snap.standardize,
        applied: true,
        candidateCutoutUrl: null,
        candidateUrl: null,
        error: '',
        errorObj: null,
        originalCutoutUrl: this.originalCutoutUrl,
        originalSourceUrl: originalUrl,
        running: false,
        status: '',
      },
    };
    this.refresh();

    try {
      const [ctx, cutoutBlob] = await Promise.all([
        prepareSplit(this.source),
        reusedCutoutUrl
          ? Promise.resolve(null)
          : typeof buildForegroundCutout === 'function'
            ? buildForegroundCutout(this.source).catch(() => null)
            : Promise.resolve(null),
      ]);
      if (this.disposed) return false;
      this.ctx = ctx;
      if (ctx.edgeCrop) {
        this.snap = { ...this.snap, edgeCrop: ctx.edgeCrop };
        this.refresh();
      }
      if (cutoutBlob) {
        this.snap = { ...this.snap, cutoutUrl: URL.createObjectURL(cutoutBlob) };
        this.refresh();
      }
      await this.analyze();
      return true;
    } catch (e) {
      if (!this.disposed) {
        this.snap = { ...this.snap, analyzing: false, error: (e as Error).message };
        this.refresh();
      }
      return false;
    }
  }

  /** Restores the original uploaded illustration and its cached analysis instantly (zero extra VLM calls). */
  async revertToOriginal(): Promise<boolean> {
    if (!this.originalSource || !this.snap.standardize.originalSourceUrl || this.started || this.disposed) return false;
    this.standardizeAbort?.abort();
    this.standardizeAbort = null;
    if (this.snap.standardize.candidateUrl) URL.revokeObjectURL(this.snap.standardize.candidateUrl);
    if (this.snap.standardize.candidateCutoutUrl) URL.revokeObjectURL(this.snap.standardize.candidateCutoutUrl);
    this.candidateBlob = null;

    const currentUrl = this.snap.sourceUrl;
    const originalUrl = this.snap.standardize.originalSourceUrl;
    if (currentUrl !== originalUrl) URL.revokeObjectURL(currentUrl);
    if (this.snap.cutoutUrl && this.snap.cutoutUrl !== this.originalCutoutUrl) {
      URL.revokeObjectURL(this.snap.cutoutUrl);
    }

    this.source = this.originalSource;
    this.outpaintApplied = false;
    const origDim = await sourceSize(this.source).catch(() => null);
    this.analysis = this.originalAnalysis;
    this.analysisPromise = null;
    this.extras = this.analysis?.extras ?? [];
    this.detected = !!this.analysis;
    this.chosen.clear();
    for (const e of this.extras) this.chosen.add(e.id);
    this.cache.clear();

    this.snap = {
      ...this.snap,
      analysis: this.analysis,
      analyzing: false,
      cutoutUrl: this.originalCutoutUrl,
      edgeCrop: this.analysis?.edgeCrop ?? null,
      outpaint: { applied: false, edges: [], error: '', stage: 'idle', startedAt: null, status: 'idle' },
      sourceDim: origDim,
      sourceUrl: originalUrl,
      standardize: {
        ...this.snap.standardize,
        applied: false,
        candidateCutoutUrl: null,
        candidateUrl: null,
        error: '',
        errorObj: null,
        running: false,
        status: '',
      },
    };
    this.refresh();

    try {
      const ctx = await prepareSplit(this.source);
      if (!this.disposed) this.ctx = ctx;
      return true;
    } catch {
      return false;
    }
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
    if (this.assembledOnce && this.mode === 'layers' && (this.layersModeTouched || !this.backboneBase)) void this.assemble();
  }

  /** Includes or leaves out a detected accessory (and so whether it is drawn and paid for). */
  toggleExtra(id: string): void {
    if (!this.extras.some((e) => e.id === id)) return;
    if (this.chosen.has(id)) this.chosen.delete(id);
    else this.chosen.add(id);
    this.syncPrompts();
    this.refresh();
    if (this.assembledOnce && this.mode === 'layers' && (this.layersModeTouched || !this.backboneBase)) void this.assemble();
  }

  setPrompt(id: SplitLayerId, text: string): void {
    const s = this.state(id);
    this.states.set(id, { ...s, edited: text !== layerDefaultPrompt(id, this.tier.id, this.chosenExtras(), this.activeUltraLayers()), prompt: text });
    this.refresh();
  }

  resetPrompt(id: SplitLayerId): void {
    this.setPrompt(id, layerDefaultPrompt(id, this.tier.id, this.chosenExtras(), this.activeUltraLayers()));
  }

  /** the layers of the chosen tier that are not drawn yet (or failed) */
  pending(): SplitLayerId[] {
    return this.ids().filter((id) => {
      const st = this.state(id).status;
      return st === 'idle' || st === 'error';
    });
  }

  /**
   * Starts a fresh split from the pre-editor wizard with the chosen mode (`backbone` = See-through, `layers` = Nano Banana)
   * and quality tier (`standard` = Basic, `fine` = Standard, `ultra` = Fine).
   * When `previewFirst` is true (default for new characters / new looks), switches the stage immediately to a local preview
   * of the new artwork before GPU queueing or accessory detection begins so entering the editor never shows the previous character.
   */
  async start(
    mode: SplitMode,
    tierId: Tier['id'],
    opts: { plan?: SplitCustomPlan; previewFirst?: boolean } = {},
  ): Promise<boolean> {
    if (this.disposed) return false;
    if (!this.ctx && !this.preparePromise && !this.sourceLoader) return false;
    const previewFirst = opts.previewFirst !== false;
    const plan = opts.plan ?? null;
    this.customPlan = plan;
    this.skippedLayerIds = new Set(plan?.skippedLayerIds ?? []);
    this.subdivisions = plan?.subdivisions ?? defaultSubdivisionForTier(tierId);
    this.enabledExpressions = plan ? new Set(plan.enabledExpressions) : null;
    if (plan) {
      const allowExtra = new Set(plan.enabledExtraIds);
      this.chosen.clear();
      for (const e of this.extras) {
        if (allowExtra.has(e.id)) this.chosen.add(e.id);
      }
    }
    this.started = true;
    this.startRequested = true;
    if (mode === 'backbone') {
      this.mode = 'backbone';
      this.backboneTier = tierId;
      this.refresh();
    } else {
      this.mode = 'layers';
      this.layersModeTouched = true;
      this.setTier(tierId);
      this.syncPrompts();
      this.refresh();
    }
    if (!this.ctx) {
      try {
        await this.ensurePrepared();
      } catch (e) {
        if (!this.disposed) {
          this.started = false;
          this.snap = { ...this.snap, error: (e as Error).message, phase: 'error', sourceLoading: false };
          this.refresh();
        }
        return false;
      }
      if (this.disposed) return false;
    }
    const wantOutpaint = plan?.outpaintEdges?.length ? [...plan.outpaintEdges] : [];
    if (wantOutpaint.length > 0 && !this.outpaintApplied && typeof outpaintCroppedEdges === 'function') {
      const ok = await this.runOutpaint(wantOutpaint);
      if (!ok || this.disposed) return false;
    }
    if (mode === 'backbone') {
      if (previewFirst && !this.assembledOnce) {
        await this.assemble();
        if (this.disposed) return false;
      }
      const ok = await this.runBackbone({
        skipParts: this.skippedLayerIds,
        subdivisions: this.subdivisions,
        tierId,
      });
      if (!ok || this.disposed) return false;
      const exprs = plan ? [...plan.enabledExpressions] : [...backboneTierExpressions(tierId)];
      if (exprs.length > 0) this.runExpressions(exprs);
      return true;
    }
    if (previewFirst && !this.assembledOnce) {
      await this.assemble();
      if (this.disposed) return false;
    }
    if (isUltraTier(tierId) && !this.detected) await this.detect();
    if (this.disposed) return false;
    this.run();
    if (!this.assembledOnce) void this.assemble();
    return true;
  }

  /** Draws the layers (the missing ones by default). A layer already queued or running is left alone. */
  run(ids: SplitLayerId[] = this.pending()): void {
    if (!this.ctx) return;
    this.started = true;
    if (this.mode === 'layers') this.layersModeTouched = true;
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

  /** Generates any missing dynamic expression add-ons (or the specified subset) via Nano Banana 3 and merges them onto the backbone rig. */
  runExpressions(ids?: SplitLayerId[]): void {
    const defaultIds = this.backboneTier === 'ultra_plus' ? ALL_EXPRESSION_IDS : BACKBONE_EXPRESSION_IDS;
    const targets = (ids ?? [...defaultIds]).filter((id) => BACKBONE_EXPRESSION_SET.has(id));
    const missing = ids ? targets : targets.filter((id) => {
      const st = this.state(id).status;
      return st === 'idle' || st === 'error';
    });
    if (missing.length > 0) this.run(missing);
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

  /**
   * Automatically expands & outpaints clipped frame edge(s) (`left`, `right`, `top`) before decomposition,
   * upgrading `this.source` and `this.ctx` seamlessly so all downstream backbone/layer splits receive the
   * complete character silhouette. Never runs twice for the same source.
   */
  private async runOutpaint(edges: readonly CroppedEdge[]): Promise<boolean> {
    if (this.disposed || !this.source || edges.length === 0 || this.outpaintApplied) return true;
    this.outpaintAbort?.abort();
    const ctl = new AbortController();
    this.outpaintAbort = ctl;

    const patchOutpaint = (patch: Partial<OutpaintState>) => {
      this.snap = { ...this.snap, outpaint: { ...this.snap.outpaint, ...patch } };
      this.refresh();
    };
    this.snap = { ...this.snap, billingError: null };
    patchOutpaint({
      applied: false,
      edges: [...edges],
      error: '',
      stage: 'preparing',
      startedAt: Date.now(),
      status: 'running',
    });

    try {
      let result: Awaited<ReturnType<typeof outpaintCroppedEdges>>;
      for (let attempt = 0; ; attempt++) {
        try {
          result = await outpaintCroppedEdges(this.source, edges, ctl.signal, (stage) => {
            if (!ctl.signal.aborted && !this.disposed && this.snap.outpaint.status === 'running') {
              patchOutpaint({ stage });
            }
          });
          break;
        } catch (e) {
          if (ctl.signal.aborted || (e as Error).name === 'AbortError' || e instanceof NotSignedInError || isInsufficientCredits(e)) throw e;
          if (attempt >= RETRIES) throw e;
        }
      }
      if (ctl.signal.aborted || this.disposed) return false;

      if (!this.originalSource) {
        this.originalSource = this.source;
        this.originalCutoutUrl = this.snap.cutoutUrl;
        this.originalAnalysis = this.analysis;
      }

      const nextBlob = result.blob;
      const prevSourceUrl = this.snap.sourceUrl;
      const nextSourceUrl = URL.createObjectURL(nextBlob);
      const nextDim = await sourceSize(nextBlob).catch(() => null);
      const [nextCtx, cutoutBlob] = await Promise.all([
        prepareSplit(nextBlob),
        typeof buildForegroundCutout === 'function' ? buildForegroundCutout(nextBlob).catch(() => null) : Promise.resolve(null),
      ]);
      if (ctl.signal.aborted || this.disposed) {
        URL.revokeObjectURL(nextSourceUrl);
        return false;
      }

      if (this.sourceUrlOwned && prevSourceUrl && prevSourceUrl !== this.snap.standardize.originalSourceUrl) {
        URL.revokeObjectURL(prevSourceUrl);
      }

      if (this.snap.cutoutUrl && this.snap.cutoutUrl !== this.originalCutoutUrl) {
        URL.revokeObjectURL(this.snap.cutoutUrl);
      }
      const nextCutoutUrl = cutoutBlob ? URL.createObjectURL(cutoutBlob) : null;

      this.source = nextBlob;
      this.sourceUrlOwned = true;
      this.ctx = nextCtx;
      this.outpaintApplied = true;
      this.cache.clear();
      this.backboneBase = null;

      this.snap = {
        ...this.snap,
        cutoutUrl: nextCutoutUrl,
        edgeCrop: nextCtx.edgeCrop ?? null,
        outpaint: {
          applied: true,
          edges: [...edges],
          error: '',
          stage: 'done',
          startedAt: null,
          status: 'done',
        },
        sourceDim: nextDim ?? this.snap.sourceDim,
        sourceUrl: nextSourceUrl,
      };
      this.refresh();
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError' || this.disposed) {
        if (!this.disposed) {
          patchOutpaint({ error: '', stage: 'idle', startedAt: null, status: 'idle' });
        }
        return false;
      }
      if (e instanceof NotSignedInError) {
        this.hooks.onAuthError();
      } else if (isInsufficientCredits(e)) {
        this.snap = { ...this.snap, billingError: e };
        this.hooks.onBillingError?.(e);
      }
      patchOutpaint({
        error: (e as Error).message,
        stage: 'error',
        startedAt: null,
        status: 'error',
      });
      return false;
    } finally {
      if (this.outpaintAbort === ctl) this.outpaintAbort = null;
    }
  }

  /** Stops what is being drawn: layers not finished go back to waiting. Images already requested from LobeHub may still be billed. */
  stop(): void {
    this.abort.abort();
    this.abort = new AbortController();
    this.stopOutpaint();
    this.stopBackbone();
    this.queue.length = 0;
    for (const [id, st] of [...this.states]) {
      if (st.status === 'running' || st.status === 'queued') this.patch(id, { status: this.done.has(id) ? 'done' : 'idle' });
    }
  }

  /** Cancels an in-flight pre-split edge outpainting step. */
  stopOutpaint(): void {
    if (!this.outpaintAbort) return;
    this.outpaintAbort.abort();
    this.outpaintAbort = null;
    if (this.snap.outpaint.status === 'running') {
      this.snap = {
        ...this.snap,
        outpaint: {
          ...this.snap.outpaint,
          error: '',
          stage: this.outpaintApplied ? 'done' : 'idle',
          startedAt: null,
          status: this.outpaintApplied ? 'done' : 'idle',
        },
      };
      this.refresh();
    }
  }

  /** Cancels an in-flight hybrid backbone decomposition. */
  stopBackbone(): void {
    if (!this.backboneAbort) return;
    this.backboneAbort.abort();
    this.backboneAbort = null;
    if (this.snap.backbone.status === 'running') {
      const hasResult = !!this.backboneBase || !!this.snap.backbone.stats;
      this.snap = {
        ...this.snap,
        backbone: {
          ...this.snap.backbone,
          error: '',
          stage: hasResult ? 'done' : 'idle',
          startedAt: null,
          status: hasResult ? 'done' : 'idle',
        },
      };
      this.refresh();
    }
  }

  /** Encodes object-URL preview thumbnails for all parts in the cached backbone assembly (browser-only). */
  private async buildBackboneThumbs(split: BackboneAssembled): Promise<void> {
    if (typeof document === 'undefined' || !split.entries?.length) return;
    for (const url of this.backboneThumbs.values()) URL.revokeObjectURL(url);
    this.backboneThumbs.clear();
    const parts = split.manifest?.parts ?? [];
    for (let i = 0; i < parts.length && i < split.entries.length; i++) {
      if (this.disposed) return;
      const part = parts[i];
      const entry = split.entries[i];
      if (!entry?.image?.data?.length) continue;
      try {
        const c = rawToCanvas(entry.image);
        const blob = await new Promise<Blob | null>((ok) => (typeof c.toBlob === 'function' ? c.toBlob(ok, 'image/png') : ok(null)));
        if (blob && !this.disposed) {
          this.backboneThumbs.set(part.id, URL.createObjectURL(blob));
        }
      } catch {
        // skip thumbnail encoding if browser canvas is unavailable
      }
    }
  }

  /** Returns the Nano Banana overlays (expressions + per-layer redraws) applicable to the cached backbone rig. */
  private backboneOverlays(): Map<SplitLayerId, DoneLayer> {
    const allowed = new Set<string>(ALL_EXPRESSION_IDS);
    for (const part of this.backboneBase?.manifest?.parts ?? []) {
      const rid = backboneRedrawIdOf(part.id);
      if (rid) allowed.add(rid);
    }
    const overlays = new Map<SplitLayerId, DoneLayer>();
    for (const [id, entry] of this.done) {
      if (allowed.has(id)) overlays.set(id, entry);
    }
    return overlays;
  }

  /**
   * Runs one-click hybrid backbone decomposition (See-through V3 + hair subdivision + residual accessories +
   * occlusion DAG + lossless source restoration + procedural lighting) and applies the assembled rig to stage.
   * Returns `true` when applied, or `false` when cancelled/unavailable/failed.
   */
  async runBackbone(opts?: { skipParts?: ReadonlySet<string>; subdivisions?: SplitSubdivisionOptions; tierId?: Tier['id'] }): Promise<boolean> {
    if (!this.ctx || this.disposed || this.snap.backbone.status === 'running') return false;
    this.backboneAbort?.abort();
    const ctl = new AbortController();
    this.backboneAbort = ctl;
    this.started = true;
    this.mode = 'backbone';
    if (opts?.tierId) this.backboneTier = opts.tierId;
    if (opts?.skipParts) this.skippedLayerIds = new Set(opts.skipParts);
    if (opts?.subdivisions) this.subdivisions = opts.subdivisions;
    this.snap = {
      ...this.snap,
      backbone: {
        ...this.snap.backbone,
        error: '',
        stage: 'uploading',
        startedAt: Date.now(),
        status: 'running',
        tierId: this.backboneTier,
      },
      billingError: null,
      mode: 'backbone',
      started: true,
    };
    this.refresh();

    if (!this.startNotified) {
      this.startRequested = true;
      if (this.assembledOnce) {
        this.startNotified = true;
        this.hooks.onStart?.();
      }
    }

    const onStatus = (rawStage: string) => {
      if (ctl.signal.aborted || this.disposed || this.snap.backbone.status !== 'running') return;
      const nextStage = normalizeBackboneStage(rawStage);
      if (nextStage !== this.snap.backbone.stage) {
        this.snap = {
          ...this.snap,
          backbone: { ...this.snap.backbone, stage: nextStage },
        };
        this.refresh();
      }
    };

    try {
      const split = await runBackboneSplit(this.ctx, this.snap.name, ctl.signal, onStatus, {
        skipParts: this.skippedLayerIds,
        subdivisions: this.subdivisions ?? defaultSubdivisionForTier(this.backboneTier),
      });
      if (ctl.signal.aborted || this.disposed) return false;
      if (!split) {
        this.mode = 'layers';
        this.snap = {
          ...this.snap,
          backbone: {
            ...this.snap.backbone,
            available: false,
            error: '',
            stage: 'idle',
            startedAt: null,
            status: 'unavailable',
          },
          mode: 'layers',
        };
        this.refresh();
        return false;
      }

      this.backboneBase = split;
      if (split.manifest?.layout && typeof syncCtxLayout === 'function') {
        await syncCtxLayout(this.ctx, split.manifest.layout).catch(() => {});
      }
      await this.buildBackboneThumbs(split);
      if (ctl.signal.aborted || this.disposed) return false;

      const overlays = this.backboneOverlays();
      const applied =
        overlays.size > 0 && typeof mergeBackboneOverlays === 'function'
          ? await mergeBackboneOverlays(this.ctx, split, overlays, this.cache)
          : split;
      if (ctl.signal.aborted || this.disposed) return false;

      const isFirst = !this.assembledOnce;
      this.snap = {
        ...this.snap,
        backbone: {
          ...this.snap.backbone,
          available: true,
          error: '',
          provider: split.provider ?? this.snap.backbone.provider,
          stage: 'done',
          startedAt: null,
          stats: applied.stats,
          status: 'done',
        },
        mode: 'backbone',
        qa: applied.qa ?? null,
      };
      this.hooks.onAssemble(applied, isFirst, true);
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
        backbone: {
          ...this.snap.backbone,
          error: (e as Error).message,
          stage: 'error',
          startedAt: null,
          status: 'error',
        },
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
    const valid = new Set([...this.ids(), ...ALL_EXPRESSION_IDS]);
    const targets = ids.filter((id) => valid.has(id));
    if (targets.length > 0) this.run(targets);
  }

  /**
   * Executes QA-driven targeted AI redraws: appends each plan's surgical diagnostic repair addendum
   * to the target layer's prompt (without duplicating) and queues ONLY the flagged layers for regeneration.
   * Returns the list of layer IDs actually queued.
   */
  repairTargeted(plans: readonly TargetedRedrawPlan[]): SplitLayerId[] {
    if (!this.ctx || plans.length === 0) return [];
    const drawable = new Set<string>([
      ...this.ids(),
      ...ALL_EXPRESSION_IDS,
      ...Object.keys(LAYERS),
      ...Object.keys(CLOSEUPS),
    ]);
    const targets: SplitLayerId[] = [];
    const seen = new Set<string>();
    for (const plan of plans) {
      const lid = plan.layerId;
      if (!lid || seen.has(lid) || !drawable.has(lid)) continue;
      seen.add(lid);
      // Un-skip if the user previously skipped this layer in custom plan
      if (this.skippedLayerIds.has(lid)) this.skippedLayerIds.delete(lid);
      const curPrompt = this.state(lid).prompt;
      const nextPrompt = appendRepairAddendum(curPrompt, plan.promptAddendum);
      if (nextPrompt !== curPrompt) {
        this.setPrompt(lid, nextPrompt);
      }
      targets.push(lid);
    }
    if (targets.length > 0) {
      this.run(targets);
    }
    return targets;
  }

  /** Re-runs placement, scaling, refinement and z-order on already-drawn layers without redrawing or spending credits. */
  reassemble(): void {
    if (!this.ctx) return;
    if (this.mode === 'backbone' && this.backboneBase) {
      this.cache.clear();
      this.settlePending = true;
      void this.assemble();
      return;
    }
    if (this.done.size === 0) return;
    this.layersModeTouched = true;
    this.cache.clear();
    this.cleanedFaceSig = '';
    this.settlePending = true;
    void this.assemble();
  }

  private ids(): SplitLayerId[] {
    const layers = this.tier.layers.filter((id) => !this.skippedLayerIds.has(id));
    const extras = isUltraTier(this.tier.id) ? this.chosenExtras().map((e) => e.id) : [];
    const closeups = this.tier.closeups.filter((id) => {
      if (this.skippedLayerIds.has(id)) return false;
      if (this.enabledExpressions && BACKBONE_EXPRESSION_SET.has(id)) {
        return this.enabledExpressions.has(id);
      }
      return true;
    });
    return [...layers, ...extras, ...closeups];
  }

  private state(id: SplitLayerId): Omit<SplitLayerState, 'id'> {
    let s = this.states.get(id);
    if (!s) {
      s = { edited: false, error: '', prompt: layerDefaultPrompt(id, this.tier.id, this.chosenExtras(), this.activeUltraLayers()), status: 'idle', thumb: null, version: 0, warn: '' };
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
      // When drawing overlays onto a completed backbone rig, keep the exact See-through V3 face/eye crops intact.
      if (!(this.mode === 'backbone' && this.backboneBase)) {
        if (isCloseupLayer(id)) await this.ensureRefinedCrops();
        else if (typeof startVisionFaceLayout === 'function') startVisionFaceLayout(this.ctx!);
      }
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
      let prompt = this.state(id).prompt;
      let usedSafeFallback = false;
      for (let attempt = 0; ; attempt++) {
        try {
          file = await drawLayer(this.ctx!, id, prompt, signal, onStatus);
          break;
        } catch (e) {
          if (signal.aborted || (e as Error).name === 'AbortError' || e instanceof NotSignedInError || isInsufficientCredits(e)) throw e;
          if (!usedSafeFallback && isContentPolicyError(e)) {
            const fallback = safeFallbackPrompt(id, this.tier.id, this.chosenExtras(), this.activeUltraLayers());
            if (fallback && fallback !== prompt) {
              usedSafeFallback = true;
              prompt = fallback;
              continue;
            }
          }
          if (attempt >= RETRIES) throw e;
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
        if (this.mode === 'backbone' && this.backboneBase) {
          const overlays = this.backboneOverlays();
          const merged =
            overlays.size > 0 && typeof mergeBackboneOverlays === 'function'
              ? await mergeBackboneOverlays(this.ctx, this.backboneBase, overlays, this.cache)
              : this.backboneBase;
          if (this.abort.signal.aborted) break;
          this.snap = {
            ...this.snap,
            backbone: { ...this.snap.backbone, stats: merged.stats },
            enhancement: null,
            qa: merged.qa ?? null,
          };
          for (const id of overlays.keys()) {
            const s = this.states.get(id);
            if (s && s.status === 'done') this.states.set(id, { ...s, warn: merged.warnings[id] ?? '' });
          }
          const isFirst = !this.assembledOnce;
          this.hooks.onAssemble(merged, isFirst, true);
          this.assembledOnce = true;
          if (isFirst && this.startRequested && !this.startNotified) {
            this.startNotified = true;
            this.hooks.onStart?.();
          }
          continue;
        }
        const ids = this.ids();
        const usable = new Map([...this.done].filter(([id]) => ids.includes(id)));
        const split = await assembleSplit(this.ctx, this.snap.name, ids, usable, this.cache, this.subdivisions);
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

  private backboneLayerItems(): BackboneLayerItem[] {
    if (!this.backboneBase?.manifest?.parts?.length) return [];
    return this.backboneBase.manifest.parts.map((p) => {
      const redrawId = backboneRedrawIdOf(p.id);
      const overrideState = redrawId ? this.state(redrawId) : undefined;
      const overridden = !!(redrawId && this.done.has(redrawId));
      return {
        group: p.group ?? 'extra',
        id: p.id,
        name: p.name ?? p.id,
        nameZh: p.nameZh ?? p.name ?? p.id,
        overridden,
        redrawId,
        redrawLayer: redrawId && overrideState ? { id: redrawId, ...overrideState } : null,
        thumb: (overridden && overrideState?.thumb) ? overrideState.thumb : (this.backboneThumbs.get(p.id) ?? null),
        z: p.z,
      };
    });
  }

  private refresh(): void {
    const ids = this.ids();
    const extrasById = new Map(this.extras.map((e) => [e.id, e]));
    this.snap = {
      ...this.snap,
      analysis: this.analysis,
      backbone: { ...this.snap.backbone, layers: this.backboneLayerItems(), tierId: this.backboneTier },
      customPlan: this.customPlan,
      expressionLayers: ALL_EXPRESSION_IDS.map((id) => ({ id, ...this.state(id) })),
      extras: isUltraTier(this.tier.id) ? this.extras.map((e) => ({ checked: this.chosen.has(e.id), id: e.id, name: e.name, nameZh: e.nameZh })) : [],
      ids,
      layers: ids.map((id) => {
        const extra = extrasById.get(id);
        return { id, ...this.state(id), ...(extra ? { label: extra.name, labelZh: extra.nameZh } : {}) };
      }),
      mode: this.mode,
      started: this.started,
      tierId: this.tier.id,
      floorTierId: this.floorTier(),
    };
    for (const l of [...this.listeners]) l();
  }
}

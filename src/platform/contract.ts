/**
 * What a platform and the editor agree on: the records they exchange, the errors the editor reacts to, and the small pure
 * helpers both sides use. The editor imports only from here; a platform (the LobeHub one lives in a separate repository)
 * implements `PlatformServices` (./types.ts) with these types.
 */
export interface LobehubUser {
  email: string | null;
  id: string;
  image: string | null;
  name: string | null;
}

export interface SessionInfo {
  lobehubUrl: string;
  user: LobehubUser | null;
}

export interface AccountBilling {
  /** Spendable top-up + referral balance in USD. */
  balanceUsd: number;
  /** Free plan remaining monthly/one-time share (0-100), when on Free. */
  freePercentLeft?: number;
  /** Effective plan id (e.g. 'free', 'hobby', 'basic', 'plus', 'pro', 'max', 'starter', 'premium', 'ultimate'). */
  plan: string;
  /** Rolling-window plan quota state (Plus / Pro / Max). */
  rolling?: {
    minPercentLeft: number;
    overflowEnabled: boolean;
    resetAt: string | null;
  };
  /** Remaining subscription credit pool in USD, when on a balance-mode paid plan. */
  subscriptionRemainingUsd?: number;
}

export type BillingErrorCode =
  | 'FreePlanLimit'
  | 'InsufficientBalance'
  | 'ModelAccessRestricted'
  | 'SubscriptionPlanLimit';

/** Structured quota or plan-access error surfaced by LobeHub so the UI can guide upgrade vs top-up vs overflow accurately. */
export class BillingError extends Error {
  readonly code: BillingErrorCode;
  readonly model?: string;
  readonly plan?: string | null;

  constructor(code: BillingErrorCode, message: string, opts: { model?: string; plan?: string | null } = {}) {
    super(message);
    this.name = 'BillingError';
    this.code = code;
    this.model = opts.model;
    this.plan = opts.plan;
  }
}

/** The model this studio is built around: Nano Banana 3 hosted by LobeHub. It is the default and the only one offered. */
export const DEFAULT_MODEL = { model: 'gemini-nano-banana-3:image', provider: 'lobehub' } as const;

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in to LobeHub');
  }
}

export interface GenerationAsset {
  url?: string | null;
  thumbnailUrl?: string | null;
}

export interface GenerateRequest {
  /** reference images, as URLs LobeHub can read (earlier results work) */
  imageUrls?: string[];
  prompt: string;
  /** e.g. `3:4`, `2:3`, `1:1` */
  aspectRatio?: string;
  resolution?: '1K' | '2K' | '4K';
  /** put the image in this generation topic instead of opening a new one (a batch of layers shares one) */
  topicId?: string;
}

export interface GeneratedImage {
  generationId: string;
  url: string;
}

/** Input for a dedicated multi-layer anime decomposition backbone (e.g. See-through V3). */
export interface BackboneDecomposeRequest {
  imageUrl: string;
  /** Target backbone square resolution (default 1024). */
  resolution?: number;
  seed?: number;
  /** Request left/right split for paired parts (arms, eyes, brows, ears). Defaults to true. */
  splitLeftRight?: boolean;
}

/** Output returned by a dedicated multi-layer decomposition backbone: a layered PSD + optional depth sidecar. */
export interface BackboneDecomposeResult {
  psdBytes: Uint8Array;
  sidecar?: { frame_size?: [number, number]; parts?: Record<string, { depth_median?: number; xyxy?: [number, number, number, number] }> } | null;
  provider?: string;
}

/** Availability probe returned by the host platform for the dedicated multi-layer backbone service. */
export interface BackboneStatus {
  available: boolean;
  /** Optional per-resolution USD pricing map returned by the host (e.g. `{ '1024': 0.15, '1280': 0.25 }`). */
  pricing?: Record<string, number> | null;
  provider: string | null;
}

// ---- prototypes and the user's creations ------------------------------------------------------------------------------

const PROMPT_HEAD = 'A single anime character, full body, standing, front view, facing the viewer.';
const PROMPT_TAIL_START = ' Arms relaxed down';

/** What a good rig source looks like: the user describes the character, we add everything else. */
/** How a reference picture is used: for its art style only, or to draw that very character in the pose a rig needs. */
export type ReferenceMode = 'style' | 'character';

const REFERENCE_SENTENCE: Record<ReferenceMode, string> = {
  character: 'The attached picture is the character to draw: keep her face, hair, outfit and colours, but redraw her in exactly the pose, framing, lighting and plain white background required above.',
  style: 'The attached picture is a style reference only: match its art style, line quality, colour rendering, shading and level of detail, but draw the new character described above, not the one in the picture, in the pose, lighting and plain white background required above.',
};

export const buildPrototypePrompt = (description: string, reference?: ReferenceMode): string =>
  [
    PROMPT_HEAD,
    description.trim(),
    'Arms relaxed down and slightly away from the body in a neutral A-pose so the sleeves never touch the torso, a symmetrical pose with no perspective distortion, neutral calm expression, eyes wide open looking straight ahead, mouth gently closed.',
    'Polished high-detail anime key-visual quality: crisp clean line art with sharp clean edges, cel-shaded with gentle gradients, finely drawn hair strands with highlights, expressive eyes with layered highlights, detailed fabric folds and trims. Flat even studio lighting with no dramatic cast shadows, a plain pure white background, no scenery, no shadows on the background, no text, no watermark.',
    ...(reference ? [REFERENCE_SENTENCE[reference]] : []),
  ].join(' ');

export interface StandardizePromptOptions {
  /** Concise English character identity summary extracted during analysis (optional; model still reads the reference image directly). */
  characterSummary?: string;
  /** Detected suitability issue codes to target specifically during standardization. */
  issues?: readonly string[];
  /** Target framing: `full_body` completes head-to-toe standing figure; `keep` preserves the original framing (e.g. half-body). */
  framing?: 'full_body' | 'keep';
  /** Optional short user tweak note (e.g. "keep the Santa hat, add red boots"). */
  userNote?: string;
}

/**
 * Builds a targeted character-reference prompt that converts a dynamic/tilted/occluded illustration into a clean
 * Live2D-ready front-facing standing illustration while strictly preserving the original painting style,
 * rendering quality, facial identity, and aesthetic vibe (avoiding generic flat cel-shaded or stiff doll drift).
 */
export const buildStandardizePrompt = (opts: StandardizePromptOptions = {}): string => {
  const issueSet = new Set(opts.issues ?? []);
  const framing = opts.framing ?? 'full_body';
  const summary = opts.characterSummary?.trim();
  const note = opts.userNote?.trim();

  const parts: string[] = [
    'Redraw the EXACT SAME character from the attached reference illustration as a high-craft standing character portrait. Strictly replicate the EXACT rendering medium and painting technique of the reference: if the reference is lineless or semi-realistic painterly thick-paint with soft tonal edges, keep it lineless semi-realistic painterly without adding dark ink outlines; if it is cel-shaded with crisp line art, keep that exact line weight and cel-shading. Preserve the exact brush texture, skin translucency, rich fabric folds, colour palette, and refined aesthetic — NEVER flatten into simple generic cel-shading, NEVER add thick black cartoon outlines that are absent in the reference, and NEVER downgrade detail quality.',
    'Keep the EXACT same facial bone structure, age and mature/youthful vibe, eye shape, iris colour, nose, lips, and rich wispy layered hair texture of the reference — do NOT make the face rounder, younger, cuter, or more generic.',
    framing === 'full_body'
      ? 'Full-body standing figure upright from head to toe with both legs standing naturally side-by-side (feet level and facing forward, not mid-stride), centred cleanly inside the canvas with comfortable white margin around the head, hands and feet. Stay 100% faithful to the reference leg appearance (keep bare legs if bare, or matching tights/stockings only if worn in the reference) and complete the lower legs and refined matching footwear in the exact same rendering medium and outfit materials.'
      : 'Keep the same framing scale as the reference (upper-body / three-quarter portrait), centred cleanly inside the canvas with comfortable white margin above the head and around both shoulders and arms so nothing is clipped by the edges.',
    issueSet.has('pose_perspective')
      ? 'Correct the camera angle and posture completely to a natural eye-level straight-on front view facing the viewer directly: head level and upright, shoulders and torso squared with zero head tilt, zero body twist, and zero low-angle or high-angle perspective distortion, while keeping natural organic flow in hair strands and fabric folds.'
      : 'Natural eye-level straight-on front view facing the viewer directly, head level and torso upright with zero perspective distortion, keeping natural organic flow in hair strands and fabric folds.',
    issueSet.has('limb_occlusion')
      ? 'Uncross and reposition both arms cleanly off the waist, hips, chest and skirt so both arms hang naturally and gracefully down at her sides with a clear relaxed gap between sleeves/hands and the torso/outfit, fingers softly relaxed — graceful and natural, never stiff or robotic.'
      : 'Both arms hanging naturally and gracefully down at her sides with a clear relaxed gap between sleeves/hands and the torso/skirt so arms never touch or overlap the body, fingers softly relaxed.',
    issueSet.has('face_occlusion')
      ? 'Keep her exact bangs and hairstyle silhouette while lightly parting any stray hair strands, hands or shadows covering the eyes and eyebrows so both eyes are fully open, looking straight ahead, and both eyebrows are clearly visible; calm refined expression with softly closed lips.'
      : 'Calm refined expression matching the reference mood, both eyes open looking straight ahead, eyebrows clearly visible, lips softly closed.',
    'Use clean, soft, refined studio lighting that preserves rich subtle shading and fabric sheen without harsh cast shadows or heavy backlighting, placed on a clean pure solid white background (#FFFFFF); completely remove any dark backdrops, borders, frames, scenery, background shadows, text, signatures or watermarks.',
  ];

  if (issueSet.has('subject_readiness')) {
    parts.push('Draw ONLY the single main character alone on the canvas with finished illustration colouring matching the reference style.');
  }
  if (summary) {
    parts.push(`Preserve these exact character and art-style details from the reference: ${summary}.`);
  }
  if (note) {
    parts.push(`Additional user instructions to honour: ${note}.`);
  }

  return parts.join(' ');
};

/** The user's own description back out of a prototype prompt (what to show on a card), or null if it is not one of ours. */
export const descriptionFromPrompt = (prompt: string): string | null => {
  if (!prompt.startsWith(PROMPT_HEAD)) return null;
  const rest = prompt.slice(PROMPT_HEAD.length).trim();
  const end = rest.indexOf(PROMPT_TAIL_START.trim());
  return (end >= 0 ? rest.slice(0, end) : rest).trim();
};

export interface SpeechOptions {
  /** credit written into the exported pack for the voice (set with a voice preset) */
  credit?: string;
  model?: string;
  provider?: string;
  voice?: string;
}

/** Reads one line aloud with a LobeHub text-to-speech model; returns the audio and its file type. */

export interface ProjectRow {
  createdAt: string;
  id: string;
  name: string;
  parts: number;
  /** the hash of the version's thumbnail picture (served as the file `thumb.png`), or null */
  thumb: string | null;
  updatedAt: string;
  version: number;
}

export interface ProjectDetail extends ProjectRow {
  manifest: { canvas: { height: number; width: number }; parts: { file: string; id: string }[]; split?: { layers: { file: string; id: string }[]; source: { file: string }; tier: string } } & Record<string, unknown>;
}

export interface VersionRow {
  createdAt: string;
  note: string;
  parts: number;
  pinned: boolean;
  thumb: string | null;
  version: number;
}

export class ProjectError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const newProjectId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `prj_${[...bytes].map((b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('')}`;
};

export const sha256Hex = async (bytes: ArrayBuffer): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** the raw split kept with a work: the picture it came from and each layer as drawn, named by file (hashes are added when stored) */
export interface SplitMeta { layers: { file: string; id: string }[]; source: { file: string }; tier: string }

export interface SaveInput {
  /** an autosave of a saved work: replaces the autosave before it instead of adding a version */
  auto?: boolean;
  files: { blob: Blob; name: string }[];
  id?: string;
  /** a manifest whose parts name their pictures by file; the hashes are added here */
  manifest: { parts: { file: string }[] } & Record<string, unknown>;
  name: string;
  note?: string;
  /** called with how many pictures still had to be uploaded, and how many have been */
  onProgress?: (done: number, total: number) => void;
  thumb: Blob;
}

/** The manifest with the hash of every picture it names (by file) added; `byName` maps file name to hash. */
export function withHashes(input: { parts: { file: string }[] } & Record<string, unknown>, byName: Map<string, string>): Record<string, unknown> {
  const split = input.split as SplitMeta | undefined;
  const manifest = {
    ...input,
    parts: input.parts.map((p) => ({ ...p, hash: byName.get(p.file) })),
    ...(split ? { split: { layers: split.layers.map((l) => ({ ...l, hash: byName.get(l.file) })), source: { ...split.source, hash: byName.get(split.source.file) }, tier: split.tier } } : {}),
  };
  const looks = input.looks as { parts: { file: string }[]; thumb?: string }[] | undefined;
  if (looks) (manifest as Record<string, unknown>).looks = looks.map((l) => ({ ...l, parts: l.parts.map((p) => ({ ...p, hash: byName.get(p.file) })), thumb: l.thumb ? byName.get(l.thumb) : undefined }));
  const voice = input.voice as { file: string; text: string }[] | undefined;
  if (voice) (manifest as Record<string, unknown>).voice = voice.map((l) => ({ ...l, hash: byName.get(l.file) }));
  return manifest;
}

export interface DraftRow {
  id: string;
  name: string;
  parts: number;
  thumb: string | null;
  updatedAt: string;
}
export interface DraftDetail extends DraftRow {
  manifest: { canvas: { height: number; width: number }; parts: { file: string; id: string }[]; split?: SplitMeta } & Record<string, unknown>;
}

export interface GalleryItem {
  bytes: number;
  createdAt: string;
  description: string;
  hash: string;
  height: number;
  id: string;
  name: string;
  /** made here with Nano Banana 3, or uploaded by the person */
  origin: 'generated' | 'uploaded';
  thumb: string | null;
  width: number;
}

export type WorkshopStatus = 'needs_changes' | 'pending' | 'published' | 'rejected' | 'taken_down' | 'withdrawn';

export interface WorkshopItem {
  authorId: string;
  createdAt: string;
  description: string;
  id: string;
  name: string;
  parts: number;
  publishedAt: string | null;
  rejectReason: string;
  status: WorkshopStatus;
  tags: string[];
  termsVersion: string;
  thumb: string;
}
export interface WorkshopTerms { bodyEn: string; bodyZh: string; publishedAt: string; version: string }
export interface SubmitInput { description: string; name: string; original: true; projectId: string; projectVersion?: number; tags: string[]; termsVersion: string }

/** An upload refused because the account is switched off (the reason is the one the reviewers wrote). */
export class UploadBannedError extends ProjectError {
  constructor(message: string, readonly reason: string) {
    super(message, 403);
  }
}

// ---- store publishing ---------------------------------------------------------------------------------------------

/** A finished character pack handed to the platform to be submitted to the LobePet store. */
export interface StorePublishInput {
  author: string;
  changelog: string;
  description: string;
  /** the pack's id, which becomes the store entry's id */
  id: string;
  license: string;
  name: string;
  /** x.y.z, higher than any version already submitted under this id */
  version: string;
  /** the .lobepet.zip */
  zip: Blob;
}

export type StoreReviewState = 'approved' | 'not_required' | 'pending' | 'rejected';

export interface StorePublishResult {
  /** what the store's checks found wrong with the pack; empty when it was accepted */
  errors: string[];
  /** the version made from it (waiting for a person's review), or null when the checks refused the pack */
  version: { reviewStatus: StoreReviewState; version: string } | null;
}

/** One of my entries in the store with the review state of each version. */
export interface StoreSubmission {
  id: string;
  name: string;
  versions: { createdAt: string; reviewNotes: string | null; reviewStatus: StoreReviewState; version: string }[];
}

/** Why the platform refused a submission before or while sending it (not on the list, not signed in, id taken, ...). */
export class StorePublishError extends Error {
  constructor(message: string, readonly code: 'forbidden' | 'invalid' | 'taken' | 'unavailable' | 'unauthorized' = 'unavailable') {
    super(message);
    this.name = 'StorePublishError';
  }
}

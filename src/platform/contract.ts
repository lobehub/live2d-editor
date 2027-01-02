import type { ModelPricing } from '../lib/imageCost.ts';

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

/** The default model this studio is built around (and the model used for layer splitting): Nano Banana 3 hosted by LobeHub. */
export const DEFAULT_MODEL = { model: 'gemini-nano-banana-3:image', provider: 'lobehub' } as const;

export interface ImageModelParamConstraint {
  default?: unknown;
  description?: string;
  enum?: (string | number)[];
  max?: number;
  /** Reference media: how many files the model accepts (`imageUrls`). */
  maxCount?: number;
  maxLength?: number;
  min?: number;
  minLength?: number;
  required?: boolean;
  step?: number;
}

/** Parameter schema reported by LobeHub's enabled image models (e.g. `{ aspectRatio: { enum: [...] }, resolution: { enum: [...] } }`). */
export type ImageModelParamsSchema = Record<string, ImageModelParamConstraint>;

/** An image-generation model available on the user's account. */
export interface ImageModelOption {
  displayName: string;
  id: string;
  parameters?: ImageModelParamsSchema;
  pricing?: ModelPricing | null;
  providerId: string;
  providerName?: string;
}

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in to LobeHub');
  }
}

/** Raised when automated content moderation blocks an uploaded or split image (e.g. R18/NSFW or real-person photo). */
export class ContentBlockedError extends Error {
  readonly category?: string;
  readonly code = 'content_blocked';

  constructor(message: string, category?: string) {
    super(message);
    this.name = 'ContentBlockedError';
    this.category = category;
  }
}

export const isContentBlockedError = (error: unknown): error is ContentBlockedError =>
  error instanceof ContentBlockedError ||
  (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'content_blocked');

export interface GenerationAsset {
  url?: string | null;
  thumbnailUrl?: string | null;
}

export interface GenerateRequest {
  /** reference images, as URLs LobeHub can read (earlier results work) */
  imageUrls?: string[];
  /** single reference image URL for models whose schema uses `imageUrl` */
  imageUrl?: string;
  /** number of candidate images to generate in one batch (1–4, defaults to 1) */
  imageNum?: number;
  /** target image model id; defaults to `DEFAULT_MODEL.model` */
  model?: string;
  /** extra schema-driven parameters (e.g. `size`, `quality`, `width`, `height`, `cfg`, `steps`, `seed`, `outputFormat`) */
  params?: Record<string, unknown>;
  prompt: string;
  /** target provider id; defaults to `DEFAULT_MODEL.provider` */
  provider?: string;
  /** e.g. `3:4`, `2:3`, `1:1` */
  aspectRatio?: string;
  resolution?: string;
  /** put the image in this generation topic instead of opening a new one (a batch of layers shares one) */
  topicId?: string;
}

export interface GeneratedImage {
  generationId: string;
  url: string;
}

// ---- prototypes and the user's creations ------------------------------------------------------------------------------

export type CharacterFraming = 'full' | 'half' | 'chibi';
export type CharacterGender = 'girl' | 'boy' | 'chibi';
export type CharacterArtStyle = 'cel' | 'semi_impasto' | 'korean_soft' | 'guofeng' | 'cyber' | 'retro' | 'watercolor';
export type Live2dPoseTemplate = 'none' | 'a_pose' | 'half_live' | 'chibi_stand';

export type CommunityRecipeSort = 'hot' | 'new';

/** One commercial-safe LoRA weight entry stored with a generation or community recipe. */
export interface RecipeLoraWeight {
  id: string;
  weight: number;
}

/** Structured, reproducible generation parameters attached to a community character recipe (Liblib-style PNG info). */
export interface RecipeGenParams {
  aspectRatio?: string;
  cfg?: number;
  denoise?: number;
  hiresFix?: boolean;
  loras?: RecipeLoraWeight[];
  poseStrength?: number;
  poseTemplate?: Live2dPoseTemplate;
  rigFriendly?: boolean;
  seed?: number;
  steps?: number;
}

/** Filter parameters accepted by `listRecipes` / `GET /api/recipes`. */
export interface ListCommunityRecipesFilter {
  authorId?: string;
  gender?: CharacterGender | 'all';
  limit?: number;
  mine?: boolean;
  modelId?: string;
  parentId?: string;
  query?: string;
  sort?: CommunityRecipeSort;
  style?: CharacterArtStyle | 'all';
}

/** A community-shared character generation recipe published by a creator for one-click remixing. */
export interface CommunityRecipe {
  artStyle: CharacterArtStyle;
  authorId: string;
  authorName: string;
  coverUrl: string;
  createdAt: string;
  framing: CharacterFraming;
  gender: CharacterGender;
  genParams?: RecipeGenParams;
  id: string;
  liked?: boolean;
  likesCount: number;
  modelId: string;
  negativePrompt?: string;
  parentRecipeId?: string | null;
  prompt: string;
  remixCount: number;
  tags: string[];
  title: string;
}

export interface PublishRecipeInput {
  artStyle: CharacterArtStyle;
  coverBlob: Blob;
  framing: CharacterFraming;
  gender: CharacterGender;
  genParams?: RecipeGenParams;
  modelId: string;
  negativePrompt?: string;
  parentRecipeId?: string | null;
  prompt: string;
  tags: string[];
  title: string;
}

/** Cross-shell event dispatched by Community views to open the AI Character Workbench pre-loaded with a full recipe. */
export const REMIX_RECIPE_EVENT = 'studio:remix-recipe';

export interface RemixRecipeDetail {
  mode?: 'full' | 'style';
  recipe: CommunityRecipe;
}

/** Cross-shell event to open the AI Character Workbench pre-filled with a raw prompt (e.g. from Gallery history). */
export const REUSE_PROMPT_EVENT = 'studio:reuse-prompt';

export interface ReusePromptDetail {
  prompt: string;
}

export interface PrototypePromptOptions {
  artStyle?: CharacterArtStyle;
  framing?: CharacterFraming;
  references?: ReferenceMode[];
  rigFriendly?: boolean;
}

const PROMPT_HEAD = 'A single anime character, full body, standing, front view, facing the viewer.';
const PROMPT_HEADS: Record<CharacterFraming, string> = {
  chibi: 'A single cute chibi anime character (2-head-tall super-deformed proportions), full body, standing, front view, facing the viewer.',
  full: PROMPT_HEAD,
  half: 'A single anime character, upper body portrait from head to hips (VTuber half-body framing), front view, facing the viewer.',
};
const PROMPT_TAIL_START = ' Arms relaxed down';
const FREE_POSE_TAIL = 'Natural expressive forward-facing standing pose, clean composition, plain pure white background, no scenery, no shadows on the background, no text, no watermark.';

const ART_STYLE_SENTENCE: Record<CharacterArtStyle, string> = {
  cel: 'Polished high-detail anime key-visual quality: crisp clean line art with sharp clean edges, cel-shaded with gentle gradients, finely drawn hair strands with highlights, expressive eyes with layered highlights, detailed fabric folds and trims.',
  cyber: 'Sharp modern cyber-anime character illustration: crisp graphic line work, sleek matte techwear material shading, high-contrast luminous neon rim accents, precise tactical hardware details and expressive eyes.',
  guofeng: 'Refined modern Chinese guofeng anime illustration: graceful fine ink-inspired line art, luminous silk and porcelain colour palette, subtle ink-wash fabric gradients, delicate cloud embroidery and jade ornament details.',
  korean_soft: 'High-detail Korean webtoon soft painterly anime illustration: delicate thin line work, airy translucent skin shading, soft rim glow, silky flowing hair strands, luminous expressive eyes, gentle pastel colour harmony.',
  retro: 'Classic 1990s retro anime cel-animation aesthetic: expressive bold ink line work, warm vintage anime colour palette, crisp cel-shadow shapes, charming nostalgic eye highlights and detailed outfits.',
  semi_impasto: 'High-detail modern gacha SSR character illustration: semi-impasto painterly rendering with refined crisp edges, rich subsurface skin shading, luminous layered hair highlights, intricate costume textures and delicate trims.',
  watercolor: 'Delicate storybook watercolour anime illustration: fine clean ink outlines, soft translucent watercolour washes, gentle layered pigments, luminous expressive eyes, refined fabric details.',
};

/** What a good rig source looks like: the user describes the character, we add everything else. */
/** How a reference picture is used: for its art style only, or to draw that very character in the pose a rig needs. */
export type ReferenceMode = 'style' | 'character';

const REFERENCE_SENTENCE: Record<ReferenceMode, string> = {
  character: 'The attached picture is the character to draw: keep her face, hair, outfit and colours, but redraw her in exactly the pose, framing, lighting and plain white background required above.',
  style: 'The attached picture is a style reference only: match its art style, line quality, colour rendering, shading and level of detail, but draw the new character described above, not the one in the picture, in the pose, lighting and plain white background required above.',
};

const formatReferenceSentences = (modes: ReferenceMode[]): string[] => {
  if (modes.length === 0) return [];
  if (modes.length === 1) return [REFERENCE_SENTENCE[modes[0]]];
  return modes.map((mode, idx) =>
    mode === 'character'
      ? `Attached picture #${idx + 1} is the character reference: keep the character's face, hair, outfit and colours, adapted to the pose, framing, lighting and plain white background required above.`
      : `Attached picture #${idx + 1} is a style reference only: match its art style, line quality, colour rendering and shading without copying its character design.`,
  );
};

export const buildPrototypePrompt = (
  description: string,
  referenceOrOptions?: ReferenceMode | PrototypePromptOptions,
): string => {
  const opts: PrototypePromptOptions =
    typeof referenceOrOptions === 'string'
      ? { references: [referenceOrOptions] }
      : (referenceOrOptions ?? {});
  const framing: CharacterFraming = opts.framing ?? 'full';
  const artStyle: CharacterArtStyle = opts.artStyle ?? 'cel';
  const rigFriendly = opts.rigFriendly ?? true;
  const refs = opts.references ?? [];

  if (framing === 'full' && artStyle === 'cel' && rigFriendly) {
    return [
      PROMPT_HEAD,
      description.trim(),
      'Arms relaxed down and slightly away from the body in a neutral A-pose so the sleeves never touch the torso, a symmetrical pose with no perspective distortion, neutral calm expression, eyes wide open looking straight ahead, mouth gently closed.',
      `${ART_STYLE_SENTENCE.cel} Flat even studio lighting with no dramatic cast shadows, a plain pure white background, no scenery, no shadows on the background, no text, no watermark.`,
      ...formatReferenceSentences(refs),
    ].join(' ');
  }

  return [
    PROMPT_HEADS[framing],
    description.trim(),
    ...(rigFriendly
      ? [
          'Arms relaxed down and slightly away from the body in a neutral A-pose so the sleeves never touch the torso, a symmetrical pose with no perspective distortion, neutral calm expression, eyes wide open looking straight ahead, mouth gently closed.',
          `${ART_STYLE_SENTENCE[artStyle]} Flat even studio lighting with no dramatic cast shadows, a plain pure white background, no scenery, no shadows on the background, no text, no watermark.`,
        ]
      : [ART_STYLE_SENTENCE[artStyle], FREE_POSE_TAIL]),
    ...formatReferenceSentences(refs),
  ].join(' ');
};

export interface StandardizePromptOptions {
  /**
   * Deprecated for prompt injection: VLM text summaries often paraphrase painting styles as
   * "modern anime with clean lineart" and omit real costume details, causing style drift when fed
   * back into image-to-image editing. Kept in the type only for call-site compatibility and never
   * injected into the prompt.
   */
  characterSummary?: string;
  /** Detected suitability issue codes to target specifically during standardization. */
  issues?: readonly string[];
  /** Target framing: `full_body` completes head-to-toe standing figure; `keep` preserves the original framing (e.g. half-body). */
  framing?: 'full_body' | 'keep';
  /** Optional short user tweak note (e.g. "keep the Santa hat, add red boots"). */
  userNote?: string;
}

/**
 * Builds a concise, surgical, delta-only edit prompt that adjusts ONLY the specifically detected
 * camera/pose/occlusion issues and backdrop for clean Live2D splitting while locking the original
 * artist's brushwork, lighting richness, facial beauty, and exact costume pieces (explicitly avoiding
 * style-poisoning buzzwords and lossy VLM text descriptions).
 */
export const buildStandardizePrompt = (opts: StandardizePromptOptions = {}): string => {
  const issueSet = new Set(opts.issues ?? []);
  const framing = opts.framing ?? 'keep';
  const note = opts.userNote?.trim();

  const deltas: string[] = [];
  if (issueSet.has('pose_perspective')) {
    deltas.push(
      'Gently level the camera to straight-on eye level and straighten the head and torso upright facing forward, removing tilt and perspective distortion.',
    );
  }
  if (issueSet.has('limb_occlusion')) {
    deltas.push(
      'Gently relax and lower any arm resting on the waist, hip, chest, or skirt so both arms hang naturally at her sides with a small clean gap from the torso and skirt.',
    );
  }
  if (issueSet.has('face_occlusion')) {
    deltas.push(
      'Shift only stray hair strands, hands, or heavy shadows covering the eyes or eyebrows slightly aside so both eyes and brows are clearly visible.',
    );
  }
  if (issueSet.has('subject_readiness')) {
    deltas.push('Keep only the single main character cleanly isolated on the canvas.');
  }
  if (deltas.length === 0) {
    deltas.push(
      'Keep a clean straight-on upright front view facing forward, with both arms resting naturally at her sides slightly away from the torso and both eyes clearly visible.',
    );
  }

  deltas.push(
    framing === 'full_body'
      ? 'Gently extend the bottom just enough to complete the lower legs standing side-by-side naturally and matching footwear in the exact same painting style and leg appearance.'
      : 'Keep the exact same framing, zoom level, camera crop, and proportions as the input image.',
  );

  deltas.push(
    'Keep a clean pure solid white background (#FFFFFF) with no borders, frames, shadows, text, or signatures.',
  );

  const lines: string[] = [
    'Edit this exact illustration with minimal changes — keep the exact same artist brushwork, lighting richness, colours, face, hair, and every costume detail and accessory untouched (do not add, resize, or alter hats, ribbons, collars, or outfit pieces). Only make these adjustments:',
    ...deltas.map((d, i) => `${i + 1}. ${d}`),
  ];

  if (note) {
    lines.push(`Additional request: ${note}.`);
  }

  return lines.join(' ');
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

export interface CloneVoiceInput {
  audio: Blob;
  description?: string;
  fileName?: string;
  model?: string;
  name: string;
  normalizeVolume?: boolean;
  provider?: string;
  removeBackgroundNoise?: boolean;
  text?: string;
}

export interface CloneVoiceResult {
  demoAudio?: string;
  model?: string;
  name: string;
  provider: string;
  voiceId: string;
}

export type VoiceVendor = 'elevenlabs' | 'fishaudio' | 'minimax' | 'qwen3';

export interface VoiceLibraryItem {
  createdAt: string;
  description: string;
  id: string;
  model: string;
  name: string;
  provider: string;
  sampleBytes: number;
  sampleHash: string | null;
  sampleSec: number;
  sourceVendor: VoiceVendor;
  sourceWorkshopId?: string | null;
  tags: string[];
  updatedAt: string;
  visibility: 'private' | 'workshop';
  voiceId: string;
}

export interface SaveVoiceInput {
  description?: string;
  model: string;
  name: string;
  provider: string;
  /** Optional trimmed reference WAV/MP3 blob kept for in-library auditioning and future rebuilds. */
  sampleAudio?: Blob;
  sampleSec?: number;
  sourceVendor: VoiceVendor;
  tags?: string[];
  voiceId: string;
}

export interface UpdateVoiceInput {
  description?: string;
  name?: string;
  tags?: string[];
}

/** Reads one line aloud with a LobeHub text-to-speech model; returns the audio and its file type. */

export interface ProjectRow {
  createdAt: string;
  id: string;
  /** When returned by `restoreVersion`, the newly created version number on that specific look. */
  lookVersion?: number;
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
  /** True when this row is the latest saved version of its look. */
  current?: boolean;
  /** The look (`形象`) this version belongs to (`'main'` for the primary look). */
  lookId?: string;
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

export interface SaveFile {
  blob: Blob;
  /** Optional server-verified SHA-256 of `blob` (already <= 4 MB); allows remote storage to skip re-encoding/re-hashing unchanged files. */
  hash?: string;
  name: string;
}

export interface SaveInput {
  /** an autosave of a saved work: replaces the autosave before it instead of adding a version */
  auto?: boolean;
  files: SaveFile[];
  id?: string;
  /** Optional active look id being saved (used when an explicit manual save includes a note). */
  lookId?: string;
  /** a manifest whose parts name their pictures by file; the hashes are added here */
  manifest: { parts: ({ file: string } & Record<string, unknown>)[] } & Record<string, unknown>;
  name: string;
  note?: string;
  /** called with how many pictures still had to be uploaded, and how many have been */
  onProgress?: (done: number, total: number) => void;
  thumb: Blob;
  /** Optional server-verified SHA-256 of `thumb`. */
  thumbHash?: string;
}

export * from './lookVersions.ts';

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
  /** 0 = free; paid USD price in cents ($1.99–$500.00) */
  priceCents?: number;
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
  priceCents?: number;
  versions: { createdAt: string; reviewNotes: string | null; reviewStatus: StoreReviewState; version: string }[];
}

/** Why the platform refused a submission before or while sending it (not on the list, not signed in, id taken, ...). */
export class StorePublishError extends Error {
  constructor(message: string, readonly code: 'forbidden' | 'invalid' | 'taken' | 'unavailable' | 'unauthorized' = 'unavailable') {
    super(message);
    this.name = 'StorePublishError';
  }
}

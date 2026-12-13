import type { ModelPricing } from './imageCost.ts';
import { DETECT_PROMPT, DETECT_SCHEMA, type DetectedPart, layerIdOfPrompt, parseDetected } from './splitPlan.ts';
import { getWorkspaceHeaders, type Workspace } from './workspace.ts';
import superjson from 'superjson';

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

/** The model this studio is built around: Nano Banana 3 hosted by LobeHub. It is the default and the only one offered. */
export const DEFAULT_MODEL = { model: 'gemini-nano-banana-3:image', provider: 'lobehub' } as const;

export class NotSignedInError extends Error {
  constructor() {
    super('Not signed in to LobeHub');
  }
}

/** The signed-in LobeHub account behind the browser's cookie, or null. Throws only when LobeHub itself is unreachable. */
export async function fetchSession(): Promise<SessionInfo> {
  const res = await fetch('/api/session', { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`session: ${res.status}`);
  return (await res.json()) as SessionInfo;
}

export const signInUrl = (to = '/'): string => `/api/session/sign-in?${new URLSearchParams({ to })}`;

export async function signOut(): Promise<void> {
  await fetch('/api/session/sign-out', { credentials: 'same-origin', method: 'POST' });
}

/** tRPC wire format (batched, superjson), without pulling in the whole client. */
export const encodeTrpcInput = (input: unknown): string => JSON.stringify({ 0: superjson.serialize(input) });

/** `personal` makes the call outside any workspace (the list of workspaces belongs to the account, not to one of them). */
export async function trpc<T>(path: string, input: unknown, kind: 'query' | 'mutation', opts: { personal?: boolean } = {}): Promise<T> {
  const base = `/api/trpc/lambda/${path}?batch=1`;
  const space = opts.personal ? {} : getWorkspaceHeaders();
  const res =
    kind === 'query'
      ? // a call with no input sends an empty batch input, as LobeHub's own client does
        await fetch(`${base}&input=${encodeURIComponent(input === undefined ? '{}' : encodeTrpcInput(input))}`, { credentials: 'same-origin', headers: space })
      : await fetch(base, { body: encodeTrpcInput(input), credentials: 'same-origin', headers: { 'content-type': 'application/json', ...space }, method: 'POST' });
  if (res.status === 401) throw new NotSignedInError();
  const body = (await res.json().catch(() => null)) as { error?: unknown }[] | { error?: unknown } | null;
  const item = Array.isArray(body) ? body[0] : body;
  if (!res.ok || !item || 'error' in item) {
    const e = (item as { error?: { json?: { message?: string }; message?: string } } | null)?.error;
    if (e?.json && /UNAUTHORIZED/.test(JSON.stringify(e.json))) throw new NotSignedInError();
    throw new Error(e?.json?.message ?? e?.message ?? `LobeHub request failed (${res.status})`);
  }
  return superjson.deserialize((item as { result: { data: never } }).result.data) as T;
}

// ---- image generation ----------------------------------------------------------------------------------------------

export interface GenerationAsset {
  url?: string | null;
  thumbnailUrl?: string | null;
}
interface Generation {
  asset?: GenerationAsset | null;
  id: string;
}
interface CreateResult {
  data?: { batch: unknown; generations: (Generation & { asyncTaskId?: string | null })[] };
  success: boolean;
}
interface StatusResult {
  error: { body?: { detail?: string }; message?: string; name?: string } | null;
  generation: Generation | null;
  status: string;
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const createImageTopic = (): Promise<string> => trpc<string>('generationTopic.createTopic', { type: 'image' }, 'mutation');

/** Stores a picture in the signed-in LobeHub account (through our server) and returns a link image models can use as a reference. */
export async function uploadReference(blob: Blob, fileName: string): Promise<string> {
  const res = await fetch('/api/upload', { body: blob, credentials: 'same-origin', headers: { 'content-type': blob.type, 'x-file-name': encodeURIComponent(fileName), ...getWorkspaceHeaders() }, method: 'POST' });
  const body = (await res.json().catch(() => null)) as { error?: string; url?: string } | null;
  if (res.status === 401) throw new NotSignedInError();
  if (!res.ok || !body?.url) throw new Error(body?.error ?? `upload failed (${res.status})`);
  return body.url;
}

/**
 * One Nano Banana 3 image through LobeHub's own generation service: it is billed to the signed-in account and also shows up
 * in their LobeHub generation history. Resolves when the image is ready.
 */
export async function generateImage(req: GenerateRequest, opts: { signal?: AbortSignal; onStatus?: (s: string) => void } = {}): Promise<GeneratedImage> {
  const topicId = req.topicId ?? (await createImageTopic());
  const created = await trpc<CreateResult>(
    'image.createImage',
    {
      generationTopicId: topicId,
      imageNum: 1,
      ...DEFAULT_MODEL,
      params: {
        prompt: req.prompt,
        ...(req.aspectRatio && { aspectRatio: req.aspectRatio }),
        ...(req.resolution && { resolution: req.resolution }),
        ...(req.imageUrls?.length && { imageUrls: req.imageUrls }),
      },
    },
    'mutation',
  );
  const gen = created.data?.generations?.[0];
  if (!created.success || !gen?.asyncTaskId) throw new Error('LobeHub did not start the generation (check your credits)');
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const s = await trpc<StatusResult>('generation.getGenerationStatus', { asyncTaskId: gen.asyncTaskId, generationId: gen.id }, 'query');
    opts.onStatus?.(s.status);
    if (s.status === 'success') {
      const url = s.generation?.asset?.url;
      if (!url) throw new Error('The generation finished without an image');
      return { generationId: gen.id, url };
    }
    if (s.status === 'error') throw new Error(s.error?.body?.detail ?? s.error?.message ?? 'Generation failed');
    await sleep(2500);
  }
  throw new Error('Generation timed out');
}

/** A generated image as a blob this page can read (goes through our server so the browser's CORS rules do not apply). */
export async function fetchGeneratedBlob(url: string): Promise<Blob> {
  const res = await fetch(`/api/image?${new URLSearchParams({ url })}`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`image: ${res.status}`);
  return res.blob();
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

/** The user's own description back out of a prototype prompt (what to show on a card), or null if it is not one of ours. */
export const descriptionFromPrompt = (prompt: string): string | null => {
  if (!prompt.startsWith(PROMPT_HEAD)) return null;
  const rest = prompt.slice(PROMPT_HEAD.length).trim();
  const end = rest.indexOf(PROMPT_TAIL_START.trim());
  return (end >= 0 ? rest.slice(0, end) : rest).trim();
};

interface RecentBatch {
  config?: { imageUrls?: string[] } | null;
  createdAt: Date | string;
  generationTopicId?: string;
  generations: { asset?: GenerationAsset | null; id: string; task?: { status?: string } }[];
  id: string;
  model: string;
  prompt: string;
}

/** The live price of the default image model on this account, from LobeHub's own model list. Null when it cannot be read. */
export async function fetchImagePricing(): Promise<ModelPricing | null> {
  const state = await trpc<{ enabledAiModels?: { id: string; pricing?: ModelPricing; providerId: string }[] }>('aiProvider.getAiProviderRuntimeState', {}, 'query');
  const found = state.enabledAiModels?.find((m) => m.id === DEFAULT_MODEL.model && m.providerId === DEFAULT_MODEL.provider);
  return found?.pricing ?? null;
}

/** The workspaces this account belongs to, from LobeHub itself. */
export const fetchWorkspaces = (): Promise<Workspace[]> => trpc<Workspace[]>('workspace.list', undefined, 'query', { personal: true });

export interface SplitRecord {
  createdAt: number;
  /** the layers that were drawn, each with the picture the model returned */
  layers: { id: string; url: string }[];
  /** the picture the layers were drawn from (the one that was uploaded as the reference), when it can be found */
  reference: string | null;
  topicId: string;
}

/**
 * Splits that were made here, read back from the account's own generation history: every layer is one generation in a shared topic
 * whose prompt names the layer. This is how a split is found again after the page was closed. Newest first.
 */
export async function listSplitRecords(): Promise<SplitRecord[]> {
  const byTopic = new Map<string, SplitRecord & { seen: Set<string> }>();
  let cursor: { createdAt: Date; id: string } | undefined;
  for (let page = 0; page < 4; page++) {
    const res = await trpc<{ items: RecentBatch[]; nextCursor: { createdAt: Date; id: string } | null }>('generationBatch.listRecentBatches', { cursor, limit: 50, type: 'image' }, 'query');
    for (const b of res.items) {
      const layer = b.model === DEFAULT_MODEL.model ? layerIdOfPrompt(b.prompt) : null;
      const url = b.generations?.[0]?.asset?.url;
      if (!layer || !url || !b.generationTopicId) continue;
      const rec = byTopic.get(b.generationTopicId) ?? { createdAt: 0, layers: [], reference: null, seen: new Set<string>(), topicId: b.generationTopicId };
      byTopic.set(b.generationTopicId, rec);
      const at = new Date(b.createdAt).getTime();
      rec.createdAt = Math.max(rec.createdAt, at);
      // the newest drawing of a layer wins (a layer redrawn later replaces the earlier one)
      if (!rec.seen.has(layer)) { rec.seen.add(layer); rec.layers.push({ id: layer, url }); }
      // the full picture is the reference of the full-canvas layers; close-ups have their own crops
      if (!rec.reference && b.config?.imageUrls?.[0] && ['back_hair', 'front_hair', 'body', 'arm_l', 'arm_r'].includes(layer)) rec.reference = b.config.imageUrls[0];
    }
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return [...byTopic.values()].map(({ seen: _seen, ...r }) => r).sort((a, b) => b.createdAt - a.createdAt);
}

interface RuntimeModel { abilities?: { vision?: boolean }; id: string; providerId: string; type?: string }

/** A chat model on LobeHub that can read pictures: the cheapest-looking one (flash / mini / haiku) the account has enabled. */
export async function pickVisionModel(): Promise<{ model: string; provider: string } | null> {
  const state = await trpc<{ enabledAiModels?: RuntimeModel[] }>('aiProvider.getAiProviderRuntimeState', {}, 'query');
  const vision = (state.enabledAiModels ?? []).filter((m) => m.providerId === 'lobehub' && m.abilities?.vision && (!m.type || m.type === 'chat'));
  const cheap = vision.find((m) => /flash|mini|haiku/i.test(m.id) && !/image|lite-preview/i.test(m.id)) ?? vision.find((m) => !/image/i.test(m.id));
  return cheap ? { model: cheap.id, provider: cheap.providerId } : null;
}

/** Asks a LobeHub vision model which extra accessories this picture has. An empty list when none, or when no model can be used. */
export async function detectParts(imageUrl: string): Promise<DetectedPart[]> {
  const picked = await pickVisionModel();
  if (!picked) return [];
  const res = await trpc<{ data?: unknown }>(
    'aiChat.outputJSON',
    {
      ...picked,
      messages: [{ content: [{ text: DETECT_PROMPT, type: 'text' }, { image_url: { url: imageUrl }, type: 'image_url' }], role: 'user' }],
      schema: DETECT_SCHEMA,
      tracing: { scenario: 'live2d-studio.detect-parts' },
    },
    'mutation',
  );
  return parseDetected(res.data);
}

/** One round of the studio assistant: a LobeHub text model answers with structured JSON (checked by the caller). */
export async function askAssistant(messages: { content: string; role: 'assistant' | 'system' | 'user' }[], schema: object): Promise<unknown> {
  const picked = await pickVisionModel();
  if (!picked) throw new Error('No LobeHub chat model is enabled for this account');
  const res = await trpc<{ data?: unknown }>('aiChat.outputJSON', { ...picked, messages, schema, tracing: { scenario: 'live2d-studio.assistant' } }, 'mutation');
  return res.data;
}

// ---- speech --------------------------------------------------------------------------------------------------------

export interface SpeechOptions {
  /** credit written into the exported pack for the voice (set with a voice preset) */
  credit?: string;
  model?: string;
  provider?: string;
  voice?: string;
}

/** Reads one line aloud with a LobeHub text-to-speech model; returns the audio and its file type. */
export async function synthesizeSpeech(text: string, opts: SpeechOptions = {}): Promise<{ blob: Blob; ext: 'mp3' | 'ogg' | 'wav' }> {
  const r = await trpc<{ audioBase64: string; format?: string }>(
    'tts.synthesize',
    { input: text, model: opts.model || 'tts-1', ...(opts.provider ? { provider: opts.provider } : {}), ...(opts.voice ? { voice: opts.voice } : {}) },
    'mutation',
  );
  const ext = r.format === 'wav' ? 'wav' : r.format === 'ogg' || r.format === 'opus' ? 'ogg' : 'mp3';
  const bin = atob(r.audioBase64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return { blob: new Blob([bytes], { type: ext === 'mp3' ? 'audio/mpeg' : `audio/${ext}` }), ext };
}

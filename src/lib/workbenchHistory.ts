import type { CharacterArtStyle, CharacterFraming, Live2dPoseTemplate, RecipeLoraWeight } from '../platform/index.ts';

export interface PersistedCandidate {
  artStyle: CharacterArtStyle;
  aspectRatio?: string;
  cfg?: number;
  createdAt: number;
  denoise?: number;
  elapsedMs?: number;
  framing: CharacterFraming;
  generationId: string;
  hiresFix?: boolean;
  id: string;
  loras?: RecipeLoraWeight[];
  modelId?: string;
  modelName: string;
  negativePrompt?: string;
  poseStrength?: number;
  poseTemplate?: Live2dPoseTemplate;
  prompt: string;
  rigFriendly: boolean;
  seed?: number;
  steps?: number;
  url: string;
}

const HISTORY_STORAGE_PREFIX = 'live2d-studio:wb-history:v1:';
const MAX_PERSISTED_CANDIDATES = 36;

function storageKey(userId: string | null): string {
  return `${HISTORY_STORAGE_PREFIX}${userId || 'anon'}`;
}

function isPersistableUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false;
  // Ephemeral blob: URLs become invalid across page reloads; never store them persistently.
  if (url.startsWith('blob:')) return false;
  return true;
}

function sanitizeCandidate(raw: unknown): PersistedCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || !isPersistableUrl(r.url)) return null;
  if (typeof r.modelName !== 'string' || typeof r.prompt !== 'string') return null;
  if (typeof r.artStyle !== 'string' || typeof r.framing !== 'string') return null;

  return {
    artStyle: r.artStyle as CharacterArtStyle,
    ...(typeof r.aspectRatio === 'string' ? { aspectRatio: r.aspectRatio } : {}),
    ...(typeof r.cfg === 'number' ? { cfg: r.cfg } : {}),
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
    ...(typeof r.denoise === 'number' ? { denoise: r.denoise } : {}),
    ...(typeof r.elapsedMs === 'number' ? { elapsedMs: r.elapsedMs } : {}),
    framing: r.framing as CharacterFraming,
    generationId: typeof r.generationId === 'string' ? r.generationId : r.id,
    ...(typeof r.hiresFix === 'boolean' ? { hiresFix: r.hiresFix } : {}),
    id: r.id,
    ...(Array.isArray(r.loras) ? { loras: r.loras as RecipeLoraWeight[] } : {}),
    ...(typeof r.modelId === 'string' ? { modelId: r.modelId } : {}),
    modelName: r.modelName,
    ...(typeof r.negativePrompt === 'string' ? { negativePrompt: r.negativePrompt } : {}),
    ...(typeof r.poseStrength === 'number' ? { poseStrength: r.poseStrength } : {}),
    ...(typeof r.poseTemplate === 'string' ? { poseTemplate: r.poseTemplate as Live2dPoseTemplate } : {}),
    prompt: r.prompt,
    rigFriendly: typeof r.rigFriendly === 'boolean' ? r.rigFriendly : true,
    ...(typeof r.seed === 'number' ? { seed: r.seed } : {}),
    ...(typeof r.steps === 'number' ? { steps: r.steps } : {}),
    url: r.url,
  };
}

/** Loads persisted workbench generation candidates for the active user (up to 36 recent creations). */
export function loadWorkbenchHistory(userId: string | null): PersistedCandidate[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: PersistedCandidate[] = [];
    for (const item of parsed) {
      const clean = sanitizeCandidate(item);
      if (!clean || seen.has(clean.url)) continue;
      seen.add(clean.url);
      out.push(clean);
      if (out.length >= MAX_PERSISTED_CANDIDATES) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Persists recent workbench candidates (with full Seed / LoRA / Prompt / Model metadata) for the active user. */
export function saveWorkbenchHistory(userId: string | null, candidates: readonly PersistedCandidate[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const deduped: PersistedCandidate[] = [];
    const seen = new Set<string>();
    for (const c of candidates) {
      if (!isPersistableUrl(c.url) || seen.has(c.url)) continue;
      seen.add(c.url);
      deduped.push(c);
      if (deduped.length >= MAX_PERSISTED_CANDIDATES) break;
    }
    localStorage.setItem(storageKey(userId), JSON.stringify(deduped));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

/** Clears persisted workbench history for the active user. */
export function clearWorkbenchHistory(userId: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(storageKey(userId));
  } catch {
    // ignore
  }
}

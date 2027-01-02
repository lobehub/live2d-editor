import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { CroppedEdge } from '../../../core/edgeOutpaint.ts';
import { isInsufficientCredits } from '../../../lib/billing.ts';
import { appendCharacterTrait, hasCjkText, polishCharacterPrompt } from '../../../lib/characterPrompt.ts';
import { imageCredits, type ModelPricing } from '../../../lib/imageCost.ts';
import {
  appendNaturalNegativePrompt,
  buildImageGenerateParams,
  curateCharacterImageModels,
  DEFAULT_IMAGE_MODEL_KEY,
  defaultLorasForArtStyle,
  encodeComfyDirectives,
  extractImageParamDefaults,
  FALLBACK_IMAGE_MODEL,
  findCommercialLora,
  findDualComparePair,
  imageModelKey,
  isAnimeComfyModel,
  isLive2dPoseTemplate,
  LIVE2D_POSE_TEMPLATES,
  pickDefaultImageModel,
  referenceCapability,
  WAI_ILLUSTRIOUS_V17_ID,
} from '../../../lib/imageModels.ts';
import {
  analyzeRigReadiness,
  buildInpaintPrompt,
  compositeInpaintResult,
  resizeMask,
  type RigReadinessReport,
} from '../../../lib/rigReadiness.ts';
import { peekSignInIntent } from '../../../lib/signInIntent.ts';
import { nearestRatio } from '../../../lib/splitPlan.ts';
import {
  clearWorkbenchHistory,
  loadWorkbenchHistory,
  saveWorkbenchHistory,
} from '../../../lib/workbenchHistory.ts';
import {
  addToGallery,
  buildPrototypePrompt,
  type CharacterArtStyle,
  type CharacterFraming,
  type CharacterGender,
  type CommunityRecipe,
  fetchGeneratedBlob,
  fetchImagePricing,
  generateImage,
  generateImages,
  type GeneratedImage,
  type ImageModelOption,
  listImageModels,
  type Live2dPoseTemplate,
  NotSignedInError,
  publishCommunityRecipe,
  type RecipeGenParams,
  type RecipeLoraWeight,
  type ReferenceMode,
  remixCommunityRecipe,
  uploadReference,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { bitmapToRaw, blobToRaw, rawToCanvas } from '../../imageio.ts';
import { outpaintCroppedEdges } from '../../nbSplit.ts';
import { shrinkForUpload } from '../../refImage.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { findVisualPreset, type VisualCharacterPreset } from './characterPresets.ts';
import type { InpaintMaskPayload } from './InpaintMaskStage.tsx';

export type Phase = 'idle' | 'generating' | 'loading' | 'error';

export interface ReferenceItem {
  /** True when auto-attached from a preset / community cover via "Lock style", so switching presets replaces it cleanly. */
  autoPresetStyle?: boolean;
  blob: Blob;
  id: string;
  mode: ReferenceMode;
  preview: string;
  url?: string;
}

export interface ActiveRecipeBanner {
  cover: string;
  id: string;
  mode: 'full' | 'style';
  name: string;
  parentRecipeId?: string;
  seed?: number;
  source: 'official' | 'community';
}

export interface SessionCandidate extends GeneratedImage {
  artStyle: CharacterArtStyle;
  aspectRatio?: string;
  cfg?: number;
  createdAt: number;
  denoise?: number;
  elapsedMs?: number;
  framing: CharacterFraming;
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
}

const MODEL_STORAGE_KEY = 'live2d-studio:image-model:v1';
const MAX_REFERENCES = 4;

const readStoredModelKey = (): string | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(MODEL_STORAGE_KEY) : null;
  } catch {
    return null;
  }
};

const writeStoredModelKey = (key: string): void => {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(MODEL_STORAGE_KEY, key);
  } catch {
    // ignore private-mode or storage quota errors
  }
};

let refSeq = 0;
let candSeq = 0;

/** Everything the generate / creations / ideas tabs share: the LobeHub session, selected model & params, character art direction, multi-ref, batch candidates, and running generation. */
export function useWorkbench(active: boolean) {
  const studio = useStudio();
  const { lang } = useSnapshot();
  const account = useAccount();
  const { session, user } = account;
  const [description, setDescription] = useState(t('wb.promptDefault'));
  const [negativePrompt, setNegativePrompt] = useState('');
  const [framing, setFraming] = useState<CharacterFraming>('full');
  const [artStyle, setArtStyleState] = useState<CharacterArtStyle>('korean_soft');
  const [customLoras, setCustomLoras] = useState<RecipeLoraWeight[]>(() => defaultLorasForArtStyle('korean_soft'));
  const [hiresFix, setHiresFix] = useState(true);
  const [denoise, setDenoise] = useState(0.68);
  const [rigFriendly, setRigFriendly] = useState(true);
  const [poseTemplate, setPoseTemplateState] = useState<Live2dPoseTemplate>('none');
  const [poseStrength, setPoseStrengthState] = useState(0.72);
  const [imageCount, setImageCount] = useState<1 | 2 | 4>(1);
  const [activeRecipe, setActiveRecipe] = useState<ActiveRecipeBanner | null>(null);
  const pendingModelIdRef = useRef<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState('');
  const [polishUndo, setPolishUndo] = useState<string | null>(null);
  const [models, setModels] = useState<ImageModelOption[]>([FALLBACK_IMAGE_MODEL]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedModelKey, setSelectedModelKey] = useState<string>(() => readStoredModelKey() ?? '');
  const [dualCompare, setDualCompare] = useState(false);
  const [lastRunWasDual, setLastRunWasDual] = useState(false);
  const [generationStartedAt, setGenerationStartedAt] = useState<number | null>(null);
  const [modelParams, setModelParams] = useState<Record<string, unknown>>(() =>
    extractImageParamDefaults(FALLBACK_IMAGE_MODEL.parameters),
  );
  const [phase, setPhase] = useState<Phase>('idle');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [candidates, setCandidates] = useState<SessionCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [inpainting, setInpainting] = useState(false);
  const [outpainting, setOutpainting] = useState(false);
  const [readiness, setReadiness] = useState<RigReadinessReport | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const readinessCacheRef = useRef<Map<string, RigReadinessReport>>(new Map());
  const hydratedHistoryUserRef = useRef<string | null | undefined>(undefined);
  // reference images: uploaded to the account on demand when a generation uses them
  const [references, setReferences] = useState<ReferenceItem[]>([]);
  const [referenceError, setReferenceError] = useState('');
  const [refining, setRefining] = useState(false);
  // default Nano Banana 3 pricing (kept for split wizard / split pane)
  const [pricing, setPricing] = useState<ModelPricing | null>(null);
  const abort = useRef<AbortController | null>(null);
  const restoredPromptRef = useRef(false);
  const preferredKeyRef = useRef<string>(selectedModelKey);
  preferredKeyRef.current = selectedModelKey;

  const selectedModel = useMemo(
    () => pickDefaultImageModel(models, selectedModelKey),
    [models, selectedModelKey],
  );
  const dualComparePair = useMemo(() => findDualComparePair(models), [models]);
  const activeDualCompare = Boolean(dualCompare && dualComparePair);
  const modelKey = imageModelKey(selectedModel);
  const referenceCap = useMemo(
    () => referenceCapability(selectedModel.parameters),
    [selectedModel.parameters],
  );
  const maxReferences = referenceCap ? Math.min(MAX_REFERENCES, referenceCap.max) : 0;

  // active candidate & backwards-compatible `image` getter
  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.id === selectedCandidateId) ?? candidates[0] ?? null,
    [candidates, selectedCandidateId],
  );
  const image: GeneratedImage | null = selectedCandidate
    ? { generationId: selectedCandidate.generationId, url: selectedCandidate.url }
    : null;

  // Hydrate persistent workbench history for the signed-in user
  const historyUserId = user?.id ?? null;
  useEffect(() => {
    if (!user) return;
    if (hydratedHistoryUserRef.current === historyUserId) return;
    hydratedHistoryUserRef.current = historyUserId;
    const stored = loadWorkbenchHistory(historyUserId);
    if (stored.length === 0) return;
    setCandidates((prev) => {
      if (prev.length === 0) return stored;
      const seen = new Set(prev.map((c) => c.url));
      return [...prev, ...stored.filter((c) => !seen.has(c.url))].slice(0, 36);
    });
  }, [historyUserId, user]);

  // Persist candidates whenever they change for the signed-in user
  useEffect(() => {
    if (!user || hydratedHistoryUserRef.current !== historyUserId) return;
    saveWorkbenchHistory(historyUserId, candidates);
  }, [candidates, historyUserId, user]);

  // Automatically run fast client-side Live2D rig-readiness preflight on the selected candidate
  useEffect(() => {
    if (!active || !selectedCandidate) {
      setReadiness(null);
      setReadinessLoading(false);
      return;
    }
    const cacheKey = `${selectedCandidate.url}|${selectedCandidate.framing}`;
    const cached = readinessCacheRef.current.get(cacheKey);
    if (cached) {
      setReadiness(cached);
      setReadinessLoading(false);
      return;
    }
    let cancelled = false;
    setReadinessLoading(true);
    void fetchGeneratedBlob(selectedCandidate.url)
      .then(async (blob) => {
        const bmp = await createImageBitmap(blob);
        const origDims = { height: bmp.height, width: bmp.width };
        const raw = bitmapToRaw(bmp, 768);
        bmp.close();
        return { origDims, raw };
      })
      .then(({ origDims, raw }) => {
        if (cancelled) return;
        const report = analyzeRigReadiness(raw, selectedCandidate.framing, origDims);
        readinessCacheRef.current.set(cacheKey, report);
        setReadiness(report);
      })
      .catch(() => {
        if (!cancelled) setReadiness(null);
      })
      .finally(() => {
        if (!cancelled) setReadinessLoading(false);
      });
    return () => { cancelled = true; };
  }, [active, selectedCandidate]);

  // the prompt box starts in the interface language unless restored from a sign-in redirect
  useEffect(() => {
    if (!restoredPromptRef.current) setDescription(t('wb.promptDefault'));
  }, [lang]);

  // restore draft prompt/model/ratio/quality saved right before a LobeHub sign-in redirect
  useEffect(() => {
    if (!user || restoredPromptRef.current) return;
    const saved = peekSignInIntent();
    if (!saved) return;
    if (saved.prompt) {
      restoredPromptRef.current = true;
      setDescription(saved.prompt);
    }
    if (saved.modelKey) {
      preferredKeyRef.current = saved.modelKey;
      setSelectedModelKey(saved.modelKey);
    }
    if (saved.ratio || saved.quality) {
      setModelParams((prev) => ({
        ...prev,
        ...(saved.ratio ? { aspectRatio: saved.ratio } : {}),
        ...(saved.quality ? { resolution: saved.quality } : {}),
      }));
    }
  }, [user]);

  // load enabled image models + Nano Banana 3 split pricing once the account is known
  useEffect(() => {
    if (!active || !user) return;
    let cancelled = false;
    setModelsLoading(true);
    void listImageModels()
      .then((list) => {
        if (cancelled) return;
        const curated = curateCharacterImageModels(list);
        const resolved = curated.length > 0 ? curated : [FALLBACK_IMAGE_MODEL];
        setModels(resolved);
        const pendingId = pendingModelIdRef.current;
        const pendingMatch = pendingId ? resolved.find((m) => m.id === pendingId) : null;
        if (pendingMatch) pendingModelIdRef.current = null;
        const picked = pendingMatch ?? pickDefaultImageModel(resolved, preferredKeyRef.current);
        const pickedKey = imageModelKey(picked);
        setSelectedModelKey(pickedKey);
        setModelParams((prev) => extractImageParamDefaults(picked.parameters, prev));
        const defaultEntry = list.find((m) => imageModelKey(m) === DEFAULT_IMAGE_MODEL_KEY);
        if (defaultEntry?.pricing) setPricing(defaultEntry.pricing);
        else void fetchImagePricing().then((p) => { if (!cancelled && p) setPricing(p); }, () => undefined);
      })
      .catch(() => {
        if (cancelled) return;
        void fetchImagePricing().then((p) => { if (!cancelled) setPricing(p); }, () => { if (!cancelled) setPricing(null); });
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => { cancelled = true; };
  }, [active, user]);

  const setArtStyle = useCallback((next: CharacterArtStyle) => {
    setArtStyleState(next);
    setCustomLoras(defaultLorasForArtStyle(next));
  }, []);

  const setPoseTemplate = useCallback((next: Live2dPoseTemplate) => {
    setPoseTemplateState(next);
    const meta = LIVE2D_POSE_TEMPLATES.find((p) => p.id === next);
    if (meta?.framing) {
      setFraming(meta.framing);
    }
  }, []);

  const setPoseStrength = useCallback((next: number) => {
    setPoseStrengthState(Math.round(Math.max(0.25, Math.min(1.0, next)) * 20) / 20);
  }, []);

  const addLora = useCallback((loraId: string) => {
    const spec = findCommercialLora(loraId);
    if (!spec) return;
    setCustomLoras((prev) => {
      if (prev.length >= 3 || prev.some((item) => item.id === spec.id)) return prev;
      return [...prev, { id: spec.id, weight: spec.defaultWeight }];
    });
  }, []);

  const removeLora = useCallback((loraId: string) => {
    setCustomLoras((prev) => prev.filter((item) => item.id !== loraId));
  }, []);

  const setLoraWeight = useCallback((loraId: string, weight: number) => {
    const clamped = Math.round(Math.max(0.05, Math.min(1.2, weight)) * 20) / 20;
    setCustomLoras((prev) => prev.map((item) => (item.id === loraId ? { ...item, weight: clamped } : item)));
  }, []);

  const resetLorasToStyle = useCallback(() => {
    setCustomLoras(defaultLorasForArtStyle(artStyle));
  }, [artStyle]);

  const appendNegativeTrait = useCallback((trait: string) => {
    setNegativePrompt((cur) => appendCharacterTrait(cur, trait, ', '));
  }, []);

  const setModel = useCallback((nextKey: string) => {
    const next = models.find((m) => imageModelKey(m) === nextKey);
    if (!next) return;
    preferredKeyRef.current = nextKey;
    setSelectedModelKey(nextKey);
    writeStoredModelKey(nextKey);
    setModelParams((prev) => extractImageParamDefaults(next.parameters, prev));
  }, [models]);

  const setModelParam = useCallback((key: string, value: unknown) => {
    setModelParams((prev) => {
      if (value === undefined || value === null || value === '') {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return { ...prev, [key]: value };
    });
  }, []);

  const ratio = typeof modelParams.aspectRatio === 'string' ? modelParams.aspectRatio : '3:4';
  const quality = typeof modelParams.resolution === 'string' ? modelParams.resolution : '2K';
  const setRatio = useCallback((v: string) => setModelParam('aspectRatio', v), [setModelParam]);
  const setQuality = useCallback((v: string) => setModelParam('resolution', v), [setModelParam]);

  const appendTrait = useCallback((trait: string) => {
    setDescription((cur) => appendCharacterTrait(cur, trait, lang === 'zh' || lang === 'ja' ? '，' : ', '));
  }, [lang]);

  const attachCoverAsStyleRef = useCallback(async (coverUrl: string) => {
    if (!referenceCap) return;
    try {
      const res = await fetch(coverUrl);
      if (!res.ok) return;
      const raw = await res.blob();
      const blob = await shrinkForUpload(raw);
      const item: ReferenceItem = {
        autoPresetStyle: true,
        blob,
        id: `ref_${++refSeq}`,
        mode: 'style',
        preview: URL.createObjectURL(blob),
      };
      setReferences((prev) => {
        const kept: ReferenceItem[] = [];
        for (const r of prev) {
          if (r.autoPresetStyle) URL.revokeObjectURL(r.preview);
          else kept.push(r);
        }
        const limit = Math.max(1, maxReferences || 1);
        if (kept.length >= limit) {
          const dropped = kept.pop();
          if (dropped) URL.revokeObjectURL(dropped.preview);
        }
        return [item, ...kept];
      });
    } catch {
      // non-fatal: style keywords still apply cleanly even if cover fetch fails
    }
  }, [maxReferences, referenceCap]);

  const applyPreset = useCallback((preset: VisualCharacterPreset, mode: 'full' | 'style') => {
    setFraming(preset.framing);
    setArtStyle(preset.artStyle);
    const ratioEnum = selectedModel.parameters?.aspectRatio?.enum;
    if (!ratioEnum || ratioEnum.map(String).includes(preset.recommendedRatio)) {
      setModelParam('aspectRatio', preset.recommendedRatio);
    }
    if (mode === 'full') {
      restoredPromptRef.current = true;
      setDescription(t(preset.promptKey));
      setNegativePrompt('');
      setPolishUndo(null);
      setPolishError('');
    }
    setActiveRecipe({
      cover: preset.cover,
      id: preset.id,
      mode,
      name: t(preset.nameKey),
      source: 'official',
    });
    if (mode === 'style') void attachCoverAsStyleRef(preset.cover);
    studio.say(
      mode === 'full'
        ? t('wb.preset.appliedFull').replace('{name}', t(preset.nameKey))
        : t('wb.preset.appliedStyle').replace('{style}', t(`wb.style.${preset.artStyle}`)),
    );
  }, [attachCoverAsStyleRef, selectedModel.parameters, setArtStyle, setModelParam, studio]);

  const applyCommunityRecipe = useCallback((recipe: CommunityRecipe, mode: 'full' | 'style') => {
    const gp = recipe.genParams;
    setFraming(recipe.framing);
    setArtStyleState(recipe.artStyle);
    setCustomLoras(
      Array.isArray(gp?.loras)
        ? gp.loras.filter((l) => findCommercialLora(l.id)).slice(0, 3)
        : defaultLorasForArtStyle(recipe.artStyle),
    );
    if (typeof gp?.hiresFix === 'boolean') setHiresFix(gp.hiresFix);
    if (typeof gp?.denoise === 'number') setDenoise(gp.denoise);
    if (isLive2dPoseTemplate(gp?.poseTemplate)) setPoseTemplateState(gp.poseTemplate);
    if (typeof gp?.poseStrength === 'number') setPoseStrength(gp.poseStrength);

    // Switch back to the recipe's model when available (or queue it until models finish loading)
    if (recipe.modelId) {
      const matched = models.find((m) => m.id === recipe.modelId);
      if (matched) {
        const nextKey = imageModelKey(matched);
        preferredKeyRef.current = nextKey;
        setSelectedModelKey(nextKey);
        setDualCompare(false);
        setModelParams((prev) => ({
          ...extractImageParamDefaults(matched.parameters, prev),
          ...(gp?.aspectRatio ? { aspectRatio: gp.aspectRatio } : {}),
          ...(typeof gp?.steps === 'number' ? { steps: gp.steps } : {}),
          ...(typeof gp?.cfg === 'number' ? { cfg: gp.cfg } : {}),
        }));
      } else {
        pendingModelIdRef.current = recipe.modelId;
        setModelParams((prev) => ({
          ...prev,
          ...(gp?.aspectRatio ? { aspectRatio: gp.aspectRatio } : {}),
          ...(typeof gp?.steps === 'number' ? { steps: gp.steps } : {}),
          ...(typeof gp?.cfg === 'number' ? { cfg: gp.cfg } : {}),
        }));
      }
    } else if (gp) {
      setModelParams((prev) => ({
        ...prev,
        ...(gp.aspectRatio ? { aspectRatio: gp.aspectRatio } : {}),
        ...(typeof gp.steps === 'number' ? { steps: gp.steps } : {}),
        ...(typeof gp.cfg === 'number' ? { cfg: gp.cfg } : {}),
      }));
    }

    if (mode === 'full') {
      restoredPromptRef.current = true;
      setDescription(recipe.prompt);
      setNegativePrompt(recipe.negativePrompt ?? '');
      if (typeof gp?.rigFriendly === 'boolean') setRigFriendly(gp.rigFriendly);
      setPolishUndo(null);
      setPolishError('');
    }
    setActiveRecipe({
      cover: recipe.coverUrl,
      id: recipe.id,
      mode,
      name: recipe.title,
      parentRecipeId: recipe.id,
      seed: gp?.seed,
      source: 'community',
    });
    if (mode === 'style') void attachCoverAsStyleRef(recipe.coverUrl);
    void remixCommunityRecipe(recipe.id).catch(() => undefined);
    studio.say(
      mode === 'full'
        ? t('wb.preset.appliedFull').replace('{name}', recipe.title)
        : t('wb.preset.appliedStyle').replace('{style}', t(`wb.style.${recipe.artStyle}`)),
    );
  }, [attachCoverAsStyleRef, models, studio]);

  const loadRawPrompt = useCallback((rawPrompt: string) => {
    const clean = rawPrompt.trim();
    if (!clean) return;
    restoredPromptRef.current = true;
    setDescription(clean);
    setActiveRecipe(null);
    setPolishUndo(null);
    setPolishError('');
  }, []);

  const lockCandidateSeed = useCallback((cand: SessionCandidate | null = selectedCandidate) => {
    if (!cand || typeof cand.seed !== 'number') return;
    setModelParam('seed', cand.seed);
    studio.say(t('wb.seed.lockedToast').replace('{seed}', String(cand.seed)));
  }, [selectedCandidate, setModelParam, studio]);

  const reuseCandidateParams = useCallback((cand: SessionCandidate | null = selectedCandidate) => {
    if (!cand) return;
    restoredPromptRef.current = true;
    setDescription(cand.prompt);
    setNegativePrompt(cand.negativePrompt ?? '');
    setFraming(cand.framing);
    setArtStyleState(cand.artStyle);
    setRigFriendly(cand.rigFriendly);
    if (Array.isArray(cand.loras)) setCustomLoras(cand.loras);
    if (typeof cand.hiresFix === 'boolean') setHiresFix(cand.hiresFix);
    if (typeof cand.denoise === 'number') setDenoise(cand.denoise);
    setPoseTemplateState(isLive2dPoseTemplate(cand.poseTemplate) ? cand.poseTemplate : 'none');
    if (typeof cand.poseStrength === 'number') setPoseStrength(cand.poseStrength);
    if (cand.modelId) {
      const matched = models.find((m) => m.id === cand.modelId);
      if (matched) {
        const nextKey = imageModelKey(matched);
        preferredKeyRef.current = nextKey;
        setSelectedModelKey(nextKey);
      }
    }
    setModelParams((prev) => ({
      ...prev,
      ...(cand.aspectRatio ? { aspectRatio: cand.aspectRatio } : {}),
      ...(typeof cand.steps === 'number' ? { steps: cand.steps } : {}),
      ...(typeof cand.cfg === 'number' ? { cfg: cand.cfg } : {}),
      ...(typeof cand.seed === 'number' ? { seed: cand.seed } : {}),
    }));
    studio.say(t('wb.info.reused'));
  }, [models, selectedCandidate, studio]);

  const clearActivePreset = useCallback(() => {
    setActiveRecipe(null);
  }, []);

  const shareCandidateToCommunity = useCallback(async (
    input: { gender: CharacterGender; tags: string[]; title: string },
    cand: SessionCandidate | null = selectedCandidate,
  ): Promise<CommunityRecipe> => {
    if (!cand) throw new Error('No generated artwork selected');
    setSharing(true);
    try {
      const coverBlob = await fetchGeneratedBlob(cand.url);
      const genParams: RecipeGenParams = {
        ...(cand.aspectRatio ? { aspectRatio: cand.aspectRatio } : {}),
        ...(typeof cand.cfg === 'number' ? { cfg: cand.cfg } : {}),
        ...(typeof cand.denoise === 'number' ? { denoise: cand.denoise } : {}),
        ...(typeof cand.hiresFix === 'boolean' ? { hiresFix: cand.hiresFix } : {}),
        ...(cand.loras ? { loras: cand.loras } : {}),
        ...(cand.poseTemplate && cand.poseTemplate !== 'none'
          ? { poseStrength: cand.poseStrength ?? 0.72, poseTemplate: cand.poseTemplate }
          : {}),
        rigFriendly: cand.rigFriendly,
        ...(typeof cand.seed === 'number' ? { seed: cand.seed } : {}),
        ...(typeof cand.steps === 'number' ? { steps: cand.steps } : {}),
      };
      const published = await publishCommunityRecipe({
        artStyle: cand.artStyle,
        coverBlob,
        framing: cand.framing,
        gender: input.gender,
        genParams,
        modelId: cand.modelId || selectedModel.id,
        negativePrompt: (cand.negativePrompt ?? negativePrompt).trim() || undefined,
        parentRecipeId: activeRecipe?.source === 'community' ? activeRecipe.parentRecipeId ?? activeRecipe.id : null,
        prompt: cand.prompt || description.trim(),
        tags: input.tags,
        title: input.title,
      });
      studio.say(t('wb.community.published'));
      return published;
    } finally {
      setSharing(false);
    }
  }, [activeRecipe, description, negativePrompt, selectedCandidate, selectedModel.id, studio]);

  const addReference = useCallback(async (file: Blob, mode: ReferenceMode = 'style', replaceAll = false) => {
    setReferenceError('');
    try {
      const blob = await shrinkForUpload(file);
      const item: ReferenceItem = {
        blob,
        id: `ref_${++refSeq}`,
        mode,
        preview: URL.createObjectURL(blob),
      };
      setReferences((prev) => {
        if (replaceAll) {
          for (const old of prev) URL.revokeObjectURL(old.preview);
          return [item];
        }
        const limit = Math.max(1, maxReferences || 1);
        if (prev.length >= limit) {
          const dropped = prev[prev.length - 1];
          if (dropped) URL.revokeObjectURL(dropped.preview);
          return [...prev.slice(0, limit - 1), item];
        }
        return [...prev, item];
      });
    } catch (e) {
      setReferenceError((e as Error).message);
    }
  }, [maxReferences]);

  const removeReference = useCallback((id: string) => {
    setReferenceError('');
    setReferences((prev) => {
      const target = prev.find((r) => r.id === id);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((r) => r.id !== id);
    });
  }, []);

  const setReferenceItemMode = useCallback((id: string, mode: ReferenceMode) => {
    setReferences((prev) => prev.map((r) => (r.id === id ? { ...r, mode } : r)));
  }, []);

  const clearReferences = useCallback(() => {
    setReferenceError('');
    setReferences((prev) => {
      for (const old of prev) URL.revokeObjectURL(old.preview);
      return [];
    });
  }, []);

  // Backwards-compatible single-reference helpers
  const reference = references[0] ?? null;
  const referenceMode: ReferenceMode = reference?.mode ?? 'style';
  const setReference = useCallback(async (file: Blob | null) => {
    if (!file) { clearReferences(); return; }
    await addReference(file, referenceMode, true);
  }, [addReference, clearReferences, referenceMode]);
  const setReferenceMode = useCallback((mode: ReferenceMode) => {
    setReferences((prev) => prev.map((r, i) => (i === 0 ? { ...r, mode } : r)));
  }, []);

  const polishPrompt = useCallback(async () => {
    if (!description.trim() || polishing) return;
    setPolishing(true);
    setPolishError('');
    const before = description;
    try {
      const activeRefs = referenceCap ? references.slice(0, maxReferences) : [];
      const polished = await polishCharacterPrompt({
        artStyle,
        description,
        framing,
        hasCharacterRef: activeRefs.some((r) => r.mode === 'character'),
        hasStyleRef: activeRefs.some((r) => r.mode === 'style'),
      });
      setPolishUndo(before);
      setDescription(polished);
    } catch (e) {
      setPolishError((e as Error).message);
    } finally {
      setPolishing(false);
    }
  }, [artStyle, description, framing, maxReferences, polishing, referenceCap, references]);

  const undoPolish = useCallback(() => {
    if (polishUndo === null) return;
    setDescription(polishUndo);
    setPolishUndo(null);
    setPolishError('');
  }, [polishUndo]);

  const refineCandidate = useCallback(async (cand: SessionCandidate | null = selectedCandidate) => {
    if (!cand || refining) return;
    setRefining(true);
    setReferenceError('');
    try {
      const blob = await fetchGeneratedBlob(cand.url);
      await addReference(blob, 'character', true);
      studio.say(t('wb.refineLoaded'));
    } catch (e) {
      setReferenceError((e as Error).message);
    } finally {
      setRefining(false);
    }
  }, [addReference, refining, selectedCandidate, studio]);

  const cancelRun = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    setPhase('idle');
    setStatus('');
    setGenerationStartedAt(null);
  }, []);

  const run = useCallback(async () => {
    const activeRefs = referenceCap ? references.slice(0, maxReferences) : [];
    if (!activeDualCompare && referenceCap?.required && activeRefs.length === 0) return;
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    const startedAt = Date.now();
    setPhase('generating');
    setGenerationStartedAt(startedAt);
    setError('');
    setErrorObj(null);
    setStatus('');
    try {
      const uploadedUrls: string[] = [];
      if (activeRefs.length > 0) {
        setStatus('upload');
        for (let i = 0; i < activeRefs.length; i++) {
          const item = activeRefs[i];
          if (!item.url) {
            const ext = item.blob.type === 'image/png' ? 'png' : 'jpg';
            item.url = await uploadReference(item.blob, `reference-${i + 1}.${ext}`);
          }
          uploadedUrls.push(item.url);
        }
      }
      const promptOpts = {
        artStyle,
        framing,
        references: activeRefs.map((r) => r.mode),
        rigFriendly,
      };
      const fullPrompt = buildPrototypePrompt(description, promptOpts);
      const needsSdxlPrompt = activeDualCompare
        ? Boolean(dualComparePair?.some((m) => m.id === WAI_ILLUSTRIOUS_V17_ID))
        : selectedModel.id === WAI_ILLUSTRIOUS_V17_ID;

      let sdxlPrompt = fullPrompt;
      if (needsSdxlPrompt) {
        const matchedPreset =
          activeRecipe?.source === 'official' ? findVisualPreset(activeRecipe.id) : null;
        if (matchedPreset && description.trim() === t(matchedPreset.promptKey).trim()) {
          sdxlPrompt = buildPrototypePrompt(matchedPreset.danbooruPrompt, promptOpts);
        } else if (hasCjkText(description)) {
          try {
            const danbooru = await polishCharacterPrompt({
              artStyle,
              description,
              format: 'danbooru',
              framing,
              hasCharacterRef: activeRefs.some((r) => r.mode === 'character'),
              hasStyleRef: activeRefs.some((r) => r.mode === 'style'),
            });
            sdxlPrompt = buildPrototypePrompt(danbooru, promptOpts);
          } catch {
            // Non-fatal fallback: proceed with original prompt if assistant translation is unavailable
          }
        }
      }

      let added: SessionCandidate[] = [];
      let rawResults: GeneratedImage[] = [];
      const explicitSeed =
        typeof modelParams.seed === 'number' && Number.isFinite(modelParams.seed) && modelParams.seed >= 0
          ? Math.trunc(modelParams.seed)
          : null;
      const runBaseSeed = explicitSeed ?? (Math.floor(Math.random() * 2_147_483_640) + 1);
      const cleanNeg = negativePrompt.trim();

      const preparePromptForTarget = (targetModel: ImageModelOption): string => {
        const rawTargetPrompt = targetModel.id === WAI_ILLUSTRIOUS_V17_ID ? sdxlPrompt : fullPrompt;
        if (isAnimeComfyModel(targetModel.id)) {
          const usePose = targetModel.id === WAI_ILLUSTRIOUS_V17_ID && poseTemplate !== 'none';
          return encodeComfyDirectives(rawTargetPrompt, {
            artStyle,
            denoise: uploadedUrls.length > 0 ? denoise : undefined,
            hiresFix: targetModel.id === WAI_ILLUSTRIOUS_V17_ID ? hiresFix : undefined,
            loras: targetModel.id === WAI_ILLUSTRIOUS_V17_ID ? customLoras : undefined,
            negativePrompt: cleanNeg || undefined,
            pose: usePose ? poseTemplate : undefined,
            poseStrength: usePose ? poseStrength : undefined,
          });
        }
        return cleanNeg ? appendNaturalNegativePrompt(rawTargetPrompt, cleanNeg) : rawTargetPrompt;
      };

      const withConcreteSeed = (
        targetModel: ImageModelOption,
        builtParams: Record<string, unknown>,
      ): { params: Record<string, unknown>; seed?: number } => {
        if (targetModel.parameters && 'seed' in targetModel.parameters) {
          return { params: { ...builtParams, seed: runBaseSeed }, seed: runBaseSeed };
        }
        return { params: builtParams, seed: undefined };
      };

      if (activeDualCompare && dualComparePair) {
        const settled = await Promise.allSettled(
          dualComparePair.map(async (targetModel) => {
            const mStart = Date.now();
            const mDefaults = extractImageParamDefaults(targetModel.parameters, modelParams);
            const rawBuilt = buildImageGenerateParams(targetModel.parameters, mDefaults, uploadedUrls);
            const { params: builtParams, seed: usedSeed } = withConcreteSeed(targetModel, rawBuilt);
            const targetPrompt = preparePromptForTarget(targetModel);
            const results = await generateImages(
              {
                imageNum: 1,
                model: targetModel.id,
                params: builtParams,
                prompt: targetPrompt,
                provider: targetModel.providerId,
                ...(typeof builtParams.aspectRatio === 'string' ? { aspectRatio: builtParams.aspectRatio } : {}),
                ...(typeof builtParams.resolution === 'string' ? { resolution: builtParams.resolution } : {}),
                ...(typeof builtParams.imageUrl === 'string' ? { imageUrl: builtParams.imageUrl } : {}),
                ...(Array.isArray(builtParams.imageUrls) ? { imageUrls: builtParams.imageUrls as string[] } : {}),
              },
              { onStatus: setStatus, signal: ctl.signal },
            );
            const elapsedMs = Date.now() - mStart;
            return results.map((img, idx) => ({
              builtParams,
              elapsedMs,
              img,
              seed: usedSeed !== undefined ? usedSeed + idx : undefined,
              targetModel,
            }));
          }),
        );

        const fulfilled = settled.flatMap((res) => (res.status === 'fulfilled' ? res.value : []));
        const rejected = settled.filter((res): res is PromiseRejectedResult => res.status === 'rejected');

        if (fulfilled.length === 0) {
          throw rejected[0]?.reason ?? new Error('Dual-engine generation failed');
        }
        if (rejected.length > 0) {
          studio.say(t('wb.dual.partialWarn'));
        }

        const now = Date.now();
        rawResults = fulfilled.map((f) => f.img);
        added = fulfilled.map(({ builtParams, elapsedMs, img, seed: usedSeed, targetModel }) => ({
          ...img,
          artStyle,
          aspectRatio: typeof builtParams.aspectRatio === 'string' ? builtParams.aspectRatio : ratio,
          cfg: typeof builtParams.cfg === 'number' ? builtParams.cfg : undefined,
          createdAt: now,
          denoise: uploadedUrls.length > 0 ? denoise : undefined,
          elapsedMs,
          framing,
          hiresFix: targetModel.id === WAI_ILLUSTRIOUS_V17_ID ? hiresFix : undefined,
          id: `cand_${++candSeq}`,
          loras: targetModel.id === WAI_ILLUSTRIOUS_V17_ID ? customLoras.map((l) => ({ ...l })) : undefined,
          modelId: targetModel.id,
          modelName: targetModel.displayName,
          negativePrompt: cleanNeg || undefined,
          poseStrength: targetModel.id === WAI_ILLUSTRIOUS_V17_ID && poseTemplate !== 'none' ? poseStrength : undefined,
          poseTemplate: targetModel.id === WAI_ILLUSTRIOUS_V17_ID && poseTemplate !== 'none' ? poseTemplate : undefined,
          prompt: description.trim(),
          rigFriendly,
          seed: usedSeed,
          steps: typeof builtParams.steps === 'number' ? builtParams.steps : undefined,
        }));
        setLastRunWasDual(added.length >= 2);
      } else {
        const rawBuilt = buildImageGenerateParams(selectedModel.parameters, modelParams, uploadedUrls);
        const { params: builtParams, seed: usedSeed } = withConcreteSeed(selectedModel, rawBuilt);
        const results = await generateImages(
          {
            imageNum: imageCount,
            model: selectedModel.id,
            params: builtParams,
            prompt: preparePromptForTarget(selectedModel),
            provider: selectedModel.providerId,
            ...(typeof builtParams.aspectRatio === 'string' ? { aspectRatio: builtParams.aspectRatio } : {}),
            ...(typeof builtParams.resolution === 'string' ? { resolution: builtParams.resolution } : {}),
            ...(typeof builtParams.imageUrl === 'string' ? { imageUrl: builtParams.imageUrl } : {}),
            ...(Array.isArray(builtParams.imageUrls) ? { imageUrls: builtParams.imageUrls as string[] } : {}),
          },
          { onStatus: setStatus, signal: ctl.signal },
        );
        const now = Date.now();
        const elapsedMs = now - startedAt;
        rawResults = results;
        added = results.map((img, idx) => ({
          ...img,
          artStyle,
          aspectRatio: typeof builtParams.aspectRatio === 'string' ? builtParams.aspectRatio : ratio,
          cfg: typeof builtParams.cfg === 'number' ? builtParams.cfg : undefined,
          createdAt: now,
          denoise: uploadedUrls.length > 0 ? denoise : undefined,
          elapsedMs,
          framing,
          hiresFix: selectedModel.id === WAI_ILLUSTRIOUS_V17_ID ? hiresFix : undefined,
          id: `cand_${++candSeq}`,
          loras: selectedModel.id === WAI_ILLUSTRIOUS_V17_ID ? customLoras.map((l) => ({ ...l })) : undefined,
          modelId: selectedModel.id,
          modelName: selectedModel.displayName,
          negativePrompt: cleanNeg || undefined,
          poseStrength: selectedModel.id === WAI_ILLUSTRIOUS_V17_ID && poseTemplate !== 'none' ? poseStrength : undefined,
          poseTemplate: selectedModel.id === WAI_ILLUSTRIOUS_V17_ID && poseTemplate !== 'none' ? poseTemplate : undefined,
          prompt: description.trim(),
          rigFriendly,
          seed: usedSeed !== undefined ? usedSeed + idx : undefined,
          steps: typeof builtParams.steps === 'number' ? builtParams.steps : undefined,
        }));
        setLastRunWasDual(false);
      }

      if (added.length > 0) {
        setCandidates((prev) => [...added, ...prev].slice(0, 36));
        setSelectedCandidateId(added[0].id);
      }
      setPhase('idle');
      setGenerationStartedAt(null);
      void account.refreshBilling();

      // Save all generated candidates to Gallery in background
      for (const img of rawResults) {
        void fetchGeneratedBlob(img.url)
          .then((blob) =>
            addToGallery(blob, {
              description,
              name: description.slice(0, 60) || 'generated',
              origin: 'generated',
              sourceId: img.generationId,
            }),
          )
          .then(() => setRefreshKey((k) => k + 1))
          .catch((e: Error) => console.warn('[live2d-studio] could not keep the picture in the gallery', e));
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      if (e instanceof NotSignedInError) account.expire();
      else if (isInsufficientCredits(e)) void account.refreshBilling();
      setErrorObj(e);
      setError((e as Error).message);
      setGenerationStartedAt(null);
      setPhase('error');
    }
  }, [account, activeDualCompare, activeRecipe, artStyle, customLoras, denoise, description, dualComparePair, framing, hiresFix, imageCount, maxReferences, modelParams, negativePrompt, poseStrength, poseTemplate, ratio, referenceCap, references, rigFriendly, selectedModel, studio]);

  const removeCandidate = useCallback((id: string) => {
    setCandidates((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (selectedCandidateId === id) {
        setSelectedCandidateId(next[0]?.id ?? null);
      }
      return next;
    });
  }, [selectedCandidateId]);

  const clearCandidates = useCallback(() => {
    setCandidates([]);
    setSelectedCandidateId(null);
    if (user) clearWorkbenchHistory(user.id);
  }, [user]);

  /** Runs surgical mask-locked local inpainting via Nano Banana 3 (2K), preserving 100% of unmasked pixels. */
  const inpaintCandidate = useCallback(async (
    payload: InpaintMaskPayload,
    cand: SessionCandidate | null = selectedCandidate,
  ): Promise<boolean> => {
    if (!cand || inpainting || outpainting) return false;
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setInpainting(true);
    setError('');
    setErrorObj(null);
    try {
      const origBlob = await fetchGeneratedBlob(cand.url);
      const origRaw = await blobToRaw(origBlob, 2048);
      if (ctl.signal.aborted) return false;

      const origUploadBlob = await shrinkForUpload(origBlob);
      const guideUploadBlob = await shrinkForUpload(payload.guideBlob);
      const [origRefUrl, guideRefUrl] = await Promise.all([
        uploadReference(origUploadBlob, 'live2d-inpaint-source.png'),
        uploadReference(guideUploadBlob, 'live2d-inpaint-mask.png'),
      ]);
      if (ctl.signal.aborted) return false;

      const prompt = buildInpaintPrompt(payload.instruction, cand.rigFriendly);
      const res = await generateImage(
        {
          aspectRatio: nearestRatio(origRaw.width, origRaw.height),
          imageUrls: [origRefUrl, guideRefUrl],
          prompt,
          resolution: '2K',
        },
        { signal: ctl.signal },
      );
      if (ctl.signal.aborted) return false;

      const genBlob = await fetchGeneratedBlob(res.url);
      const genRaw = await blobToRaw(genBlob, 2048);
      const fullMask = resizeMask(
        payload.mask,
        payload.maskWidth,
        payload.maskHeight,
        origRaw.width,
        origRaw.height,
      );
      const composited = compositeInpaintResult(origRaw, genRaw, fullMask);
      const outCanvas = rawToCanvas(composited);
      const outBlob = await new Promise<Blob>((resolve, reject) => {
        outCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode inpainted image'))),
          'image/png',
        );
      });

      let finalUrl = res.url;
      try {
        finalUrl = await uploadReference(outBlob, `live2d-inpaint-${Date.now()}.png`);
      } catch {
        // fallback to raw generated URL if upload fails
      }

      const nextCand: SessionCandidate = {
        ...cand,
        createdAt: Date.now(),
        generationId: res.generationId,
        id: `cand_${++candSeq}`,
        modelName: `${cand.modelName} · ${t('wb.inpaint.badge')}`,
        url: finalUrl,
      };
      setCandidates((prev) => [nextCand, ...prev].slice(0, 36));
      setSelectedCandidateId(nextCand.id);
      void account.refreshBilling();
      void addToGallery(outBlob, {
        description: `${cand.prompt} [${payload.instruction}]`,
        name: `${cand.prompt.slice(0, 48)} (${t('wb.inpaint.badge')})`,
        origin: 'generated',
        sourceId: res.generationId,
      })
        .then(() => setRefreshKey((k) => k + 1))
        .catch(() => undefined);
      studio.say(t('wb.inpaint.doneToast'));
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
      if (e instanceof NotSignedInError) account.expire();
      else if (isInsufficientCredits(e)) void account.refreshBilling();
      setErrorObj(e);
      setError((e as Error).message);
      studio.say((e as Error).message);
      return false;
    } finally {
      setInpainting(false);
    }
  }, [account, inpainting, outpainting, selectedCandidate, studio]);

  /** Runs one-click edge outpainting & studio white backdrop cleanup using the core pixel-locked outpaint pipeline. */
  const outpaintCandidate = useCallback(async (
    edges: readonly CroppedEdge[],
    cand: SessionCandidate | null = selectedCandidate,
  ): Promise<boolean> => {
    if (!cand || inpainting || outpainting) return false;
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setOutpainting(true);
    setError('');
    setErrorObj(null);
    try {
      const targetEdges: readonly CroppedEdge[] = edges.length > 0 ? edges : ['left', 'right', 'top'];
      const origBlob = await fetchGeneratedBlob(cand.url);
      const result = await outpaintCroppedEdges(origBlob, targetEdges, ctl.signal);
      if (ctl.signal.aborted) return false;

      const finalUrl = await uploadReference(result.blob, `live2d-outpaint-${Date.now()}.png`);
      const nextCand: SessionCandidate = {
        ...cand,
        createdAt: Date.now(),
        id: `cand_${++candSeq}`,
        modelName: `${cand.modelName} · ${t('wb.outpaint.badge')}`,
        url: finalUrl,
      };
      setCandidates((prev) => [nextCand, ...prev].slice(0, 36));
      setSelectedCandidateId(nextCand.id);
      void account.refreshBilling();
      void addToGallery(result.blob, {
        description: cand.prompt,
        name: `${cand.prompt.slice(0, 48)} (${t('wb.outpaint.badge')})`,
        origin: 'generated',
      })
        .then(() => setRefreshKey((k) => k + 1))
        .catch(() => undefined);
      studio.say(t('wb.outpaint.doneToast'));
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return false;
      if (e instanceof NotSignedInError) account.expire();
      else if (isInsufficientCredits(e)) void account.refreshBilling();
      setErrorObj(e);
      setError((e as Error).message);
      studio.say((e as Error).message);
      return false;
    } finally {
      setOutpainting(false);
    }
  }, [account, inpainting, outpainting, selectedCandidate, studio]);

  /** Fetch a generated picture and hand it to the splitter. */
  const rig = useCallback(async (target: { url: string } | null = image) => {
    if (!target) return;
    setPhase('loading');
    try {
      const blob = await fetchGeneratedBlob(target.url);
      await studio.loadImageFile(new File([blob], 'generated.png', { type: blob.type || 'image/png' }));
      setPhase('idle');
    } catch (e) {
      setError((e as Error).message);
      setPhase('error');
    }
  }, [image, studio]);

  const leave = useCallback(async () => {
    await account.signOutNow();
    hydratedHistoryUserRef.current = undefined;
    setCandidates([]);
    setSelectedCandidateId(null);
  }, [account]);

  const activeRefsCount = referenceCap ? Math.min(references.length, maxReferences) : 0;
  const activePricing = selectedModel.pricing ?? (modelKey === DEFAULT_IMAGE_MODEL_KEY ? pricing : null);
  const creditsPerImage = imageCredits(activePricing, {
    ...modelParams,
    inputImages: activeRefsCount,
  });
  const dualTotalCredits = useMemo(() => {
    if (!activeDualCompare || !dualComparePair) return undefined;
    const c1 = imageCredits(dualComparePair[0].pricing, { ...modelParams, inputImages: activeRefsCount });
    const c2 = imageCredits(dualComparePair[1].pricing, { ...modelParams, inputImages: activeRefsCount });
    if (c1 === undefined || c2 === undefined) return undefined;
    return c1 + c2;
  }, [activeDualCompare, activeRefsCount, dualComparePair, modelParams]);
  const totalCredits = activeDualCompare
    ? dualTotalCredits
    : creditsPerImage !== undefined
      ? creditsPerImage * imageCount
      : undefined;

  return {
    activePresetId: activeRecipe?.id ?? null,
    activePresetMode: activeRecipe?.mode ?? null,
    activePricing,
    activeRecipe,
    addLora,
    addReference,
    appendNegativeTrait,
    appendTrait,
    applyCommunityRecipe,
    applyPreset,
    artStyle,
    busy: phase === 'generating' || phase === 'loading' || inpainting || outpainting,
    cancelRun,
    candidates,
    clearActivePreset,
    clearCandidates,
    clearReferences,
    creditsPerImage,
    customLoras,
    denoise,
    description,
    dualCompare: activeDualCompare,
    dualComparePair,
    error,
    errorObj,
    expire: account.expire,
    framing,
    generationStartedAt,
    hiresFix,
    image,
    imageCount,
    inpaintCandidate,
    inpainting,
    lastRunWasDual,
    leave,
    loadRawPrompt,
    lockCandidateSeed,
    maxReferences,
    modelKey,
    modelParams,
    models,
    modelsLoading,
    negativePrompt,
    outpaintCandidate,
    outpainting,
    phase,
    polishError,
    polishPrompt,
    polishUndo,
    polishing,
    poseStrength,
    poseTemplate,
    pricing,
    quality,
    ratio,
    readiness,
    readinessLoading,
    reference,
    referenceCap,
    referenceError,
    referenceMode,
    references,
    refineCandidate,
    refining,
    refreshKey,
    removeCandidate,
    removeLora,
    removeReference,
    resetLorasToStyle,
    reuseCandidateParams,
    rig,
    rigFriendly,
    run,
    selectCandidate: setSelectedCandidateId,
    selectedCandidate,
    selectedModel,
    session,
    setArtStyle,
    setDenoise,
    setDescription,
    setDualCompare,
    setFraming,
    setHiresFix,
    setImageCount,
    setLoraWeight,
    setModel,
    setModelParam,
    setNegativePrompt,
    setPoseStrength,
    setPoseTemplate,
    setQuality,
    setRatio,
    setReference,
    setReferenceItemMode,
    setReferenceMode,
    setRigFriendly,
    shareCandidateToCommunity,
    sharing,
    status,
    totalCredits,
    undoPolish,
    user,
  };
}

export type Workbench = ReturnType<typeof useWorkbench>;

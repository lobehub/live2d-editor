import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import { appendCharacterTrait, hasCjkText, polishCharacterPrompt } from '../../../lib/characterPrompt.ts';
import { imageCredits, type ModelPricing } from '../../../lib/imageCost.ts';
import {
  buildImageGenerateParams,
  curateCharacterImageModels,
  DEFAULT_IMAGE_MODEL_KEY,
  extractImageParamDefaults,
  FALLBACK_IMAGE_MODEL,
  findDualComparePair,
  imageModelKey,
  pickDefaultImageModel,
  referenceCapability,
  WAI_ILLUSTRIOUS_V17_ID,
} from '../../../lib/imageModels.ts';
import { peekSignInIntent } from '../../../lib/signInIntent.ts';
import {
  addToGallery,
  buildPrototypePrompt,
  type CharacterArtStyle,
  type CharacterFraming,
  type CharacterGender,
  type CommunityRecipe,
  fetchGeneratedBlob,
  fetchImagePricing,
  generateImages,
  type GeneratedImage,
  type ImageModelOption,
  listImageModels,
  NotSignedInError,
  publishCommunityRecipe,
  type ReferenceMode,
  remixCommunityRecipe,
  uploadReference,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { shrinkForUpload } from '../../refImage.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { findVisualPreset, type VisualCharacterPreset } from './characterPresets.ts';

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
  source: 'official' | 'community';
}

export interface SessionCandidate extends GeneratedImage {
  artStyle: CharacterArtStyle;
  createdAt: number;
  elapsedMs?: number;
  framing: CharacterFraming;
  id: string;
  modelId?: string;
  modelName: string;
  prompt: string;
  rigFriendly: boolean;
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
  const [framing, setFraming] = useState<CharacterFraming>('full');
  const [artStyle, setArtStyle] = useState<CharacterArtStyle>('korean_soft');
  const [rigFriendly, setRigFriendly] = useState(true);
  const [imageCount, setImageCount] = useState<1 | 2 | 4>(1);
  const [activeRecipe, setActiveRecipe] = useState<ActiveRecipeBanner | null>(null);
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
        const picked = pickDefaultImageModel(resolved, preferredKeyRef.current);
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
  }, [attachCoverAsStyleRef, selectedModel.parameters, setModelParam, studio]);

  const applyCommunityRecipe = useCallback((recipe: CommunityRecipe, mode: 'full' | 'style') => {
    setFraming(recipe.framing);
    setArtStyle(recipe.artStyle);
    if (mode === 'full') {
      restoredPromptRef.current = true;
      setDescription(recipe.prompt);
      setPolishUndo(null);
      setPolishError('');
    }
    setActiveRecipe({
      cover: recipe.coverUrl,
      id: recipe.id,
      mode,
      name: recipe.title,
      source: 'community',
    });
    if (mode === 'style') void attachCoverAsStyleRef(recipe.coverUrl);
    void remixCommunityRecipe(recipe.id).catch(() => undefined);
    studio.say(
      mode === 'full'
        ? t('wb.preset.appliedFull').replace('{name}', recipe.title)
        : t('wb.preset.appliedStyle').replace('{style}', t(`wb.style.${recipe.artStyle}`)),
    );
  }, [attachCoverAsStyleRef, studio]);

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
      const published = await publishCommunityRecipe({
        artStyle: cand.artStyle,
        coverBlob,
        framing: cand.framing,
        gender: input.gender,
        modelId: selectedModel.id,
        prompt: cand.prompt || description.trim(),
        tags: input.tags,
        title: input.title,
      });
      studio.say(t('wb.community.published'));
      return published;
    } finally {
      setSharing(false);
    }
  }, [description, selectedCandidate, selectedModel.id, studio]);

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

      if (activeDualCompare && dualComparePair) {
        const settled = await Promise.allSettled(
          dualComparePair.map(async (targetModel) => {
            const mStart = Date.now();
            const mDefaults = extractImageParamDefaults(targetModel.parameters, modelParams);
            const builtParams = buildImageGenerateParams(targetModel.parameters, mDefaults, uploadedUrls);
            const targetPrompt = targetModel.id === WAI_ILLUSTRIOUS_V17_ID ? sdxlPrompt : fullPrompt;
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
            return results.map((img) => ({ elapsedMs, img, targetModel }));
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
        added = fulfilled.map(({ elapsedMs, img, targetModel }) => ({
          ...img,
          artStyle,
          createdAt: now,
          elapsedMs,
          framing,
          id: `cand_${++candSeq}`,
          modelId: targetModel.id,
          modelName: targetModel.displayName,
          prompt: description.trim(),
          rigFriendly,
        }));
        setLastRunWasDual(added.length >= 2);
      } else {
        const builtParams = buildImageGenerateParams(selectedModel.parameters, modelParams, uploadedUrls);
        const results = await generateImages(
          {
            imageNum: imageCount,
            model: selectedModel.id,
            params: builtParams,
            prompt: selectedModel.id === WAI_ILLUSTRIOUS_V17_ID ? sdxlPrompt : fullPrompt,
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
        added = results.map((img) => ({
          ...img,
          artStyle,
          createdAt: now,
          elapsedMs,
          framing,
          id: `cand_${++candSeq}`,
          modelId: selectedModel.id,
          modelName: selectedModel.displayName,
          prompt: description.trim(),
          rigFriendly,
        }));
        setLastRunWasDual(false);
      }

      if (added.length > 0) {
        setCandidates((prev) => [...added, ...prev].slice(0, 24));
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
  }, [account, activeDualCompare, artStyle, description, dualComparePair, framing, imageCount, maxReferences, modelParams, referenceCap, references, rigFriendly, selectedModel, studio]);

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
    addReference,
    appendTrait,
    applyCommunityRecipe,
    applyPreset,
    artStyle,
    busy: phase === 'generating' || phase === 'loading',
    cancelRun,
    candidates,
    clearActivePreset,
    clearReferences,
    creditsPerImage,
    description,
    dualCompare: activeDualCompare,
    dualComparePair,
    error,
    errorObj,
    expire: account.expire,
    framing,
    generationStartedAt,
    image,
    imageCount,
    lastRunWasDual,
    leave,
    maxReferences,
    modelKey,
    modelParams,
    models,
    modelsLoading,
    phase,
    polishError,
    polishPrompt,
    polishUndo,
    polishing,
    pricing,
    quality,
    ratio,
    reference,
    referenceCap,
    referenceError,
    referenceMode,
    references,
    refineCandidate,
    refining,
    refreshKey,
    removeReference,
    rig,
    rigFriendly,
    run,
    selectCandidate: setSelectedCandidateId,
    selectedCandidate,
    selectedModel,
    session,
    setArtStyle,
    setDescription,
    setDualCompare,
    setFraming,
    setImageCount,
    setModel,
    setModelParam,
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

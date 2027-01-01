import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import { imageCredits, type ModelPricing } from '../../../lib/imageCost.ts';
import {
  buildImageGenerateParams,
  DEFAULT_IMAGE_MODEL_KEY,
  extractImageParamDefaults,
  FALLBACK_IMAGE_MODEL,
  imageModelKey,
  pickDefaultImageModel,
  referenceCapability,
} from '../../../lib/imageModels.ts';
import { peekSignInIntent } from '../../../lib/signInIntent.ts';
import {
  addToGallery,
  buildPrototypePrompt,
  fetchGeneratedBlob,
  fetchImagePricing,
  generateImage,
  type GeneratedImage,
  type ImageModelOption,
  listImageModels,
  NotSignedInError,
  type ReferenceMode,
  uploadReference,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { shrinkForUpload } from '../../refImage.ts';
import { useSnapshot, useStudio } from '../../store.tsx';

export type Phase = 'idle' | 'generating' | 'loading' | 'error';

const MODEL_STORAGE_KEY = 'live2d-studio:image-model:v1';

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

/** Everything the generate / creations / ideas tabs share: the LobeHub session, selected model & params, prompt, and running generation. */
export function useWorkbench(active: boolean) {
  const studio = useStudio();
  const { lang } = useSnapshot();
  const account = useAccount();
  const { session, user } = account;
  const [description, setDescription] = useState(t('wb.promptDefault'));
  const [models, setModels] = useState<ImageModelOption[]>([FALLBACK_IMAGE_MODEL]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [selectedModelKey, setSelectedModelKey] = useState<string>(() => readStoredModelKey() ?? DEFAULT_IMAGE_MODEL_KEY);
  const [modelParams, setModelParams] = useState<Record<string, unknown>>(() =>
    extractImageParamDefaults(FALLBACK_IMAGE_MODEL.parameters),
  );
  const [phase, setPhase] = useState<Phase>('idle');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [image, setImage] = useState<GeneratedImage | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // a picture to draw from: chosen here, uploaded to the account only when a generation uses it
  const [reference, setReferenceState] = useState<{ blob: Blob; preview: string; url?: string } | null>(null);
  const [referenceMode, setReferenceMode] = useState<ReferenceMode>('style');
  const [referenceError, setReferenceError] = useState('');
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
  const modelKey = imageModelKey(selectedModel);
  const referenceCap = useMemo(
    () => referenceCapability(selectedModel.parameters),
    [selectedModel.parameters],
  );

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
        const resolved = list.length > 0 ? list : [FALLBACK_IMAGE_MODEL];
        setModels(resolved);
        const picked = pickDefaultImageModel(resolved, preferredKeyRef.current);
        const pickedKey = imageModelKey(picked);
        setSelectedModelKey(pickedKey);
        setModelParams((prev) => extractImageParamDefaults(picked.parameters, prev));
        const defaultEntry = resolved.find((m) => imageModelKey(m) === DEFAULT_IMAGE_MODEL_KEY);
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

  const run = useCallback(async () => {
    if (referenceCap?.required && !reference) return;
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setPhase('generating');
    setError('');
    setErrorObj(null);
    setStatus('');
    try {
      let uploadedUrl: string | undefined;
      if (referenceCap && reference) {
        setStatus('upload');
        reference.url ??= await uploadReference(reference.blob, 'reference.' + (reference.blob.type === 'image/png' ? 'png' : 'jpg'));
        uploadedUrl = reference.url;
      }
      const builtParams = buildImageGenerateParams(selectedModel.parameters, modelParams, uploadedUrl);
      const img = await generateImage(
        {
          model: selectedModel.id,
          params: builtParams,
          prompt: buildPrototypePrompt(description, referenceCap && reference ? referenceMode : undefined),
          provider: selectedModel.providerId,
          ...(typeof builtParams.aspectRatio === 'string' ? { aspectRatio: builtParams.aspectRatio } : {}),
          ...(typeof builtParams.resolution === 'string' ? { resolution: builtParams.resolution } : {}),
          ...(typeof builtParams.imageUrl === 'string' ? { imageUrl: builtParams.imageUrl } : {}),
          ...(Array.isArray(builtParams.imageUrls) ? { imageUrls: builtParams.imageUrls as string[] } : {}),
        },
        { onStatus: setStatus, signal: ctl.signal },
      );
      setImage(img);
      setPhase('idle');
      void account.refreshBilling();
      // the result is kept in our own gallery (LobeHub only ran the generation), in the background so the result shows at once
      void fetchGeneratedBlob(img.url)
        .then((blob) => addToGallery(blob, { description, name: description.slice(0, 60) || 'generated', origin: 'generated', sourceId: img.generationId }))
        .then(() => setRefreshKey((k) => k + 1))
        .catch((e: Error) => console.warn('[live2d-studio] could not keep the picture in the gallery', e));
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      if (e instanceof NotSignedInError) account.expire();
      else if (isInsufficientCredits(e)) void account.refreshBilling();
      setErrorObj(e);
      setError((e as Error).message);
      setPhase('error');
    }
  }, [account, description, modelParams, reference, referenceCap, referenceMode, selectedModel]);

  const setReference = useCallback(async (file: Blob | null) => {
    setReferenceError('');
    setReferenceState((prev) => { if (prev) URL.revokeObjectURL(prev.preview); return null; });
    if (!file) return;
    try {
      const blob = await shrinkForUpload(file);
      setReferenceState({ blob, preview: URL.createObjectURL(blob) });
    } catch (e) {
      setReferenceError((e as Error).message);
    }
  }, []);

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
    setImage(null);
  }, [account]);

  const activePricing = selectedModel.pricing ?? (modelKey === DEFAULT_IMAGE_MODEL_KEY ? pricing : null);
  const creditsPerImage = imageCredits(activePricing, {
    ...modelParams,
    inputImages: referenceCap && reference ? 1 : 0,
  });

  return {
    activePricing,
    busy: phase === 'generating' || phase === 'loading',
    creditsPerImage,
    description,
    error,
    errorObj,
    expire: account.expire,
    image,
    leave,
    modelKey,
    modelParams,
    models,
    modelsLoading,
    phase,
    pricing,
    quality,
    ratio,
    reference,
    referenceCap,
    referenceError,
    referenceMode,
    refreshKey,
    rig,
    run,
    selectedModel,
    session,
    setDescription,
    setModel,
    setModelParam,
    setQuality,
    setRatio,
    setReference,
    setReferenceMode,
    status,
    user,
  };
}

export type Workbench = ReturnType<typeof useWorkbench>;

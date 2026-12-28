import { useCallback, useEffect, useRef, useState } from 'react';

import {
  buildPrototypePrompt,
  type ReferenceMode,
  uploadReference,
  fetchGeneratedBlob,
  fetchImagePricing,
  generateImage,
  type GeneratedImage,
  NotSignedInError,
} from '../../../platform/index.ts';
import { isInsufficientCredits } from '../../../lib/billing.ts';
import { imageCredits, type ModelPricing } from '../../../lib/imageCost.ts';
import { peekSignInIntent } from '../../../lib/signInIntent.ts';
import { addToGallery } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { shrinkForUpload } from '../../refImage.ts';
import { t } from '../../i18n.ts';
import { useSnapshot, useStudio } from '../../store.tsx';

export type Phase = 'idle' | 'generating' | 'loading' | 'error';

/** Everything the generate / creations / ideas tabs share: the LobeHub session, the prompt, and the running generation. */
export function useWorkbench(active: boolean) {
  const studio = useStudio();
  const { lang } = useSnapshot();
  const account = useAccount();
  const { session, user } = account;
  const [description, setDescription] = useState(t('wb.promptDefault'));
  const [ratio, setRatio] = useState('3:4');
  const [quality, setQuality] = useState<'1K' | '2K' | '4K'>('2K');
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
  const [pricing, setPricing] = useState<ModelPricing | null>(null);
  const abort = useRef<AbortController | null>(null);
  const restoredPromptRef = useRef(false);

  // the prompt box starts in the interface language unless restored from a sign-in redirect
  useEffect(() => {
    if (!restoredPromptRef.current) setDescription(t('wb.promptDefault'));
  }, [lang]);

  // restore draft prompt/ratio/quality saved right before a LobeHub sign-in redirect
  useEffect(() => {
    if (!user || restoredPromptRef.current) return;
    const saved = peekSignInIntent();
    if (!saved) return;
    if (saved.prompt) {
      restoredPromptRef.current = true;
      setDescription(saved.prompt);
    }
    if (saved.ratio) setRatio(saved.ratio);
    if (saved.quality) setQuality(saved.quality);
  }, [user]);

  // the model's price is read once the account is known, from LobeHub itself
  useEffect(() => {
    if (!active || !user) return;
    fetchImagePricing().then(setPricing, () => setPricing(null));
  }, [active, user]);

  const run = useCallback(async () => {
    abort.current?.abort();
    const ctl = (abort.current = new AbortController());
    setPhase('generating');
    setError('');
    setErrorObj(null);
    setStatus('');
    try {
      let imageUrls: string[] | undefined;
      if (reference) {
        setStatus('upload');
        reference.url ??= await uploadReference(reference.blob, 'reference.' + (reference.blob.type === 'image/png' ? 'png' : 'jpg'));
        imageUrls = [reference.url];
      }
      const img = await generateImage({ aspectRatio: ratio, ...(imageUrls && { imageUrls }), prompt: buildPrototypePrompt(description, reference ? referenceMode : undefined), resolution: quality }, { onStatus: setStatus, signal: ctl.signal });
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
  }, [account, description, quality, ratio, reference, referenceMode]);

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

  const creditsPerImage = imageCredits(pricing, { inputImages: reference ? 1 : 0, resolution: quality });

  return { busy: phase === 'generating' || phase === 'loading', description, error, errorObj, image, leave, phase, quality, ratio, refreshKey, creditsPerImage, pricing, expire: account.expire, reference, referenceError, referenceMode, setReference, setReferenceMode, rig, run, session, setDescription, setQuality, setRatio, status, user };
}

export type Workbench = ReturnType<typeof useWorkbench>;

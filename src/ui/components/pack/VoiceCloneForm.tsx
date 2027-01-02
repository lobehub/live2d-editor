import { Button, Flexbox, Input, Segmented, Switch, Tag, Text, TextArea, createStaticStyles, cssVar } from '@lobehub/ui';
import { ArrowLeft, AudioLines, Check, ChevronDown, ChevronRight, Loader2, Mic, Play, Plus, RotateCcw, Sparkles, Square, Upload, Volume2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import {
  estimateSpeechCost,
  estimateVoiceCloneCost,
  formatRatePer1kCharsUsd,
  formatSpeechUsd,
  ttsRatePerMillionCharsUsd,
} from '../../../lib/voiceCost.ts';
import {
  CLONE_MEDIA_ACCEPT,
  type ClipRange,
  type DecodedCloneAudio,
  MAX_CLONE_SOURCE_BYTES,
  decodeCloneMediaFile,
  exportTrimmedCloneWav,
  formatClipTime,
  generateVoiceSignatureBars,
  isSupportedCloneMediaFile,
} from '../../../lib/voiceCloneAudio.ts';
import {
  cloneVoice,
  hasVoiceLibrary,
  NotSignedInError,
  saveVoice,
  synthesizeSpeech,
  type VoiceLibraryItem,
  type VoiceVendor,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { useTtsPricing } from '../../useTtsPricing.ts';
import { notifyVoiceBound } from '../../voiceGuidance.ts';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { VoiceCloneTrimmer } from './VoiceCloneTrimmer.tsx';
import { notifyVoicesChanged } from './VoiceLibraryView.tsx';
import { VoiceMicRecorder } from './VoiceMicRecorder.tsx';
import { CLONE_PROVIDERS, getAuditionPresets, getQuickTags } from './voiceStudioMeta.ts';
import { acousticPulse, checkPop, stageEnter } from './voiceStudioMotion.ts';

const styles = createStaticStyles(({ css, cssVar }) => ({
  abGrid: css`
    display: grid;
    grid-template-columns: 0.88fr 1.12fr;
    gap: 16px;
    flex: 1;
    min-height: 0;

    @media (max-width: 760px) {
      grid-template-columns: 1fr;
    }
  `,
  advToggle: css`
    cursor: pointer;

    display: flex;
    gap: 6px;
    align-items: center;

    width: 100%;
    padding: 6px 8px;
    border: 1px solid transparent;
    border-radius: ${cssVar.borderRadius};

    background: transparent;
    font-size: 12px;
    color: ${cssVar.colorTextSecondary};
    text-align: left;
    transition: background-color 140ms ease, color 140ms ease;

    &:hover {
      background: ${cssVar.colorFillTertiary};
      color: ${cssVar.colorText};
    }
  `,
  balanceBox: css`
    margin-top: auto;
    display: flex;
    align-items: center;
    justify-content: space-between;

    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
  `,
  banner: css`
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: space-between;

    padding: 12px 16px;
    border: 1px solid ${cssVar.colorSuccessBorder};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorSuccessBg};
  `,
  bannerIcon: css`
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;

    width: 32px;
    height: 32px;
    border-radius: 50%;

    background: ${cssVar.colorSuccessBgHover};
    color: ${cssVar.colorSuccess};
    animation: ${checkPop} 220ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  deck: css`
    display: flex;
    flex-direction: column;
    gap: 12px;

    padding: 16px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorFillQuaternary};
  `,
  deckHighlight: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 4%, ${cssVar.colorFillQuaternary});
  `,
  deckLetter: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;

    width: 20px;
    height: 20px;
    border-radius: 4px;

    background: ${cssVar.colorFillSecondary};
    font-size: 11px;
    font-weight: 700;
    color: ${cssVar.colorText};
  `,
  deckLetterPrimary: css`
    background: ${cssVar.colorPrimary};
    color: ${cssVar.colorBgContainer};
  `,
  dropzone: css`
    cursor: pointer;

    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    justify-content: center;

    width: 100%;
    padding: 20px 16px;
    border: 1.5px dashed ${cssVar.colorBorder};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorFillQuaternary};
    text-align: center;
    transition: border-color 150ms ease, background-color 150ms ease, transform 120ms ease;

    &:hover {
      border-color: ${cssVar.colorPrimary};
      background: color-mix(in srgb, ${cssVar.colorPrimary} 5%, ${cssVar.colorFillQuaternary});
    }
  `,
  dropzoneActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 10%, ${cssVar.colorFillQuaternary});
  `,
  dropzoneStudio: css`
    flex: 1;
    min-height: 220px;
    padding: 24px 20px;
  `,
  engCard: css`
    cursor: pointer;

    display: flex;
    flex-direction: column;
    gap: 6px;

    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
    text-align: left;
    transition: border-color 150ms ease, background-color 150ms ease, transform 120ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }

    &:active {
      transform: scale(0.99);
    }
  `,
  engCardActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 7%, ${cssVar.colorFillQuaternary});
  `,
  engFoot: css`
    display: flex;
    justify-content: space-between;

    padding-top: 6px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};

    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: ${cssVar.colorTextTertiary};
  `,
  extractBar: css`
    width: 4px;
    border-radius: 2px;
    background: ${cssVar.colorPrimary};
    transform-origin: center;
    animation: ${acousticPulse} 680ms ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  extractCard: css`
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: center;

    width: min(440px, 100%);
    padding: 24px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorBgContainer};
    animation: ${stageEnter} 180ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  extractOverlay: css`
    position: absolute;
    z-index: 10;
    inset: 0;

    display: flex;
    align-items: center;
    justify-content: center;

    padding: 20px;
    background: color-mix(in srgb, ${cssVar.colorBgContainer} 86%, transparent);
    backdrop-filter: blur(6px);
  `,
  fmtChip: css`
    padding: 2px 6px;
    border-radius: 4px;
    background: ${cssVar.colorFillTertiary};
    font-family: ${cssVar.fontFamilyCode};
    font-size: 10px;
    color: ${cssVar.colorTextSecondary};
  `,
  ingestGrid: css`
    display: grid;
    grid-template-columns: 1.18fr 0.82fr;
    flex: 1;
    min-height: 0;
    animation: ${stageEnter} 180ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (max-width: 760px) {
      grid-template-columns: 1fr;
    }

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  leftPane: css`
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;

    padding: 16px;
    border-inline-end: 1px solid ${cssVar.colorBorderSecondary};

    @media (max-width: 760px) {
      border-inline-end: none;
      border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    }
  `,
  modeCard: css`
    cursor: pointer;

    display: flex;
    gap: 8px;
    align-items: center;

    padding: 8px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
    text-align: left;
    transition: border-color 150ms ease, background-color 150ms ease, transform 120ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }

    &:active {
      transform: scale(0.99);
    }
  `,
  modeCardActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 7%, ${cssVar.colorFillQuaternary});
  `,
  modeIcon: css`
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;

    width: 32px;
    height: 32px;
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillTertiary};
    color: ${cssVar.colorText};
  `,
  modeIconActive: css`
    background: ${cssVar.colorPrimary};
    color: ${cssVar.colorBgContainer};
  `,
  presetChip: css`
    cursor: pointer;

    padding: 4px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 99px;

    background: ${cssVar.colorFillQuaternary};
    font-size: 11px;
    color: ${cssVar.colorTextSecondary};
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
    }
  `,
  presetChipActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, ${cssVar.colorFillQuaternary});
    color: ${cssVar.colorText};
  `,
  preprocessCard: css`
    margin-top: auto;
    display: flex;
    gap: 12px;
    align-items: center;
    justify-content: space-between;

    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
  `,
  rightPane: css`
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;

    padding: 16px;
    background: ${cssVar.colorFillQuaternary};
  `,
  stageEnterBox: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    animation: ${stageEnter} 180ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  stepBar: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding: 8px 16px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  stepNum: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;

    width: 18px;
    height: 18px;
    border-radius: 50%;

    background: ${cssVar.colorFillSecondary};
    font-size: 10.5px;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: ${cssVar.colorTextSecondary};
  `,
  stepNumActive: css`
    background: ${cssVar.colorPrimary};
    color: ${cssVar.colorBgContainer};
  `,
  stepNumDone: css`
    background: ${cssVar.colorSuccessBg};
    color: ${cssVar.colorSuccess};
  `,
  studioFooter: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding: 12px 16px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  studioShell: css`
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  `,
  tagChip: css`
    cursor: pointer;

    padding: 2px 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 6px;

    background: ${cssVar.colorBgContainer};
    font-size: 11px;
    color: ${cssVar.colorTextSecondary};
    transition: border-color 120ms ease, background-color 120ms ease, color 120ms ease;
  `,
  tagChipActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, ${cssVar.colorBgContainer});
    color: ${cssVar.colorText};
  `,
  tipsGrid: css`
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;

    @media (max-width: 640px) {
      grid-template-columns: 1fr;
    }
  `,
  tipCard: css`
    padding: 8px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};
    background: ${cssVar.colorFillQuaternary};
  `,
  trimGrid: css`
    display: grid;
    grid-template-columns: 1.24fr 0.76fr;
    flex: 1;
    min-height: 0;
    animation: ${stageEnter} 180ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (max-width: 760px) {
      grid-template-columns: 1fr;
    }

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  waveBox: css`
    display: flex;
    gap: 2px;
    align-items: center;

    height: 68px;
    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
  `,
  waveBar: css`
    flex: 1;
    border-radius: 1.5px;
    transform-origin: center;
    transition: background-color 120ms ease;
  `,
  waveBarLive: css`
    animation: ${acousticPulse} 620ms ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
}));

export interface VoiceCloneSuccessResult {
  applied: boolean;
  model: string;
  name: string;
  provider: string;
  saved?: VoiceLibraryItem;
  voiceId: string;
}

export interface VoiceCloneFormProps {
  /** When true (Voice Studio modal), show an optional toggle to apply to the stage character after cloning. */
  allowOptionalApply?: boolean;
  /** Optional fallback name when the user leaves the voice name empty (e.g. character name in VoicePane). */
  defaultName?: string;
  /** Back-to-library callback used in studio mode header. */
  onBack?: () => void;
  /** Called when cloning finishes (compact mode) or when user finishes A/B audition (studio mode). */
  onSuccess?: (result: VoiceCloneSuccessResult) => void;
  /** Enables the full 3-step two-pane pro Voice Studio cloning workflow (ingest → trim & diagnostics → A/B audition). */
  studio?: boolean;
}

type StudioStage = 'audition' | 'ingest' | 'trim';

interface AuditionState {
  applied: boolean;
  durationSec: number;
  exportedBlob: Blob;
  model: string;
  name: string;
  provider: string;
  saved?: VoiceLibraryItem;
  sourceVendor: VoiceVendor;
  tags: string[];
  voiceId: string;
}

const EXTRACT_BAR_HEIGHTS = [24, 52, 38, 76, 62, 92, 54, 84, 68, 96, 58, 80, 44, 70, 34, 48];

export function VoiceCloneForm({
  allowOptionalApply = false,
  defaultName = '',
  onBack,
  onSuccess,
  studio: studioMode = false,
}: VoiceCloneFormProps) {
  const studio = useStudio();
  const account = useAccount();
  const ttsPricing = useTtsPricing();
  const snap = useSnapshot();
  const hasStageModel = !!snap.model;
  const stageCharName = snap.projectName || snap.model?.name || '';
  const pack = studio.pack;

  const cloneFileRef = useRef<HTMLInputElement>(null);
  const lastAction = useRef<(() => void) | null>(null);

  const [cloneProvider, setCloneProvider] = useState<VoiceVendor>('qwen3');
  const [ingestMode, setIngestMode] = useState<'mic' | 'upload'>('upload');
  const [cloneName, setCloneName] = useState('');
  const [cloneText, setCloneText] = useState('');
  const [cloneNote, setCloneNote] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cloneTags, setCloneTags] = useState<string[]>([]);
  const [customTag, setCustomTag] = useState('');
  const [cloneDenoise, setCloneDenoise] = useState(true);
  const [applyToCurrent, setApplyToCurrent] = useState(true);
  const [decodedCloneAudio, setDecodedCloneAudio] = useState<DecodedCloneAudio | null>(null);
  const [cloneRange, setCloneRange] = useState<ClipRange | null>(null);
  const [decodingCloneAudio, setDecodingCloneAudio] = useState(false);
  const [cloneDragOver, setCloneDragOver] = useState(false);
  const [cloningStage, setCloningStage] = useState<'' | 'clone' | 'prep' | 'save'>('');
  const [billingError, setBillingError] = useState<unknown>(null);

  // Step 3 (A/B Audition) state
  const [audition, setAudition] = useState<AuditionState | null>(null);
  const presets = useMemo(() => getAuditionPresets(), []);
  const [auditionPresetId, setAuditionPresetId] = useState<string>(() => presets[0]?.id ?? 'greet');
  const [auditionText, setAuditionText] = useState<string>(() => presets[0]?.text ?? '');
  const [synthesizingTts, setSynthesizingTts] = useState(false);
  const [ttsBlob, setTtsBlob] = useState<{ blob: Blob; text: string } | null>(null);
  const [playingDeck, setPlayingDeck] = useState<'clone' | 'ref' | null>(null);
  const [deckProgress, setDeckProgress] = useState(0);
  const [deckTime, setDeckTime] = useState<{ current: number; total: number }>({ current: 0, total: 0 });
  const deckAudioRef = useRef<{ el: HTMLAudioElement; url: string } | null>(null);

  const cloning = cloningStage !== '';
  const currentStage: StudioStage = audition ? 'audition' : decodedCloneAudio && cloneRange ? 'trim' : 'ingest';
  const quickTags = useMemo(() => getQuickTags(), []);
  const providerMeta = CLONE_PROVIDERS.find((item) => item.value === cloneProvider) ?? CLONE_PROVIDERS[0];

  const stopDeckAudio = () => {
    const active = deckAudioRef.current;
    if (active) {
      active.el.pause();
      active.el.src = '';
      URL.revokeObjectURL(active.url);
      deckAudioRef.current = null;
    }
    setPlayingDeck(null);
    setDeckProgress(0);
    setDeckTime({ current: 0, total: 0 });
  };

  useEffect(() => stopDeckAudio, []);

  const playBlobOnDeck = (kind: 'clone' | 'ref', blob: Blob) => {
    stopDeckAudio();
    const url = URL.createObjectURL(blob);
    const el = new Audio(url);
    deckAudioRef.current = { el, url };
    setPlayingDeck(kind);
    el.ontimeupdate = () => {
      const total = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
      setDeckTime({ current: el.currentTime, total });
      setDeckProgress(total > 0 ? Math.min(1, el.currentTime / total) : 0);
    };
    el.onended = () => {
      if (deckAudioRef.current?.el === el) stopDeckAudio();
    };
    el.onerror = () => {
      if (deckAudioRef.current?.el === el) {
        stopDeckAudio();
        studio.say(t('voices.playFailed'));
      }
    };
    void el.play().catch(() => {
      if (deckAudioRef.current?.el === el) stopDeckAudio();
    });
  };

  const handleAiError = (e: unknown) => {
    if (e instanceof NotSignedInError) {
      account.expire();
      return;
    }
    if (isInsufficientCredits(e)) {
      setBillingError(e);
      void account.refreshBilling();
      return;
    }
    studio.say(`${t('failed')}: ${(e as Error).message}`);
  };

  const pickCloneFile = async (f: File, sourceKind?: 'audio' | 'mic' | 'video') => {
    if (!sourceKind && !isSupportedCloneMediaFile(f)) {
      studio.say(t('pack.cloneAudioType'));
      return;
    }
    if (f.size === 0 || f.size > MAX_CLONE_SOURCE_BYTES) {
      studio.say(t('pack.cloneSizeLimit'));
      return;
    }
    setDecodingCloneAudio(true);
    try {
      const decoded = await decodeCloneMediaFile(f, 96, { sourceKind });
      setDecodedCloneAudio(decoded);
      setCloneRange(decoded.recommendedRange);
      if (!cloneName.trim()) {
        setCloneName(defaultName.trim() || f.name.replace(/\.[^.]+$/, ''));
      }
    } catch {
      studio.say(t('pack.cloneDecodeFailed'));
    } finally {
      setDecodingCloneAudio(false);
    }
  };

  const toggleTag = (tag: string) => {
    setCloneTags((prev) => (prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag].slice(0, 8)));
  };

  const addCustomTag = () => {
    const clean = customTag.trim().replace(/^#+/, '').slice(0, 20);
    if (!clean) return;
    if (!cloneTags.includes(clean)) setCloneTags((prev) => [...prev, clean].slice(0, 8));
    setCustomTag('');
  };

  const runCloneVoice = async () => {
    if (!decodedCloneAudio || !cloneRange || !account.user) return;
    lastAction.current = () => { void runCloneVoice(); };
    const name = cloneName.trim() || defaultName.trim() || 'Character Voice';
    setBillingError(null);
    setCloningStage('prep');
    try {
      const exported = await exportTrimmedCloneWav(decodedCloneAudio.buffer, cloneRange, {
        fileName: decodedCloneAudio.fileName,
        normalize: cloneDenoise,
      });
      setCloningStage('clone');
      const res = await cloneVoice({
        audio: exported.blob,
        ...(cloneNote.trim() ? { description: cloneNote.trim() } : {}),
        fileName: exported.fileName,
        model: providerMeta.model,
        name,
        normalizeVolume: cloneDenoise,
        provider: cloneProvider,
        removeBackgroundNoise: cloneDenoise,
        ...(cloneText.trim() ? { text: cloneText.trim() } : {}),
      });
      const resolvedModel = res.model ?? providerMeta.model;
      const shouldApply = allowOptionalApply ? hasStageModel && applyToCurrent : true;
      if (shouldApply) {
        pack.setSpeech({
          credit: t('pack.cloneCredit').replace('{provider}', providerMeta.label).replace('{name}', res.name),
          model: resolvedModel,
          provider: res.provider,
          voice: res.voiceId,
        });
        notifyVoiceBound(res.name);
      }
      let saved: VoiceLibraryItem | undefined;
      if (hasVoiceLibrary()) {
        setCloningStage('save');
        try {
          saved = await saveVoice({
            description: cloneNote.trim(),
            model: resolvedModel,
            name: res.name,
            provider: res.provider,
            sampleAudio: exported.blob,
            sampleSec: exported.durationSec,
            sourceVendor: cloneProvider,
            tags: cloneTags,
            voiceId: res.voiceId,
          });
          notifyVoicesChanged();
        } catch {
          // Saving into personal voice library is best-effort; cloning already succeeded.
        }
      }
      studio.say(
        shouldApply
          ? t('pack.cloneDone').replace('{id}', res.voiceId)
          : t('voices.cloneSaved').replace('{name}', res.name),
      );
      void account.refreshBilling();

      if (studioMode) {
        setTtsBlob(null);
        setAudition({
          applied: shouldApply,
          durationSec: exported.durationSec,
          exportedBlob: exported.blob,
          model: resolvedModel,
          name: res.name,
          provider: res.provider,
          saved,
          sourceVendor: cloneProvider,
          tags: cloneTags,
          voiceId: res.voiceId,
        });
      } else {
        setDecodedCloneAudio(null);
        setCloneRange(null);
        setCloneText('');
        setCloneName('');
        setCloneNote('');
        setCloneTags([]);
        onSuccess?.({
          applied: shouldApply,
          model: resolvedModel,
          name: res.name,
          provider: res.provider,
          saved,
          voiceId: res.voiceId,
        });
      }
    } catch (e) {
      handleAiError(e);
    } finally {
      setCloningStage('');
    }
  };

  const runLiveAuditionTts = async (forceResynth = false) => {
    if (!audition || !account.user) return;
    const clean = auditionText.trim();
    if (!clean) return;
    if (!forceResynth && playingDeck === 'clone') {
      stopDeckAudio();
      return;
    }
    if (!forceResynth && ttsBlob && ttsBlob.text === clean) {
      playBlobOnDeck('clone', ttsBlob.blob);
      return;
    }
    setSynthesizingTts(true);
    setBillingError(null);
    try {
      const res = await synthesizeSpeech(clean, {
        model: audition.model,
        provider: audition.provider,
        voice: audition.voiceId,
      });
      setTtsBlob({ blob: res.blob, text: clean });
      playBlobOnDeck('clone', res.blob);
      void account.refreshBilling();
    } catch (e) {
      handleAiError(e);
    } finally {
      setSynthesizingTts(false);
    }
  };

  const finishAudition = (applyNow = false) => {
    if (!audition) return;
    stopDeckAudio();
    let applied = audition.applied;
    if (applyNow && hasStageModel && !applied) {
      const vendorLabel = CLONE_PROVIDERS.find((p) => p.value === audition.sourceVendor)?.label ?? audition.sourceVendor;
      pack.setSpeech({
        credit: t('pack.cloneCredit').replace('{provider}', vendorLabel).replace('{name}', audition.name),
        model: audition.model,
        provider: audition.provider,
        voice: audition.voiceId,
      });
      notifyVoiceBound(audition.name);
      studio.say(t('voices.applied').replace('{name}', audition.name));
      applied = true;
    }
    const result: VoiceCloneSuccessResult = {
      applied,
      model: audition.model,
      name: audition.name,
      provider: audition.provider,
      saved: audition.saved,
      voiceId: audition.voiceId,
    };
    setAudition(null);
    setDecodedCloneAudio(null);
    setCloneRange(null);
    setCloneText('');
    setCloneName('');
    setCloneNote('');
    setCloneTags([]);
    onSuccess?.(result);
  };

  const currentCloneCost = estimateVoiceCloneCost(providerMeta.model, cloneText, ttsPricing);
  const auditionEst = audition && auditionText.trim()
    ? estimateSpeechCost(auditionText, { model: audition.model, provider: audition.provider }, ttsPricing)
    : undefined;

  const formatEnginePriceSummary = (modelId: string): string => {
    const est = estimateVoiceCloneCost(modelId, undefined, ttsPricing);
    const clonePart = est.cloneFeeUsd > 0
      ? t('voices.eng.cloneFee').replace('{usd}', formatSpeechUsd(est.cloneFeeUsd))
      : t('voices.eng.cloneFree');
    const rate = ttsRatePerMillionCharsUsd(modelId, ttsPricing);
    const synthPart = rate !== undefined
      ? t('voices.eng.synthRate').replace('{usd}', formatRatePer1kCharsUsd(rate))
      : t('voices.eng.creditNote');
    return `${clonePart} · ${synthPart}`;
  };

  const cloneCostValueText = currentCloneCost.cloneFeeUsd > 0
    ? formatSpeechUsd(currentCloneCost.totalUsd)
    : currentCloneCost.previewUsd > 0
      ? `${t('voices.cloneCostFree')} + ${formatSpeechUsd(currentCloneCost.previewUsd)}`
      : t('voices.cloneCostFree');

  const cloningLabel =
    cloningStage === 'prep'
      ? t('voices.cloningStagePrep')
      : cloningStage === 'clone'
        ? t('voices.cloningStageClone')
        : cloningStage === 'save'
          ? t('voices.cloningStageSave')
          : t('pack.cloneStart');

  const balanceUsd = account.billing?.balanceUsd;
  const planName = account.billing?.plan ? account.billing.plan.charAt(0).toUpperCase() + account.billing.plan.slice(1) : '';

  const refWaveBars = useMemo(
    () => generateVoiceSignatureBars(audition ? `ref:${audition.voiceId}` : 'ref', 36),
    [audition],
  );
  const cloneWaveBars = useMemo(
    () => generateVoiceSignatureBars(audition ? `clone:${audition.voiceId}:${auditionText.length}` : 'clone', 40),
    [audition, auditionText.length],
  );

  // Compact sidebar mode (LeftPanel voice tab -> VoicePane)
  if (!studioMode) {
    return (
      <Flexbox
        data-testid="voice-clone-form"
        gap={8}
        onDragLeave={() => setCloneDragOver(false)}
        onDragOver={(e) => {
          if (cloning || decodingCloneAudio) return;
          e.preventDefault();
          setCloneDragOver(true);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setCloneDragOver(false);
          if (cloning || decodingCloneAudio) return;
          const f = e.dataTransfer.files?.[0];
          if (f) void pickCloneFile(f);
        }}
        style={cloneDragOver && decodedCloneAudio ? { borderRadius: 8, outline: `1.5px dashed ${cssVar.colorPrimary}`, outlineOffset: 2 } : undefined}
      >
        <Text fontSize={12} type={'secondary'}>{t('pack.cloneHint')}</Text>
        {!!billingError && <CreditNotice error={billingError} onRetry={lastAction.current ?? undefined} />}
        <Segmented
          block
          data-testid="clone-provider"
          onChange={(v) => setCloneProvider(v as VoiceVendor)}
          options={CLONE_PROVIDERS.map(({ label, value }) => ({ label, value }))}
          size={'small'}
          value={cloneProvider}
        />
        {decodedCloneAudio && cloneRange ? (
          <VoiceCloneTrimmer
            audio={decodedCloneAudio}
            disabled={cloning || decodingCloneAudio}
            minRecommendedSec={providerMeta.minRecommendedSec}
            onChange={setCloneRange}
            onClear={() => {
              setDecodedCloneAudio(null);
              setCloneRange(null);
            }}
            range={cloneRange}
          />
        ) : (
          <button
            className={[styles.dropzone, cloneDragOver ? styles.dropzoneActive : ''].filter(Boolean).join(' ')}
            data-testid="clone-dropzone"
            disabled={cloning || decodingCloneAudio}
            onClick={() => cloneFileRef.current?.click()}
            type="button"
          >
            {decodingCloneAudio ? (
              <Loader2 className="spin" size={20} style={{ color: cssVar.colorPrimary }} />
            ) : (
              <Upload size={20} style={{ color: cssVar.colorTextSecondary }} />
            )}
            <Text fontSize={13} weight={500}>
              {decodingCloneAudio ? t('pack.cloneDecoding') : t('voices.dropzoneTitle')}
            </Text>
            <Text fontSize={11} type={'secondary'}>
              {t('voices.dropzoneHint')}
            </Text>
          </button>
        )}
        <Input
          data-testid="clone-name"
          onChange={(e) => setCloneName(e.target.value)}
          placeholder={t('pack.cloneNamePh')}
          size={'small'}
          value={cloneName}
        />
        <Input
          data-testid="clone-text"
          onChange={(e) => setCloneText(e.target.value)}
          placeholder={t('pack.cloneTextPh')}
          size={'small'}
          value={cloneText}
        />
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'}>{t('pack.cloneDenoise')}</Text>
          <Switch
            checked={cloneDenoise}
            data-testid="clone-denoise"
            disabled={cloning}
            onChange={setCloneDenoise}
            size={'small'}
          />
        </Flexbox>
        {allowOptionalApply && hasStageModel && (
          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
            <Text fontSize={12} type={'secondary'}>{t('voices.applyAfterClone')}</Text>
            <Switch
              checked={applyToCurrent}
              data-testid="clone-apply-after"
              disabled={cloning}
              onChange={setApplyToCurrent}
              size={'small'}
            />
          </Flexbox>
        )}
        <Text data-testid="clone-compact-cost" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
          {formatEnginePriceSummary(providerMeta.model)}
        </Text>
        <Flexbox gap={6} horizontal wrap={'wrap'}>
          <Button
            data-testid="clone-pick"
            disabled={cloning || decodingCloneAudio}
            icon={decodingCloneAudio ? Loader2 : Upload}
            loading={decodingCloneAudio}
            onClick={() => cloneFileRef.current?.click()}
            size={'small'}
            style={{ flex: '1 1 120px' }}
          >
            {decodingCloneAudio
              ? t('pack.cloneDecoding')
              : decodedCloneAudio
                ? t('pack.cloneReplace')
                : t('pack.clonePick')}
          </Button>
          <Button
            data-testid="clone-submit"
            disabled={!decodedCloneAudio || !cloneRange || cloning || decodingCloneAudio || !account.user}
            icon={cloning ? Loader2 : Mic}
            loading={cloning}
            onClick={() => void runCloneVoice()}
            size={'small'}
            style={{ flex: '1 1 96px' }}
            variant={'primary'}
          >
            {t('pack.cloneStart')}
          </Button>
        </Flexbox>
        <input
          accept={CLONE_MEDIA_ACCEPT}
          hidden
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickCloneFile(f); e.target.value = ''; }}
          ref={cloneFileRef}
          type="file"
        />
      </Flexbox>
    );
  }

  // Full 3-Step Pro Voice Studio Clone Workflow
  const stepState = (idx: 1 | 2 | 3): 'active' | 'done' | 'idle' => {
    const cur = currentStage === 'ingest' ? 1 : currentStage === 'trim' ? 2 : 3;
    if (idx < cur) return 'done';
    if (idx === cur) return 'active';
    return 'idle';
  };

  const extractStepIndex = cloningStage === 'prep' ? 1 : cloningStage === 'clone' ? 2 : cloningStage === 'save' ? 3 : 0;

  return (
    <div
      className={styles.studioShell}
      data-testid="voice-clone-form"
      onDragLeave={() => setCloneDragOver(false)}
      onDragOver={(e) => {
        if (cloning || decodingCloneAudio || currentStage === 'audition') return;
        e.preventDefault();
        setCloneDragOver(true);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setCloneDragOver(false);
        if (cloning || decodingCloneAudio || currentStage === 'audition') return;
        const f = e.dataTransfer.files?.[0];
        if (f) void pickCloneFile(f);
      }}
    >
      {/* Top Breadcrumb + 3-Step Progress Header */}
      <div className={styles.stepBar}>
        <Flexbox align={'center'} gap={8} horizontal>
          {onBack && (
            <Button
              data-testid="voices-back"
              disabled={cloning}
              icon={ArrowLeft}
              onClick={() => {
                stopDeckAudio();
                onBack();
              }}
              size={'small'}
              variant={'outline'}
            >
              {t('voices.backToList')}
            </Button>
          )}
          <Text fontSize={13} weight={600}>
            {currentStage === 'audition' ? t('voices.stepAudition') : t('voices.newClone')}
          </Text>
        </Flexbox>

        <Flexbox align={'center'} gap={8} horizontal>
          {([
            [1, t('voices.stepIngest')],
            [2, t('voices.stepTrim')],
            [3, t('voices.stepAudition')],
          ] as const).map(([num, label], i) => {
            const st = stepState(num);
            return (
              <Flexbox align={'center'} gap={6} horizontal key={num}>
                {i > 0 && <Text fontSize={11} type={'secondary'}>›</Text>}
                <span
                  className={[
                    styles.stepNum,
                    st === 'active' ? styles.stepNumActive : st === 'done' ? styles.stepNumDone : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  {st === 'done' ? <Check size={11} /> : num}
                </span>
                <Text
                  fontSize={12}
                  style={st === 'done' ? { color: cssVar.colorSuccess } : undefined}
                  type={st === 'active' ? undefined : 'secondary'}
                  weight={st === 'active' ? 600 : 400}
                >
                  {label}
                </Text>
              </Flexbox>
            );
          })}
        </Flexbox>
      </div>

      {/* Live Voiceprint Extraction Overlay while Cloning */}
      {cloning && (
        <div className={styles.extractOverlay} data-testid="voice-extract-overlay">
          <div className={styles.extractCard}>
            <Flexbox align={'center'} gap={4} horizontal style={{ height: 40 }}>
              {EXTRACT_BAR_HEIGHTS.map((h, idx) => (
                <div
                  className={styles.extractBar}
                  key={idx}
                  style={{
                    animationDelay: `${idx * 45}ms`,
                    height: `${h}%`,
                  }}
                />
              ))}
            </Flexbox>
            <Flexbox align={'center'} gap={4}>
              <Text fontSize={14} weight={600}>{t('voices.extractTitle')}</Text>
              <Text fontSize={12} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                {`${cloneName.trim() || defaultName.trim() || 'Character Voice'} · ${providerMeta.label}`}
              </Text>
            </Flexbox>
            <Flexbox gap={8} style={{ width: '100%' }}>
              {([
                [1, t('voices.extractStep1')],
                [2, t('voices.extractStep2')],
                [3, t('voices.extractStep3')],
              ] as const).map(([idx, label]) => {
                const done = extractStepIndex > idx;
                const active = extractStepIndex === idx;
                return (
                  <Flexbox
                    align={'center'}
                    gap={8}
                    horizontal
                    key={idx}
                    style={{
                      background: active ? cssVar.colorFillQuaternary : 'transparent',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
                  >
                    {done ? (
                      <Check size={14} style={{ color: cssVar.colorSuccess, flex: 'none' }} />
                    ) : active ? (
                      <Loader2 className="spin" size={14} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
                    ) : (
                      <span
                        style={{
                          border: `1px solid ${cssVar.colorBorder}`,
                          borderRadius: '50%',
                          flex: 'none',
                          height: 12,
                          width: 12,
                        }}
                      />
                    )}
                    <Text fontSize={12} type={done || active ? undefined : 'secondary'} weight={active ? 600 : 400}>
                      {label}
                    </Text>
                  </Flexbox>
                );
              })}
            </Flexbox>
          </div>
        </div>
      )}

      {/* STEP 1: Dual-Mode Ingest + Engine Capability Cards */}
      {currentStage === 'ingest' && (
        <div className={styles.ingestGrid} data-testid="clone-step-ingest">
          <div className={styles.leftPane}>
            {!!billingError && <CreditNotice error={billingError} onRetry={lastAction.current ?? undefined} />}
            <div style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr 1fr' }}>
              <button
                className={[styles.modeCard, ingestMode === 'upload' ? styles.modeCardActive : ''].filter(Boolean).join(' ')}
                data-testid="ingest-mode-upload"
                onClick={() => setIngestMode('upload')}
                type="button"
              >
                <span className={[styles.modeIcon, ingestMode === 'upload' ? styles.modeIconActive : ''].filter(Boolean).join(' ')}>
                  <Upload size={15} />
                </span>
                <Flexbox gap={2} style={{ minWidth: 0 }}>
                  <Text fontSize={12.5} weight={600}>{t('voices.modeUpload')}</Text>
                  <Text fontSize={11} type={'secondary'}>{t('voices.modeUploadSub')}</Text>
                </Flexbox>
              </button>

              <button
                className={[styles.modeCard, ingestMode === 'mic' ? styles.modeCardActive : ''].filter(Boolean).join(' ')}
                data-testid="ingest-mode-mic"
                onClick={() => setIngestMode('mic')}
                type="button"
              >
                <span className={[styles.modeIcon, ingestMode === 'mic' ? styles.modeIconActive : ''].filter(Boolean).join(' ')}>
                  <Mic size={15} />
                </span>
                <Flexbox gap={2} style={{ minWidth: 0 }}>
                  <Text fontSize={12.5} weight={600}>{t('voices.modeMic')}</Text>
                  <Text fontSize={11} type={'secondary'}>{t('voices.modeMicSub')}</Text>
                </Flexbox>
              </button>
            </div>

            {ingestMode === 'upload' ? (
              <button
                className={[styles.dropzone, styles.dropzoneStudio, cloneDragOver ? styles.dropzoneActive : ''].filter(Boolean).join(' ')}
                data-testid="clone-dropzone"
                disabled={cloning || decodingCloneAudio}
                onClick={() => cloneFileRef.current?.click()}
                type="button"
              >
                {decodingCloneAudio ? (
                  <Loader2 className="spin" size={24} style={{ color: cssVar.colorPrimary }} />
                ) : (
                  <AudioLines size={24} style={{ color: cssVar.colorText }} />
                )}
                <Text fontSize={14} weight={600}>
                  {decodingCloneAudio ? t('pack.cloneDecoding') : t('voices.dropzoneTitle')}
                </Text>
                <Text fontSize={11.5} style={{ maxWidth: 380 }} type={'secondary'}>
                  {t('voices.dropzoneHint')}
                </Text>
                <Flexbox gap={6} horizontal justify={'center'} wrap={'wrap'}>
                  {['MP4', 'MOV', 'WEBM', 'MP3', 'WAV', 'M4A', 'FLAC'].map((fmt) => (
                    <span className={styles.fmtChip} key={fmt}>{fmt}</span>
                  ))}
                </Flexbox>
                <span
                  style={{
                    background: cssVar.colorPrimary,
                    borderRadius: 8,
                    color: cssVar.colorBgContainer,
                    display: 'inline-flex',
                    fontSize: 12,
                    fontWeight: 600,
                    gap: 6,
                    marginTop: 4,
                    padding: '6px 16px',
                  }}
                >
                  {t('voices.pickFile')}
                </span>
              </button>
            ) : (
              <VoiceMicRecorder
                disabled={decodingCloneAudio}
                onRecorded={(file) => void pickCloneFile(file, 'mic')}
              />
            )}

            <div className={styles.tipsGrid}>
              <div className={styles.tipCard}>
                <Text fontSize={11.5} style={{ display: 'block', marginBottom: 2 }} weight={600}>{t('voices.tip1Title')}</Text>
                <Text fontSize={10.5} type={'secondary'}>{t('voices.tip1Desc')}</Text>
              </div>
              <div className={styles.tipCard}>
                <Text fontSize={11.5} style={{ display: 'block', marginBottom: 2 }} weight={600}>{t('voices.tip2Title')}</Text>
                <Text fontSize={10.5} type={'secondary'}>{t('voices.tip2Desc')}</Text>
              </div>
              <div className={styles.tipCard}>
                <Text fontSize={11.5} style={{ display: 'block', marginBottom: 2 }} weight={600}>{t('voices.tip3Title')}</Text>
                <Text fontSize={10.5} type={'secondary'}>{t('voices.tip3Desc')}</Text>
              </div>
            </div>
          </div>

          {/* Right Pane: Engine Capability Comparison Cards */}
          <div className={styles.rightPane} data-testid="clone-provider">
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12.5} weight={600}>{t('voices.engineSelectTitle')}</Text>
              <Text fontSize={11} type={'secondary'}>{t('voices.engineSelectSub')}</Text>
            </Flexbox>

            {CLONE_PROVIDERS.map((eng) => {
              const active = cloneProvider === eng.value;
              return (
                <button
                  className={[styles.engCard, active ? styles.engCardActive : ''].filter(Boolean).join(' ')}
                  data-testid={`clone-engine-${eng.value}`}
                  key={eng.value}
                  onClick={() => setCloneProvider(eng.value)}
                  type="button"
                >
                  <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                    <Flexbox align={'center'} gap={6} horizontal>
                      <Text fontSize={13} weight={600}>{eng.label}</Text>
                      {eng.recommended && (
                        <Tag color={'green'} size={'small'} style={{ margin: 0 }}>
                          {t('voices.eng.recommended')}
                        </Tag>
                      )}
                    </Flexbox>
                    <Text
                      fontSize={10.5}
                      style={{ fontFamily: cssVar.fontFamilyCode }}
                      type={'secondary'}
                    >
                      {eng.model}
                    </Text>
                  </Flexbox>
                  <Text fontSize={11} type={'secondary'}>{t(eng.descKey)}</Text>
                  <div className={styles.engFoot}>
                    <span>{t('voices.eng.sampleRec').replace('{range}', eng.idealRange)}</span>
                    <span data-testid={`clone-engine-price-${eng.value}`}>{formatEnginePriceSummary(eng.model)}</span>
                  </div>
                </button>
              );
            })}

            {typeof balanceUsd === 'number' && (
              <div className={styles.balanceBox}>
                <Text fontSize={11.5} type={'secondary'}>{t('voices.balanceLabel')}</Text>
                <Text fontSize={12} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
                  {`$${balanceUsd.toFixed(2)}${planName ? ` · ${planName}` : ''}`}
                </Text>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STEP 2: DAW Waveform Trim + Real Signal Diagnostics + Clean Voice Asset Config */}
      {currentStage === 'trim' && decodedCloneAudio && cloneRange && (
        <div className={styles.trimGrid} data-testid="clone-step-trim">
          <div className={styles.leftPane}>
            {!!billingError && <CreditNotice error={billingError} onRetry={lastAction.current ?? undefined} />}
            <VoiceCloneTrimmer
              audio={decodedCloneAudio}
              disabled={cloning || decodingCloneAudio}
              minRecommendedSec={providerMeta.minRecommendedSec}
              onChange={setCloneRange}
              onClear={() => {
                setDecodedCloneAudio(null);
                setCloneRange(null);
              }}
              onReplace={() => cloneFileRef.current?.click()}
              range={cloneRange}
              studio
            />

            <div className={styles.preprocessCard}>
              <Flexbox gap={2} style={{ minWidth: 0 }}>
                <Text fontSize={12.5} weight={600}>{t('pack.cloneDenoise')}</Text>
                <Text fontSize={11} type={'secondary'}>{t('voices.denoiseSub')}</Text>
              </Flexbox>
              <Switch
                checked={cloneDenoise}
                data-testid="clone-denoise"
                disabled={cloning}
                onChange={setCloneDenoise}
                size={'small'}
              />
            </div>
          </div>

          <div className={styles.rightPane}>
            <Flexbox gap={6}>
              <Text fontSize={11.5} type={'secondary'} weight={600}>{t('voices.fieldEngine')}</Text>
              <Segmented
                block
                data-testid="clone-provider"
                disabled={cloning}
                onChange={(v) => setCloneProvider(v as VoiceVendor)}
                options={CLONE_PROVIDERS.map(({ label, value }) => ({ label, value }))}
                size={'small'}
                value={cloneProvider}
              />
            </Flexbox>

            <Flexbox gap={6}>
              <Text fontSize={11.5} type={'secondary'} weight={600}>{t('voices.fieldName')}</Text>
              <Input
                data-testid="clone-name"
                disabled={cloning}
                onChange={(e) => setCloneName(e.target.value)}
                placeholder={t('pack.cloneNamePh')}
                value={cloneName}
              />
            </Flexbox>

            <Flexbox gap={6}>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={11.5} type={'secondary'} weight={600}>{t('voices.fieldTags')}</Text>
                <Text fontSize={10.5} type={'secondary'}>{t('voices.fieldTagsHint')}</Text>
              </Flexbox>
              <Flexbox gap={6} horizontal wrap={'wrap'}>
                {Array.from(new Set([...quickTags, ...cloneTags])).map((tag) => {
                  const active = cloneTags.includes(tag);
                  return (
                    <button
                      className={[styles.tagChip, active ? styles.tagChipActive : ''].filter(Boolean).join(' ')}
                      disabled={cloning}
                      key={tag}
                      onClick={() => toggleTag(tag)}
                      type="button"
                    >
                      {`#${tag}`}
                    </button>
                  );
                })}
              </Flexbox>
              <Flexbox gap={4} horizontal>
                <Input
                  disabled={cloning}
                  onChange={(e) => setCustomTag(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addCustomTag();
                    }
                  }}
                  placeholder={t('voices.addTagPh')}
                  size={'small'}
                  value={customTag}
                />
                <Button disabled={cloning || !customTag.trim()} icon={Plus} onClick={addCustomTag} size={'small'} title={t('voices.addTagPh')} />
              </Flexbox>
            </Flexbox>

            {/* Progressive disclosure: optional transcript & note tucked cleanly to keep Step 2 uncluttered */}
            <Flexbox gap={8}>
              <button
                className={styles.advToggle}
                data-testid="clone-advanced-toggle"
                onClick={() => setShowAdvanced((v) => !v)}
                type="button"
              >
                {showAdvanced ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                <span>{t('voices.advancedOptions')}</span>
              </button>
              {showAdvanced && (
                <Flexbox gap={8}>
                  <Input
                    data-testid="clone-text"
                    disabled={cloning}
                    onChange={(e) => setCloneText(e.target.value)}
                    placeholder={t('pack.cloneTextPh')}
                    size={'small'}
                    value={cloneText}
                  />
                  <Input
                    data-testid="clone-note"
                    disabled={cloning}
                    onChange={(e) => setCloneNote(e.target.value)}
                    placeholder={t('voices.notePh')}
                    size={'small'}
                    value={cloneNote}
                  />
                </Flexbox>
              )}
            </Flexbox>

            {allowOptionalApply && hasStageModel && (
              <Flexbox
                align={'center'}
                gap={8}
                horizontal
                justify={'space-between'}
                style={{
                  background: cssVar.colorBgContainer,
                  border: `1px solid ${cssVar.colorBorderSecondary}`,
                  borderRadius: 8,
                  padding: '8px 12px',
                }}
              >
                <Flexbox gap={2} style={{ minWidth: 0 }}>
                  <Text fontSize={12} weight={500}>{t('voices.applyAfterClone')}</Text>
                  {stageCharName && <Text ellipsis={{ rows: 1 }} fontSize={11} type={'secondary'}>{stageCharName}</Text>}
                </Flexbox>
                <Switch
                  checked={applyToCurrent}
                  data-testid="clone-apply-after"
                  disabled={cloning}
                  onChange={setApplyToCurrent}
                  size={'small'}
                />
              </Flexbox>
            )}

            <Flexbox gap={8} style={{ borderTop: `1px solid ${cssVar.colorBorderSecondary}`, marginTop: 'auto', paddingTop: 12 }}>
              <Flexbox align={'center'} data-testid="clone-cost-summary" horizontal justify={'space-between'}>
                <Text fontSize={11} type={'secondary'}>{t('voices.cloneCostLabel')}</Text>
                <Text fontSize={11.5} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
                  {cloneCostValueText}
                </Text>
              </Flexbox>
              {currentCloneCost.ratePerMillionUsd !== undefined && (
                <Text fontSize={10.5} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                  {t('voices.cloneCostSynthNote').replace('{usd}', formatRatePer1kCharsUsd(currentCloneCost.ratePerMillionUsd))}
                </Text>
              )}
              {typeof balanceUsd === 'number' && (
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Text fontSize={11} type={'secondary'}>{t('voices.balanceLabel')}</Text>
                  <Text fontSize={11.5} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
                    {`$${balanceUsd.toFixed(2)}`}
                  </Text>
                </Flexbox>
              )}
              <Button
                block
                data-testid="clone-submit"
                disabled={cloning || decodingCloneAudio || !account.user}
                icon={cloning ? Loader2 : Mic}
                loading={cloning}
                onClick={() => void runCloneVoice()}
                size={'large'}
                variant={'primary'}
              >
                {cloningLabel}
              </Button>
            </Flexbox>
          </div>
        </div>
      )}

      {/* STEP 3: Post-Clone A/B Audition Verification Deck */}
      {currentStage === 'audition' && audition && (
        <div className={styles.stageEnterBox}>
          <Flexbox data-testid="clone-step-audition" gap={16} style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }}>
            {!!billingError && <CreditNotice error={billingError} onRetry={() => void runLiveAuditionTts(true)} />}
            <div className={styles.banner}>
              <Flexbox align={'center'} gap={12} horizontal style={{ minWidth: 0 }}>
                <span className={styles.bannerIcon}><Check size={16} /></span>
                <Flexbox gap={2} style={{ minWidth: 0 }}>
                  <Text fontSize={13.5} weight={600}>
                    {audition.applied && stageCharName
                      ? t('voices.auditionBannerApplied').replace('{name}', audition.name).replace('{char}', stageCharName)
                      : t('voices.auditionBannerSaved').replace('{name}', audition.name)}
                  </Text>
                  <Text fontSize={11.5} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                    {`${CLONE_PROVIDERS.find((p) => p.value === audition.sourceVendor)?.label ?? audition.sourceVendor} · ${audition.model} · ${audition.durationSec.toFixed(1)}s`}
                  </Text>
                </Flexbox>
              </Flexbox>
              {audition.tags.length > 0 && (
                <Flexbox gap={6} horizontal wrap={'wrap'}>
                  {audition.tags.map((tag) => <Tag key={tag} size={'small'} style={{ margin: 0 }}>{`#${tag}`}</Tag>)}
                </Flexbox>
              )}
            </div>

            <div className={styles.abGrid}>
              {/* Deck A: Original Reference Clip */}
              <div className={styles.deck}>
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Flexbox align={'center'} gap={8} horizontal>
                    <span className={styles.deckLetter}>A</span>
                    <Text fontSize={12.5} weight={600}>{t('voices.auditionCardA')}</Text>
                  </Flexbox>
                  <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                    {`${audition.durationSec.toFixed(1)}s`}
                  </Text>
                </Flexbox>

                <div className={styles.waveBox}>
                  {refWaveBars.map((h, idx) => {
                    const lit = playingDeck === 'ref' && (idx + 1) / refWaveBars.length <= Math.max(0.08, deckProgress);
                    return (
                      <div
                        className={[styles.waveBar, playingDeck === 'ref' ? styles.waveBarLive : ''].filter(Boolean).join(' ')}
                        key={idx}
                        style={{
                          animationDelay: `${(idx % 8) * 65}ms`,
                          background: lit ? cssVar.colorPrimary : cssVar.colorTextQuaternary,
                          height: `${Math.round(h * 88)}%`,
                          opacity: lit ? 0.95 : 0.4,
                        }}
                      />
                    );
                  })}
                </div>

                <Button
                  data-testid="audition-play-ref"
                  icon={playingDeck === 'ref' ? Square : Play}
                  onClick={() => {
                    if (playingDeck === 'ref') stopDeckAudio();
                    else playBlobOnDeck('ref', audition.exportedBlob);
                  }}
                >
                  {playingDeck === 'ref' ? t('voices.auditionStopRef') : t('voices.auditionPlayRef')}
                </Button>

                <Text
                  fontSize={11}
                  style={{ borderTop: `1px solid ${cssVar.colorBorderSecondary}`, lineHeight: 1.55, marginTop: 'auto', paddingTop: 12 }}
                  type={'secondary'}
                >
                  {t('voices.auditionTipA')}
                </Text>
              </div>

              {/* Deck B: Newly Cloned Voice Live TTS */}
              <div className={[styles.deck, styles.deckHighlight].join(' ')}>
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Flexbox align={'center'} gap={8} horizontal>
                    <span className={[styles.deckLetter, styles.deckLetterPrimary].join(' ')}>B</span>
                    <Text fontSize={12.5} weight={600}>{t('voices.auditionCardB')}</Text>
                  </Flexbox>
                  {playingDeck === 'clone' && (
                    <Text fontSize={11} style={{ color: cssVar.colorSuccess, fontVariantNumeric: 'tabular-nums' }} weight={600}>
                      {`● ${t('voices.auditionPlaying')} ${formatClipTime(deckTime.current)}${deckTime.total > 0 ? ` / ${formatClipTime(deckTime.total)}` : ''}`}
                    </Text>
                  )}
                </Flexbox>

                <Flexbox gap={6} horizontal wrap={'wrap'}>
                  {presets.map((pr) => (
                    <button
                      className={[styles.presetChip, auditionPresetId === pr.id ? styles.presetChipActive : ''].filter(Boolean).join(' ')}
                      key={pr.id}
                      onClick={() => {
                        setAuditionPresetId(pr.id);
                        setAuditionText(pr.text);
                      }}
                      type="button"
                    >
                      {pr.label}
                    </button>
                  ))}
                </Flexbox>

                <TextArea
                  autoSize={{ maxRows: 3, minRows: 2 }}
                  data-testid="audition-text"
                  onChange={(e) => {
                    setAuditionPresetId('');
                    setAuditionText(e.target.value);
                  }}
                  value={auditionText}
                />

                <div className={styles.waveBox} style={{ height: 56 }}>
                  {cloneWaveBars.map((h, idx) => {
                    const lit = playingDeck === 'clone' && (idx + 1) / cloneWaveBars.length <= Math.max(0.08, deckProgress);
                    return (
                      <div
                        className={[styles.waveBar, playingDeck === 'clone' ? styles.waveBarLive : ''].filter(Boolean).join(' ')}
                        key={idx}
                        style={{
                          animationDelay: `${(idx % 8) * 60}ms`,
                          background: lit ? cssVar.colorSuccess : cssVar.colorTextQuaternary,
                          height: `${Math.round(h * 88)}%`,
                          opacity: lit ? 0.95 : 0.38,
                        }}
                      />
                    );
                  })}
                </div>

                <Flexbox gap={8} horizontal>
                  <Button
                    data-testid="audition-play-clone"
                    disabled={synthesizingTts || !auditionText.trim()}
                    icon={synthesizingTts ? Loader2 : playingDeck === 'clone' ? Square : Volume2}
                    loading={synthesizingTts}
                    onClick={() => void runLiveAuditionTts(false)}
                    style={{ flex: 1 }}
                    variant={'primary'}
                  >
                    {synthesizingTts
                      ? t('voices.auditionSynthesizing')
                      : playingDeck === 'clone'
                        ? t('pack.cloneStop')
                        : t('voices.auditionRun')}
                  </Button>
                  {ttsBlob && (
                    <Button
                      disabled={synthesizingTts || !auditionText.trim()}
                      icon={Sparkles}
                      onClick={() => void runLiveAuditionTts(true)}
                    >
                      {t('voices.auditionRegen')}
                    </Button>
                  )}
                </Flexbox>
                {auditionEst && (
                  <Text data-testid="audition-cost-hint" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                    {t('voices.auditionCostEst')
                      .replace('{usd}', formatSpeechUsd(auditionEst.usd))
                      .replace('{chars}', String(auditionEst.chars))}
                  </Text>
                )}
              </div>
            </div>
          </Flexbox>

          <div className={styles.studioFooter}>
            <Flexbox align={'center'} gap={12} horizontal wrap={'wrap'}>
              <Button
                data-testid="audition-retry"
                icon={RotateCcw}
                onClick={() => {
                  stopDeckAudio();
                  setAudition(null);
                }}
              >
                {t('voices.auditionRetry')}
              </Button>
              <Text fontSize={11.5} type={'secondary'}>{t('voices.auditionSavedHint')}</Text>
            </Flexbox>

            <Flexbox align={'center'} gap={8} horizontal>
              {!audition.applied && hasStageModel && (
                <Button
                  data-testid="audition-apply-finish"
                  onClick={() => finishAudition(true)}
                  variant={'primary'}
                >
                  {t('voices.auditionApplyAndFinish')}
                </Button>
              )}
              <Button
                data-testid="audition-finish"
                onClick={() => finishAudition(false)}
                variant={!audition.applied && hasStageModel ? 'outline' : 'primary'}
              >
                {t('voices.auditionFinish')}
              </Button>
            </Flexbox>
          </div>
        </div>
      )}

      <input
        accept={CLONE_MEDIA_ACCEPT}
        hidden
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void pickCloneFile(f); e.target.value = ''; }}
        ref={cloneFileRef}
        type="file"
      />
    </div>
  );
}

import { Button, Flexbox, Input, Segmented, Switch, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { Loader2, Mic, Upload } from 'lucide-react';
import { useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import {
  CLONE_MEDIA_ACCEPT,
  CLONE_MIN_RECOMMENDED_SEC,
  type ClipRange,
  type DecodedCloneAudio,
  MAX_CLONE_SOURCE_BYTES,
  decodeCloneMediaFile,
  exportTrimmedCloneWav,
  isSupportedCloneMediaFile,
} from '../../../lib/voiceCloneAudio.ts';
import {
  cloneVoice,
  hasVoiceLibrary,
  NotSignedInError,
  saveVoice,
  type VoiceLibraryItem,
  type VoiceVendor,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { VoiceCloneTrimmer } from './VoiceCloneTrimmer.tsx';
import { notifyVoicesChanged } from './VoiceLibraryView.tsx';

const CLONE_PROVIDERS: { label: string; minRecommendedSec: number; model: string; value: VoiceVendor }[] = [
  { label: 'MiniMax', minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC, model: 'speech-2.8-turbo', value: 'minimax' },
  { label: 'Fish Audio', minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC, model: 's2.1-pro', value: 'fishaudio' },
  { label: 'ElevenLabs', minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC, model: 'eleven_v4', value: 'elevenlabs' },
];

const styles = createStaticStyles(({ css, cssVar }) => ({
  dropzone: css`
    cursor: pointer;

    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
    justify-content: center;

    padding: 18px 14px;
    border: 1.5px dashed ${cssVar.colorBorder};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
    text-align: center;
    transition: border-color 0.15s ease, background-color 0.15s ease;

    &:hover {
      border-color: ${cssVar.colorPrimary};
      background: color-mix(in srgb, ${cssVar.colorPrimary} 6%, ${cssVar.colorFillQuaternary});
    }
  `,
  dropzoneActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 10%, ${cssVar.colorFillQuaternary});
  `,
}));

export interface VoiceCloneFormProps {
  /** When true (Voice Library modal), show an optional toggle to apply to the stage character after cloning. */
  allowOptionalApply?: boolean;
  /** Optional fallback name when the user leaves the voice name empty (e.g. character name in VoicePane). */
  defaultName?: string;
  /** Called after cloning finishes and the new voice has been saved to the library. */
  onSuccess?: (result: {
    applied: boolean;
    model: string;
    name: string;
    provider: string;
    saved?: VoiceLibraryItem;
    voiceId: string;
  }) => void;
}

export function VoiceCloneForm({ allowOptionalApply = false, defaultName = '', onSuccess }: VoiceCloneFormProps) {
  const studio = useStudio();
  const account = useAccount();
  const hasStageModel = !!useSnapshot().model;
  const pack = studio.pack;

  const cloneFileRef = useRef<HTMLInputElement>(null);
  const lastAction = useRef<(() => void) | null>(null);

  const [cloneProvider, setCloneProvider] = useState<VoiceVendor>('minimax');
  const [cloneName, setCloneName] = useState('');
  const [cloneText, setCloneText] = useState('');
  const [cloneDenoise, setCloneDenoise] = useState(true);
  const [applyToCurrent, setApplyToCurrent] = useState(true);
  const [decodedCloneAudio, setDecodedCloneAudio] = useState<DecodedCloneAudio | null>(null);
  const [cloneRange, setCloneRange] = useState<ClipRange | null>(null);
  const [decodingCloneAudio, setDecodingCloneAudio] = useState(false);
  const [cloneDragOver, setCloneDragOver] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [billingError, setBillingError] = useState<unknown>(null);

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

  const pickCloneFile = async (f: File) => {
    if (!isSupportedCloneMediaFile(f)) {
      studio.say(t('pack.cloneAudioType'));
      return;
    }
    if (f.size === 0 || f.size > MAX_CLONE_SOURCE_BYTES) {
      studio.say(t('pack.cloneSizeLimit'));
      return;
    }
    setDecodingCloneAudio(true);
    try {
      const decoded = await decodeCloneMediaFile(f);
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

  const runCloneVoice = async () => {
    if (!decodedCloneAudio || !cloneRange || !account.user) return;
    lastAction.current = () => { void runCloneVoice(); };
    const providerMeta = CLONE_PROVIDERS.find((item) => item.value === cloneProvider) ?? CLONE_PROVIDERS[0];
    const name = cloneName.trim() || defaultName.trim() || 'Character Voice';
    setBillingError(null);
    setCloning(true);
    try {
      const exported = await exportTrimmedCloneWav(decodedCloneAudio.buffer, cloneRange, {
        fileName: decodedCloneAudio.fileName,
        normalize: cloneDenoise,
      });
      const res = await cloneVoice({
        audio: exported.blob,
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
      }
      let saved: VoiceLibraryItem | undefined;
      if (hasVoiceLibrary()) {
        try {
          saved = await saveVoice({
            model: resolvedModel,
            name: res.name,
            provider: res.provider,
            sampleAudio: exported.blob,
            sampleSec: exported.durationSec,
            sourceVendor: cloneProvider,
            voiceId: res.voiceId,
          });
          notifyVoicesChanged();
        } catch {
          // Saving into personal voice library is best-effort; cloning already succeeded.
        }
      }
      setDecodedCloneAudio(null);
      setCloneRange(null);
      setCloneText('');
      setCloneName('');
      studio.say(
        shouldApply
          ? t('pack.cloneDone').replace('{id}', res.voiceId)
          : t('voices.cloneSaved').replace('{name}', res.name),
      );
      void account.refreshBilling();
      onSuccess?.({
        applied: shouldApply,
        model: resolvedModel,
        name: res.name,
        provider: res.provider,
        saved,
        voiceId: res.voiceId,
      });
    } catch (e) {
      handleAiError(e);
    } finally {
      setCloning(false);
    }
  };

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
          minRecommendedSec={
            CLONE_PROVIDERS.find((item) => item.value === cloneProvider)?.minRecommendedSec
          }
          onChange={setCloneRange}
          onClear={() => {
            setDecodedCloneAudio(null);
            setCloneRange(null);
          }}
          range={cloneRange}
        />
      ) : (
        <div
          className={[styles.dropzone, cloneDragOver ? styles.dropzoneActive : ''].filter(Boolean).join(' ')}
          data-testid="clone-dropzone"
          onClick={() => {
            if (!cloning && !decodingCloneAudio) cloneFileRef.current?.click();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !cloning && !decodingCloneAudio) {
              e.preventDefault();
              cloneFileRef.current?.click();
            }
          }}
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
        </div>
      )}
      <Input
        data-testid="clone-name"
        onChange={(e) => setCloneName(e.target.value)}
        placeholder={t('pack.cloneNamePh')}
        value={cloneName}
      />
      <Input
        data-testid="clone-text"
        onChange={(e) => setCloneText(e.target.value)}
        placeholder={t('pack.cloneTextPh')}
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
      <Flexbox gap={6} horizontal>
        <Button
          data-testid="clone-pick"
          disabled={cloning || decodingCloneAudio}
          icon={decodingCloneAudio ? Loader2 : Upload}
          loading={decodingCloneAudio}
          onClick={() => cloneFileRef.current?.click()}
          style={{ flex: 1 }}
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

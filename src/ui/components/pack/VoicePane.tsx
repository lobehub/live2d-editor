import { ActionIcon, Button, Flexbox, Input, Segmented, Switch, Text, TextArea, cssVar } from '@lobehub/ui';
import { Download, Loader2, Mic, Play, Sparkles, Square, Trash2, Upload } from 'lucide-react';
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
import { cloneVoice, hasVoiceClone, hasVoiceLibrary, NotSignedInError, saveVoice } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import type { VoicePresetId } from '../../../core/voicePresets.ts';
import { usePack } from '../../packDraft.ts';
import { useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { InlineSignInBar } from '../workbench/Gate.tsx';
import { VoiceCloneTrimmer } from './VoiceCloneTrimmer.tsx';
import { notifyVoicesChanged, VoiceLibraryView } from './VoiceLibraryView.tsx';
import { VoiceProgressBar } from './VoiceProgressBar.tsx';

const extOf = (name: string): 'mp3' | 'ogg' | 'wav' | null => {
  const e = name.split('.').pop()?.toLowerCase();
  return e === 'mp3' || e === 'ogg' || e === 'wav' ? e : null;
};

type CloneProviderId = 'minimax' | 'fishaudio' | 'elevenlabs';
const CLONE_PROVIDERS: { label: string; minRecommendedSec: number; model: string; value: CloneProviderId }[] = [
  { label: 'MiniMax', minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC, model: 'speech-2.8-turbo', value: 'minimax' },
  { label: 'Fish Audio', minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC, model: 's2.1-pro', value: 'fishaudio' },
  { label: 'ElevenLabs', minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC, model: 'eleven_v4', value: 'elevenlabs' },
];

export function VoicePane() {
  const studio = useStudio();
  const account = useAccount();
  const pack = studio.pack;
  const p = usePack(pack);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [billingError, setBillingError] = useState<unknown>(null);
  const lastAction = useRef<(() => void) | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cloneFileRef = useRef<HTMLInputElement>(null);
  const [cloneProvider, setCloneProvider] = useState<CloneProviderId>('minimax');
  const [cloneName, setCloneName] = useState('');
  const [cloneText, setCloneText] = useState('');
  const [cloneDenoise, setCloneDenoise] = useState(true);
  const [decodedCloneAudio, setDecodedCloneAudio] = useState<DecodedCloneAudio | null>(null);
  const [cloneRange, setCloneRange] = useState<ClipRange | null>(null);
  const [decodingCloneAudio, setDecodingCloneAudio] = useState(false);
  const [cloneDragOver, setCloneDragOver] = useState(false);
  const [cloning, setCloning] = useState(false);
  const clean = text.trim();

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

  const generate = async () => {
    if (!clean || !account.user) return;
    lastAction.current = () => { void generate(); };
    setBillingError(null);
    setBusy(true);
    try {
      await pack.generateLine(clean);
      setText('');
      void account.refreshBilling();
    } catch (e) {
      handleAiError(e);
    } finally {
      setBusy(false);
    }
  };
  const todo = pack.missingLines();
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const generateMany = async (lines: string[]) => {
    if (!account.user) return;
    lastAction.current = () => { void generateMany(lines); };
    setBillingError(null);
    setBatch({ done: 0, total: lines.length });
    try {
      for (const [i, l] of lines.entries()) {
        await pack.generateLine(l);
        setBatch({ done: i + 1, total: lines.length });
      }
      void account.refreshBilling();
    } catch (e) {
      handleAiError(e);
    } finally {
      setBatch(null);
    }
  };
  const [applying, setApplying] = useState<{ done: number; id: VoicePresetId; total: number } | null>(null);
  const apply = async (id: VoicePresetId) => {
    setApplying({ done: 0, id, total: 0 });
    try {
      const n = await pack.applyGeneric(id, (done, total) => setApplying({ done, id, total }));
      studio.say(t('pack.applied').replace('{n}', String(n)));
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setApplying(null);
    }
  };
  const preset = pack.presetOf();
  const upload = (f: File) => {
    const ext = extOf(f.name);
    if (!ext) return studio.say(t('pack.audioType'));
    pack.addLine(clean || f.name.replace(/\.[^.]+$/, ''), f, ext);
    setText('');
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
        setCloneName(p.profile.name.trim() || f.name.replace(/\.[^.]+$/, ''));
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
    const name = cloneName.trim() || p.profile.name.trim() || 'Character Voice';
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
      pack.setSpeech({
        credit: t('pack.cloneCredit').replace('{provider}', providerMeta.label).replace('{name}', res.name),
        model: res.model ?? providerMeta.model,
        provider: res.provider,
        voice: res.voiceId,
      });
      if (hasVoiceLibrary()) {
        try {
          await saveVoice({
            model: res.model ?? providerMeta.model,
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
      studio.say(t('pack.cloneDone').replace('{id}', res.voiceId));
      void account.refreshBilling();
    } catch (e) {
      handleAiError(e);
    } finally {
      setCloning(false);
    }
  };

  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.genericTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.genericHint')}</Text>
        <Flexbox gap={6} horizontal>
          <Button data-testid="apply-female" disabled={!!applying} icon={Download} loading={applying?.id === 'female'} onClick={() => void apply('female')} style={{ flex: 1 }}>{t('pack.applyFemale')}</Button>
          <Button data-testid="apply-male" disabled={!!applying} icon={Download} loading={applying?.id === 'male'} onClick={() => void apply('male')} style={{ flex: 1 }}>{t('pack.applyMale')}</Button>
        </Flexbox>
        {applying && (
          <VoiceProgressBar
            done={applying.done}
            label={t(applying.id === 'female' ? 'pack.applyingFemale' : 'pack.applyingMale')}
            testId="apply-voice-progress"
            total={applying.total}
          />
        )}
        <Flexbox align={'center'} gap={8} horizontal>
          <Text fontSize={12}>{t('pack.genVoice')}</Text>
          <Segmented data-testid="gen-voice" onChange={(v) => pack.setVoicePreset(v === 'default' ? null : (v as VoicePresetId))} options={[{ label: t('pack.genVoice.default'), value: 'default' }, { label: t('pack.genVoice.female'), value: 'female' }, { label: t('pack.genVoice.male'), value: 'male' }]} size={'small'} value={preset ?? 'default'} />
        </Flexbox>
      </PanelBlock>
      {hasVoiceLibrary() && account.user && (
        <PanelBlock gap={8} padding={12}>
          <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
            <Text fontSize={12} type={'secondary'} weight={600}>{t('voices.title')}</Text>
            <Button
              onClick={() => window.dispatchEvent(new CustomEvent('studio:voices'))}
              size={'small'}
              type={'text'}
            >
              {t('voices.manage')}
            </Button>
          </Flexbox>
          <VoiceLibraryView compact />
        </PanelBlock>
      )}
      {hasVoiceClone() && (
        <PanelBlock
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
          padding={12}
          style={cloneDragOver ? { outline: `1.5px dashed ${cssVar.colorPrimary}`, outlineOffset: -2 } : undefined}
        >
          <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.cloneTitle')}</Text>
          <Text fontSize={12} type={'secondary'}>{t('pack.cloneHint')}</Text>
          <Segmented
            data-testid="clone-provider"
            onChange={(v) => setCloneProvider(v as CloneProviderId)}
            options={CLONE_PROVIDERS.map(({ label, value }) => ({ label, value }))}
            size={'small'}
            value={cloneProvider}
          />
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
          {decodedCloneAudio && cloneRange && (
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
          )}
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
        </PanelBlock>
      )}
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.voiceTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.voiceHint')}</Text>
        <InlineSignInBar messageKey="wb.signInInlineVoice" />
        {!!billingError && <CreditNotice error={billingError} onRetry={lastAction.current ?? undefined} />}
        <TextArea autoSize={{ maxRows: 4, minRows: 2 }} data-testid="voice-text" onChange={(e) => setText(e.target.value)} placeholder={t('pack.linePlaceholder')} value={text} />
        <Flexbox gap={6} horizontal>
          <Button disabled={!clean || busy || !account.user} icon={busy ? Loader2 : Sparkles} loading={busy} onClick={generate} style={{ flex: 1 }} variant={'primary'}>{t('pack.generate')}</Button>
          <Button icon={Upload} onClick={() => fileRef.current?.click()}>{t('pack.upload')}</Button>
        </Flexbox>
        <Flexbox gap={6}>
          <Input onChange={(e) => pack.setSpeech({ ...p.speech, model: e.target.value.trim() || undefined })} placeholder={t('pack.model')} value={p.speech.model ?? ''} />
          <Input onChange={(e) => pack.setSpeech({ ...p.speech, voice: e.target.value.trim() || undefined })} placeholder={t('pack.voice')} value={p.speech.voice ?? ''} />
        </Flexbox>
        <input accept=".mp3,.ogg,.wav,audio/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ''; }} ref={fileRef} type="file" />
      </PanelBlock>
      <PanelBlock gap={6} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.todoTitle').replace('{n}', String(todo.touch.length + todo.preset.length))}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.todoHint')}</Text>
        <Flexbox gap={6} horizontal wrap={'wrap'}>
          <Button disabled={!todo.touch.length || !!batch || !account.user} onClick={() => void generateMany(todo.touch)} size={'small'}>{t('pack.recordTouch').replace('{n}', String(todo.touch.length))}</Button>
          <Button disabled={!todo.preset.length || !!batch || !account.user} onClick={() => void generateMany(todo.preset)} size={'small'}>{t('pack.recordPreset').replace('{n}', String(todo.preset.length))}</Button>
        </Flexbox>
        {batch && (
          <VoiceProgressBar
            done={batch.done}
            label={t('pack.recordingLabel')}
            testId="record-voice-progress"
            total={batch.total}
          />
        )}
        {[...todo.touch, ...todo.preset].slice(0, 12).map((l) => (
          <Flexbox align={'center'} gap={6} horizontal key={l}>
            <Text ellipsis={{ rows: 1 }} fontSize={13} style={{ flex: 1, minWidth: 0 }} type={'secondary'}>{l}</Text>
            <ActionIcon disabled={!!batch || !account.user} icon={Sparkles} onClick={() => void generateMany([l])} size={'small'} title={t('pack.generate')} />
          </Flexbox>
        ))}
      </PanelBlock>
      <PanelBlock gap={6} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.lines').replace('{n}', String(p.lines.length))}</Text>
        {p.lines.length === 0 && <Text fontSize={12} type={'secondary'}>{t('pack.noLines')}</Text>}
        {p.lines.map((l) => (
          <Flexbox align={'center'} data-testid="voice-line" gap={6} horizontal key={l.id}>
            <ActionIcon icon={p.playing === l.id ? Square : Play} onClick={() => (p.playing === l.id ? pack.stop() : void pack.play(l.id))} size={'small'} title={t('pack.play')} />
            <Text ellipsis={{ rows: 2 }} fontSize={13} style={{ flex: 1, minWidth: 0 }}>{l.text}</Text>
            <ActionIcon icon={Trash2} onClick={() => pack.removeLine(l.id)} size={'small'} title={t('pack.remove')} />
          </Flexbox>
        ))}
      </PanelBlock>
    </>
  );
}

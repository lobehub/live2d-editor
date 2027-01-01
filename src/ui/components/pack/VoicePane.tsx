import { ActionIcon, Button, Flexbox, Input, Segmented, Text, TextArea } from '@lobehub/ui';
import { Download, Loader2, Mic, Play, Sparkles, Square, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import { cloneVoice, hasVoiceClone, NotSignedInError } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import type { VoicePresetId } from '../../../core/voicePresets.ts';
import { usePack } from '../../packDraft.ts';
import { useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { InlineSignInBar } from '../workbench/Gate.tsx';
import { VoiceProgressBar } from './VoiceProgressBar.tsx';

const extOf = (name: string): 'mp3' | 'ogg' | 'wav' | null => {
  const e = name.split('.').pop()?.toLowerCase();
  return e === 'mp3' || e === 'ogg' || e === 'wav' ? e : null;
};

const CLONE_AUDIO_EXTS = new Set(['m4a', 'mp3', 'ogg', 'wav']);
const MAX_CLONE_AUDIO_BYTES = 3 * 1024 * 1024;
type CloneProviderId = 'minimax' | 'fishaudio' | 'elevenlabs';
const CLONE_PROVIDERS: { label: string; model: string; value: CloneProviderId }[] = [
  { label: 'MiniMax', model: 'speech-2.8-turbo', value: 'minimax' },
  { label: 'Fish Audio', model: 's2.1-pro', value: 'fishaudio' },
  { label: 'ElevenLabs', model: 'eleven_v4', value: 'elevenlabs' },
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
  const [cloneFile, setCloneFile] = useState<File | null>(null);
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

  const pickCloneFile = (f: File) => {
    const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
    if (!CLONE_AUDIO_EXTS.has(ext) && !f.type.startsWith('audio/')) {
      studio.say(t('pack.cloneAudioType'));
      return;
    }
    if (f.size === 0 || f.size > MAX_CLONE_AUDIO_BYTES) {
      studio.say(t('pack.cloneSizeLimit'));
      return;
    }
    setCloneFile(f);
    if (!cloneName.trim()) {
      setCloneName(p.profile.name.trim() || f.name.replace(/\.[^.]+$/, ''));
    }
  };

  const runCloneVoice = async () => {
    if (!cloneFile || !account.user) return;
    lastAction.current = () => { void runCloneVoice(); };
    const providerMeta = CLONE_PROVIDERS.find((item) => item.value === cloneProvider) ?? CLONE_PROVIDERS[0];
    const name = cloneName.trim() || p.profile.name.trim() || 'Character Voice';
    setBillingError(null);
    setCloning(true);
    try {
      const res = await cloneVoice({
        audio: cloneFile,
        fileName: cloneFile.name,
        model: providerMeta.model,
        name,
        provider: cloneProvider,
        ...(cloneText.trim() ? { text: cloneText.trim() } : {}),
      });
      pack.setSpeech({
        credit: t('pack.cloneCredit').replace('{provider}', providerMeta.label).replace('{name}', res.name),
        model: res.model ?? providerMeta.model,
        provider: res.provider,
        voice: res.voiceId,
      });
      setCloneFile(null);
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
      {hasVoiceClone() && (
        <PanelBlock gap={8} padding={12}>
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
          <Flexbox gap={6} horizontal>
            <Button
              data-testid="clone-pick"
              disabled={cloning}
              icon={Upload}
              onClick={() => cloneFileRef.current?.click()}
              style={{ flex: 1 }}
            >
              {cloneFile ? `${cloneFile.name} (${(cloneFile.size / 1024).toFixed(0)} KB)` : t('pack.clonePick')}
            </Button>
            <Button
              data-testid="clone-submit"
              disabled={!cloneFile || cloning || !account.user}
              icon={cloning ? Loader2 : Mic}
              loading={cloning}
              onClick={() => void runCloneVoice()}
              variant={'primary'}
            >
              {t('pack.cloneStart')}
            </Button>
          </Flexbox>
          <input
            accept=".mp3,.wav,.m4a,.ogg,audio/*"
            hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) pickCloneFile(f); e.target.value = ''; }}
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

import { ActionIcon, Button, Flexbox, Input, Segmented, Text, TextArea } from '@lobehub/ui';
import { Download, Loader2, Play, Sparkles, Square, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import { hasVoiceClone, hasVoiceLibrary, NotSignedInError } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import type { VoicePresetId } from '../../../core/voicePresets.ts';
import { usePack } from '../../packDraft.ts';
import { useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { InlineSignInBar } from '../workbench/Gate.tsx';
import { VoiceCloneForm } from './VoiceCloneForm.tsx';
import { VoiceLibraryView } from './VoiceLibraryView.tsx';
import { VoiceProgressBar } from './VoiceProgressBar.tsx';

const extOf = (name: string): 'mp3' | 'ogg' | 'wav' | null => {
  const e = name.split('.').pop()?.toLowerCase();
  return e === 'mp3' || e === 'ogg' || e === 'wav' ? e : null;
};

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

  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.genericTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.genericHint')}</Text>
        <Flexbox gap={6} horizontal wrap={'wrap'}>
          <Button data-testid="apply-female" disabled={!!applying} icon={Download} loading={applying?.id === 'female'} onClick={() => void apply('female')} size={'small'} style={{ flex: '1 1 120px' }}>{t('pack.applyFemale')}</Button>
          <Button data-testid="apply-male" disabled={!!applying} icon={Download} loading={applying?.id === 'male'} onClick={() => void apply('male')} size={'small'} style={{ flex: '1 1 120px' }}>{t('pack.applyMale')}</Button>
        </Flexbox>
        {applying && (
          <VoiceProgressBar
            done={applying.done}
            label={t(applying.id === 'female' ? 'pack.applyingFemale' : 'pack.applyingMale')}
            testId="apply-voice-progress"
            total={applying.total}
          />
        )}
        <Flexbox gap={6}>
          <Text fontSize={12} type={'secondary'}>{t('pack.genVoice')}</Text>
          <Segmented block data-testid="gen-voice" onChange={(v) => pack.setVoicePreset(v === 'default' ? null : (v as VoicePresetId))} options={[{ label: t('pack.genVoice.default'), value: 'default' }, { label: t('pack.genVoice.female'), value: 'female' }, { label: t('pack.genVoice.male'), value: 'male' }]} size={'small'} value={preset ?? 'default'} />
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
        <PanelBlock gap={8} padding={12}>
          <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.cloneTitle')}</Text>
          <VoiceCloneForm defaultName={p.profile.name} />
        </PanelBlock>
      )}
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.voiceTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.voiceHint')}</Text>
        <InlineSignInBar intent={{ tab: 'voice' }} messageKey="wb.signInInlineVoice" />
        {!!billingError && <CreditNotice error={billingError} onRetry={lastAction.current ?? undefined} />}
        <TextArea autoSize={{ maxRows: 4, minRows: 2 }} data-testid="voice-text" onChange={(e) => setText(e.target.value)} placeholder={t('pack.linePlaceholder')} value={text} />
        <Flexbox gap={6} horizontal wrap={'wrap'}>
          <Button disabled={!clean || busy || !account.user} icon={busy ? Loader2 : Sparkles} loading={busy} onClick={generate} size={'small'} style={{ flex: '1 1 120px' }} variant={'primary'}>{t('pack.generate')}</Button>
          <Button icon={Upload} onClick={() => fileRef.current?.click()} size={'small'}>{t('pack.upload')}</Button>
        </Flexbox>
        <Flexbox gap={6}>
          <Input onChange={(e) => pack.setSpeech({ ...p.speech, model: e.target.value.trim() || undefined })} placeholder={t('pack.model')} size={'small'} value={p.speech.model ?? ''} />
          <Input onChange={(e) => pack.setSpeech({ ...p.speech, voice: e.target.value.trim() || undefined })} placeholder={t('pack.voice')} size={'small'} value={p.speech.voice ?? ''} />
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

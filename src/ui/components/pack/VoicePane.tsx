import { ActionIcon, Button, Flexbox, Input, Text, TextArea } from '@lobehub/ui';
import { Loader2, Play, Sparkles, Square, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';

import { NotSignedInError } from '../../../lib/lobehub.ts';
import { t } from '../../i18n.ts';
import { usePack } from '../../packDraft.ts';
import { useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { PackExport } from './PackExport.tsx';

const extOf = (name: string): 'mp3' | 'ogg' | 'wav' | null => {
  const e = name.split('.').pop()?.toLowerCase();
  return e === 'mp3' || e === 'ogg' || e === 'wav' ? e : null;
};

export function VoicePane() {
  const studio = useStudio();
  const pack = studio.pack;
  const p = usePack(pack);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const clean = text.trim();

  const generate = async () => {
    if (!clean) return;
    setBusy(true);
    try {
      await pack.generateLine(clean);
      setText('');
    } catch (e) {
      studio.say(e instanceof NotSignedInError ? t('wb.signInTitle') : `${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const todo = pack.missingLines();
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const generateMany = async (lines: string[]) => {
    setBatch({ done: 0, total: lines.length });
    try {
      for (const [i, l] of lines.entries()) {
        await pack.generateLine(l);
        setBatch({ done: i + 1, total: lines.length });
      }
    } catch (e) {
      studio.say(e instanceof NotSignedInError ? t('wb.signInTitle') : `${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBatch(null);
    }
  };
  const upload = (f: File) => {
    const ext = extOf(f.name);
    if (!ext) return studio.say(t('pack.audioType'));
    pack.addLine(clean || f.name.replace(/\.[^.]+$/, ''), f, ext);
    setText('');
  };

  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.voiceTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.voiceHint')}</Text>
        <TextArea autoSize={{ maxRows: 4, minRows: 2 }} data-testid="voice-text" onChange={(e) => setText(e.target.value)} placeholder={t('pack.linePlaceholder')} value={text} />
        <Flexbox gap={6} horizontal>
          <Button disabled={!clean || busy} icon={busy ? Loader2 : Sparkles} loading={busy} onClick={generate} style={{ flex: 1 }} variant={'primary'}>{t('pack.generate')}</Button>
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
          <Button disabled={!todo.touch.length || !!batch} onClick={() => void generateMany(todo.touch)} size={'small'}>{t('pack.recordTouch').replace('{n}', String(todo.touch.length))}</Button>
          <Button disabled={!todo.preset.length || !!batch} onClick={() => void generateMany(todo.preset)} size={'small'}>{t('pack.recordPreset').replace('{n}', String(todo.preset.length))}</Button>
        </Flexbox>
        {batch && <Text fontSize={12}>{t('pack.recording').replace('{done}', String(batch.done)).replace('{total}', String(batch.total))}</Text>}
        {[...todo.touch, ...todo.preset].slice(0, 12).map((l) => (
          <Flexbox align={'center'} gap={6} horizontal key={l}>
            <Text ellipsis={{ rows: 1 }} fontSize={13} style={{ flex: 1, minWidth: 0 }} type={'secondary'}>{l}</Text>
            <ActionIcon disabled={!!batch} icon={Sparkles} onClick={() => void generateMany([l])} size={'small'} title={t('pack.generate')} />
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
      <PackExport />
    </>
  );
}

import { Button, Flexbox, Modal, Popover, Slider, Text } from '@lobehub/ui';
import { ToggleButton } from './ToggleButton.tsx';
import { AudioLines, Box, Camera, Check, Crop, Grid3x3, Hand, Volume2, Images, LogIn, Scan, Layers, RotateCcw, Save } from 'lucide-react';
import { useState } from 'react';

import type { VoicePresetId } from '../../core/voicePresets.ts';
import { saveSignInIntent } from '../../lib/signInIntent.ts';
import { hasVoiceLibrary, signInUrl } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { TopBarSkeleton, useBooting } from './LoadingSkeleton.tsx';
import { NameModal } from './NameModal.tsx';
import { VoiceProgressBar } from './pack/VoiceProgressBar.tsx';
import { useSlots } from '../slots.tsx';

import { hasTouchAudio, usePack } from '../packDraft.ts';
import { t } from '../i18n.ts';
import type { Snapshot } from '../runtime.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

export interface SaveButtonState {
  disabled: boolean;
  labelKey: 'proj.autoSaving' | 'proj.saving' | 'proj.savedShort' | 'proj.updateShort' | 'proj.saveShort';
  loading: boolean;
  primary: boolean;
  saved: boolean;
  titleKey: 'proj.saved' | 'proj.update' | 'proj.save';
}

export function saveButtonState(s: Pick<Snapshot, 'projectId' | 'saving' | 'unsaved'>): SaveButtonState {
  const loading = !!s.saving;
  const saved = !loading && !!s.projectId && !s.unsaved;
  return {
    disabled: loading || saved,
    labelKey: loading ? (s.saving?.auto ? 'proj.autoSaving' : 'proj.saving') : saved ? 'proj.savedShort' : s.projectId ? 'proj.updateShort' : 'proj.saveShort',
    loading,
    primary: s.unsaved,
    saved,
    titleKey: saved ? 'proj.saved' : s.projectId ? 'proj.update' : 'proj.save',
  };
}

export function TopBar() {
  const studio = useStudio();
  const s = useSnapshot();
  const booting = useBooting();
  const audioReady = hasTouchAudio(usePack(studio.pack));
  const [setup, setSetup] = useState(false);
  const [applying, setApplying] = useState<{ done: number; id: VoicePresetId; total: number } | null>(null);
  const applyVoice = async (id: VoicePresetId) => {
    const modelId = s.modelId;
    setApplying({ done: 0, id, total: 0 });
    try {
      await studio.pack.applyGeneric(
        id,
        (done, total) => setApplying({ done, id, total }),
        () => studio.getSnapshot().modelId === modelId,
      );
      if (hasTouchAudio(studio.pack.get())) {
        studio.setTouchVoice(true);
        studio.say(t('touch.ready'));
      } else studio.say(t('touch.unmatched'));
      setSetup(false);
    } catch (error) {
      studio.say(`${t('failed')}: ${(error as Error).message}`);
    } finally {
      setApplying(null);
    }
  };
  const account = useAccount();
  const [naming, setNaming] = useState(false);
  const slots = useSlots();
  const canSave = !!s.model && !!account.user;
  const saveState = saveButtonState(s);
  if (booting) return <TopBarSkeleton />;
  return (
    <Flexbox className={styles.top} data-top="" horizontal>
      <ToggleButton data-toggle="mesh" icon={Grid3x3} onClick={() => studio.setMesh(!s.mesh)} pressed={s.mesh} shape={'round'} size={'small'}>
        {t('meshBtn')}
      </ToggleButton>
      <Popover
        content={
          <Flexbox data-explode-panel gap={6} style={{ maxWidth: 'calc(100vw - 48px)', width: 286 }}>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text weight={600}>{t('explode.amount')}</Text>
              <Button onClick={studio.resetOrbit} size={'small'} variant={'outline'}>{t('explode.reset')}</Button>
            </Flexbox>
            <Slider data-explode-amount max={100} min={0} onChange={(v) => studio.setExplodeAmount(v / 100)} step={1} unit={'%'} value={Math.round(s.explodeAmount * 100)} />
            <Text fontSize={12} type={'secondary'}>{t('explode.tip')}</Text>
          </Flexbox>
        }
        open={s.explode}
        placement={'bottomLeft'}
      >
        <ToggleButton data-toggle="explode" disabled={!s.model} onClick={() => studio.setExplode(!s.explode)} pressed={s.explode} shape={'round'} size={'small'} title={t('explode.hint')}>
          <Box size={14} /> {t('explode.btn')}
        </ToggleButton>
      </Popover>
      <Button data-testid="stage-bg" icon={Layers} onClick={studio.cycleStageBg} shape={'round'} size={'small'} title={t('stageBg')} variant={'outline'}>
        {t(`stageBg.${s.stageBg}`)}
      </Button>
      {canSave ? (
        <>
          <Button
            data-primary={saveState.primary ? '' : undefined}
            data-testid="save-project"
            disabled={saveState.disabled}
            icon={saveState.saved ? Check : Save}
            loading={saveState.loading}
            onClick={() => {
              if (saveState.disabled) return;
              if (s.projectId) void studio.saveProject(s.projectName || s.model!.name);
              else setNaming(true);
            }}
            shape={'round'}
            size={'small'}
            title={t(saveState.titleKey)}
            variant={saveState.primary ? 'primary' : 'outline'}
          >
            {s.saving
              ? s.saving.total > 0
                ? t(saveState.labelKey).replace('{done}', String(s.saving.done)).replace('{total}', String(s.saving.total))
                : t(s.saving.auto ? 'proj.autoSavingIdle' : 'proj.savingIdle')
              : t(saveState.labelKey)}
          </Button>
          <NameModal busy={!!s.saving} initial={s.model!.name} note onClose={() => setNaming(false)} onOk={(name, note) => { void studio.saveProject(name, note).then((ok) => ok && setNaming(false)); }} open={naming} title={t('proj.save')} />
        </>
      ) : (
        !!s.model && account.session !== 'loading' && (
          <Button
            data-primary={s.unsaved ? '' : undefined}
            data-testid="signin-to-save"
            icon={LogIn}
            onClick={() => { saveSignInIntent({}); location.href = signInUrl(location.pathname + location.search); }}
            shape={'round'}
            size={'small'}
            title={t('proj.signInToSaveHint')}
            variant={s.unsaved ? 'primary' : 'outline'}
          >
            {t('proj.signInToSave')}
          </Button>
        )
      )}
      <Button data-testid="gallery-open" icon={Images} onClick={() => window.dispatchEvent(new CustomEvent('studio:gallery'))} shape={'round'} size={'small'} variant={'outline'}>
        {t('tab.works')}
      </Button>
      {hasVoiceLibrary() && (
        <Button data-testid="voices-open" icon={AudioLines} onClick={() => window.dispatchEvent(new CustomEvent('studio:voices'))} shape={'round'} size={'small'} variant={'outline'}>
          {t('tab.voices')}
        </Button>
      )}
      {slots.topBar}
      <Button data-testid="snapshot" disabled={!s.model} icon={Camera} onClick={() => void studio.takeSnapshot()} shape={'round'} size={'small'} variant={'outline'}>
        {t('snapshot')}
      </Button>
      <Button data-testid="framing" disabled={!s.model} icon={s.framing === 'half' ? Crop : Scan} onClick={() => studio.setFraming(s.framing === 'half' ? 'full' : 'half')} shape={'round'} size={'small'} title={t('framing.hint')} variant={'outline'}>
        {t(`framing.${s.framing}`)}
      </Button>
      <Popover placement={'bottomLeft'} trigger={'click'} content={<Flexbox gap={8} style={{ minWidth: 200 }}>
      <ToggleButton data-testid="touch-try" disabled={!s.model} onClick={() => studio.setTouch(!s.touch)} pressed={s.touch} shape={'round'} size={'small'} title={t('touch.tryHint')}>
        <Hand size={14} /> {t('touch.try')}
      </ToggleButton>
      <ToggleButton data-testid="touch-voice" disabled={!s.model || !s.touch} onClick={() => audioReady ? studio.setTouchVoice(!s.touchVoice) : setSetup(true)} pressed={audioReady && s.touchVoice} shape={'round'} size={'small'} title={audioReady ? t('touch.voiceHint') : t('touch.noAudio')}>
        <Volume2 size={14} /> {t('touch.voice')}
      </ToggleButton>
        {(['touch', 'voice'] as const).map((tab) => <Button key={tab} disabled={!s.model} size={'small'} onClick={() => window.dispatchEvent(tab === 'voice' ? new CustomEvent('studio:edit-voice') : new CustomEvent('studio:tab', { detail: tab }))}>{t(tab === 'touch' ? 'touch.edit' : 'touch.editVoice')}</Button>)}
      </Flexbox>}>
        <Button data-testid="touch-menu" disabled={!s.model} shape={'round'} size={'small'} variant={'outline'}><Hand size={14} /> {t('tab.touch')} ▾</Button>
      </Popover>
      <Modal footer={null} open={setup} onCancel={() => { if (!applying) setSetup(false); }} closable={!applying} title={t('touch.setup')} width={400}>
        <Flexbox gap={14}>
          <Text>{t('touch.setupHint')}</Text>
          <Flexbox horizontal gap={8}>
            <Button block disabled={!!applying} loading={applying?.id === 'female'} onClick={() => void applyVoice('female')}>{t('pack.applyFemale')}</Button>
            <Button block disabled={!!applying} loading={applying?.id === 'male'} onClick={() => void applyVoice('male')}>{t('pack.applyMale')}</Button>
          </Flexbox>
          <Button disabled={!!applying} onClick={() => { setSetup(false); window.dispatchEvent(new CustomEvent('studio:edit-voice')); }}>{t('touch.editVoice')}</Button>
          {applying && (
            <VoiceProgressBar
              done={applying.done}
              label={t(applying.id === 'female' ? 'pack.applyingFemale' : 'pack.applyingMale')}
              testId="touch-voice-progress"
              total={applying.total}
            />
          )}
        </Flexbox>
      </Modal>

      <Button data-toggle="view" icon={RotateCcw} onClick={studio.fitView} shape={'round'} size={'small'} variant={'outline'}>
        {t('resetView')}
      </Button>
    </Flexbox>
  );
}

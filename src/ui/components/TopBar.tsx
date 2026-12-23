import { Button, Flexbox } from '@lobehub/ui';
import { ToggleButton } from './ToggleButton.tsx';
import { Box, Camera, Check, Crop, Hand, Volume2, Images, Scan, Layers, RotateCcw, Save } from 'lucide-react';
import { useState } from 'react';

import { useAccount } from '../account.tsx';
import { NameModal } from './NameModal.tsx';
import { useSlots } from '../slots.tsx';

import { hasTouchAudio, usePack } from '../packDraft.ts';
import { t } from '../i18n.ts';
import type { Snapshot } from '../runtime.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

export interface SaveButtonState {
  disabled: boolean;
  labelKey: 'proj.saving' | 'proj.savedShort' | 'proj.updateShort' | 'proj.saveShort';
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
    labelKey: loading ? 'proj.saving' : saved ? 'proj.savedShort' : s.projectId ? 'proj.updateShort' : 'proj.saveShort',
    loading,
    primary: s.unsaved,
    saved,
    titleKey: saved ? 'proj.saved' : s.projectId ? 'proj.update' : 'proj.save',
  };
}

export function TopBar() {
  const studio = useStudio();
  const s = useSnapshot();
  const audioReady = hasTouchAudio(usePack(studio.pack));
  const account = useAccount();
  const [naming, setNaming] = useState(false);
  const slots = useSlots();
  const canSave = !!s.model && !!account.user;
  const saveState = saveButtonState(s);
  return (
    <Flexbox className={styles.top} data-top="" horizontal>
      <ToggleButton data-toggle="mesh" onClick={() => studio.setMesh(!s.mesh)} pressed={s.mesh} shape={'round'} size={'small'}>
        {t('meshBtn')}
      </ToggleButton>
      <ToggleButton data-toggle="explode" disabled={!s.model} onClick={() => studio.setExplode(!s.explode)} pressed={s.explode} shape={'round'} size={'small'} title={t('explode.hint')}>
        <Box size={14} /> {t('explode.btn')}
      </ToggleButton>
      <Button data-testid="stage-bg" icon={Layers} onClick={studio.cycleStageBg} shape={'round'} size={'small'} title={t('stageBg')} variant={'outline'}>
        {t(`stageBg.${s.stageBg}`)}
      </Button>
      {canSave && (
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
            {s.saving ? t('proj.saving').replace('{done}', String(s.saving.done)).replace('{total}', String(s.saving.total)) : t(saveState.labelKey)}
          </Button>
          <NameModal busy={!!s.saving} initial={s.model!.name} note onClose={() => setNaming(false)} onOk={(name, note) => { void studio.saveProject(name, note).then((ok) => ok && setNaming(false)); }} open={naming} title={t('proj.save')} />
        </>
      )}
      <Button data-testid="gallery-open" icon={Images} onClick={() => window.dispatchEvent(new CustomEvent('studio:gallery'))} shape={'round'} size={'small'} variant={'outline'}>
        {t('tab.works')}
      </Button>
      {slots.topBar}
      <Button data-testid="snapshot" disabled={!s.model} icon={Camera} onClick={() => void studio.takeSnapshot()} shape={'round'} size={'small'} variant={'outline'}>
        {t('snapshot')}
      </Button>
      <Button data-testid="framing" disabled={!s.model} icon={s.framing === 'half' ? Crop : Scan} onClick={() => studio.setFraming(s.framing === 'half' ? 'full' : 'half')} shape={'round'} size={'small'} title={t('framing.hint')} variant={'outline'}>
        {t(`framing.${s.framing}`)}
      </Button>
      <ToggleButton data-testid="touch-try" disabled={!s.model} onClick={() => studio.setTouch(!s.touch)} pressed={s.touch} shape={'round'} size={'small'} title={t('touch.tryHint')}>
        <Hand size={14} /> {t('touch.try')}
      </ToggleButton>
      <ToggleButton data-testid="touch-voice" disabled={!s.model || !s.touch || !audioReady} onClick={() => studio.setTouchVoice(!s.touchVoice)} pressed={audioReady && s.touchVoice} shape={'round'} size={'small'} title={audioReady ? t('touch.voiceHint') : t('touch.noAudio')}>
        <Volume2 size={14} /> {t('touch.voice')}
      </ToggleButton>
      <Button data-toggle="view" icon={RotateCcw} onClick={studio.fitView} shape={'round'} size={'small'} variant={'outline'}>
        {t('resetView')}
      </Button>
    </Flexbox>
  );
}

import { Button, Flexbox, Popover } from '@lobehub/ui';
import { ToggleButton } from './ToggleButton.tsx';
import { Box, Camera, Crop, Hand, Volume2, Images, Scan, Layers, RotateCcw, Save } from 'lucide-react';
import { useState } from 'react';

import { useAccount } from '../account.tsx';
import { NameModal } from './NameModal.tsx';
import { useSlots } from '../slots.tsx';

import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

export function TopBar() {
  const studio = useStudio();
  const s = useSnapshot();
  const account = useAccount();
  const [naming, setNaming] = useState(false);
  const slots = useSlots();
  const canSave = !!s.model && !!account.user;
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
            data-primary={s.unsaved ? '' : undefined}
            data-testid="save-project"
            disabled={!!s.saving}
            icon={Save}
            loading={!!s.saving}
            onClick={() => (s.projectId ? void studio.saveProject(s.projectName || s.model!.name) : setNaming(true))}
            shape={'round'}
            size={'small'}
            title={s.projectId ? t('proj.update') : t('proj.save')}
            variant={s.unsaved ? 'primary' : 'outline'}
          >
            {s.saving ? t('proj.saving').replace('{done}', String(s.saving.done)).replace('{total}', String(s.saving.total)) : s.projectId ? t('proj.updateShort') : t('proj.saveShort')}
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
      <Popover placement={'bottomLeft'} trigger={'click'} content={<Flexbox gap={8} style={{ minWidth: 200 }}>
      <ToggleButton data-testid="touch-try" disabled={!s.model} onClick={() => studio.setTouch(!s.touch)} pressed={s.touch} shape={'round'} size={'small'} title={t('touch.tryHint')}>
        <Hand size={14} /> {t('touch.try')}
      </ToggleButton>
      <ToggleButton data-testid="touch-voice" disabled={!s.model || !s.touch} onClick={() => studio.setTouchVoice(!s.touchVoice)} pressed={s.touchVoice} shape={'round'} size={'small'} title={t('touch.voiceHint')}>
        <Volume2 size={14} /> {t('touch.voice')}
      </ToggleButton>
        {(['touch', 'voice'] as const).map((tab) => <Button key={tab} disabled={!s.model} size={'small'} onClick={() => window.dispatchEvent(new CustomEvent('studio:tab', { detail: tab }))}>{t(tab === 'touch' ? 'touch.edit' : 'touch.editVoice')}</Button>)}
      </Flexbox>}>
        <Button data-testid="touch-menu" disabled={!s.model} shape={'round'} size={'small'} variant={'outline'}><Hand size={14} /> {t('tab.touch')} ▾</Button>
      </Popover>
      <Button data-toggle="view" icon={RotateCcw} onClick={studio.fitView} shape={'round'} size={'small'} variant={'outline'}>
        {t('resetView')}
      </Button>
    </Flexbox>
  );
}

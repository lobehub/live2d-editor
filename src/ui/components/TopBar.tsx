import { Button, Flexbox } from '@lobehub/ui';
import { ToggleButton } from './ToggleButton.tsx';
import { Camera, Crop, Hand, Volume2, Images, Scan, Layers, Store, RotateCcw, Save } from 'lucide-react';
import { useState } from 'react';

import { useAccount } from '../account.tsx';
import { NameModal } from './NameModal.tsx';
import { hasWorkshop } from '../../platform/index.ts';
import { WorkshopModal } from './workshop/WorkshopModal.tsx';

import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

export function TopBar() {
  const studio = useStudio();
  const s = useSnapshot();
  const account = useAccount();
  const [naming, setNaming] = useState(false);
  const [workshop, setWorkshop] = useState(false);
  const canSave = !!s.model && !!account.user;
  return (
    <Flexbox className={styles.top} data-top="" horizontal>
      <ToggleButton data-toggle="mesh" onClick={() => studio.setMesh(!s.mesh)} pressed={s.mesh} shape={'round'} size={'small'}>
        {t('meshBtn')}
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
      {hasWorkshop() && (
        <>
          <Button data-testid="workshop-open" icon={Store} onClick={() => setWorkshop(true)} shape={'round'} size={'small'} variant={'outline'}>
            {t('ws.open')}
          </Button>
          <WorkshopModal onClose={() => setWorkshop(false)} open={workshop} />
        </>
      )}
      <Button data-testid="snapshot" disabled={!s.model} icon={Camera} onClick={() => void studio.takeSnapshot()} shape={'round'} size={'small'} variant={'outline'}>
        {t('snapshot')}
      </Button>
      <Button data-testid="framing" disabled={!s.model} icon={s.framing === 'half' ? Crop : Scan} onClick={() => studio.setFraming(s.framing === 'half' ? 'full' : 'half')} shape={'round'} size={'small'} title={t('framing.hint')} variant={'outline'}>
        {t(`framing.${s.framing}`)}
      </Button>
      <ToggleButton data-testid="touch-try" disabled={!s.model} onClick={() => studio.setTouch(!s.touch)} pressed={s.touch} shape={'round'} size={'small'} title={t('touch.tryHint')}>
        <Hand size={14} /> {t('touch.try')}
      </ToggleButton>
      <ToggleButton data-testid="touch-voice" disabled={!s.model || !s.touch} onClick={() => studio.setTouchVoice(!s.touchVoice)} pressed={s.touchVoice} shape={'round'} size={'small'} title={t('touch.voiceHint')}>
        <Volume2 size={14} /> {t('touch.voice')}
      </ToggleButton>
      <Button data-toggle="view" icon={RotateCcw} onClick={studio.fitView} shape={'round'} size={'small'} variant={'outline'}>
        {t('resetView')}
      </Button>
    </Flexbox>
  );
}

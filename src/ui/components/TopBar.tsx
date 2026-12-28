import { Button, DropdownMenu, Flexbox, Modal, Popover, Segmented, Slider, Text } from '@lobehub/ui';
import { PanelBlock } from './PanelBlock';
import { ToggleButton } from './ToggleButton.tsx';
import { Box, Camera, Check, ChevronDown, Crop, Eye, Grid3x3, Hand, Images, Layers, LogIn, Pencil, Repeat2, RotateCcw, Save, Scan, Sparkles, Volume2 } from 'lucide-react';
import { useState } from 'react';

import { saveSignInIntent } from '../../lib/signInIntent.ts';
import { signInUrl } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { TopBarSkeleton, useBooting } from './LoadingSkeleton.tsx';
import { NameModal } from './NameModal.tsx';
import { packIdentity } from './pack/PackExport.tsx';
import { useSlots } from '../slots.tsx';

import { hasTouchAudio, usePack } from '../packDraft.ts';
import { t } from '../i18n.ts';
import type { Snapshot } from '../runtime.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import type { WorkspaceMode } from '../workspaceMode.ts';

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
  const booting = useBooting();
  const pack = usePack(studio.pack);
  const audioReady = hasTouchAudio(pack);
  const [setup, setSetup] = useState(false);
  const [progress, setProgress] = useState('');
  const applyVoice = async (id: 'female' | 'male') => {
    setProgress('…');
    try {
      await studio.pack.applyGeneric(id, (done, total) => setProgress(`${done} / ${total}`), () => studio.getSnapshot().modelId === s.modelId);
      if (hasTouchAudio(studio.pack.get())) {
        studio.setTouchVoice(true);
        studio.say(t('touch.ready'));
      } else studio.say(t('touch.unmatched'));
      setSetup(false);
    } catch (error) {
      studio.say(`${t('failed')}: ${(error as Error).message}`);
    } finally {
      setProgress('');
    }
  };
  const account = useAccount();
  const [naming, setNaming] = useState(false);
  const slots = useSlots();
  const isPreview = s.workspaceMode === 'preview';
  const canSave = !!s.model && !!account.user;
  const saveState = saveButtonState(s);
  const characterLabel = s.model ? packIdentity(pack, studio.characterName()).name : t('chars.switch');
  const stageBgLabel = isPreview && s.stageBg === 'grid' ? t('stageBg.clean') : t(`stageBg.${s.stageBg}`);
  if (booting) return <TopBarSkeleton />;
  return (
    <Flexbox align={'center'} className={styles.top} data-mode={s.workspaceMode} data-top="" horizontal>
      <PanelBlock
        data-testid="workspace-mode-switch"
        padding={2}
        title={isPreview ? t('mode.exitHint') : t('mode.switchHint')}
      >
        <Segmented
          onChange={(v) => studio.setWorkspaceMode(v as WorkspaceMode)}
          options={[
            {
              label: (
                <Flexbox align={'center'} data-mode-option="edit" gap={4} horizontal>
                  <Pencil size={13} />
                  <span>{t('mode.edit')}</span>
                </Flexbox>
              ),
              value: 'edit',
            },
            {
              label: (
                <Flexbox align={'center'} data-mode-option="preview" gap={4} horizontal>
                  <Eye size={13} />
                  <span>{t('mode.preview')}</span>
                </Flexbox>
              ),
              value: 'preview',
            },
          ]}
          size={'small'}
          value={s.workspaceMode}
        />
      </PanelBlock>

      {isPreview ? (
        <>
          <Button
            data-testid="preview-switch-character"
            icon={Repeat2}
            onClick={() => window.dispatchEvent(new CustomEvent('studio:character-list'))}
            shape={'round'}
            size={'small'}
            style={{ maxWidth: 180 }}
            title={t('chars.switch')}
            variant={'outline'}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{characterLabel}</span>
          </Button>
          {s.looks.length > 1 && (
            <DropdownMenu
              items={s.looks.map((look) => ({
                icon: s.lookId === look.id ? Check : undefined,
                key: look.id,
                label: look.name,
                onClick: () => studio.switchLook(look.id),
              }))}
              placement={'bottomLeft'}
            >
              <Button data-testid="preview-switch-look" icon={Sparkles} shape={'round'} size={'small'} title={t('preview.looks')} variant={'outline'}>
                {studio.currentLookName() || t('looks.defaultTag')}
                <ChevronDown size={13} style={{ marginInlineStart: 2, opacity: 0.7 }} />
              </Button>
            </DropdownMenu>
          )}
          <Button data-testid="framing" disabled={!s.model} icon={s.framing === 'half' ? Crop : Scan} onClick={() => studio.setFraming(s.framing === 'half' ? 'full' : 'half')} shape={'round'} size={'small'} title={t('framing.hint')} variant={'outline'}>
            {t(`framing.${s.framing}`)}
          </Button>
          <Button data-testid="stage-bg" icon={Layers} onClick={studio.cycleStageBg} shape={'round'} size={'small'} title={t('stageBg')} variant={'outline'}>
            {stageBgLabel}
          </Button>
          <Popover
            content={(
              <Flexbox gap={8} style={{ minWidth: 180 }}>
                <ToggleButton data-testid="touch-try" disabled={!s.model} onClick={() => studio.setTouch(!s.touch)} pressed={s.touch} shape={'round'} size={'small'} title={t('touch.tryHint')}>
                  <Hand size={14} /> {t('touch.try')}
                </ToggleButton>
                <ToggleButton data-testid="touch-voice" disabled={!s.model || !s.touch} onClick={() => audioReady ? studio.setTouchVoice(!s.touchVoice) : setSetup(true)} pressed={audioReady && s.touchVoice} shape={'round'} size={'small'} title={audioReady ? t('touch.voiceHint') : t('touch.noAudio')}>
                  <Volume2 size={14} /> {t('touch.voice')}
                </ToggleButton>
              </Flexbox>
            )}
            placement={'bottomLeft'}
            trigger={'click'}
          >
            <Button data-testid="touch-menu" disabled={!s.model} shape={'round'} size={'small'} variant={'outline'}>
              <Hand size={14} /> {t('tab.touch')}
              <ChevronDown size={13} style={{ marginInlineStart: 2, opacity: 0.7 }} />
            </Button>
          </Popover>
          <Button data-testid="snapshot" disabled={!s.model} icon={Camera} onClick={() => void studio.takeSnapshot()} shape={'round'} size={'small'} variant={'outline'}>
            {t('snapshot')}
          </Button>
          <Button data-toggle="view" icon={RotateCcw} onClick={studio.fitView} shape={'round'} size={'small'} variant={'outline'}>
            {t('resetView')}
          </Button>
        </>
      ) : (
        <>
          <ToggleButton data-toggle="mesh" icon={Grid3x3} onClick={() => studio.setMesh(!s.mesh)} pressed={s.mesh} shape={'round'} size={'small'}>
            {t('meshBtn')}
          </ToggleButton>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <ToggleButton data-toggle="explode" disabled={!s.model} onClick={() => studio.setExplode(!s.explode)} pressed={s.explode} shape={'round'} size={'small'} title={t('explode.hint')}>
              <Box size={14} /> {t('explode.btn')}
            </ToggleButton>
            {s.explode && (
              <PanelBlock data-explode-panel gap={6} padding={'8px 12px'} style={{ position: 'absolute', top: 'calc(100% + 8px)', left: 0, pointerEvents: 'auto', width: 310, maxWidth: 'calc(100vw - 32px)', zIndex: 20 }} variant={'outlined'}>
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Text weight={600}>{t('explode.amount')}</Text>
                  <Button onClick={studio.resetOrbit} size={'small'} variant={'outline'}>{t('explode.reset')}</Button>
                </Flexbox>
                <Slider data-explode-amount max={100} min={0} onChange={(v) => studio.setExplodeAmount(v / 100)} step={1} unit={'%'} value={Math.round(s.explodeAmount * 100)} />
                <Text fontSize={12} type={'secondary'}>{t('explode.tip')}</Text>
              </PanelBlock>
            )}
          </div>
          <Button data-testid="stage-bg" icon={Layers} onClick={studio.cycleStageBg} shape={'round'} size={'small'} title={t('stageBg')} variant={'outline'}>
            {stageBgLabel}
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
                {s.saving ? t('proj.saving').replace('{done}', String(s.saving.done)).replace('{total}', String(s.saving.total)) : t(saveState.labelKey)}
              </Button>
              <NameModal busy={!!s.saving} initial={s.model!.name} note onClose={() => setNaming(false)} onOk={(name, note) => { void studio.saveProject(name, note).then((ok) => ok && setNaming(false)); }} open={naming} title={t('proj.save')} />
            </>
          ) : (
            !!s.model && account.session !== 'loading' && (
              <Button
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
          {slots.topBar}
          <Button data-testid="snapshot" disabled={!s.model} icon={Camera} onClick={() => void studio.takeSnapshot()} shape={'round'} size={'small'} variant={'outline'}>
            {t('snapshot')}
          </Button>
          <Button data-testid="framing" disabled={!s.model} icon={s.framing === 'half' ? Crop : Scan} onClick={() => studio.setFraming(s.framing === 'half' ? 'full' : 'half')} shape={'round'} size={'small'} title={t('framing.hint')} variant={'outline'}>
            {t(`framing.${s.framing}`)}
          </Button>
          <Popover
            content={(
              <Flexbox gap={8} style={{ minWidth: 200 }}>
                <ToggleButton data-testid="touch-try" disabled={!s.model} onClick={() => studio.setTouch(!s.touch)} pressed={s.touch} shape={'round'} size={'small'} title={t('touch.tryHint')}>
                  <Hand size={14} /> {t('touch.try')}
                </ToggleButton>
                <ToggleButton data-testid="touch-voice" disabled={!s.model || !s.touch} onClick={() => audioReady ? studio.setTouchVoice(!s.touchVoice) : setSetup(true)} pressed={audioReady && s.touchVoice} shape={'round'} size={'small'} title={audioReady ? t('touch.voiceHint') : t('touch.noAudio')}>
                  <Volume2 size={14} /> {t('touch.voice')}
                </ToggleButton>
                {(['touch', 'voice'] as const).map((tab) => <Button key={tab} disabled={!s.model} size={'small'} onClick={() => window.dispatchEvent(tab === 'voice' ? new CustomEvent('studio:edit-voice') : new CustomEvent('studio:tab', { detail: tab }))}>{t(tab === 'touch' ? 'touch.edit' : 'touch.editVoice')}</Button>)}
              </Flexbox>
            )}
            placement={'bottomLeft'}
            trigger={'click'}
          >
            <Button data-testid="touch-menu" disabled={!s.model} shape={'round'} size={'small'} variant={'outline'}>
              <Hand size={14} /> {t('tab.touch')}
              <ChevronDown size={13} style={{ marginInlineStart: 2, opacity: 0.7 }} />
            </Button>
          </Popover>
          <Button data-toggle="view" icon={RotateCcw} onClick={studio.fitView} shape={'round'} size={'small'} variant={'outline'}>
            {t('resetView')}
          </Button>
        </>
      )}

      <Modal footer={null} open={setup} onCancel={() => { if (!progress) setSetup(false); }} closable={!progress} title={t('touch.setup')} width={400}>
        <Flexbox gap={14}>
          <Text>{t('touch.setupHint')}</Text>
          <Flexbox horizontal gap={8}>
            <Button block disabled={!!progress} onClick={() => void applyVoice('female')}>{t('pack.applyFemale')}</Button>
            <Button block disabled={!!progress} onClick={() => void applyVoice('male')}>{t('pack.applyMale')}</Button>
          </Flexbox>
          <Button disabled={!!progress} onClick={() => { setSetup(false); studio.setWorkspaceMode('edit'); window.dispatchEvent(new CustomEvent('studio:edit-voice')); }}>{t('touch.editVoice')}</Button>
          {progress && <Text role="status">{progress}</Text>}
        </Flexbox>
      </Modal>
    </Flexbox>
  );
}

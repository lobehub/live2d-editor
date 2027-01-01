import { Button, Flexbox, Modal, Popover, Segmented, Slider, Switch, Text, Tooltip } from '@lobehub/ui';
import { AudioLines, Box, Camera, Check, ChevronDown, Eye, Grid3x3, Hand, Images, LogIn, RotateCcw, Save, Volume2 } from 'lucide-react';
import { useState } from 'react';

import type { Framing } from '../../core/framing.ts';
import type { VoicePresetId } from '../../core/voicePresets.ts';
import { saveSignInIntent } from '../../lib/signInIntent.ts';
import { hasVoiceLibrary, signInUrl } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { t } from '../i18n.ts';
import { hasTouchAudio, usePack } from '../packDraft.ts';
import { STAGE_BGS, type Snapshot, type StageBg } from '../runtime.ts';
import { useSlots } from '../slots.tsx';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { TopBarSkeleton, useBooting } from './LoadingSkeleton.tsx';
import { NameModal } from './NameModal.tsx';
import { VoiceProgressBar } from './pack/VoiceProgressBar.tsx';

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

/** True when any diagnostic canvas overlay (wireframe mesh or 3D layer explode) is active inside the View menu. */
export function hasActiveViewOverlay(s: Pick<Snapshot, 'explode' | 'mesh'>): boolean {
  return s.mesh || s.explode;
}

export function TopBar() {
  const studio = useStudio();
  const s = useSnapshot();
  const booting = useBooting();
  const audioReady = hasTouchAudio(usePack(studio.pack));
  const [viewOpen, setViewOpen] = useState(false);
  const [touchOpen, setTouchOpen] = useState(false);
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
  const showSignInSave = !canSave && !!s.model && account.session !== 'loading';
  const showSaveSlot = canSave || showSignInSave;
  const saveState = saveButtonState(s);
  const viewActive = hasActiveViewOverlay(s);

  if (booting) return <TopBarSkeleton />;

  const viewPopover = (
    <Flexbox data-testid="view-popover" gap={10} style={{ maxWidth: 'calc(100vw - 48px)', width: 268 }}>
      <Flexbox gap={4}>
        <Text fontSize={11} style={{ paddingInline: 6 }} type={'secondary'} weight={600}>
          {t('top.inspect')}
        </Text>
        <label className={styles.topPopRow}>
          <Flexbox align={'center'} gap={6} horizontal>
            <Grid3x3 size={14} />
            <Text fontSize={12}>{t('meshBtn')}</Text>
          </Flexbox>
          <Switch
            checked={s.mesh}
            data-toggle="mesh"
            onChange={(checked) => studio.setMesh(checked)}
            size={'small'}
          />
        </label>
        <label
          aria-disabled={!s.model}
          className={styles.topPopRow}
          style={!s.model ? { cursor: 'not-allowed', opacity: 0.45 } : undefined}
          title={t('explode.hint')}
        >
          <Flexbox align={'center'} gap={6} horizontal>
            <Box size={14} />
            <Text fontSize={12}>{t('explode.btn')}</Text>
          </Flexbox>
          <Switch
            checked={s.explode}
            data-toggle="explode"
            disabled={!s.model}
            onChange={(checked) => studio.setExplode(checked)}
            size={'small'}
          />
        </label>
        {s.explode && (
          <div className={styles.topPopSub} data-explode-panel="">
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12} weight={600}>{t('explode.amount')}</Text>
              <Button onClick={studio.resetOrbit} size={'small'} variant={'outline'}>{t('explode.reset')}</Button>
            </Flexbox>
            <Slider
              data-explode-amount=""
              max={100}
              min={0}
              onChange={(v) => studio.setExplodeAmount(v / 100)}
              step={1}
              unit={'%'}
              value={Math.round(s.explodeAmount * 100)}
            />
            <Text fontSize={11} type={'secondary'}>{t('explode.tip')}</Text>
          </div>
        )}
      </Flexbox>

      <div className={styles.topPopDivider} />

      <Flexbox data-testid="framing" gap={6} title={t('framing.hint')}>
        <Text fontSize={11} style={{ paddingInline: 6 }} type={'secondary'} weight={600}>
          {t('top.framing')}
        </Text>
        <Segmented
          block
          disabled={!s.model}
          onChange={(v) => studio.setFraming(v as Framing)}
          options={[
            { label: t('framing.full'), value: 'full' },
            { label: t('framing.half'), value: 'half' },
          ]}
          size={'small'}
          value={s.framing}
        />
      </Flexbox>

      <Flexbox data-testid="stage-bg" gap={6}>
        <Text fontSize={11} style={{ paddingInline: 6 }} type={'secondary'} weight={600}>
          {t('stageBg')}
        </Text>
        <Segmented
          block
          onChange={(v) => studio.setStageBg(v as StageBg)}
          options={STAGE_BGS.map((bg) => ({ label: t(`stageBg.${bg}`), value: bg }))}
          size={'small'}
          value={s.stageBg}
        />
      </Flexbox>
    </Flexbox>
  );

  const touchPopover = (
    <Flexbox gap={8} style={{ minWidth: 216 }}>
      <Flexbox gap={4}>
        <label
          aria-disabled={!s.model}
          className={styles.topPopRow}
          style={!s.model ? { cursor: 'not-allowed', opacity: 0.45 } : undefined}
          title={t('touch.tryHint')}
        >
          <Flexbox align={'center'} gap={6} horizontal>
            <Hand size={14} />
            <Text fontSize={12}>{t('touch.try')}</Text>
          </Flexbox>
          <Switch
            checked={s.touch}
            data-testid="touch-try"
            disabled={!s.model}
            onChange={(checked) => studio.setTouch(checked)}
            size={'small'}
          />
        </label>
        <label
          aria-disabled={!s.model || !s.touch}
          className={styles.topPopRow}
          style={!s.model || !s.touch ? { cursor: 'not-allowed', opacity: 0.45 } : undefined}
          title={audioReady ? t('touch.voiceHint') : t('touch.noAudio')}
        >
          <Flexbox align={'center'} gap={6} horizontal>
            <Volume2 size={14} />
            <Text fontSize={12}>{t('touch.voice')}</Text>
          </Flexbox>
          <Switch
            checked={audioReady && s.touchVoice}
            data-testid="touch-voice"
            disabled={!s.model || !s.touch}
            onChange={(checked) => {
              if (audioReady) studio.setTouchVoice(checked);
              else { setTouchOpen(false); setSetup(true); }
            }}
            size={'small'}
          />
        </label>
      </Flexbox>
      <div className={styles.topPopDivider} />
      <Flexbox gap={6}>
        {(['touch', 'voice'] as const).map((tab) => (
          <Button
            block
            disabled={!s.model}
            key={tab}
            onClick={() => {
              setTouchOpen(false);
              window.dispatchEvent(tab === 'voice' ? new CustomEvent('studio:edit-voice') : new CustomEvent('studio:tab', { detail: tab }));
            }}
            size={'small'}
            variant={'outline'}
          >
            {t(tab === 'touch' ? 'touch.edit' : 'touch.editVoice')}
          </Button>
        ))}
      </Flexbox>
    </Flexbox>
  );

  return (
    <Flexbox className={styles.top} data-top="" horizontal>
      {/* Island 1: Canvas view dropdown + icon-only reset & snapshot */}
      <div className={styles.topIsland} data-top-island="view">
        <Popover
          content={viewPopover}
          onOpenChange={setViewOpen}
          open={viewOpen}
          placement={'bottomLeft'}
          trigger={'click'}
        >
          <Button
            data-active={viewOpen || viewActive ? '' : undefined}
            data-testid="view-menu"
            shape={'round'}
            size={'small'}
            style={{ position: 'relative' }}
            variant={'text'}
          >
            <Eye size={14} />
            {t('top.view')}
            <ChevronDown size={12} style={{ opacity: 0.7 }} />
            {viewActive && <span aria-hidden className={styles.topDot} data-testid="view-active-dot" />}
          </Button>
        </Popover>
        <div aria-hidden className={styles.topSep} />
        <Tooltip title={t('resetView')}>
          <Button
            aria-label={t('resetView')}
            data-icon-only=""
            data-toggle="view"
            icon={RotateCcw}
            onClick={studio.fitView}
            shape={'round'}
            size={'small'}
            variant={'text'}
          />
        </Tooltip>
        <Tooltip title={t('snapshot')}>
          <Button
            aria-label={t('snapshot')}
            data-icon-only=""
            data-testid="snapshot"
            disabled={!s.model}
            icon={Camera}
            onClick={() => void studio.takeSnapshot()}
            shape={'round'}
            size={'small'}
            variant={'text'}
          />
        </Tooltip>
      </div>

      {/* Island 2: Global asset libraries & host slot (e.g. Creator Workshop) */}
      <div className={styles.topIsland} data-top-island="library">
        <Button
          data-testid="gallery-open"
          icon={Images}
          onClick={() => window.dispatchEvent(new CustomEvent('studio:gallery'))}
          shape={'round'}
          size={'small'}
          variant={'text'}
        >
          {t('tab.works')}
        </Button>
        {hasVoiceLibrary() && (
          <Button
            data-testid="voices-open"
            icon={AudioLines}
            onClick={() => window.dispatchEvent(new CustomEvent('studio:voices'))}
            shape={'round'}
            size={'small'}
            variant={'text'}
          >
            {t('tab.voices')}
          </Button>
        )}
        {slots.topBar}
      </div>

      {/* Island 3: Touch playtest & save status */}
      <div className={styles.topIsland} data-top-island="project">
        <Popover
          content={touchPopover}
          onOpenChange={setTouchOpen}
          open={touchOpen}
          placement={'bottomRight'}
          trigger={'click'}
        >
          <Button
            data-active={touchOpen ? '' : undefined}
            data-testid="touch-menu"
            disabled={!s.model}
            shape={'round'}
            size={'small'}
            variant={'text'}
          >
            <Hand size={14} />
            {t('tab.touch')}
            <ChevronDown size={12} style={{ opacity: 0.7 }} />
          </Button>
        </Popover>
        {showSaveSlot && <div aria-hidden className={styles.topSep} />}
        {canSave ? (
          <>
            <Button
              data-primary={saveState.primary ? '' : undefined}
              data-saved={saveState.saved ? '' : undefined}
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
              variant={saveState.primary ? 'primary' : 'text'}
            >
              {s.saving
                ? s.saving.total > 0
                  ? t(saveState.labelKey).replace('{done}', String(s.saving.done)).replace('{total}', String(s.saving.total))
                  : t(s.saving.auto ? 'proj.autoSavingIdle' : 'proj.savingIdle')
                : t(saveState.labelKey)}
            </Button>
            <NameModal
              busy={!!s.saving}
              initial={s.model!.name}
              note
              onClose={() => setNaming(false)}
              onOk={(name, note) => { void studio.saveProject(name, note).then((ok) => ok && setNaming(false)); }}
              open={naming}
              title={t('proj.save')}
            />
          </>
        ) : (
          showSignInSave && (
            <Button
              data-primary={s.unsaved ? '' : undefined}
              data-testid="signin-to-save"
              icon={LogIn}
              onClick={() => { saveSignInIntent({}); location.href = signInUrl(location.pathname + location.search); }}
              shape={'round'}
              size={'small'}
              title={t('proj.signInToSaveHint')}
              variant={s.unsaved ? 'primary' : 'text'}
            >
              {t('proj.signInToSave')}
            </Button>
          )
        )}
      </div>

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
    </Flexbox>
  );
}

import { Button, Flexbox, Modal, Popover, Segmented, Text, Tooltip } from '@lobehub/ui';
import { AudioLines, Box, Camera, Check, ChevronDown, ChevronRight, Grid3x3, Hand, Images, LogIn, PersonStanding, RotateCcw, Save, ShieldCheck, Sparkles, UserRound, Volume2, VolumeX, Wallpaper } from 'lucide-react';
import { useRef, useState } from 'react';

import type { Framing } from '../../core/framing.ts';
import type { VoicePresetId } from '../../core/voicePresets.ts';
import { isInsufficientCredits } from '../../lib/billing.ts';
import { saveSignInIntent } from '../../lib/signInIntent.ts';
import { estimateSpeechCost, formatSpeechUsd } from '../../lib/voiceCost.ts';
import { hasVoiceLibrary, NotSignedInError, signInUrl } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { t } from '../i18n.ts';
import { hasVoiceAudio, usePack } from '../packDraft.ts';
import { STAGE_BGS, type Snapshot, type StageBg } from '../runtime.ts';
import { useSlots } from '../slots.tsx';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { useTtsPricing } from '../useTtsPricing.ts';
import { openVoiceEditor, pickQuickTouchSampleLines, resolveBoundVoice } from '../voiceGuidance.ts';
import { TopBarSkeleton, useBooting } from './LoadingSkeleton.tsx';
import { NameModal } from './NameModal.tsx';
import { ProductionQaModal } from './ProductionQaModal.tsx';
import { VoiceProgressBar } from './pack/VoiceProgressBar.tsx';
import { CreditNotice } from './workbench/CreditNotice.tsx';
import { InlineSignInBar } from './workbench/Gate.tsx';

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

export function nextFraming(current: Framing): Framing {
  return current === 'half' ? 'full' : 'half';
}

export interface VoiceButtonState {
  active: boolean;
  disabled: boolean;
  needsSetup: boolean;
  tooltipKey: 'stage.voiceOff' | 'stage.voiceOn' | 'touch.noAudio';
}

/** Independent stage voice toggle state; never gated by touch reaction state. */
export function voiceButtonState(
  s: Pick<Snapshot, 'model' | 'voice'>,
  audioReady: boolean,
): VoiceButtonState {
  const active = audioReady && s.voice;
  return {
    active,
    disabled: !s.model,
    needsSetup: !audioReady,
    tooltipKey: !audioReady ? 'touch.noAudio' : active ? 'stage.voiceOn' : 'stage.voiceOff',
  };
}

/** Chooses whether the stage voice setup modal guides TTS line generation for a bound custom voice or offers default packs. */
export function voiceSetupMode(
  preset: VoicePresetId | null,
  speech: { credit?: string; model?: string; provider?: string; voice?: string },
): 'bound' | 'default' {
  return resolveBoundVoice(preset, speech).custom ? 'bound' : 'default';
}

export function TopBar() {
  const studio = useStudio();
  const s = useSnapshot();
  const booting = useBooting();
  const packState = usePack(studio.pack);
  const audioReady = hasVoiceAudio(packState);
  const account = useAccount();
  const ttsPricing = useTtsPricing();
  const [bgOpen, setBgOpen] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const [setup, setSetup] = useState(false);
  const [showGenericFallback, setShowGenericFallback] = useState(false);
  const [billingError, setBillingError] = useState<unknown>(null);
  const [applying, setApplying] = useState<{ done: number; id: VoicePresetId; total: number } | null>(null);
  const [recording, setRecording] = useState<{
    done: number;
    spentUsd: number;
    stopping: boolean;
    total: number;
    totalUsd: number | undefined;
  } | null>(null);
  const cancelRecordRef = useRef(false);
  const lastRecordAction = useRef<(() => void) | null>(null);

  const boundVoice = resolveBoundVoice(studio.pack.presetOf(), packState.speech);
  const setupMode = voiceSetupMode(studio.pack.presetOf(), packState.speech);
  const missing = studio.pack.missingLines();
  const quickTouch = pickQuickTouchSampleLines(packState, s.touchTier, 6);
  const quickTouchEst = quickTouch.length > 0 ? estimateSpeechCost(quickTouch, packState.speech, ttsPricing) : undefined;
  const allTouchEst = missing.touch.length > 0 ? estimateSpeechCost(missing.touch, packState.speech, ttsPricing) : undefined;
  const setupBusy = !!applying || !!recording;

  const openSetupModal = () => {
    setShowGenericFallback(false);
    setBillingError(null);
    setSetup(true);
  };

  const applyVoice = async (id: VoicePresetId) => {
    const modelId = s.modelId;
    setApplying({ done: 0, id, total: 0 });
    try {
      await studio.pack.applyGeneric(
        id,
        (done, total) => setApplying({ done, id, total }),
        () => studio.getSnapshot().modelId === modelId,
      );
      if (hasVoiceAudio(studio.pack.get())) {
        studio.setVoice(true);
        studio.say(t('touch.ready'));
      } else studio.say(t('touch.unmatched'));
      setSetup(false);
    } catch (error) {
      studio.say(`${t('failed')}: ${(error as Error).message}`);
    } finally {
      setApplying(null);
    }
  };

  const recordBoundLines = async (lines: string[]) => {
    if (!account.user || !lines.length) return;
    const modelId = s.modelId;
    const speech = studio.pack.get().speech;
    const totalEst = estimateSpeechCost(lines, speech, ttsPricing);
    cancelRecordRef.current = false;
    lastRecordAction.current = () => { void recordBoundLines(lines); };
    setBillingError(null);
    setRecording({ done: 0, spentUsd: 0, stopping: false, total: lines.length, totalUsd: totalEst?.usd });
    let recordedNow = 0;
    let spentUsd = 0;
    try {
      for (const [i, line] of lines.entries()) {
        if (cancelRecordRef.current || studio.getSnapshot().modelId !== modelId) break;
        await studio.pack.generateLine(line);
        recordedNow += 1;
        spentUsd += estimateSpeechCost(line, speech, ttsPricing)?.usd ?? 0;
        setRecording((cur) => (cur ? { ...cur, done: i + 1, spentUsd } : null));
      }
      if (studio.getSnapshot().modelId === modelId && hasVoiceAudio(studio.pack.get())) {
        studio.setVoice(true);
        studio.say(
          cancelRecordRef.current
            ? t('voice.recordingStopped').replace('{n}', String(recordedNow))
            : t('touch.ready'),
        );
        setSetup(false);
      }
      if (recordedNow > 0) void account.refreshBilling();
    } catch (error) {
      if (recordedNow > 0 && studio.getSnapshot().modelId === modelId && hasVoiceAudio(studio.pack.get())) {
        studio.setVoice(true);
      }
      if (error instanceof NotSignedInError) {
        account.expire();
      } else if (isInsufficientCredits(error)) {
        setBillingError(error);
        void account.refreshBilling();
      } else {
        studio.say(`${t('failed')}: ${(error as Error).message}`);
      }
    } finally {
      cancelRecordRef.current = false;
      setRecording(null);
    }
  };

  const stopRecording = () => {
    cancelRecordRef.current = true;
    setRecording((cur) => (cur ? { ...cur, stopping: true } : null));
  };

  const [naming, setNaming] = useState(false);
  const slots = useSlots();
  const canSave = !!s.model && !!account.user;
  const showSignInSave = !canSave && !!s.model && account.session !== 'loading';
  const showSaveSlot = canSave || showSignInSave;
  const saveState = saveButtonState(s);
  const voiceState = voiceButtonState(s, audioReady);
  const framingLabel = `${t('top.framing')} · ${t(`framing.${s.framing}`)}`;
  const stageBgLabel = `${t('stageBg')} · ${t(`stageBg.${s.stageBg}`)}`;

  if (booting) return <TopBarSkeleton />;

  const stageBgPopover = (
    <Flexbox data-testid="stage-bg-popover" gap={6}>
      <Text fontSize={11} style={{ paddingInline: 4 }} type={'secondary'} weight={600}>
        {t('stageBg')}
      </Text>
      <Segmented
        onChange={(v) => studio.setStageBg(v as StageBg)}
        options={STAGE_BGS.map((bg) => ({
          label: (
            <Flexbox align={'center'} gap={6} horizontal>
              <span aria-hidden className={styles.stageBgSwatch} data-stage-swatch={bg} />
              <span>{t(`stageBg.${bg}`)}</span>
            </Flexbox>
          ),
          value: bg,
        }))}
        size={'small'}
        value={s.stageBg}
      />
    </Flexbox>
  );

  return (
    <Flexbox className={styles.top} data-top="" horizontal>
      {/* Island 1: Labeled view controls (framing, stage bg, 3D explode) + icon-only mesh, reset, snapshot & QA */}
      <div className={styles.topIsland} data-top-island="view">
        <Tooltip title={framingLabel}>
          <Button
            aria-label={framingLabel}
            data-framing={s.framing}
            data-testid="framing"
            disabled={!s.model}
            icon={s.framing === 'half' ? UserRound : PersonStanding}
            onClick={() => studio.setFraming(nextFraming(s.framing))}
            shape={'round'}
            size={'small'}
            variant={'text'}
          >
            {t(`framing.${s.framing}`)}
          </Button>
        </Tooltip>
        <Popover
          content={stageBgPopover}
          onOpenChange={setBgOpen}
          open={bgOpen}
          placement={'bottom'}
          trigger={'click'}
        >
          <Tooltip open={bgOpen ? false : undefined} title={stageBgLabel}>
            <Button
              aria-expanded={bgOpen}
              aria-haspopup="dialog"
              aria-label={stageBgLabel}
              data-active={bgOpen ? '' : undefined}
              data-stage-bg={s.stageBg}
              data-testid="stage-bg"
              icon={Wallpaper}
              shape={'round'}
              size={'small'}
              variant={'text'}
            >
              {t('stageBg.short')}
            </Button>
          </Tooltip>
        </Popover>
        <Tooltip title={t('explode.hint')}>
          <Button
            aria-pressed={s.explode}
            data-active={s.explode ? '' : undefined}
            data-toggle="explode"
            disabled={!s.model}
            icon={Box}
            onClick={() => studio.setExplode(!s.explode)}
            shape={'round'}
            size={'small'}
            variant={'text'}
          >
            {t('explode.btn')}
          </Button>
        </Tooltip>
        <div aria-hidden className={styles.topSep} />
        <Tooltip title={t('meshBtn')}>
          <Button
            aria-label={t('meshBtn')}
            aria-pressed={s.mesh}
            data-active={s.mesh ? '' : undefined}
            data-icon-only=""
            data-toggle="mesh"
            icon={Grid3x3}
            onClick={() => studio.setMesh(!s.mesh)}
            shape={'round'}
            size={'small'}
            variant={'text'}
          />
        </Tooltip>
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
        <Tooltip title={t('prodQa.openBtn')}>
          <Button
            aria-label={t('prodQa.openBtn')}
            data-icon-only=""
            data-testid="topbar-prod-qa"
            disabled={!s.model}
            icon={ShieldCheck}
            onClick={() => setQaOpen(true)}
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

      {/* Island 3: Independent touch reaction & stage voice toggles + save status */}
      <div className={styles.topIsland} data-top-island="project">
        <Tooltip title={s.touch ? t('touch.tryOn') : t('touch.tryOff')}>
          <Button
            aria-label={t('touch.try')}
            aria-pressed={s.touch}
            data-active={s.touch ? '' : undefined}
            data-icon-only=""
            data-testid="touch-try"
            disabled={!s.model}
            icon={Hand}
            onClick={() => studio.setTouch(!s.touch)}
            shape={'round'}
            size={'small'}
            variant={'text'}
          />
        </Tooltip>
        <Tooltip title={t(voiceState.tooltipKey)}>
          <Button
            aria-label={t('touch.voice')}
            aria-pressed={voiceState.active}
            data-active={voiceState.active ? '' : undefined}
            data-icon-only=""
            data-testid="stage-voice"
            disabled={voiceState.disabled}
            icon={voiceState.active ? Volume2 : VolumeX}
            onClick={() => (voiceState.needsSetup ? openSetupModal() : studio.setVoice(!s.voice))}
            shape={'round'}
            size={'small'}
            variant={'text'}
          />
        </Tooltip>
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

      <ProductionQaModal
        onClose={() => setQaOpen(false)}
        onTouchUpPart={(id) => window.dispatchEvent(new CustomEvent('studio:paint-part', { detail: id }))}
        open={qaOpen}
      />

      <Modal
        closable={!setupBusy}
        footer={null}
        onCancel={() => { if (!setupBusy) setSetup(false); }}
        open={setup}
        title={setupMode === 'bound' ? t('voice.setupBoundTitle') : t('touch.setup')}
        width={420}
      >
        {setupMode === 'bound' ? (
          <Flexbox data-testid="voice-setup-bound-modal" gap={12}>
            <Text>{t('voice.setupBoundHint').replace('{voice}', boundVoice.label)}</Text>
            <InlineSignInBar intent={{ tab: 'voice' }} messageKey="wb.signInInlineVoice" />
            {!!billingError && <CreditNotice error={billingError} onRetry={lastRecordAction.current ?? undefined} />}

            {quickTouch.length > 0 && (
              <Button
                block
                data-testid="setup-quick-record"
                disabled={setupBusy || !account.user}
                icon={Sparkles}
                onClick={() => void recordBoundLines(quickTouch)}
                variant={'primary'}
              >
                {quickTouchEst
                  ? t('voice.quickRecordWithCost')
                    .replace('{n}', String(quickTouch.length))
                    .replace('{usd}', formatSpeechUsd(quickTouchEst.usd))
                  : t('voice.quickRecordShort').replace('{n}', String(quickTouch.length))}
              </Button>
            )}

            {missing.touch.length > quickTouch.length && (
              <Button
                block
                data-testid="setup-touch-record"
                disabled={setupBusy || !account.user}
                onClick={() => void recordBoundLines(missing.touch)}
              >
                {allTouchEst
                  ? t('voice.recordTouchAllWithCost')
                    .replace('{n}', String(missing.touch.length))
                    .replace('{usd}', formatSpeechUsd(allTouchEst.usd))
                  : t('voice.recordTouchAll').replace('{n}', String(missing.touch.length))}
              </Button>
            )}

            {recording && (
              <VoiceProgressBar
                cancelLabel={recording.stopping ? t('voice.stoppingRecording') : t('voice.stopRecording')}
                canceling={recording.stopping}
                detail={
                  recording.totalUsd !== undefined
                    ? t('voice.batchProgressCost')
                      .replace('{spent}', formatSpeechUsd(recording.spentUsd))
                      .replace('{total}', formatSpeechUsd(recording.totalUsd))
                    : undefined
                }
                done={recording.done}
                label={t('pack.recordingLabel')}
                onCancel={stopRecording}
                testId="touch-voice-progress"
                total={recording.total}
              />
            )}

            <Button
              block
              data-testid="setup-open-voice-todo"
              disabled={setupBusy}
              onClick={() => {
                setSetup(false);
                openVoiceEditor('todo');
              }}
            >
              {t('voice.openTodoPanel')}
            </Button>

            <Flexbox gap={8} style={{ paddingTop: 2 }}>
              <Button
                data-testid="setup-generic-fallback-toggle"
                disabled={setupBusy}
                icon={showGenericFallback ? ChevronDown : ChevronRight}
                onClick={() => setShowGenericFallback((v) => !v)}
                size={'small'}
                style={{ alignSelf: 'flex-start', paddingInline: 4 }}
                variant={'text'}
              >
                {t('voice.fallbackGenericToggle')}
              </Button>
              {showGenericFallback && (
                <Flexbox data-testid="setup-generic-fallback" gap={8}>
                  <Text fontSize={12} type={'secondary'}>
                    {t('voice.fallbackGenericWarn').replace('{voice}', boundVoice.label)}
                  </Text>
                  <Flexbox gap={8} horizontal>
                    <Button block disabled={setupBusy} loading={applying?.id === 'female'} onClick={() => void applyVoice('female')} size={'small'}>
                      {t('pack.applyFemale')}
                    </Button>
                    <Button block disabled={setupBusy} loading={applying?.id === 'male'} onClick={() => void applyVoice('male')} size={'small'}>
                      {t('pack.applyMale')}
                    </Button>
                  </Flexbox>
                  {applying && (
                    <VoiceProgressBar
                      done={applying.done}
                      label={t(applying.id === 'female' ? 'pack.applyingFemale' : 'pack.applyingMale')}
                      testId="touch-voice-progress"
                      total={applying.total}
                    />
                  )}
                </Flexbox>
              )}
            </Flexbox>
          </Flexbox>
        ) : (
          <Flexbox data-testid="voice-setup-default-modal" gap={14}>
            <Text>{t('touch.setupHint')}</Text>
            <Flexbox gap={8} horizontal>
              <Button block disabled={!!applying} loading={applying?.id === 'female'} onClick={() => void applyVoice('female')}>{t('pack.applyFemale')}</Button>
              <Button block disabled={!!applying} loading={applying?.id === 'male'} onClick={() => void applyVoice('male')}>{t('pack.applyMale')}</Button>
            </Flexbox>
            <Button disabled={!!applying} onClick={() => { setSetup(false); openVoiceEditor(); }}>{t('touch.editVoice')}</Button>
            {applying && (
              <VoiceProgressBar
                done={applying.done}
                label={t(applying.id === 'female' ? 'pack.applyingFemale' : 'pack.applyingMale')}
                testId="touch-voice-progress"
                total={applying.total}
              />
            )}
          </Flexbox>
        )}
      </Modal>
    </Flexbox>
  );
}

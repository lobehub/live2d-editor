import { ActionIcon, Button, Flexbox, Input, Segmented, Tag, Text, TextArea, Tooltip, createStaticStyles } from '@lobehub/ui';
import { ChevronRight, Download, Loader2, Mic, Play, Sparkles, Square, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import type { VoicePresetId } from '../../../core/voicePresets.ts';
import { isInsufficientCredits } from '../../../lib/billing.ts';
import {
  estimateSpeechCost,
  formatRatePer1kCharsUsd,
  formatSpeechUsd,
  resolveSpeechModel,
  ttsRatePerMillionCharsUsd,
} from '../../../lib/voiceCost.ts';
import { hasVoiceClone, hasVoiceLibrary, NotSignedInError } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { hasVoiceAudio, usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { useTtsPricing } from '../../useTtsPricing.ts';
import { pickQuickTouchSampleLines, resolveBoundVoice } from '../../voiceGuidance.ts';
import { PanelBlock } from '../PanelBlock.tsx';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { InlineSignInBar } from '../workbench/Gate.tsx';
import { VoiceLibraryView } from './VoiceLibraryView.tsx';
import { VoiceProgressBar } from './VoiceProgressBar.tsx';

const extOf = (name: string): 'mp3' | 'ogg' | 'wav' | null => {
  const e = name.split('.').pop()?.toLowerCase();
  return e === 'mp3' || e === 'ogg' || e === 'wav' ? e : null;
};

const voiceStyles = createStaticStyles(({ css, cssVar }) => ({
  advChevron: css`
    transition: transform 150ms ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  advChevronOpen: css`
    transform: rotate(90deg);
  `,
  advToggle: css`
    cursor: pointer;

    display: flex;
    gap: 4px;
    align-items: center;

    width: fit-content;
    padding: 2px 4px;
    border: none;
    border-radius: ${cssVar.borderRadiusSM};

    background: transparent;
    font-size: 12px;
    color: ${cssVar.colorTextSecondary};
    transition: color 150ms ease, background-color 150ms ease;

    &:hover {
      background: ${cssVar.colorFillTertiary};
      color: ${cssVar.colorText};
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  divider: css`
    height: 1px;
    background: ${cssVar.colorBorderSecondary};
  `,
  lineRow: css`
    display: flex;
    gap: 6px;
    align-items: center;

    padding: 4px 6px;
    border-radius: ${cssVar.borderRadiusSM};
    transition: background-color 140ms ease;

    &:hover {
      background: ${cssVar.colorFillQuaternary};
    }
  `,
  lineRowPlaying: css`
    background: ${cssVar.colorPrimaryBg};

    &:hover {
      background: ${cssVar.colorPrimaryBg};
    }
  `,
  listScroll: css`
    display: flex;
    flex-direction: column;
    gap: 2px;

    max-height: 248px;
    overflow-y: auto;
    scrollbar-width: thin;
  `,
  num: css`
    font-variant-numeric: tabular-nums;
  `,
}));

interface BatchProgress {
  done: number;
  spentUsd: number;
  stopping: boolean;
  total: number;
  totalUsd: number | undefined;
}

export function VoicePane() {
  const studio = useStudio();
  const s = useSnapshot();
  const account = useAccount();
  const ttsPricing = useTtsPricing();
  const pack = studio.pack;
  const p = usePack(pack);
  const preset = pack.presetOf();
  const activeVoice = resolveBoundVoice(preset, p.speech);
  const todo = pack.missingLines();
  const todoAll = [...todo.touch, ...todo.preset];
  const todoCount = todoAll.length;

  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [billingError, setBillingError] = useState<unknown>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [linesTab, setLinesTab] = useState<'recorded' | 'todo'>(() =>
    p.lines.length === 0 && activeVoice.custom && todoCount > 0 ? 'todo' : 'recorded',
  );
  const [showAllTodo, setShowAllTodo] = useState(false);
  const lastAction = useRef<(() => void) | null>(null);
  const cancelBatchRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const clean = text.trim();

  // When a custom voice is bound (or another panel asks to focus pending lines), jump straight to 待录 when 0 lines exist.
  useEffect(() => {
    const onVoiceBound = () => {
      const state = pack.get();
      const missing = pack.missingLines();
      if (state.lines.length === 0 && (missing.touch.length > 0 || missing.preset.length > 0)) {
        setLinesTab('todo');
      }
    };
    const onEditVoice = (e: Event) => {
      const tab = (e as CustomEvent<{ tab?: 'recorded' | 'todo' } | undefined>).detail?.tab;
      if (tab === 'todo' || tab === 'recorded') setLinesTab(tab);
    };
    window.addEventListener('studio:voice-bound', onVoiceBound);
    window.addEventListener('studio:edit-voice', onEditVoice);
    return () => {
      window.removeEventListener('studio:voice-bound', onVoiceBound);
      window.removeEventListener('studio:edit-voice', onEditVoice);
    };
  }, [pack]);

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
      setLinesTab('recorded');
      if (hasVoiceAudio(pack.get()) && !studio.getSnapshot().voice) studio.setVoice(true);
      void account.refreshBilling();
    } catch (e) {
      handleAiError(e);
    } finally {
      setBusy(false);
    }
  };

  const visibleTodo = showAllTodo ? todoAll : todoAll.slice(0, 12);
  const quickTouch = pickQuickTouchSampleLines(p, s.touchTier, 6);

  const speechModel = resolveSpeechModel(p.speech);
  const ratePerMillion = ttsRatePerMillionCharsUsd(speechModel, ttsPricing);
  const singleCost = clean ? estimateSpeechCost(clean, p.speech, ttsPricing) : undefined;
  const quickTouchCost = quickTouch.length > 0 ? estimateSpeechCost(quickTouch, p.speech, ttsPricing) : undefined;
  const touchAllCost = todo.touch.length > 0 ? estimateSpeechCost(todo.touch, p.speech, ttsPricing) : undefined;
  const presetAllCost = todo.preset.length > 0 ? estimateSpeechCost(todo.preset, p.speech, ttsPricing) : undefined;

  const [batch, setBatch] = useState<BatchProgress | null>(null);
  const generateMany = async (lines: string[]) => {
    if (!account.user || !lines.length) return;
    const modelId = studio.getSnapshot().modelId;
    const totalEst = estimateSpeechCost(lines, p.speech, ttsPricing);
    cancelBatchRef.current = false;
    lastAction.current = () => { void generateMany(lines); };
    setBillingError(null);
    setBatch({ done: 0, spentUsd: 0, stopping: false, total: lines.length, totalUsd: totalEst?.usd });
    let recordedNow = 0;
    let spentUsd = 0;
    try {
      for (const [i, l] of lines.entries()) {
        if (cancelBatchRef.current || studio.getSnapshot().modelId !== modelId) break;
        await pack.generateLine(l);
        recordedNow += 1;
        spentUsd += estimateSpeechCost(l, p.speech, ttsPricing)?.usd ?? 0;
        setBatch((cur) => (cur ? { ...cur, done: i + 1, spentUsd } : null));
      }
      if (recordedNow > 0) {
        if (studio.getSnapshot().modelId === modelId && hasVoiceAudio(pack.get()) && !studio.getSnapshot().voice) {
          studio.setVoice(true);
        }
        if (cancelBatchRef.current) {
          studio.say(t('voice.recordingStopped').replace('{n}', String(recordedNow)));
        }
        void account.refreshBilling();
      }
    } catch (e) {
      if (recordedNow > 0 && studio.getSnapshot().modelId === modelId && hasVoiceAudio(pack.get()) && !studio.getSnapshot().voice) {
        studio.setVoice(true);
      }
      handleAiError(e);
    } finally {
      cancelBatchRef.current = false;
      setBatch(null);
    }
  };

  const stopBatch = () => {
    cancelBatchRef.current = true;
    setBatch((cur) => (cur ? { ...cur, stopping: true } : null));
  };

  const [applying, setApplying] = useState<{ done: number; id: VoicePresetId; total: number } | null>(null);
  const apply = async (id: VoicePresetId) => {
    setApplying({ done: 0, id, total: 0 });
    try {
      const n = await pack.applyGeneric(id, (done, total) => setApplying({ done, id, total }));
      setLinesTab('recorded');
      studio.say(t('pack.applied').replace('{n}', String(n)));
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setApplying(null);
    }
  };

  const hasCustomSpeech = !preset && !!(p.speech.model || p.speech.voice);

  const upload = (f: File) => {
    const ext = extOf(f.name);
    if (!ext) return studio.say(t('pack.audioType'));
    pack.addLine(clean || f.name.replace(/\.[^.]+$/, ''), f, ext);
    setText('');
    setLinesTab('recorded');
  };

  const showLibrarySection = hasVoiceLibrary() || hasVoiceClone();

  const batchCostParts: string[] = [];
  if (touchAllCost) {
    batchCostParts.push(
      t('voice.batchCostTouch')
        .replace('{n}', String(todo.touch.length))
        .replace('{usd}', formatSpeechUsd(touchAllCost.usd)),
    );
  }
  if (presetAllCost) {
    batchCostParts.push(
      t('voice.batchCostPreset')
        .replace('{n}', String(todo.preset.length))
        .replace('{usd}', formatSpeechUsd(presetAllCost.usd)),
    );
  }

  const batchProgressDetail = batch && batch.totalUsd !== undefined
    ? t('voice.batchProgressCost')
      .replace('{spent}', formatSpeechUsd(batch.spentUsd))
      .replace('{total}', formatSpeechUsd(batch.totalUsd))
    : undefined;

  return (
    <>
      {/* 1. 音色：当前状态 + 预设切换 / 一键导入语音包 + 我的声音库与克隆入口 */}
      <PanelBlock data-testid="voice-timbre-card" gap={10} padding={12}>
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'} weight={600}>{t('voice.timbreTitle')}</Text>
          <Tag
            color={activeVoice.custom ? 'blue' : undefined}
            data-testid="active-voice-tag"
            size={'small'}
            style={{ margin: 0, maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {activeVoice.label}
          </Tag>
        </Flexbox>

        <Segmented
          block
          data-testid="gen-voice"
          onChange={(v) => pack.setVoicePreset(v === 'default' ? null : (v as VoicePresetId))}
          options={[
            { label: t('pack.genVoice.default'), value: 'default' },
            { label: t('pack.genVoice.female'), value: 'female' },
            { label: t('pack.genVoice.male'), value: 'male' },
          ]}
          size={'small'}
          value={preset ?? 'default'}
        />

        <Flexbox gap={6} horizontal wrap={'wrap'}>
          <Tooltip title={t('voice.packTooltip')}>
            <Button
              data-testid="apply-female"
              disabled={!!applying}
              icon={Download}
              loading={applying?.id === 'female'}
              onClick={() => void apply('female')}
              size={'small'}
              style={{ flex: '1 1 116px' }}
            >
              {t('voice.packFemale')}
            </Button>
          </Tooltip>
          <Tooltip title={t('voice.packTooltip')}>
            <Button
              data-testid="apply-male"
              disabled={!!applying}
              icon={Download}
              loading={applying?.id === 'male'}
              onClick={() => void apply('male')}
              size={'small'}
              style={{ flex: '1 1 116px' }}
            >
              {t('voice.packMale')}
            </Button>
          </Tooltip>
        </Flexbox>

        {applying && (
          <VoiceProgressBar
            done={applying.done}
            label={t(applying.id === 'female' ? 'pack.applyingFemale' : 'pack.applyingMale')}
            testId="apply-voice-progress"
            total={applying.total}
          />
        )}

        {showLibrarySection && (
          <>
            <div className={voiceStyles.divider} />
            <Flexbox gap={8}>
              <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'} weight={600}>{t('voices.title')}</Text>
                {hasVoiceLibrary() && account.user && (
                  <Button
                    data-testid="voice-library-manage"
                    onClick={() => window.dispatchEvent(new CustomEvent('studio:voices', { detail: { mode: 'list' } }))}
                    size={'small'}
                    variant={'text'}
                  >
                    {t('voices.manage')}
                  </Button>
                )}
              </Flexbox>

              {hasVoiceLibrary() && account.user && <VoiceLibraryView compact />}

              {hasVoiceClone() && (
                <Button
                  block
                  data-testid="voice-open-clone"
                  icon={Mic}
                  onClick={() => window.dispatchEvent(new CustomEvent('studio:voices', { detail: { mode: 'clone' } }))}
                  size={'small'}
                >
                  {t('voice.cloneOpen')}
                </Button>
              )}
            </Flexbox>
          </>
        )}
      </PanelBlock>

      {/* 2. 配音：输入台词即生成（唯一 primary CTA）或上传录音，高级参数默认折叠 */}
      <PanelBlock data-testid="voice-speak-card" gap={8} padding={12}>
        <Flexbox gap={2}>
          <Text fontSize={12} type={'secondary'} weight={600}>{t('voice.speakTitle')}</Text>
          <Text fontSize={11} type={'secondary'}>{t('voice.speakHint')}</Text>
        </Flexbox>

        <InlineSignInBar intent={{ tab: 'voice' }} messageKey="wb.signInInlineVoice" />
        {!!billingError && <CreditNotice error={billingError} onRetry={lastAction.current ?? undefined} />}

        <TextArea
          autoSize={{ maxRows: 4, minRows: 2 }}
          data-testid="voice-text"
          onChange={(e) => setText(e.target.value)}
          placeholder={t('pack.linePlaceholder')}
          value={text}
        />

        <Flexbox gap={6} horizontal wrap={'wrap'}>
          <Button
            data-testid="voice-generate"
            disabled={!clean || busy || !account.user}
            icon={busy ? Loader2 : Sparkles}
            loading={busy}
            onClick={() => void generate()}
            size={'small'}
            style={{ flex: '1 1 120px' }}
            variant={'primary'}
          >
            {t('pack.generate')}
          </Button>
          <Button
            data-testid="voice-upload"
            icon={Upload}
            onClick={() => fileRef.current?.click()}
            size={'small'}
          >
            {t('pack.upload')}
          </Button>
        </Flexbox>

        {(singleCost || ratePerMillion !== undefined) && (
          <Text className={voiceStyles.num} data-testid="voice-speak-cost" fontSize={11} type={'secondary'}>
            {singleCost
              ? t('voice.speakCostLine')
                .replace('{voice}', activeVoice.label)
                .replace('{usd}', formatSpeechUsd(singleCost.usd))
                .replace('{chars}', String(singleCost.chars))
              : t('voice.speakCostRate')
                .replace('{voice}', activeVoice.label)
                .replace('{usd}', formatRatePer1kCharsUsd(ratePerMillion!))}
          </Text>
        )}

        <button
          aria-expanded={showAdvanced}
          className={voiceStyles.advToggle}
          data-testid="voice-advanced-toggle"
          onClick={() => setShowAdvanced((v) => !v)}
          type="button"
        >
          <ChevronRight
            className={[voiceStyles.advChevron, showAdvanced ? voiceStyles.advChevronOpen : ''].filter(Boolean).join(' ')}
            size={13}
          />
          <span>{t('voice.advanced')}</span>
          {hasCustomSpeech && !showAdvanced && (
            <Tag size={'small'} style={{ margin: 0 }}>{p.speech.model || p.speech.voice}</Tag>
          )}
        </button>

        {showAdvanced && (
          <Flexbox data-testid="voice-advanced-fields" gap={6}>
            <Input
              onChange={(e) => pack.setSpeech({ ...p.speech, model: e.target.value.trim() || undefined })}
              placeholder={t('pack.model')}
              size={'small'}
              value={p.speech.model ?? ''}
            />
            <Input
              onChange={(e) => pack.setSpeech({ ...p.speech, voice: e.target.value.trim() || undefined })}
              placeholder={t('pack.voice')}
              size={'small'}
              value={p.speech.voice ?? ''}
            />
          </Flexbox>
        )}

        <input
          accept=".mp3,.ogg,.wav,audio/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload(f);
            e.target.value = '';
          }}
          ref={fileRef}
          type="file"
        />
      </PanelBlock>

      {/* 3. 台词：已录 / 待录单区切换，避免两段长列表占满侧边栏 */}
      <PanelBlock data-testid="voice-lines-card" gap={8} padding={12}>
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'} weight={600}>{t('voice.linesTitle')}</Text>
          <Segmented
            className={voiceStyles.num}
            data-testid="voice-lines-tab"
            onChange={(v) => setLinesTab(v as 'recorded' | 'todo')}
            options={[
              { label: t('voice.tabRecorded').replace('{n}', String(p.lines.length)), value: 'recorded' },
              { label: t('voice.tabTodo').replace('{n}', String(todoCount)), value: 'todo' },
            ]}
            size={'small'}
            value={linesTab}
          />
        </Flexbox>

        {linesTab === 'recorded' ? (
          p.lines.length === 0 ? (
            activeVoice.custom && todoCount > 0 ? (
              <Flexbox data-testid="voice-bound-empty-guide" gap={8}>
                <Text fontSize={12} type={'secondary'}>
                  {t('voice.recordedEmptyBound').replace('{voice}', activeVoice.label)}
                </Text>
                <Button
                  block
                  icon={Sparkles}
                  onClick={() => setLinesTab('todo')}
                  size={'small'}
                  variant={'primary'}
                >
                  {t('voice.goRecordTodo').replace('{voice}', activeVoice.label)}
                </Button>
              </Flexbox>
            ) : (
              <Text fontSize={12} type={'secondary'}>{t('voice.recordedEmpty')}</Text>
            )
          ) : (
            <div className={voiceStyles.listScroll}>
              {p.lines.map((l) => {
                const isPlaying = p.playing === l.id;
                return (
                  <div
                    className={[voiceStyles.lineRow, isPlaying ? voiceStyles.lineRowPlaying : ''].filter(Boolean).join(' ')}
                    data-testid="voice-line"
                    key={l.id}
                  >
                    <ActionIcon
                      aria-label={isPlaying ? t('pack.cloneStop') : t('pack.play')}
                      icon={isPlaying ? Square : Play}
                      onClick={() => (isPlaying ? pack.stop() : void studio.playVoiceLine(l.id))}
                      size={'small'}
                      title={isPlaying ? t('pack.cloneStop') : t('pack.play')}
                    />
                    <Text ellipsis={{ rows: 1 }} fontSize={13} style={{ flex: 1, minWidth: 0 }} title={l.text}>
                      {l.text}
                    </Text>
                    <ActionIcon
                      aria-label={t('pack.remove')}
                      icon={Trash2}
                      onClick={() => pack.removeLine(l.id)}
                      size={'small'}
                      title={t('pack.remove')}
                    />
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <>
            {todoCount === 0 ? (
              <Text fontSize={12} type={'secondary'}>{t('voice.todoEmpty')}</Text>
            ) : (
              <>
                {p.lines.length === 0 && activeVoice.custom && quickTouch.length > 0 && (
                  <Button
                    block
                    className={voiceStyles.num}
                    data-testid="voice-quick-record"
                    disabled={!!batch || !account.user}
                    icon={Sparkles}
                    onClick={() => void generateMany(quickTouch)}
                    size={'small'}
                    variant={'primary'}
                  >
                    {quickTouchCost
                      ? t('voice.quickRecordWithCost')
                        .replace('{n}', String(quickTouch.length))
                        .replace('{usd}', formatSpeechUsd(quickTouchCost.usd))
                      : t('voice.quickRecordShort').replace('{n}', String(quickTouch.length))}
                  </Button>
                )}

                <Flexbox gap={6} horizontal wrap={'wrap'}>
                  <Button
                    className={voiceStyles.num}
                    disabled={!todo.touch.length || !!batch || !account.user}
                    onClick={() => void generateMany(todo.touch)}
                    size={'small'}
                    style={{ flex: '1 1 110px' }}
                  >
                    {t('voice.recordTouchShort').replace('{n}', String(todo.touch.length))}
                  </Button>
                  <Button
                    className={voiceStyles.num}
                    disabled={!todo.preset.length || !!batch || !account.user}
                    onClick={() => void generateMany(todo.preset)}
                    size={'small'}
                    style={{ flex: '1 1 110px' }}
                  >
                    {t('voice.recordPresetShort').replace('{n}', String(todo.preset.length))}
                  </Button>
                </Flexbox>

                {batchCostParts.length > 0 && (
                  <Text className={voiceStyles.num} data-testid="voice-batch-cost" fontSize={11} type={'secondary'}>
                    {t('voice.batchCostEstimate').replace('{parts}', batchCostParts.join(' · '))}
                  </Text>
                )}

                {batch && (
                  <VoiceProgressBar
                    cancelLabel={batch.stopping ? t('voice.stoppingRecording') : t('voice.stopRecording')}
                    canceling={batch.stopping}
                    detail={batchProgressDetail}
                    done={batch.done}
                    label={t('pack.recordingLabel')}
                    onCancel={stopBatch}
                    testId="record-voice-progress"
                    total={batch.total}
                  />
                )}

                <div className={voiceStyles.listScroll}>
                  {visibleTodo.map((l) => (
                    <div className={voiceStyles.lineRow} key={l}>
                      <Text ellipsis={{ rows: 1 }} fontSize={13} style={{ flex: 1, minWidth: 0 }} title={l} type={'secondary'}>
                        {l}
                      </Text>
                      <ActionIcon
                        aria-label={t('pack.generate')}
                        disabled={!!batch || !account.user}
                        icon={Sparkles}
                        onClick={() => void generateMany([l])}
                        size={'small'}
                        title={t('pack.generate')}
                      />
                    </div>
                  ))}
                  {!showAllTodo && todoCount > 12 && (
                    <Button
                      block
                      onClick={() => setShowAllTodo(true)}
                      size={'small'}
                      variant={'text'}
                    >
                      {t('voice.showMore').replace('{n}', String(todoCount - 12))}
                    </Button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </PanelBlock>
    </>
  );
}

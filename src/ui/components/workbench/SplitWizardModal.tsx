import { Button, Flexbox, Modal, Tag, Text, Tooltip } from '@lobehub/ui';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  Loader2,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
} from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import { CREDITS_PER_DOLLAR, formatCredits, formatUsd, imageCredits } from '../../../lib/imageCost.ts';
import {
  backboneTierCredits,
  backboneTierExpressions,
  layerResolution,
  TIERS,
  tierCredits,
  tierImages,
  type Tier,
} from '../../../lib/splitPlan.ts';
import { useAccount } from '../../account.tsx';
import { partLabel, t } from '../../i18n.ts';
import type { BackboneLayerItem, BackboneStage, SplitLayerState, SplitMode, SplitSession } from '../../splitSession.ts';
import { useSnapshot } from '../../store.tsx';
import { styles } from '../../styles.ts';
import { LayerPreviewModal, type PreviewLayerItem, PreviewThumbButton } from '../LayerPreviewModal.tsx';
import { CreditNotice } from './CreditNotice.tsx';
import type { Workbench } from './useWorkbench.ts';

export type WizardTarget = 'character' | 'look' | 'replace';

const PREF_MODE_KEY = 'l2d.split.mode';
const PREF_TIER_KEY = 'l2d.split.tier';

const STAGE_PROGRESS: Record<BackboneStage, number> = {
  assembling: 94,
  done: 100,
  downloading: 82,
  error: 0,
  idle: 8,
  queued: 24,
  running: 62,
  uploading: 12,
};

function readPrefMode(): SplitMode {
  try {
    const v = window.localStorage.getItem(PREF_MODE_KEY);
    if (v === 'backbone' || v === 'layers') return v;
  } catch {
    // ignore storage errors
  }
  return 'backbone';
}

function readPrefTier(): Tier['id'] {
  try {
    const v = window.localStorage.getItem(PREF_TIER_KEY);
    if (v === 'standard' || v === 'fine' || v === 'ultra') return v;
  } catch {
    // ignore storage errors
  }
  return 'standard';
}

function savePrefs(mode: SplitMode, tier: Tier['id']): void {
  try {
    window.localStorage.setItem(PREF_MODE_KEY, mode);
    window.localStorage.setItem(PREF_TIER_KEY, tier);
  } catch {
    // ignore storage errors
  }
}

function layerDisplayLabel(layer: SplitLayerState, lang: string): string {
  if (layer.label || layer.labelZh) return lang === 'zh' ? (layer.labelZh || layer.label!) : (layer.label || layer.labelZh!);
  return t(`layer.${layer.id}`);
}

function backboneLayerLabel(item: BackboneLayerItem, lang: string): string {
  if (lang === 'zh' && item.nameZh && item.nameZh !== item.id) return item.nameZh;
  if (lang !== 'zh' && item.name && item.name !== item.id) return item.name;
  return partLabel(item.id);
}

function tierShortLabel(id: Tier['id']): string {
  return t(`split.tier.${id}`).replace(/\s*[（(].*[）)]/, '');
}

function StepPill({ active, done, index, label }: { active: boolean; done: boolean; index: number; label: string }) {
  return (
    <Flexbox align={'center'} gap={6} horizontal style={{ opacity: active || done ? 1 : 0.48 }}>
      <span
        style={{
          alignItems: 'center',
          background: done
            ? 'var(--lobe-color-success)'
            : active
              ? 'var(--lobe-color-primary)'
              : 'var(--lobe-color-fill-tertiary)',
          borderRadius: '50%',
          color: done || active ? 'var(--lobe-color-bg-layout)' : 'inherit',
          display: 'inline-flex',
          flex: 'none',
          fontSize: 11,
          fontWeight: 600,
          height: 20,
          justifyContent: 'center',
          width: 20,
        }}
      >
        {done ? <Check size={12} /> : index}
      </span>
      <Text fontSize={12} weight={active ? 600 : 400}>
        {label}
      </Text>
    </Flexbox>
  );
}

export interface SplitWizardModalProps {
  onCancel: () => void;
  onEnterEditor: (tab: 'control' | 'split') => void;
  onStart: (mode: SplitMode, tierId: Tier['id']) => void;
  open: boolean;
  session: SplitSession | null;
  started: boolean;
  target: WizardTarget;
  wb: Workbench;
}

/**
 * Pre-editor split workflow modal: after picking or generating an artwork, the user chooses
 * mode (See-through vs Nano Banana) and quality tier (Basic / Standard / Fine), watches live
 * progress, and then enters the editor for fine-grained re-splitting, touch-up and controls.
 */
export function SplitWizardModal(props: SplitWizardModalProps) {
  const { onCancel, onEnterEditor, open, session, started } = props;
  if (!open || !session) return null;
  const handleClose = () => {
    if (started) onEnterEditor('split');
    else onCancel();
  };
  return (
    <Modal
      destroyOnHidden
      footer={null}
      maskClosable={!started}
      onCancel={handleClose}
      open={open}
      title={t('wiz.title')}
      width={'min(880px, 94vw)'}
    >
      <WizardBody {...props} session={session} />
    </Modal>
  );
}

function WizardBody({
  onCancel,
  onEnterEditor,
  onStart,
  session,
  started,
  target,
  wb,
}: Omit<SplitWizardModalProps, 'open' | 'session'> & { session: SplitSession }) {
  const { lang } = useSnapshot();
  const account = useAccount();
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);

  const [selectedMode, setSelectedMode] = useState<SplitMode>(() => readPrefMode());
  const [selectedTier, setSelectedTier] = useState<Tier['id']>(() => readPrefTier());
  const [reconfiguring, setReconfiguring] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>(null);

  // Sync unavailable backbone gracefully once init completes
  useEffect(() => {
    if (snap.phase === 'ready' && !snap.backbone.available && selectedMode === 'backbone') {
      setSelectedMode('layers');
    }
  }, [snap.backbone.available, snap.phase, selectedMode]);

  // Pre-detect extra accessories when user picks Nano Banana + Fine (ultra)
  useEffect(() => {
    if (snap.phase === 'ready' && !started && selectedMode === 'layers' && selectedTier === 'ultra') {
      session.setTier('ultra');
    }
  }, [selectedMode, selectedTier, session, snap.phase, started]);

  // Live timer during See-through backbone inference
  useEffect(() => {
    const startedAt = snap.backbone.status === 'running' ? snap.backbone.startedAt : null;
    if (!startedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [snap.backbone.startedAt, snap.backbone.status]);

  const activeMode: SplitMode = started && !reconfiguring ? snap.mode : selectedMode;
  const activeTier: Tier['id'] =
    started && !reconfiguring ? (snap.mode === 'backbone' ? snap.backbone.tierId : snap.tierId) : selectedTier;

  const targetExprIds = useMemo(() => new Set<string>(backboneTierExpressions(activeTier)), [activeTier]);
  const targetExprLayers = useMemo(
    () => snap.expressionLayers.filter((l) => targetExprIds.has(l.id)),
    [snap.expressionLayers, targetExprIds],
  );

  const exprRunning = targetExprLayers.some((l) => l.status === 'running' || l.status === 'queued');
  const exprDoneCount = targetExprLayers.filter((l) => l.status === 'done').length;
  const exprFailedIds = targetExprLayers.filter((l) => l.status === 'error').map((l) => l.id);

  const nbRunning = snap.layers.some((l) => l.status === 'running' || l.status === 'queued');
  const nbDoneCount = snap.layers.filter((l) => l.status === 'done').length;
  const nbFailedIds = snap.layers.filter((l) => l.status === 'error').map((l) => l.id);

  const isRunning =
    started &&
    !reconfiguring &&
    (snap.mode === 'backbone'
      ? snap.backbone.status === 'running' || exprRunning
      : nbRunning || (snap.detecting && snap.tierId === 'ultra'));

  const stage: 'preparing' | 'initError' | 'configure' | 'running' | 'done' =
    snap.phase === 'preparing'
      ? 'preparing'
      : snap.phase === 'error'
        ? 'initError'
        : !started || reconfiguring
          ? 'configure'
          : isRunning
            ? 'running'
            : 'done';

  // Cost estimate for the currently selected configuration
  const selectedCredits = useMemo(() => {
    if (selectedMode === 'backbone') {
      return backboneTierCredits(selectedTier, wb.pricing);
    }
    const tierObj = TIERS.find((x) => x.id === selectedTier)!;
    const base = tierCredits(tierObj, wb.pricing);
    if (base === undefined) return undefined;
    if (selectedTier !== 'ultra') return base;
    const extraCount = snap.extras.filter((e) => e.checked).length;
    if (extraCount === 0) return base;
    const eachExtra = imageCredits(wb.pricing, { inputImages: 1, resolution: layerResolution('acc_soft_body_item') });
    return eachExtra === undefined ? undefined : base + extraCount * eachExtra;
  }, [selectedMode, selectedTier, snap.extras, wb.pricing]);

  const requiredUsd = selectedCredits !== undefined && selectedCredits > 0 ? selectedCredits / CREDITS_PER_DOLLAR : undefined;
  const billing = account.billing;
  const availableUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const showLowBalanceHint =
    !!billing &&
    requiredUsd !== undefined &&
    !billing.rolling &&
    !(billing.freePercentLeft && billing.freePercentLeft > 0) &&
    availableUsd !== null &&
    availableUsd < requiredUsd;

  const billingError =
    snap.billingError ??
    snap.layers.find((l) => l.status === 'error' && isInsufficientCredits(l.error))?.error ??
    snap.expressionLayers.find((l) => l.status === 'error' && isInsufficientCredits(l.error))?.error ??
    null;

  // Lightbox preview items
  const previewItems = useMemo<PreviewLayerItem[]>(() => {
    const items: PreviewLayerItem[] = [];
    if (snap.sourceUrl) items.push({ id: '__source__', label: snap.name, src: snap.sourceUrl });
    if (snap.mode === 'backbone') {
      for (const expr of targetExprLayers) {
        if (expr.thumb) items.push({ id: expr.id, label: layerDisplayLabel(expr, lang), src: expr.thumb });
      }
      for (const item of snap.backbone.layers) {
        if (item.thumb) items.push({ id: `bb:${item.id}`, label: backboneLayerLabel(item, lang), src: item.thumb });
      }
    } else {
      for (const l of snap.layers) {
        if (l.thumb) items.push({ id: l.id, label: layerDisplayLabel(l, lang), src: l.thumb });
      }
    }
    return items;
  }, [lang, snap.backbone.layers, snap.layers, snap.mode, snap.name, snap.sourceUrl, targetExprLayers]);

  const handleStart = () => {
    savePrefs(selectedMode, selectedTier);
    setReconfiguring(false);
    onStart(selectedMode, selectedTier);
  };

  const handleRetryFailed = () => {
    if (snap.mode === 'backbone') {
      if (snap.backbone.status !== 'done') {
        void session.start('backbone', snap.backbone.tierId);
      } else if (exprFailedIds.length > 0) {
        session.runExpressions(exprFailedIds);
      }
    } else if (nbFailedIds.length > 0) {
      session.run(nbFailedIds);
    }
  };

  const modeLabel = (m: SplitMode) => (m === 'backbone' ? t('wiz.mode.seethrough') : t('wiz.mode.banana'));
  const targetBadge =
    target === 'look' ? t('create.look') : target === 'replace' ? t('looks.resplit') : t('create.character');

  const cardStyle = (selected: boolean, disabled = false): React.CSSProperties => ({
    background: selected ? 'var(--lobe-color-primary-bg)' : 'var(--lobe-color-bg-container)',
    border: `1.5px solid ${selected ? 'var(--lobe-color-primary)' : 'var(--lobe-color-border-secondary)'}`,
    borderRadius: 10,
    cursor: disabled ? 'not-allowed' : 'pointer',
    opacity: disabled ? 0.5 : 1,
    padding: 12,
    textAlign: 'start',
    transition: 'border-color 150ms ease, background-color 150ms ease',
    width: '100%',
  });

  const backboneProgress = STAGE_PROGRESS[snap.backbone.stage] ?? 10;
  const totalResultCount =
    snap.mode === 'backbone'
      ? (snap.backbone.stats?.totalPartCount ?? snap.backbone.layers.length)
      : nbDoneCount;
  const hasFailures =
    snap.mode === 'backbone'
      ? snap.backbone.status === 'error' || exprFailedIds.length > 0
      : nbFailedIds.length > 0;
  const hasAnyResult = snap.mode === 'backbone' ? snap.backbone.status === 'done' : nbDoneCount > 0;

  return (
    <Flexbox data-testid="split-wizard" gap={16}>
      {/* Step indicator */}
      <Flexbox
        align={'center'}
        gap={14}
        horizontal
        style={{
          borderBlockEnd: '1px solid var(--lobe-color-border-secondary)',
          paddingBlockEnd: 12,
        }}
        wrap={'wrap'}
      >
        <StepPill active={stage === 'configure' || stage === 'preparing'} done={stage === 'running' || stage === 'done'} index={1} label={t('wiz.step.config')} />
        <ArrowRight size={13} style={{ opacity: 0.35 }} />
        <StepPill active={stage === 'running'} done={stage === 'done'} index={2} label={t('wiz.step.run')} />
        <ArrowRight size={13} style={{ opacity: 0.35 }} />
        <StepPill active={stage === 'done'} done={false} index={3} label={t('wiz.step.done')} />
      </Flexbox>

      {/* Main two-column layout */}
      <Flexbox gap={20} horizontal style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Left: Artwork preview */}
        <Flexbox gap={10} style={{ flex: '0 0 240px', maxWidth: '100%' }}>
          <PreviewThumbButton
            iconSize={20}
            label={snap.name}
            onClick={() => setPreviewId('__source__')}
            style={{
              aspectRatio: '3 / 4',
              background: 'var(--lobe-color-fill-quaternary)',
              border: '1px solid var(--lobe-color-border-secondary)',
              borderRadius: 12,
              maxHeight: '50vh',
              width: '100%',
            }}
            testId="wizard-source-preview"
          >
            <img alt={snap.name} src={snap.sourceUrl} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
          </PreviewThumbButton>
          <Flexbox gap={4}>
            <Text ellipsis fontSize={13} weight={600}>
              {snap.name}
            </Text>
            <Flexbox gap={4} horizontal wrap={'wrap'}>
              <Tag size={'small'}>{targetBadge}</Tag>
              {(stage === 'running' || stage === 'done') && (
                <Tag color={'info'} size={'small'}>
                  {modeLabel(activeMode)} · {tierShortLabel(activeTier)}
                </Tag>
              )}
            </Flexbox>
          </Flexbox>
        </Flexbox>

        {/* Right: Stage body */}
        <Flexbox gap={14} style={{ flex: 1, minWidth: 320 }}>
          {stage === 'preparing' && (
            <Flexbox align={'center'} gap={10} justify={'center'} style={{ minHeight: 260 }}>
              <Loader2 className="spin" size={24} />
              <Text type={'secondary'}>{t('wiz.preparing')}</Text>
            </Flexbox>
          )}

          {stage === 'initError' && (
            <Flexbox gap={10} style={{ minHeight: 220 }}>
              {snap.error === 'noForeground' ? (
                <Text data-testid="wizard-error" type={'danger'}>{t('noForeground')}</Text>
              ) : (
                <CreditNotice error={snap.error} onRetry={() => void session.init({ assemble: false })} wb={wb} />
              )}
              <Flexbox horizontal justify={'flex-end'}>
                <Button onClick={onCancel}>{t('art.cancel')}</Button>
              </Flexbox>
            </Flexbox>
          )}

          {stage === 'configure' && (
            <>
              {/* 1. Mode Selection */}
              <Flexbox gap={8}>
                <Text fontSize={13} weight={600}>{t('wiz.modeTitle')}</Text>
                <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
                  <button
                    aria-pressed={selectedMode === 'backbone'}
                    data-testid="wiz-mode-seethrough"
                    disabled={!snap.backbone.available}
                    onClick={() => {
                      if (!snap.backbone.available) return;
                      setSelectedMode('backbone');
                    }}
                    style={cardStyle(selectedMode === 'backbone', !snap.backbone.available)}
                    type="button"
                  >
                    <Flexbox gap={6}>
                      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                        <Flexbox align={'center'} gap={6} horizontal>
                          <Cpu size={15} />
                          <Text fontSize={14} weight={600}>{t('wiz.mode.seethrough')}</Text>
                        </Flexbox>
                        <Tag color={snap.backbone.available ? 'blue' : undefined} size={'small'}>
                          {snap.backbone.available ? t('wiz.mode.seethroughTag') : t('wiz.mode.unavailable')}
                        </Tag>
                      </Flexbox>
                      <Text fontSize={12} style={{ lineHeight: 1.5 }} type={'secondary'}>
                        {snap.backbone.available ? t('wiz.mode.seethroughDesc') : t('sp.backbone.unavailable')}
                      </Text>
                    </Flexbox>
                  </button>

                  <button
                    aria-pressed={selectedMode === 'layers'}
                    data-testid="wiz-mode-banana"
                    onClick={() => setSelectedMode('layers')}
                    style={cardStyle(selectedMode === 'layers')}
                    type="button"
                  >
                    <Flexbox gap={6}>
                      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                        <Flexbox align={'center'} gap={6} horizontal>
                          <Sparkles size={15} />
                          <Text fontSize={14} weight={600}>{t('wiz.mode.banana')}</Text>
                        </Flexbox>
                        <Tag size={'small'}>{t('wiz.mode.bananaTag')}</Tag>
                      </Flexbox>
                      <Text fontSize={12} style={{ lineHeight: 1.5 }} type={'secondary'}>
                        {t('wiz.mode.bananaDesc')}
                      </Text>
                    </Flexbox>
                  </button>
                </div>
              </Flexbox>

              {/* 2. Tier Selection */}
              <Flexbox gap={8}>
                <Text fontSize={13} weight={600}>{t('wiz.tierTitle')}</Text>
                <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                  {TIERS.map((tier) => {
                    const selected = selectedTier === tier.id;
                    const name = tierShortLabel(tier.id);
                    const exprCount = backboneTierExpressions(tier.id).length;
                    const nbExtraCount = tier.id === 'ultra' ? snap.extras.filter((e) => e.checked).length : 0;
                    const nbCount = tierImages(tier) + nbExtraCount;
                    const credits =
                      selectedMode === 'backbone'
                        ? backboneTierCredits(tier.id, wb.pricing)
                        : (() => {
                            const base = tierCredits(tier, wb.pricing);
                            if (base === undefined) return undefined;
                            if (nbExtraCount === 0) return base;
                            const each = imageCredits(wb.pricing, { inputImages: 1, resolution: layerResolution('acc_soft_body_item') });
                            return each === undefined ? undefined : base + nbExtraCount * each;
                          })();

                    const countBadge =
                      selectedMode === 'backbone'
                        ? exprCount === 0
                          ? t('wiz.bbTier.standardCount')
                          : t('wiz.bbTier.exprCount').replace('{n}', String(exprCount))
                        : t('wiz.nbTier.count').replace('{n}', String(nbCount));

                    const priceLine =
                      selectedMode === 'backbone'
                        ? exprCount === 0
                          ? t('wiz.bbTier.standardPrice')
                          : credits !== undefined
                            ? t('wiz.bbTier.exprPrice').replace('{usd}', formatUsd(credits))
                            : t('wiz.bbTier.exprPriceNoUsd').replace('{n}', String(exprCount))
                        : credits !== undefined
                          ? t('wiz.nbTier.price').replace('{usd}', formatUsd(credits))
                          : '';

                    const desc =
                      selectedMode === 'backbone'
                        ? t(`wiz.bbTier.${tier.id}.desc`)
                        : t(`wiz.nbTier.${tier.id}.desc`);

                    return (
                      <button
                        aria-pressed={selected}
                        data-testid={`wiz-tier-${tier.id}`}
                        disabled={!tier.available}
                        key={tier.id}
                        onClick={() => setSelectedTier(tier.id)}
                        style={cardStyle(selected, !tier.available)}
                        type="button"
                      >
                        <Flexbox gap={5}>
                          <Flexbox align={'center'} gap={4} horizontal justify={'space-between'}>
                            <Text fontSize={13} weight={600}>{name}</Text>
                            {tier.id === 'standard' && <Tag size={'small'}>{t('sw.tagRec')}</Tag>}
                          </Flexbox>
                          <Text fontSize={12} style={{ fontWeight: 500 }}>
                            {countBadge}
                          </Text>
                          {priceLine && (
                            <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                              {priceLine}
                            </Text>
                          )}
                          <Text fontSize={11} style={{ lineHeight: 1.45 }} type={'secondary'}>
                            {desc}
                          </Text>
                        </Flexbox>
                      </button>
                    );
                  })}
                </div>

                {/* Extra detected accessories for Nano Banana Fine (ultra) */}
                {selectedMode === 'layers' && selectedTier === 'ultra' && (snap.detecting || snap.extras.length > 0) && (
                  <Flexbox
                    data-testid="wiz-extras"
                    gap={6}
                    style={{
                      background: 'var(--lobe-color-fill-quaternary)',
                      borderRadius: 8,
                      padding: '8px 12px',
                    }}
                  >
                    <Flexbox align={'center'} gap={6} horizontal>
                      <Text fontSize={12} weight={600}>
                        {t('sp.extrasGroup')} · {snap.extras.filter((e) => e.checked).length}/{snap.extras.length}
                      </Text>
                      {snap.detecting && <Text fontSize={12} type={'secondary'}>{t('sp.detecting')}</Text>}
                    </Flexbox>
                    {snap.extras.length > 0 && (
                      <Flexbox gap={10} horizontal wrap={'wrap'}>
                        {snap.extras.map((e) => (
                          <label key={e.id} style={{ alignItems: 'center', cursor: 'pointer', display: 'inline-flex', fontSize: 12, gap: 4 }}>
                            <input checked={e.checked} onChange={() => session.toggleExtra(e.id)} type="checkbox" />
                            {lang === 'zh' ? (e.nameZh || e.name) : (e.name || e.nameZh)}
                          </label>
                        ))}
                      </Flexbox>
                    )}
                  </Flexbox>
                )}
              </Flexbox>

              {/* Low balance hint */}
              {showLowBalanceHint && account.lobehubUrl && (
                <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                  <Text fontSize={12} type={'warning'}>
                    {t('billing.lowBalanceWarn').replace('{balance}', formatBalanceUsd(availableUsd!))}
                  </Text>
                  <a
                    href={billing.plan.toLowerCase() === 'free' ? plansUrl(account.lobehubUrl) : creditsUrl(account.lobehubUrl)}
                    rel="noreferrer"
                    style={{ fontSize: 12 }}
                    target="_blank"
                  >
                    {billing.plan.toLowerCase() === 'free' ? t('billing.goPlansShort') : t('wb.topUp')}
                  </a>
                </Flexbox>
              )}

              {/* Footer */}
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} style={{ marginTop: 4 }}>
                <Text fontSize={12} type={'secondary'}>
                  {selectedCredits !== undefined && selectedCredits > 0
                    ? t('wiz.costSummary')
                        .replace('{usd}', formatUsd(selectedCredits))
                        .replace('{credits}', formatCredits(selectedCredits))
                    : t('wiz.editorLaterHint')}
                </Text>
                <Flexbox gap={8} horizontal>
                  <Button data-testid="wiz-cancel" onClick={reconfiguring ? () => setReconfiguring(false) : onCancel}>
                    {t('art.cancel')}
                  </Button>
                  <Button
                    data-testid="wiz-start"
                    icon={selectedMode === 'backbone' ? Cpu : Sparkles}
                    onClick={handleStart}
                    size={'large'}
                    variant={'primary'}
                  >
                    {t('wiz.startBtn')
                      .replace('{mode}', modeLabel(selectedMode))
                      .replace('{tier}', tierShortLabel(selectedTier))}
                  </Button>
                </Flexbox>
              </Flexbox>
            </>
          )}

          {stage === 'running' && (
            <Flexbox data-testid="wiz-running" gap={12}>
              {!!billingError && (
                <CreditNotice error={billingError} onRetry={handleRetryFailed} requiredUsd={requiredUsd} wb={wb} />
              )}

              {snap.mode === 'backbone' ? (
                <Flexbox gap={10}>
                  {/* Step 1: Backbone progress */}
                  <Flexbox
                    gap={8}
                    style={{
                      border: '1px solid var(--lobe-color-border-secondary)',
                      borderRadius: 10,
                      padding: 12,
                    }}
                  >
                    <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                      <Flexbox align={'center'} gap={6} horizontal>
                        {snap.backbone.status === 'done' ? (
                          <CheckCircle2 size={15} style={{ color: 'var(--lobe-color-success)' }} />
                        ) : (
                          <Loader2 className="spin" size={15} />
                        )}
                        <Text fontSize={13} weight={600}>{t('wiz.progress.backbone')}</Text>
                      </Flexbox>
                      {snap.backbone.status === 'running' ? (
                        <Text fontSize={12} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                          {t('sp.backbone.elapsed').replace('{s}', String(elapsedSec))}
                        </Text>
                      ) : (
                        snap.backbone.stats && (
                          <Tag color={'success'} size={'small'}>
                            {t('wiz.layersCount').replace('{n}', String(snap.backbone.stats.totalPartCount))}
                          </Tag>
                        )
                      )}
                    </Flexbox>
                    <Text fontSize={12} type={'secondary'}>
                      {snap.backbone.status === 'done'
                        ? t('sp.backbone.stage.done')
                        : t(`sp.backbone.stage.${snap.backbone.stage}`)}
                    </Text>
                    <div
                      style={{
                        background: 'var(--lobe-color-fill-tertiary)',
                        borderRadius: 999,
                        height: 6,
                        overflow: 'hidden',
                        width: '100%',
                      }}
                    >
                      <div
                        style={{
                          background:
                            snap.backbone.status === 'done'
                              ? 'var(--lobe-color-success)'
                              : 'var(--lobe-color-primary)',
                          borderRadius: 999,
                          height: '100%',
                          transform: `scaleX(${(snap.backbone.status === 'done' ? 100 : backboneProgress) / 100})`,
                          transformOrigin: 'left center',
                          transition: 'transform 240ms ease',
                          width: '100%',
                        }}
                      />
                    </div>
                  </Flexbox>

                  {/* Step 2: Optional dynamic expression add-ons */}
                  {targetExprLayers.length > 0 && (
                    <Flexbox
                      gap={8}
                      style={{
                        border: '1px solid var(--lobe-color-border-secondary)',
                        borderRadius: 10,
                        padding: 12,
                      }}
                    >
                      <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                        <Flexbox align={'center'} gap={6} horizontal>
                          {exprRunning ? <Loader2 className="spin" size={14} /> : <Clock size={14} style={{ opacity: 0.6 }} />}
                          <Text fontSize={13} weight={600}>{t('wiz.progress.expressions')}</Text>
                        </Flexbox>
                        <Text fontSize={12} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                          {exprDoneCount} / {targetExprLayers.length}
                        </Text>
                      </Flexbox>
                      <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))' }}>
                        {targetExprLayers.map((l) => (
                          <LayerChip key={l.id} lang={lang} layer={l} onPreview={setPreviewId} />
                        ))}
                      </div>
                    </Flexbox>
                  )}
                </Flexbox>
              ) : (
                <Flexbox gap={10}>
                  <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                    <Flexbox align={'center'} gap={6} horizontal>
                      <Loader2 className="spin" size={15} />
                      <Text fontSize={13} weight={600}>
                        {t('wiz.progress.layers')
                          .replace('{done}', String(nbDoneCount))
                          .replace('{total}', String(snap.layers.length))}
                      </Text>
                    </Flexbox>
                    <Text fontSize={12} type={'secondary'}>{t('sp.stopNote')}</Text>
                  </Flexbox>
                  <div
                    style={{
                      background: 'var(--lobe-color-fill-tertiary)',
                      borderRadius: 999,
                      height: 6,
                      overflow: 'hidden',
                      width: '100%',
                    }}
                  >
                    <div
                      style={{
                        background: 'var(--lobe-color-primary)',
                        borderRadius: 999,
                        height: '100%',
                        transform: `scaleX(${(snap.layers.length ? Math.max(4, Math.round((nbDoneCount / snap.layers.length) * 100)) : 8) / 100})`,
                        transformOrigin: 'left center',
                        transition: 'transform 240ms ease',
                        width: '100%',
                      }}
                    />
                  </div>
                  <div
                    style={{
                      display: 'grid',
                      gap: 6,
                      gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))',
                      maxHeight: '34vh',
                      overflowY: 'auto',
                      paddingRight: 2,
                    }}
                  >
                    {snap.layers.map((l) => (
                      <LayerChip key={l.id} lang={lang} layer={l} onPreview={setPreviewId} />
                    ))}
                  </div>
                </Flexbox>
              )}

              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} style={{ marginTop: 4 }}>
                <Button data-testid="wiz-stop" icon={Square} onClick={() => session.stop()}>
                  {t('wiz.stop')}
                </Button>
                <Button data-testid="wiz-background" icon={ArrowRight} onClick={() => onEnterEditor('split')} variant={'primary'}>
                  {t('wiz.continueInEditor')}
                </Button>
              </Flexbox>
            </Flexbox>
          )}

          {stage === 'done' && (
            <Flexbox data-testid="wiz-done" gap={12}>
              {!!billingError && (
                <CreditNotice error={billingError} onRetry={handleRetryFailed} requiredUsd={requiredUsd} wb={wb} />
              )}

              {/* Completion summary */}
              <Flexbox
                gap={8}
                style={{
                  background: hasFailures ? 'var(--lobe-color-warning-bg)' : 'var(--lobe-color-success-bg)',
                  border: `1px solid ${hasFailures ? 'var(--lobe-color-warning-border)' : 'var(--lobe-color-success-border)'}`,
                  borderRadius: 10,
                  padding: 12,
                }}
              >
                <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                  <Flexbox align={'center'} gap={6} horizontal>
                    {hasFailures ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
                    <Text fontSize={14} weight={600}>
                      {hasFailures
                        ? t('wiz.doneWithErrors')
                        : t('wiz.doneTitle').replace('{n}', String(totalResultCount))}
                    </Text>
                  </Flexbox>
                  {snap.qa && (
                    <Tooltip
                      title={t('sp.qa.tip')
                        .replace('{l1}', snap.qa.meanL1.toFixed(1))
                        .replace('{hole}', (snap.qa.holeRatio * 100).toFixed(1))}
                    >
                      <Tag color={snap.qa.passed ? 'success' : 'warning'} size={'small'}>
                        {t(snap.qa.passed ? 'sp.qa.pass' : 'sp.qa.warn')
                          .replace('{psnr}', Number.isFinite(snap.qa.psnr) ? snap.qa.psnr.toFixed(1) : '∞')
                          .replace('{iou}', Math.round(snap.qa.fgIoU * 100).toString())}
                      </Tag>
                    </Tooltip>
                  )}
                </Flexbox>
                {snap.mode === 'backbone' && snap.backbone.status === 'error' && snap.backbone.error && (
                  <Text fontSize={12} type={'danger'}>{snap.backbone.error}</Text>
                )}
                {hasFailures && (
                  <Flexbox horizontal>
                    <Button data-testid="wiz-retry-failed" icon={RefreshCw} onClick={handleRetryFailed} size={'small'}>
                      {t('wiz.retryFailed')}
                    </Button>
                  </Flexbox>
                )}
              </Flexbox>

              {/* Layer thumbnails grid */}
              {previewItems.length > 1 && (
                <Flexbox gap={6}>
                  <Text fontSize={12} type={'secondary'} weight={600}>
                    {t('wiz.resultLayers')} · {previewItems.length - 1}
                  </Text>
                  <div
                    style={{
                      display: 'grid',
                      gap: 6,
                      gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))',
                      maxHeight: '28vh',
                      overflowY: 'auto',
                      paddingRight: 2,
                    }}
                  >
                    {previewItems.slice(1).map((item) => (
                      <Flexbox align={'center'} gap={3} key={item.id}>
                        <PreviewThumbButton
                          className={styles.checker}
                          iconSize={14}
                          label={item.label}
                          onClick={() => setPreviewId(item.id)}
                          style={{ borderRadius: 6, height: 54, width: '100%' }}
                        >
                          <img alt={item.label} src={item.src} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
                        </PreviewThumbButton>
                        <Text ellipsis fontSize={11} style={{ maxWidth: '100%', textAlign: 'center' }} type={'secondary'}>
                          {item.label}
                        </Text>
                      </Flexbox>
                    ))}
                  </div>
                </Flexbox>
              )}

              <Text fontSize={12} type={'secondary'}>{t('wiz.doneHint')}</Text>

              {/* Footer */}
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                <Button
                  data-testid="wiz-reconfigure"
                  icon={RefreshCw}
                  onClick={() => setReconfiguring(true)}
                  size={'small'}
                  variant={'text'}
                >
                  {t('wiz.changeMode')}
                </Button>
                <Flexbox gap={8} horizontal>
                  <Button
                    data-testid="wiz-enter-refine"
                    disabled={!hasAnyResult}
                    icon={SlidersHorizontal}
                    onClick={() => onEnterEditor('split')}
                  >
                    {t('wiz.enterRefine')}
                  </Button>
                  <Button
                    data-testid="wiz-enter-editor"
                    disabled={!hasAnyResult}
                    icon={Layers}
                    onClick={() => onEnterEditor('control')}
                    size={'large'}
                    variant={'primary'}
                  >
                    {t('wiz.enterEditor')}
                  </Button>
                </Flexbox>
              </Flexbox>
            </Flexbox>
          )}
        </Flexbox>
      </Flexbox>

      <LayerPreviewModal activeId={previewId} items={previewItems} onSelect={setPreviewId} />
    </Flexbox>
  );
}

function LayerChip({ lang, layer, onPreview }: { lang: string; layer: SplitLayerState; onPreview: (id: string) => void }) {
  const label = layerDisplayLabel(layer, lang);
  return (
    <Flexbox
      align={'center'}
      data-wiz-layer={layer.id}
      gap={3}
      style={{
        border: '1px solid var(--lobe-color-border-secondary)',
        borderRadius: 8,
        padding: 4,
      }}
    >
      {layer.thumb ? (
        <PreviewThumbButton
          className={styles.checker}
          iconSize={13}
          label={label}
          onClick={() => onPreview(layer.id)}
          style={{ borderRadius: 5, height: 48, width: '100%' }}
        >
          <img alt={label} src={layer.thumb} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
        </PreviewThumbButton>
      ) : (
        <Flexbox
          align={'center'}
          className={styles.checker}
          justify={'center'}
          style={{
            borderRadius: 5,
            height: 48,
            width: '100%',
          }}
        >
          {layer.status === 'running' ? (
            <Loader2 className="spin" size={15} />
          ) : layer.status === 'queued' ? (
            <Clock size={14} style={{ opacity: 0.55 }} />
          ) : layer.status === 'error' ? (
            <AlertTriangle size={14} style={{ color: 'var(--lobe-color-error)' }} />
          ) : null}
        </Flexbox>
      )}
      <Text ellipsis fontSize={11} style={{ maxWidth: '100%' }} type={layer.status === 'error' ? 'danger' : 'secondary'}>
        {label}
      </Text>
    </Flexbox>
  );
}

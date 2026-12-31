import { Button, Flexbox, Modal, Segmented, Slider, Switch, Tag, Text } from '@lobehub/ui';
import { Activity, AlertTriangle, CheckCircle2, Eye, Layers, PackageCheck, Paintbrush, RefreshCw, RotateCcw, ShieldCheck, Sparkles, Upload, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { computeFidelityDiff, type FidelityDiffReport } from '../../core/fidelityDiff.ts';
import { evaluateMotionStressQA, type MotionStressPoseId, type MotionStressPoseResult } from '../../core/motionStressQA.ts';
import { evaluateProductionQA, type ProductionGrade, type ProductionQAScores } from '../../core/productionQA.ts';
import type { SyncRefinedPsdResult } from '../../core/psdSync.ts';
import { planTargetedRedraws, type AutoHealResult, type TargetedRedrawPlan } from '../../core/qaAutoHeal.ts';
import { partLabel, t } from '../i18n.ts';
import { rawToCanvas } from '../imageio.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { PanelBlock } from './PanelBlock.tsx';

const GRADE_COLOR: Record<ProductionGrade, 'success' | 'processing' | 'warning' | 'error'> = {
  A: 'processing',
  B: 'warning',
  C: 'error',
  S: 'success',
};

const DIM_KEYS: readonly (keyof ProductionQAScores)[] = [
  'edgePurity',
  'seamSafety',
  'facialReadiness',
  'structure',
  'fidelity',
];

function scoreBarColor(score: number): string {
  if (score >= 88) return 'var(--lobe-color-success, #52c41a)';
  if (score >= 70) return 'var(--lobe-color-warning, #faad14)';
  return 'var(--lobe-color-error, #ff4d4f)';
}

type DiffViewMode = 'wipe' | 'heatmap' | 'onion' | 'composite';

function FidelityDiffCanvas({
  diff,
  mode,
  onionOpacity,
  wipePct,
}: {
  diff: FidelityDiffReport;
  mode: DiffViewMode;
  onionOpacity: number;
  wipePct: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const canvases = useMemo(
    () => ({
      composite: rawToCanvas(diff.composite),
      heatmap: rawToCanvas(diff.heatmap),
      source: rawToCanvas(diff.sourcePreview),
    }),
    [diff],
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width: w, height: h } = diff.composite;
    if (el.width !== w || el.height !== h) {
      el.width = w;
      el.height = h;
    }
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);

    if (mode === 'heatmap') {
      ctx.drawImage(canvases.heatmap, 0, 0);
    } else if (mode === 'composite') {
      ctx.drawImage(canvases.composite, 0, 0);
    } else if (mode === 'onion') {
      ctx.drawImage(canvases.source, 0, 0);
      ctx.save();
      ctx.globalAlpha = onionOpacity / 100;
      ctx.drawImage(canvases.composite, 0, 0);
      ctx.restore();
    } else {
      const splitX = Math.round((w * wipePct) / 100);
      ctx.drawImage(canvases.source, 0, 0);
      if (splitX < w) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, w - splitX, h);
        ctx.clip();
        ctx.clearRect(splitX, 0, w - splitX, h);
        ctx.drawImage(canvases.composite, 0, 0);
        ctx.restore();
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      ctx.lineWidth = Math.max(2, Math.round(w / 180));
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, h);
      ctx.stroke();
      ctx.restore();
    }
  }, [canvases, diff, mode, onionOpacity, wipePct]);

  return (
    <div
      className={styles.checker}
      style={{
        alignItems: 'center',
        borderRadius: 8,
        display: 'flex',
        justifyContent: 'center',
        maxHeight: 280,
        overflow: 'hidden',
        padding: 6,
        width: '100%',
      }}
    >
      <canvas
        data-testid="prod-qa-diff-canvas"
        ref={ref}
        style={{ display: 'block', height: 'auto', maxHeight: 268, maxWidth: '100%', objectFit: 'contain' }}
      />
    </div>
  );
}

export function ProductionQaModal({
  onClose,
  onTouchUpPart,
  open,
}: {
  onClose: () => void;
  onTouchUpPart?: (partId: string) => void;
  open: boolean;
}) {
  const studio = useStudio();
  const s = useSnapshot();
  const [folderScheme, setFolderScheme] = useState<'cubism' | 'group' | 'none'>('cubism');
  const [naming, setNaming] = useState<'cubism' | 'label' | 'id'>('cubism');
  const [includeReferenceGuide, setIncludeReferenceGuide] = useState(true);
  const [hideDynamicVariants, setHideDynamicVariants] = useState(true);
  const [decontaminateOnExport, setDecontaminateOnExport] = useState(true);
  const [lastHeal, setLastHeal] = useState<AutoHealResult | null>(null);
  const [lastSync, setLastSync] = useState<SyncRefinedPsdResult | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [activePoseId, setActivePoseId] = useState<MotionStressPoseId | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffMode, setDiffMode] = useState<DiffViewMode>('heatmap');
  const [wipePct, setWipePct] = useState(50);
  const [onionOpacity, setOnionOpacity] = useState(55);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setLastHeal(null);
      setLastSync(null);
      setActivePoseId(null);
      setDiffOpen(false);
      studio.clearStressPose();
    }
  }, [open, studio]);

  useEffect(() => {
    setLastHeal(null);
    setLastSync(null);
  }, [s.modelId]);

  const report = useMemo(() => {
    if (!open || !s.model) return null;
    return evaluateProductionQA(s.model.parts, s.model.layout, s.model.canvas, {
      ...(lastSync?.summary.compositeQA ? { compositeQA: lastSync.summary.compositeQA } : {}),
    });
  }, [lastSync, open, s.model, s.modelId]);

  const motionReport = useMemo(() => {
    if (!open || !s.model) return null;
    return evaluateMotionStressQA(s.model.parts, s.model.layout, s.model.canvas, { rig: s.model.rig });
  }, [open, s.model, s.modelId]);

  const diffReport = useMemo(() => {
    if (!open || !diffOpen || !s.model) return null;
    return computeFidelityDiff(s.model.source, s.model.parts, s.model.canvas, { previewMaxSide: 360 });
  }, [diffOpen, open, s.model, s.modelId]);

  const toggleStressPose = (pose: MotionStressPoseResult) => {
    if (activePoseId === pose.id) {
      setActivePoseId(null);
      studio.clearStressPose();
    } else {
      setActivePoseId(pose.id);
      studio.previewStressPose(pose.params, pose.phys);
    }
  };

  const redrawPlans = useMemo(() => {
    if (!report || !s.model) return [];
    return planTargetedRedraws(report, s.model.parts);
  }, [report, s.model, s.modelId]);

  const autoHealableCount = useMemo(
    () => report?.issues.filter((i) => i.autoHealable).length ?? 0,
    [report],
  );

  const runAutoHeal = () => {
    const res = studio.autoHealModel();
    if (res) {
      setLastHeal(res);
      setLastSync(null);
    }
  };

  const handleImportRefinedPsd = async (file: File | undefined) => {
    if (!file) return;
    setSyncing(true);
    try {
      const res = await studio.syncRefinedPsd(file, { autoHeal: false });
      if (res) {
        setLastSync(res);
        setLastHeal(null);
      }
    } finally {
      setSyncing(false);
      if (importInputRef.current) importInputRef.current.value = '';
    }
  };

  const triggerTargetedRedraw = (plans: TargetedRedrawPlan[]) => {
    if (plans.length === 0) return;
    onClose();
    window.dispatchEvent(new CustomEvent('studio:repair-layers', { detail: { plans } }));
  };

  return (
    <Modal
      destroyOnHidden
      footer={null}
      onCancel={onClose}
      open={open}
      title={t('prodQa.title')}
      width={'min(640px, 94vw)'}
    >
      {report && s.model && (
        <Flexbox data-testid="production-qa-modal" gap={12}>
          <PanelBlock gap={8} padding={12}>
            <Flexbox align={'center'} gap={10} horizontal justify={'space-between'} wrap={'wrap'}>
              <Flexbox align={'center'} gap={8} horizontal>
                <Tag color={GRADE_COLOR[report.grade]} data-testid="prod-qa-grade" style={{ fontSize: 14, fontWeight: 700, paddingInline: 10 }}>
                  {report.grade}
                </Tag>
                <Text weight={600}>
                  {t('prodQa.score').replace('{score}', String(report.overall))}
                </Text>
              </Flexbox>
              <Flexbox align={'center'} gap={6} horizontal>
                  <Button
                    data-testid="prod-qa-auto-heal"
                    icon={Wand2}
                    onClick={runAutoHeal}
                    size={'small'}
                    variant={autoHealableCount > 0 || (motionReport?.failedChecks.length ?? 0) > 0 ? 'primary' : 'outline'}
                  >
                    {t('prodQa.autoHealBtn')}
                  </Button>
                {report.edgeHaloRatio >= 0.01 && (
                  <Button
                    data-testid="prod-qa-decontaminate"
                    icon={Sparkles}
                    onClick={() => { studio.decontaminateEdges(); }}
                    size={'small'}
                    variant={'outline'}
                  >
                    {t('prodQa.decontamBtn')}
                  </Button>
                )}
              </Flexbox>
            </Flexbox>
            <Text className={styles.mono} fontSize={12} type={'secondary'}>
              {t('prodQa.meta')
                .replace('{layers}', String(report.layerCount))
                .replace('{variants}', String(report.dynamicVariantCount))
                .replace('{halo}', `${(report.edgeHaloRatio * 100).toFixed(2)}%`)}
            </Text>
            {lastHeal && lastHeal.actions.length > 0 && (
              <Flexbox
                align={'center'}
                data-testid="prod-qa-heal-summary"
                gap={6}
                horizontal
                style={{
                  background: 'var(--lobe-color-success-bg, rgba(82,196,26,.12))',
                  borderRadius: 8,
                  padding: '6px 10px',
                }}
                wrap={'wrap'}
              >
                <CheckCircle2 color="var(--lobe-color-success, #52c41a)" size={14} />
                <Text fontSize={12}>
                  {t('prodQa.autoHealSummary')
                    .replace('{beforeGrade}', lastHeal.before.grade)
                    .replace('{beforeScore}', String(lastHeal.before.overall))
                    .replace('{afterGrade}', lastHeal.after.grade)
                    .replace('{afterScore}', String(lastHeal.after.overall))
                    .replace('{steps}', lastHeal.actions.map((a) => t(`prodQa.step.${a.kind}`)).join(' · '))}
                </Text>
              </Flexbox>
            )}
            {lastHeal && lastHeal.actions.length === 0 && (() => {
              const unresolved =
                lastHeal.after.issues.some((i) => i.autoHealable) ||
                (lastHeal.motionAfter?.failedChecks.length ?? 0) > 0;
              return (
                <Flexbox
                  align={'center'}
                  data-testid="prod-qa-heal-noop"
                  gap={6}
                  horizontal
                  style={{
                    background: unresolved
                      ? 'var(--lobe-color-warning-bg, rgba(250,173,20,.14))'
                      : 'var(--lobe-color-success-bg, rgba(82,196,26,.12))',
                    borderRadius: 8,
                    padding: '6px 10px',
                  }}
                  wrap={'wrap'}
                >
                  {unresolved
                    ? <AlertTriangle color="var(--lobe-color-warning, #faad14)" size={14} />
                    : <CheckCircle2 color="var(--lobe-color-success, #52c41a)" size={14} />}
                  <Text fontSize={12}>
                    {unresolved ? t('prodQa.autoHealUnresolved') : t('prodQa.autoHealClean')}
                  </Text>
                </Flexbox>
              );
            })()}
            {lastSync && (
              <Flexbox
                align={'center'}
                data-testid="prod-qa-sync-summary"
                gap={6}
                horizontal
                style={{
                  background: 'var(--lobe-color-info-bg, rgba(22,119,255,.12))',
                  borderRadius: 8,
                  padding: '6px 10px',
                }}
                wrap={'wrap'}
              >
                <CheckCircle2 color="var(--lobe-color-info, #1677ff)" size={14} />
                <Text fontSize={12}>
                  {t('prodQa.syncSummary')
                    .replace('{layers}', String(lastSync.summary.totalLayers))
                    .replace('{updated}', String(lastSync.summary.updatedLayers.length))
                    .replace('{added}', String(lastSync.summary.addedLayers.length))
                    .replace('{clips}', String(lastSync.summary.preservedClippings))
                    .replace('{variants}', String(lastSync.summary.expressionVariants))}
                </Text>
              </Flexbox>
            )}
            <Flexbox gap={6} style={{ marginTop: 4 }}>
              {DIM_KEYS.map((key) => {
                const val = report.scores[key];
                return (
                  <Flexbox gap={2} key={key}>
                    <Flexbox align={'center'} horizontal justify={'space-between'}>
                      <Text fontSize={12}>{t(`prodQa.dim.${key}`)}</Text>
                      <Text className={styles.mono} fontSize={12} type={'secondary'}>{val}</Text>
                    </Flexbox>
                    <div style={{ background: 'var(--lobe-color-fill-tertiary, rgba(128,128,128,.18))', borderRadius: 4, height: 6, overflow: 'hidden', width: '100%' }}>
                      <div style={{ background: scoreBarColor(val), borderRadius: 4, height: '100%', transition: 'width 0.25s ease', width: `${val}%` }} />
                    </div>
                  </Flexbox>
                );
              })}
            </Flexbox>
          </PanelBlock>

          <PanelBlock gap={8} padding={12}>
            {report.issues.length === 0 ? (
              <Flexbox align={'center'} gap={8} horizontal>
                <CheckCircle2 color="var(--lobe-color-success, #52c41a)" size={16} />
                <Text fontSize={13}>{t('prodQa.allClear')}</Text>
              </Flexbox>
            ) : (
              <>
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Text fontSize={12} type={'secondary'} weight={600}>
                    {t('prodQa.issuesTitle').replace('{n}', String(report.issues.length))}
                  </Text>
                  {redrawPlans.length > 0 && (autoHealableCount === 0 || !!lastHeal) && (
                    <Button
                      data-testid="prod-qa-redraw-all"
                      icon={RefreshCw}
                      onClick={() => triggerTargetedRedraw(redrawPlans)}
                      size={'small'}
                      variant={'outline'}
                    >
                      {t('prodQa.redrawAllBtn').replace('{n}', String(redrawPlans.length))}
                    </Button>
                  )}
                </Flexbox>
                <Flexbox gap={8} style={{ maxHeight: 200, overflowY: 'auto' }}>
                  {report.issues.map((issue, idx) => {
                    const desc = t(`prodQa.issue.${issue.code}`).replace('{m}', issue.metric !== undefined ? String(issue.metric) : '');
                    const targetPart = issue.partIds.find((id) => s.model!.parts.some((p) => p.id === id));
                    const matchingPlans = redrawPlans.filter((p) => p.issueCodes.includes(issue.code));
                    const healExhausted = !!lastHeal && lastHeal.after.issues.some((i) => i.code === issue.code);
                    const showRedrawFallback = (!issue.autoHealable || healExhausted) && matchingPlans.length > 0;
                    return (
                      <Flexbox align={'flex-start'} gap={8} horizontal justify={'space-between'} key={`${issue.code}-${idx}`}>
                        <Flexbox flex={1} gap={4} style={{ minWidth: 0 }}>
                          <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                            <Tag color={issue.severity === 'error' ? 'error' : issue.severity === 'warn' ? 'warning' : 'default'} size={'small'}>
                              {issue.severity.toUpperCase()}
                            </Tag>
                            <Text fontSize={12}>{desc}</Text>
                          </Flexbox>
                          {issue.partIds.length > 0 && (
                            <Flexbox gap={4} horizontal wrap={'wrap'}>
                              {issue.partIds.slice(0, 6).map((pid) => (
                                <Tag className={styles.mono} key={pid} size={'small'}>{partLabel(pid)}</Tag>
                              ))}
                            </Flexbox>
                          )}
                        </Flexbox>
                        <Flexbox align={'center'} gap={4} horizontal>
                          {issue.autoHealable && !showRedrawFallback && (
                            <Button
                              data-testid={`prod-qa-heal-${issue.code}`}
                              icon={issue.code === 'edge_halo' ? Sparkles : Wand2}
                              onClick={runAutoHeal}
                              size={'small'}
                              variant={'outline'}
                            >
                              {issue.code === 'edge_halo' ? t('prodQa.decontamBtn') : t('prodQa.autoHealShort')}
                            </Button>
                          )}
                          {showRedrawFallback && (
                            <Button
                              data-testid={`prod-qa-redraw-${issue.code}`}
                              icon={RefreshCw}
                              onClick={() => triggerTargetedRedraw(matchingPlans)}
                              size={'small'}
                              variant={'outline'}
                            >
                              {t('prodQa.aiRedrawBtn')}
                            </Button>
                          )}
                          {targetPart && onTouchUpPart && issue.code !== 'edge_halo' && issue.code !== 'empty_layer' && (
                            <Button
                              icon={Paintbrush}
                              onClick={() => {
                                onClose();
                                onTouchUpPart(targetPart);
                              }}
                              size={'small'}
                              variant={'text'}
                            >
                              {t('prodQa.paintLayer')}
                            </Button>
                          )}
                        </Flexbox>
                      </Flexbox>
                    );
                  })}
                </Flexbox>
              </>
            )}
          </PanelBlock>

          {motionReport && (
            <PanelBlock data-testid="prod-qa-motion-section" gap={8} padding={12}>
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                <Flexbox align={'center'} gap={8} horizontal>
                  <Activity size={15} />
                  <Text weight={600}>{t('prodQa.motionTitle')}</Text>
                  <Tag color={GRADE_COLOR[motionReport.grade]} data-testid="prod-qa-motion-grade" size={'small'} style={{ fontWeight: 700 }}>
                    {motionReport.grade}
                  </Tag>
                </Flexbox>
                <Flexbox align={'center'} gap={6} horizontal>
                  <Text className={styles.mono} fontSize={12} type={'secondary'}>
                    {t('prodQa.motionScore')
                      .replace('{score}', String(motionReport.score))
                      .replace('{passed}', String(motionReport.poses.filter((p) => p.passed).length))
                      .replace('{total}', String(motionReport.poses.length))}
                  </Text>
                  {activePoseId && (
                    <Button
                      data-testid="prod-qa-motion-reset"
                      icon={RotateCcw}
                      onClick={() => {
                        setActivePoseId(null);
                        studio.clearStressPose();
                      }}
                      size={'small'}
                      variant={'outline'}
                    >
                      {t('prodQa.motionReset')}
                    </Button>
                  )}
                </Flexbox>
              </Flexbox>
              <Flexbox gap={6} horizontal wrap={'wrap'}>
                {motionReport.poses.map((pose) => {
                  const selected = activePoseId === pose.id;
                  return (
                    <Button
                      data-testid={`prod-qa-pose-${pose.id}`}
                      key={pose.id}
                      onClick={() => toggleStressPose(pose)}
                      size={'small'}
                      style={
                        !pose.passed && !selected
                          ? { borderColor: 'var(--lobe-color-error, #ff4d4f)', color: 'var(--lobe-color-error, #ff4d4f)' }
                          : undefined
                      }
                      variant={selected ? 'primary' : 'outline'}
                    >
                      {pose.passed ? '✓ ' : '⚠ '}
                      {t(`prodQa.pose.${pose.id}`)}
                    </Button>
                  );
                })}
              </Flexbox>
              {activePoseId && (
                <Text fontSize={11} type={'secondary'}>
                  {t('prodQa.motionPreviewing').replace('{pose}', t(`prodQa.pose.${activePoseId}`))}
                </Text>
              )}
              {motionReport.failedChecks.length === 0 ? (
                <Flexbox align={'center'} gap={6} horizontal>
                  <CheckCircle2 color="var(--lobe-color-success, #52c41a)" size={14} />
                  <Text fontSize={12} type={'secondary'}>{t('prodQa.motionAllPass')}</Text>
                </Flexbox>
              ) : (
                <Flexbox gap={6} style={{ maxHeight: 130, overflowY: 'auto' }}>
                  {motionReport.failedChecks.slice(0, 6).map((chk, i) => (
                    <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} key={`${chk.poseId}-${chk.kind}-${chk.childId}-${i}`}>
                      <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                        <Tag color={chk.severity === 'error' ? 'error' : 'warning'} size={'small'}>
                          {t(`prodQa.pose.${chk.poseId}`)}
                        </Tag>
                        <Text fontSize={12}>{t(`prodQa.check.${chk.kind}`)}</Text>
                        <Tag className={styles.mono} size={'small'}>{partLabel(chk.childId)}</Tag>
                      </Flexbox>
                      {onTouchUpPart && (
                        <Button
                          icon={Paintbrush}
                          onClick={() => {
                            studio.clearStressPose();
                            onClose();
                            onTouchUpPart(chk.childId);
                          }}
                          size={'small'}
                          variant={'text'}
                        >
                          {t('prodQa.paintLayer')}
                        </Button>
                      )}
                    </Flexbox>
                  ))}
                </Flexbox>
              )}
            </PanelBlock>
          )}

          <PanelBlock data-testid="prod-qa-diff-section" gap={8} padding={12}>
            <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
              <Flexbox align={'center'} gap={6} horizontal>
                <Eye size={15} />
                <Text weight={600}>{t('prodQa.diffTitle')}</Text>
              </Flexbox>
              <Button
                data-testid="prod-qa-diff-toggle"
                onClick={() => setDiffOpen((v) => !v)}
                size={'small'}
                variant={diffOpen ? 'primary' : 'outline'}
              >
                {diffOpen ? t('prodQa.diffToggleClose') : t('prodQa.diffToggleOpen')}
              </Button>
            </Flexbox>
            {diffOpen && diffReport && (
              <Flexbox gap={8}>
                <Text className={styles.mono} data-testid="prod-qa-diff-meta" fontSize={12} type={'secondary'}>
                  {t('prodQa.diffMeta')
                    .replace('{psnr}', diffReport.psnr >= 99 ? '∞' : diffReport.psnr.toFixed(1))
                    .replace('{iou}', (diffReport.fgIoU * 100).toFixed(1))
                    .replace('{holes}', (diffReport.holeRatio * 100).toFixed(2))
                    .replace('{changed}', (diffReport.changedPixelRatio * 100).toFixed(2))}
                </Text>
                <Segmented
                  block
                  onChange={(v) => setDiffMode(v as DiffViewMode)}
                  options={[
                    { label: t('prodQa.diffMode.wipe'), value: 'wipe' },
                    { label: t('prodQa.diffMode.heatmap'), value: 'heatmap' },
                    { label: t('prodQa.diffMode.onion'), value: 'onion' },
                    { label: t('prodQa.diffMode.composite'), value: 'composite' },
                  ]}
                  size={'small'}
                  value={diffMode}
                />
                <FidelityDiffCanvas diff={diffReport} mode={diffMode} onionOpacity={onionOpacity} wipePct={wipePct} />
                {diffMode === 'wipe' && (
                  <Flexbox align={'center'} gap={8} horizontal>
                    <Text fontSize={12} type={'secondary'}>{t('prodQa.diffWipeLabel')}</Text>
                    <div style={{ flex: 1 }}>
                      <Slider max={100} min={0} onChange={setWipePct} step={1} value={wipePct} />
                    </div>
                  </Flexbox>
                )}
                {diffMode === 'onion' && (
                  <Flexbox align={'center'} gap={8} horizontal>
                    <Text fontSize={12} type={'secondary'}>{t('prodQa.diffOnionLabel')}</Text>
                    <div style={{ flex: 1 }}>
                      <Slider max={100} min={0} onChange={setOnionOpacity} step={1} value={onionOpacity} />
                    </div>
                  </Flexbox>
                )}
                {diffMode === 'heatmap' && (
                  <Text fontSize={11} type={'secondary'}>{t('prodQa.diffLegend')}</Text>
                )}
                {diffReport.hotspots.length === 0 ? (
                  <Flexbox align={'center'} gap={6} horizontal>
                    <CheckCircle2 color="var(--lobe-color-success, #52c41a)" size={14} />
                    <Text fontSize={12} type={'secondary'}>{t('prodQa.diffClean')}</Text>
                  </Flexbox>
                ) : (
                  <Flexbox gap={4}>
                    <Text fontSize={12} type={'secondary'} weight={600}>
                      {t('prodQa.diffHotspots').replace('{n}', String(diffReport.hotspots.length))}
                    </Text>
                    <Flexbox gap={6} horizontal wrap={'wrap'}>
                      {diffReport.hotspots.slice(0, 4).map((h, idx) => {
                        const target = h.partIds[0];
                        return (
                          <Flexbox align={'center'} gap={4} horizontal key={idx}>
                            <Tag className={styles.mono} color={h.peakDelta >= 45 ? 'warning' : 'default'} size={'small'}>
                              {target ? partLabel(target) : `#${idx + 1}`} Δ{h.meanDelta}
                            </Tag>
                            {target && onTouchUpPart && (
                              <Button
                                icon={Paintbrush}
                                onClick={() => {
                                  studio.clearStressPose();
                                  onClose();
                                  onTouchUpPart(target);
                                }}
                                size={'small'}
                                variant={'text'}
                              />
                            )}
                          </Flexbox>
                        );
                      })}
                    </Flexbox>
                  </Flexbox>
                )}
              </Flexbox>
            )}
          </PanelBlock>

          <PanelBlock gap={10} padding={12}>
            <Flexbox align={'center'} gap={6} horizontal>
              <ShieldCheck size={15} />
              <Text weight={600}>{t('prodQa.psdSection')}</Text>
            </Flexbox>
            <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
              <Text fontSize={12} type={'secondary'}>{t('prodQa.folderLabel')}</Text>
              <Segmented
                onChange={(v) => setFolderScheme(v as 'cubism' | 'group' | 'none')}
                options={[
                  { label: t('prodQa.folder.cubism'), value: 'cubism' },
                  { label: t('prodQa.folder.group'), value: 'group' },
                  { label: t('prodQa.folder.none'), value: 'none' },
                ]}
                size={'small'}
                value={folderScheme}
              />
            </Flexbox>
            <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
              <Text fontSize={12} type={'secondary'}>{t('prodQa.namingLabel')}</Text>
              <Segmented
                onChange={(v) => setNaming(v as 'cubism' | 'label' | 'id')}
                options={[
                  { label: t('prodQa.naming.cubism'), value: 'cubism' },
                  { label: t('prodQa.naming.label'), value: 'label' },
                  { label: t('prodQa.naming.id'), value: 'id' },
                ]}
                size={'small'}
                value={naming}
              />
            </Flexbox>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('prodQa.optRefGuide')}</Text>
              <Switch checked={includeReferenceGuide} onChange={setIncludeReferenceGuide} size={'small'} />
            </Flexbox>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('prodQa.optHideVariants')}</Text>
              <Switch checked={hideDynamicVariants} onChange={setHideDynamicVariants} size={'small'} />
            </Flexbox>
            <Flexbox align={'center'} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('prodQa.optDecontam')}</Text>
              <Switch checked={decontaminateOnExport} onChange={setDecontaminateOnExport} size={'small'} />
            </Flexbox>
            <input
              accept=".psd"
              data-testid="prod-qa-import-psd-input"
              onChange={(e) => { void handleImportRefinedPsd(e.target.files?.[0]); }}
              ref={importInputRef}
              style={{ display: 'none' }}
              type="file"
            />
            <Flexbox gap={8} horizontal wrap={'wrap'}>
              <Button
                data-testid="prod-qa-export-psd"
                icon={Layers}
                onClick={() => {
                  studio.exportPsd({
                    decontaminate: decontaminateOnExport,
                    folderScheme,
                    hideDynamicVariants,
                    includeReferenceGuide,
                    naming,
                  });
                }}
                style={{ flex: 1, minWidth: 165 }}
                variant={'primary'}
              >
                {t('prodQa.exportBtn')}
              </Button>
              <Button
                data-testid="prod-qa-export-bundle"
                icon={PackageCheck}
                onClick={() => {
                  studio.exportCubismBundle({
                    decontaminate: decontaminateOnExport,
                    folderScheme,
                    hideDynamicVariants,
                    includeReferenceGuide,
                    naming,
                  });
                }}
                style={{ flex: 1, minWidth: 180 }}
                variant={'outline'}
              >
                {t('prodQa.exportBundleBtn')}
              </Button>
              <Button
                data-testid="prod-qa-import-psd"
                icon={Upload}
                loading={syncing}
                onClick={() => importInputRef.current?.click()}
                style={{ flex: 1, minWidth: 165 }}
                variant={'outline'}
              >
                {t('prodQa.importPsdBtn')}
              </Button>
            </Flexbox>
            <Text fontSize={11} type={'secondary'}>{t('prodQa.exportBundleHint')}</Text>
            <Text fontSize={11} type={'secondary'}>{t('prodQa.importPsdHint')}</Text>
          </PanelBlock>
        </Flexbox>
      )}
    </Modal>
  );
}

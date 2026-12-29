import { Button, Flexbox, Modal, Segmented, Skeleton, Tag, Text, TextArea, Tooltip } from '@lobehub/ui';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Clock, Cpu, Layers, Loader2, Paintbrush, Pencil, Plus, RefreshCw, Sparkles, Square, X } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import { CREDITS_PER_DOLLAR, formatCredits, formatUsd, imageCredits } from '../../../lib/imageCost.ts';
import { isUltraTier, layerResolution, TIERS, tierImages, type Tier } from '../../../lib/splitPlan.ts';
import { useAccount } from '../../account.tsx';
import { partLabel, t } from '../../i18n.ts';
import type { SplitLayerId } from '../../nbSplit.ts';
import type { BackboneLayerItem, BackboneStage, SplitLayerState, SplitMode, SplitSession } from '../../splitSession.ts';
import { useSnapshot } from '../../store.tsx';
import { LayerPreviewModal, type PreviewLayerItem, PreviewThumbButton } from '../LayerPreviewModal.tsx';
import { SplitSkeleton } from '../LoadingSkeleton.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { CreditNotice } from './CreditNotice.tsx';
import { Gate } from './Gate.tsx';
import type { Workbench } from './useWorkbench.ts';

const HAIR_IDS = new Set(['back_hair', 'back_hair_low', 'front_hair', 'front_hair_l', 'front_hair_r', 'hair_side_l', 'hair_side_r', 'hair_tip_l', 'hair_tip_r', 'ahoge']);
const BODY_IDS = new Set(['body', 'jacket_torso', 'collar', 'neck', 'arm_l', 'arm_r', 'skirt', 'leg_l', 'leg_r', 'tail']);
const FACE_IDS = new Set(['face', 'ears', 'brow', 'nose_shadow', 'blush']);

type GroupId = 'hair' | 'body' | 'face' | 'eyes' | 'extra';

const GROUPS: { id: GroupId; match: (id: string) => boolean }[] = [
  { id: 'hair', match: (id) => HAIR_IDS.has(id) },
  { id: 'body', match: (id) => BODY_IDS.has(id) },
  { id: 'face', match: (id) => FACE_IDS.has(id) || id.startsWith('mouth') },
  { id: 'eyes', match: (id) => id.startsWith('eye') },
  { id: 'extra', match: (id) => !HAIR_IDS.has(id) && !BODY_IDS.has(id) && !FACE_IDS.has(id) && !id.startsWith('mouth') && !id.startsWith('eye') },
];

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

const checker = 'repeating-conic-gradient(rgba(128,128,128,.25) 0% 25%, transparent 0% 50%) 50% / 10px 10px';

function layerDisplayLabel(layer: SplitLayerState, lang: string): string {
  if (layer.label || layer.labelZh) return lang === 'zh' ? (layer.labelZh || layer.label!) : (layer.label || layer.labelZh!);
  return t(`layer.${layer.id}`);
}

function backboneLayerLabel(item: BackboneLayerItem, lang: string): string {
  if (lang === 'zh' && item.nameZh && item.nameZh !== item.id) return item.nameZh;
  if (lang !== 'zh' && item.name && item.name !== item.id) return item.name;
  return partLabel(item.id);
}

function backboneGroupOf(item: BackboneLayerItem): GroupId {
  const id = item.id;
  if (id.startsWith('fx_') || item.group === 'fx') return 'extra';
  if (id.startsWith('eye')) return 'eyes';
  if (id === 'hair_ornament' || id === 'hair_shadow_on_face' || id === 'chin_shadow_on_neck') return 'extra';
  if (item.group === 'hair' || HAIR_IDS.has(id) || id.includes('hair')) return 'hair';
  if (item.group === 'head' || item.group === 'face' || FACE_IDS.has(id) || /^(brow|nose|mouth|ear)/.test(id)) return 'face';
  if (item.group === 'body' || BODY_IDS.has(id) || /^(neck|footwear|arm_)/.test(id)) return 'body';
  return 'extra';
}

function Row({ layer, onPreview, perImage, session }: { layer: SplitLayerState; onPreview: (id: string) => void; perImage: number | undefined; session: SplitSession }) {
  const { lang } = useSnapshot();
  const [editing, setEditing] = useState(false);
  const queued = layer.status === 'queued';
  const running = layer.status === 'running' || queued;
  const label = layerDisplayLabel(layer, lang);
  return (
    <Flexbox data-layer={layer.id} data-status={layer.status} gap={6}>
      <Flexbox align={'center'} gap={8} horizontal>
        {layer.thumb ? (
          <PreviewThumbButton
            iconSize={15}
            label={label}
            onClick={() => onPreview(layer.id)}
            style={{ background: checker, borderRadius: 6, height: 40, width: 40 }}
            testId={`preview-${layer.id}`}
          >
            <img alt={label} src={layer.thumb} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
          </PreviewThumbButton>
        ) : (
          <div style={{ background: checker, borderRadius: 6, flex: 'none', height: 40, overflow: 'hidden', width: 40 }} />
        )}
        <Flexbox flex={1} style={{ minWidth: 0 }}>
          <Text ellipsis fontSize={13} weight={500}>{label}</Text>
          <Flexbox align={'center'} gap={4} horizontal>
            {queued ? <Clock size={12} /> : running ? <Loader2 className="spin" size={12} /> : layer.status === 'done' ? <Check size={12} /> : layer.status === 'error' ? <AlertTriangle size={12} /> : null}
            <Text fontSize={12} type={layer.status === 'error' ? 'danger' : 'secondary'}>{t(`sp.status.${layer.status}`)}</Text>
            {layer.edited && <Tag size={'small'}>{t('sp.edited')}</Tag>}
          </Flexbox>
        </Flexbox>
        <Button disabled={running} icon={Pencil} onClick={() => setEditing((v) => !v)} size={'small'} title={t('sp.edit')} variant={editing ? 'secondary' : 'text'} />
        <Button
          data-testid={`regen-${layer.id}`}
          disabled={running}
          icon={layer.status === 'idle' ? Sparkles : RefreshCw}
          onClick={() => session.regenerate(layer.id)}
          size={'small'}
          title={perImage === undefined ? t('sp.regenNoPrice') : t('sp.regen').replace('{usd}', formatUsd(perImage))}
          variant={'text'}
        />
      </Flexbox>
      {layer.warn && <Text data-testid={`warn-${layer.id}`} fontSize={12} type={'warning'}>{t(`sp.warn.${layer.warn}`)}</Text>}
      {layer.error && !running && <Text fontSize={12} type={'danger'}>{isInsufficientCredits(layer.error) ? t('wb.noCreditsShort') : layer.error}</Text>}
      {editing && (
        <Flexbox gap={6}>
          <TextArea autoSize={{ maxRows: 8, minRows: 3 }} onChange={(e) => session.setPrompt(layer.id, e.target.value)} value={layer.prompt} />
          <Text fontSize={12} type={'secondary'}>{t('sp.promptHelp')}</Text>
          {layer.edited && <Button onClick={() => session.resetPrompt(layer.id)} size={'small'} variant={'text'}>{t('sp.reset')}</Button>}
        </Flexbox>
      )}
    </Flexbox>
  );
}

function BackboneRow({ item, onPreview, perImage, session }: { item: BackboneLayerItem; onPreview: (id: string) => void; perImage: number | undefined; session: SplitSession }) {
  const { lang } = useSnapshot();
  const [editing, setEditing] = useState(false);
  const label = backboneLayerLabel(item, lang);
  const redraw = item.redrawLayer;
  const queued = redraw?.status === 'queued';
  const running = redraw?.status === 'running' || queued;
  const errored = redraw?.status === 'error';
  const previewKey = `bb:${item.id}`;

  return (
    <Flexbox data-backbone-layer={item.id} gap={6}>
      <Flexbox align={'center'} gap={8} horizontal>
        {item.thumb ? (
          <PreviewThumbButton
            iconSize={15}
            label={label}
            onClick={() => onPreview(previewKey)}
            style={{ background: checker, borderRadius: 6, height: 40, width: 40 }}
            testId={`preview-bb-${item.id}`}
          >
            <img alt={label} src={item.thumb} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
          </PreviewThumbButton>
        ) : (
          <div style={{ background: checker, borderRadius: 6, flex: 'none', height: 40, overflow: 'hidden', width: 40 }} />
        )}
        <Flexbox flex={1} style={{ minWidth: 0 }}>
          <Text ellipsis fontSize={13} weight={500}>{label}</Text>
          <Flexbox align={'center'} gap={4} horizontal>
            {queued ? <Clock size={12} /> : running ? <Loader2 className="spin" size={12} /> : errored ? <AlertTriangle size={12} /> : <Check size={12} />}
            <Text fontSize={12} type={errored ? 'danger' : 'secondary'}>
              {running || errored
                ? t(`sp.status.${redraw!.status}`)
                : item.overridden
                  ? t('sp.backbone.layerRefined')
                  : t('sp.backbone.layerFromBackbone')}
            </Text>
            {redraw?.edited && <Tag size={'small'}>{t('sp.edited')}</Tag>}
          </Flexbox>
        </Flexbox>
        {item.redrawId && redraw && (
          <>
            <Button disabled={running} icon={Pencil} onClick={() => setEditing((v) => !v)} size={'small'} title={t('sp.edit')} variant={editing ? 'secondary' : 'text'} />
            <Button
              data-testid={`bb-regen-${item.id}`}
              disabled={running}
              icon={RefreshCw}
              onClick={() => session.regenerate(item.redrawId!)}
              size={'small'}
              title={perImage === undefined ? t('sp.regenNoPrice') : t('sp.regen').replace('{usd}', formatUsd(perImage))}
              variant={'text'}
            />
          </>
        )}
      </Flexbox>
      {redraw?.warn && <Text data-testid={`warn-${redraw.id}`} fontSize={12} type={'warning'}>{t(`sp.warn.${redraw.warn}`)}</Text>}
      {redraw?.error && !running && <Text fontSize={12} type={'danger'}>{isInsufficientCredits(redraw.error) ? t('wb.noCreditsShort') : redraw.error}</Text>}
      {editing && item.redrawId && redraw && (
        <Flexbox gap={6}>
          <TextArea autoSize={{ maxRows: 8, minRows: 3 }} onChange={(e) => session.setPrompt(item.redrawId!, e.target.value)} value={redraw.prompt} />
          <Text fontSize={12} type={'secondary'}>{t('sp.promptHelp')}</Text>
          {redraw.edited && <Button onClick={() => session.resetPrompt(item.redrawId!)} size={'small'} variant={'text'}>{t('sp.reset')}</Button>}
        </Flexbox>
      )}
    </Flexbox>
  );
}

/** opens the pre-editor split wizard on the current character's source artwork (canceling leaves the stage untouched) */
function Resplit() {
  const hasModel = !!useSnapshot().model;
  return (
    <Button
      block
      data-testid="resplit"
      disabled={!hasModel}
      icon={RefreshCw}
      onClick={() => window.dispatchEvent(new CustomEvent('studio:resplit'))}
      size={'small'}
      variant={'primary'}
    >
      {t('sp.resplitWizard')}
    </Button>
  );
}

/**
 * Editor-side fine-grained split refinement panel: after the pre-editor wizard finishes,
 * provides per-layer prompt editing, single-layer/group redraw, on-demand dynamic expression
 * add-ons, re-assembly, and quick jumps to re-run the split wizard or manual layer tools.
 */
export function SplitPane({
  loading,
  onClose,
  onOpenWizard,
  onPick,
  session,
  wb,
}: {
  loading?: { done: number; total: number } | null;
  onClose: () => void;
  onOpenWizard?: () => void;
  onPick: () => void;
  session: SplitSession | null;
  wb: Workbench;
}) {
  void onPick;
  return (
    <>
    <Gate
      intent={{ tab: 'split' }}
      loadingFallback={(
        <PanelBlock data-testid="workbench" gap={12} padding={12}>
          <SplitSkeleton label={t('wb.loading')} testId="split-auth-loading" />
        </PanelBlock>
      )}
      wb={wb}
    >
      {session ? (
        <Body onClose={onClose} onOpenWizard={onOpenWizard} session={session} wb={wb} />
      ) : loading ? (
        <SplitSkeleton
          label={loading.total > 0 ? t('sp.loadingHistory') : t('sp.loading')}
          progress={loading.total > 0 ? loading : null}
          testId="split-loading"
        />
      ) : (
        <Flexbox data-testid="split-empty" gap={10}>
          <Text fontSize={12} type={'secondary'}>{t('sp.emptyBody')}</Text>
          <Resplit />
          <Button block data-testid="split-open-new" icon={Plus} onClick={() => window.dispatchEvent(new CustomEvent('studio:create', { detail: 'character' }))} size={'small'}>{t('create.character')}</Button>
        </Flexbox>
      )}
    </Gate>
    </>
  );
}

function Body({ onClose, onOpenWizard, session, wb }: { onClose: () => void; onOpenWizard?: () => void; session: SplitSession; wb: Workbench }) {
  const { lang } = useSnapshot();
  const account = useAccount();
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [expressionsOpen, setExpressionsOpen] = useState(true);
  const [backboneLayersOpen, setBackboneLayersOpen] = useState(true);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [pendingGroup, setPendingGroup] = useState<{ cost: number | undefined; ids: SplitLayerId[]; name: string; redraw: boolean } | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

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

  const showBackboneUI = snap.backbone.available || snap.backbone.status === 'running' || snap.backbone.status === 'done';
  const isBackboneMode = showBackboneUI && snap.mode === 'backbone';

  const previewItems = useMemo<PreviewLayerItem[]>(() => {
    const items: PreviewLayerItem[] = [];
    if (snap.sourceUrl) items.push({ id: '__source__', label: snap.name, src: snap.sourceUrl });
    if (isBackboneMode && snap.backbone.layers.length > 0) {
      for (const expr of snap.expressionLayers) {
        if (expr.thumb) items.push({ id: expr.id, label: layerDisplayLabel(expr, lang), src: expr.thumb });
      }
      for (const g of GROUPS) {
        for (const item of snap.backbone.layers) {
          if (item.thumb && backboneGroupOf(item) === g.id) {
            items.push({ id: `bb:${item.id}`, label: backboneLayerLabel(item, lang), src: item.thumb });
          }
        }
      }
      return items;
    }
    for (const g of GROUPS) {
      for (const l of snap.layers) {
        if (l.thumb && g.match(l.id)) items.push({ id: l.id, label: layerDisplayLabel(l, lang), src: l.thumb });
      }
    }
    return items;
  }, [isBackboneMode, lang, snap.backbone.layers, snap.expressionLayers, snap.layers, snap.name, snap.sourceUrl]);

  const priceOf = (id: string) => imageCredits(wb.pricing, { inputImages: 1, resolution: layerResolution(id) });
  const pending = snap.layers.filter((l) => l.status === 'idle' || l.status === 'error').length;
  const todo = snap.layers.filter((l) => l.status !== 'done').length;
  const running = snap.layers.filter((l) => l.status === 'running' || l.status === 'queued').length;
  const exprRunning = snap.expressionLayers.filter((l) => l.status === 'running' || l.status === 'queued').length;
  const bbRedrawRunning = snap.backbone.layers.filter((l) => l.redrawLayer && (l.redrawLayer.status === 'running' || l.redrawLayer.status === 'queued')).length;
  const anyNbRunning = running + exprRunning + bbRedrawRunning > 0;
  const doneCount = snap.layers.filter((l) => l.status === 'done').length;
  const tier = TIERS.find((x) => x.id === snap.tierId)!;

  const exprDoneCount = snap.expressionLayers.filter((l) => l.status === 'done').length;
  const exprTodoIds = snap.expressionLayers.filter((l) => l.status === 'idle' || l.status === 'error').map((l) => l.id);
  const exprPrices = exprTodoIds.map(priceOf);
  const exprCost = exprPrices.some((x) => x === undefined) ? undefined : exprPrices.reduce<number>((a, b) => a + (b ?? 0), 0);

  const todoIds = snap.layers.filter((l) => l.status !== 'done').map((l) => l.id);
  const prices = todoIds.map(priceOf);
  const cost = prices.some((x) => x === undefined) ? undefined : prices.reduce<number>((a, b) => a + (b ?? 0), 0);
  const activeCost = isBackboneMode ? exprCost : cost;
  const requiredUsd = activeCost !== undefined ? activeCost / CREDITS_PER_DOLLAR : undefined;

  const billingError =
    snap.billingError ??
    snap.layers.find((l) => l.status === 'error' && isInsufficientCredits(l.error))?.error ??
    snap.expressionLayers.find((l) => l.status === 'error' && isInsufficientCredits(l.error))?.error ??
    null;
  const billing = account.billing;
  const availableUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const showLowBalanceHint =
    !billingError &&
    !!billing &&
    requiredUsd !== undefined &&
    requiredUsd > 0 &&
    !billing.rolling &&
    !(billing.freePercentLeft && billing.freePercentLeft > 0) &&
    availableUsd !== null &&
    availableUsd < requiredUsd;

  const backboneProgress = STAGE_PROGRESS[snap.backbone.stage] ?? 10;
  const activeTierLabel = t(`split.tier.${isBackboneMode ? snap.backbone.tierId : snap.tierId}`).replace(/\s*[（(].*[）)]/, '');

  return (
    <Flexbox data-testid="split-session" gap={12}>
      <Flexbox align={'center'} gap={10} horizontal>
        <PreviewThumbButton
          iconSize={15}
          label={snap.name}
          onClick={() => setPreviewId('__source__')}
          style={{ border: 0, borderRadius: 6, height: 56, width: 42 }}
          testId="preview-source"
        >
          <img alt={snap.name} src={snap.sourceUrl} style={{ borderRadius: 6, display: 'block', height: 56, objectFit: 'contain', width: 42 }} />
        </PreviewThumbButton>
        <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
          <Text ellipsis weight={600}>{snap.name}</Text>
          <Flexbox align={'center'} gap={4} horizontal wrap={'wrap'}>
            {snap.phase === 'preparing' ? (
              <Skeleton height={20} radius={4} width={96} />
            ) : (
              <Tag size={'small'}>
                {isBackboneMode ? t('wiz.mode.seethrough') : t('wiz.mode.banana')} · {activeTierLabel}
              </Tag>
            )}
          </Flexbox>
        </Flexbox>
        <Button icon={X} onClick={onClose} size={'small'} title={t('sp.close')} variant={'text'} />
      </Flexbox>

      {snap.phase === 'ready' && (
        <Flexbox gap={6} horizontal>
          {onOpenWizard && (
            <Button
              block
              data-testid="split-open-wizard"
              icon={RefreshCw}
              onClick={onOpenWizard}
              size={'small'}
              variant={'outline'}
            >
              {t('sp.switchModeResplit')}
            </Button>
          )}
          <Button
            block
            data-testid="split-open-layers"
            icon={Paintbrush}
            onClick={() => window.dispatchEvent(new CustomEvent('studio:right-tab', { detail: 'layers' }))}
            size={'small'}
            variant={'outline'}
          >
            {t('sp.openLayerTools')}
          </Button>
        </Flexbox>
      )}

      {snap.phase === 'preparing' && (
        <SplitSkeleton label={t('sp.preparing')} showHeader={false} testId="split-preparing-skeleton" />
      )}
      {snap.phase === 'error' && (snap.error === 'noForeground' ? <Text data-testid="split-error" type={'danger'}>{t('noForeground')}</Text> : <CreditNotice error={snap.error ?? ''} onRetry={() => void session.init()} requiredUsd={requiredUsd} wb={wb} />)}

      {snap.phase === 'ready' && !!billingError && (
        <CreditNotice
          error={billingError}
          onRetry={() => (isBackboneMode ? (snap.backbone.status === 'done' ? session.runExpressions() : void session.runBackbone()) : session.run())}
          requiredUsd={requiredUsd}
          wb={wb}
        />
      )}

      {snap.phase === 'ready' && (
        <>
          {showBackboneUI && !snap.started && (
            <Segmented
              block
              data-testid="split-mode"
              onChange={(v) => session.setMode(v as SplitMode)}
              options={[
                { label: t('sp.mode.backbone'), value: 'backbone' },
                { label: t('sp.mode.layers'), value: 'layers' },
              ]}
              size={'small'}
              value={snap.mode}
            />
          )}

          {isBackboneMode ? (
            <>
              <Flexbox
                data-testid="split-backbone"
                gap={8}
                style={{
                  border: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.22))',
                  borderRadius: 8,
                  padding: 10,
                }}
              >
                <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                  <Flexbox align={'center'} gap={6} horizontal>
                    <Cpu size={14} />
                    <Text fontSize={13} weight={600}>{t('sp.backbone.title')}</Text>
                  </Flexbox>
                  {snap.backbone.provider && <Tag size={'small'}>{snap.backbone.provider}</Tag>}
                </Flexbox>
                {snap.backbone.status !== 'done' && <Text fontSize={12} type={'secondary'}>{t('sp.backbone.desc')}</Text>}

                {snap.backbone.status === 'running' ? (
                  <Flexbox data-testid="split-backbone-progress" gap={6}>
                    <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                      <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
                        <Loader2 className="spin" size={13} style={{ flex: 'none' }} />
                        <Text data-testid="split-backbone-stage" ellipsis fontSize={12}>
                          {t(`sp.backbone.stage.${snap.backbone.stage}`)}
                        </Text>
                      </Flexbox>
                      <Text data-testid="split-backbone-elapsed" fontSize={12} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                        {t('sp.backbone.elapsed').replace('{s}', String(elapsedSec))}
                      </Text>
                    </Flexbox>
                    <div
                      style={{
                        background: 'var(--lobe-color-fill-tertiary, rgba(128,128,128,.2))',
                        borderRadius: 999,
                        height: 4,
                        overflow: 'hidden',
                        width: '100%',
                      }}
                    >
                      <div
                        style={{
                          background: 'var(--lobe-color-primary, #fff)',
                          borderRadius: 999,
                          height: '100%',
                          transition: 'width 400ms ease',
                          width: `${backboneProgress}%`,
                        }}
                      />
                    </div>
                    <Button block data-testid="split-backbone-stop" icon={Square} onClick={() => session.stopBackbone()} size={'small'}>
                      {t('sp.backbone.stop')}
                    </Button>
                  </Flexbox>
                ) : (
                  <Button
                    block
                    data-testid="split-backbone-run"
                    disabled={anyNbRunning}
                    icon={snap.backbone.status === 'done' ? RefreshCw : Sparkles}
                    onClick={() => void session.runBackbone()}
                    size={'small'}
                    variant={snap.backbone.status === 'done' ? 'outline' : 'primary'}
                  >
                    {snap.backbone.status === 'done' ? t('sp.backbone.rerun') : t('sp.backbone.run')}
                  </Button>
                )}

                {snap.backbone.stats && (
                  <Text data-testid="split-backbone-stats" fontSize={12} type={'success'}>
                    {t('sp.backbone.done')
                      .replace('{total}', String(snap.backbone.stats.totalPartCount))
                      .replace('{hair}', String(snap.backbone.stats.subdividedHairParts.length))
                      .replace('{acc}', String(snap.backbone.stats.residualAccessoryParts.length))
                      .replace('{fx}', String(snap.backbone.stats.proceduralParts.length))}
                  </Text>
                )}
                {snap.backbone.status === 'error' && snap.backbone.error && (
                  <Text fontSize={12} type={'danger'}>{snap.backbone.error}</Text>
                )}
              </Flexbox>

              {snap.qa && (
                <Tooltip
                  title={t('sp.qa.tip')
                    .replace('{l1}', snap.qa.meanL1.toFixed(1))
                    .replace('{hole}', (snap.qa.holeRatio * 100).toFixed(1))}
                >
                  <Flexbox align={'center'} data-testid="split-qa" gap={6} horizontal>
                    <Tag color={snap.qa.passed ? 'success' : 'warning'} size={'small'}>
                      {t(snap.qa.passed ? 'sp.qa.pass' : 'sp.qa.warn')
                        .replace('{psnr}', Number.isFinite(snap.qa.psnr) ? snap.qa.psnr.toFixed(1) : '∞')
                        .replace('{iou}', Math.round(snap.qa.fgIoU * 100).toString())}
                    </Tag>
                  </Flexbox>
                </Tooltip>
              )}

              {snap.backbone.status === 'done' && (
                <>
                  <Flexbox
                    data-testid="split-backbone-expressions"
                    gap={8}
                    style={{
                      border: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.22))',
                      borderRadius: 8,
                      padding: 10,
                    }}
                  >
                    <Flexbox
                      align={'center'}
                      aria-expanded={expressionsOpen}
                      gap={4}
                      horizontal
                      justify={'space-between'}
                      onClick={() => setExpressionsOpen((v) => !v)}
                      role={'button'}
                      style={{ cursor: 'pointer' }}
                    >
                      <Flexbox align={'center'} gap={4} horizontal>
                        {expressionsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <Text fontSize={12} weight={600}>
                          {t('sp.backbone.expressionsTitle')} · {exprDoneCount}/{snap.expressionLayers.length}
                        </Text>
                      </Flexbox>
                      <Tag size={'small'}>Nano Banana</Tag>
                    </Flexbox>

                    {expressionsOpen && (
                      <>
                        <Text fontSize={12} type={'secondary'}>{t('sp.backbone.expressionsDesc')}</Text>
                        {exprRunning > 0 ? (
                          <Button block data-testid="split-expressions-stop" icon={Square} onClick={() => session.stop()} size={'small'}>
                            {t('sp.stopProgress').replace('{done}', String(exprDoneCount)).replace('{total}', String(snap.expressionLayers.length))}
                          </Button>
                        ) : exprTodoIds.length > 0 ? (
                          <Button
                            block
                            data-testid="split-expressions-run"
                            icon={Sparkles}
                            onClick={() => {
                              if (exprTodoIds.length <= 1) session.runExpressions(exprTodoIds);
                              else setPendingGroup({ cost: exprCost, ids: exprTodoIds, name: t('sp.backbone.expressionsTitle'), redraw: false });
                            }}
                            size={'small'}
                            variant={'outline'}
                          >
                            {t('sp.backbone.expressionsRun').replace('{n}', String(exprTodoIds.length))}
                            {exprCost !== undefined ? ` · ${formatUsd(exprCost)}` : ''}
                          </Button>
                        ) : (
                          <Text fontSize={12} type={'success'}>{t('sp.backbone.expressionsDone')}</Text>
                        )}
                        {snap.expressionLayers.map((l) => (
                          <Row key={l.id} layer={l} onPreview={setPreviewId} perImage={priceOf(l.id)} session={session} />
                        ))}
                      </>
                    )}
                  </Flexbox>

                  {snap.backbone.layers.length > 0 && (
                    <Flexbox data-testid="split-backbone-layers" gap={8}>
                      <Flexbox
                        align={'center'}
                        aria-expanded={backboneLayersOpen}
                        gap={4}
                        horizontal
                        onClick={() => setBackboneLayersOpen((v) => !v)}
                        role={'button'}
                        style={{ cursor: 'pointer' }}
                      >
                        {backboneLayersOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <Text fontSize={12} type={'secondary'} weight={600}>
                          {t('sp.backbone.layersTitle')} · {snap.backbone.layers.length}
                        </Text>
                      </Flexbox>
                      {backboneLayersOpen &&
                        GROUPS.map((g) => {
                          const items = snap.backbone.layers.filter((item) => backboneGroupOf(item) === g.id);
                          if (!items.length) return null;
                          return (
                            <Flexbox gap={8} key={g.id}>
                              <Text fontSize={12} type={'secondary'} weight={600}>
                                {t(`sp.group.${g.id}`)} · {items.length}
                              </Text>
                              {items.map((item) => (
                                <BackboneRow
                                  item={item}
                                  key={item.id}
                                  onPreview={setPreviewId}
                                  perImage={item.redrawId ? priceOf(item.redrawId) : undefined}
                                  session={session}
                                />
                              ))}
                            </Flexbox>
                          );
                        })}
                    </Flexbox>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              {snap.backbone.status === 'done' && snap.backbone.layers.length > 0 && doneCount === 0 && (
                <Text data-testid="split-layers-mode-notice" fontSize={12} type={'secondary'}>
                  {t('sp.backbone.layersModeNotice').replace('{n}', String(snap.backbone.layers.length))}
                </Text>
              )}

              {snap.qa && (
                <Flexbox gap={4}>
                  <Tooltip
                    title={t('sp.qa.tip')
                      .replace('{l1}', snap.qa.meanL1.toFixed(1))
                      .replace('{hole}', (snap.qa.holeRatio * 100).toFixed(1))}
                  >
                    <Flexbox align={'center'} data-testid="split-qa" gap={6} horizontal>
                      <Tag color={snap.qa.passed ? 'success' : 'warning'} size={'small'}>
                        {t(snap.qa.passed ? 'sp.qa.pass' : 'sp.qa.warn')
                          .replace('{psnr}', Number.isFinite(snap.qa.psnr) ? snap.qa.psnr.toFixed(1) : '∞')
                          .replace('{iou}', Math.round(snap.qa.fgIoU * 100).toString())}
                      </Tag>
                    </Flexbox>
                  </Tooltip>
                  {snap.enhancement && (
                    <Text data-testid="split-enhancement" fontSize={12} type={'secondary'}>
                      {t('sp.enhance.summary')
                        .replace('{hair}', String(snap.enhancement.subdividedHairParts.length))
                        .replace('{acc}', String(snap.enhancement.residualAccessoryParts.length))
                        .replace('{fx}', String(snap.enhancement.proceduralParts.length))}
                    </Text>
                  )}
                </Flexbox>
              )}

              <Flexbox gap={6}>
                <Tooltip title={`${t('sp.tier')}\n${t(`split.tier.${tier.id}.body`)}`}>
                  <div>
                    <Segmented
                      block
                      data-testid="split-tier"
                      onChange={(v) => session.setTier(v as Tier['id'])}
                      options={TIERS.map((x) => {
                        const locked = TIERS.indexOf(x) < TIERS.findIndex((y) => y.id === snap.floorTierId);
                        const label = `${t(`split.tier.${x.id}`).replace(/\s*[（(].*[）)]/, '')} · ${tierImages(x)}`;
                        return { disabled: !x.available || locked, label: locked ? <Tooltip title={t('sp.tierLocked')}><span>{label}</span></Tooltip> : label, value: x.id };
                      })}
                      size={'small'}
                      value={snap.tierId}
                    />
                  </div>
                </Tooltip>
                {isUltraTier(tier.id) && (snap.detecting || snap.extras.length > 0) && (
                  <Flexbox data-testid="split-extras" gap={6}>
                    <Flexbox align={'center'} aria-expanded={extrasOpen} data-testid="split-extras-toggle" gap={4} horizontal onClick={() => setExtrasOpen(!extrasOpen)} role={'button'} style={{ cursor: 'pointer' }}>
                      {extrasOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <Text fontSize={12} type={'secondary'} weight={600}>{t('sp.extrasGroup')} · {snap.extras.filter((e) => e.checked).length}/{snap.extras.length}</Text>
                      {snap.detecting && <Text fontSize={12} type={'secondary'}>{t('sp.detecting')}</Text>}
                    </Flexbox>
                    {extrasOpen && (
                      <>
                        <Text fontSize={12} type={'secondary'}>{t('sp.extras')}</Text>
                        <Flexbox gap={8} horizontal wrap={'wrap'}>
                          {snap.extras.map((e) => (
                            <label key={e.id} style={{ alignItems: 'center', cursor: 'pointer', display: 'flex', fontSize: 13, gap: 4 }}>
                              <input checked={e.checked} onChange={() => session.toggleExtra(e.id)} type="checkbox" />
                              {lang === 'zh' ? (e.nameZh || e.name) : (e.name || e.nameZh)}
                            </label>
                          ))}
                        </Flexbox>
                      </>
                    )}
                  </Flexbox>
                )}
              </Flexbox>

              <Flexbox gap={6}>
                <Text data-testid="split-cost" fontSize={12} type={'secondary'}>
                  {todo === 0
                    ? t('sp.allDone')
                    : cost === undefined
                      ? t('sp.pendingNoPrice').replace('{n}', String(todo))
                      : t('sp.pending').replace('{n}', String(todo)).replace('{usd}', formatUsd(cost)).replace('{credits}', formatCredits(cost))}
                </Text>
                {showLowBalanceHint && account.lobehubUrl && (
                  <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} wrap={'wrap'}>
                    <Text fontSize={12} type={'warning'}>
                      {t('billing.lowBalanceWarn').replace('{balance}', formatBalanceUsd(availableUsd!))}
                    </Text>
                    <a href={billing.plan.toLowerCase() === 'free' ? plansUrl(account.lobehubUrl) : creditsUrl(account.lobehubUrl)} rel="noreferrer" style={{ fontSize: 12 }} target="_blank">
                      {billing.plan.toLowerCase() === 'free' ? t('billing.goPlansShort') : t('wb.topUp')}
                    </a>
                  </Flexbox>
                )}
                {running > 0 ? (
                  <>
                    <Button block data-testid="split-stop" icon={Square} id="split-run" onClick={() => session.stop()} size={'small'}>
                      {t('sp.stopProgress').replace('{done}', String(doneCount)).replace('{total}', String(snap.layers.length))}
                    </Button>
                    <Text data-testid="split-stop-note" fontSize={12} type={'secondary'}>{t('sp.stopNote')}</Text>
                  </>
                ) : (
                  <>
                    {(pending > 0 || doneCount === 0) && (
                      <Button block disabled={pending === 0} icon={Sparkles} id="split-run" onClick={() => session.run()} size={'small'} variant={'primary'}>
                        {t('sp.run').replace('{n}', String(pending))}
                      </Button>
                    )}
                    {doneCount > 0 && (
                      <Tooltip title={t('sp.reassembleTip')}>
                        <Button
                          block
                          data-testid="split-reassemble"
                          disabled={snap.assembling}
                          icon={Layers}
                          loading={snap.assembling}
                          onClick={() => session.reassemble()}
                          size={'small'}
                          variant={'outline'}
                        >
                          {snap.assembling ? t('sp.reassembling') : t('sp.reassemble')}
                        </Button>
                      </Tooltip>
                    )}
                  </>
                )}
              </Flexbox>

              {GROUPS.map((g) => {
                const layers = snap.layers.filter((l) => g.match(l.id));
                if (!layers.length) return null;
                const groupRunning = layers.some((l) => l.status === 'running' || l.status === 'queued');
                const anyDone = layers.some((l) => l.status === 'done');
                const groupIds = layers.map((l) => l.id);
                const groupPrices = groupIds.map(priceOf);
                const groupCost = groupPrices.some((x) => x === undefined) ? undefined : groupPrices.reduce<number>((a, b) => a + (b ?? 0), 0);
                const groupName = t(`sp.group.${g.id}`);
                const tipKey = anyDone
                  ? groupCost === undefined ? 'sp.regenGroupTipNoPrice' : 'sp.regenGroupTip'
                  : groupCost === undefined ? 'sp.genGroupTipNoPrice' : 'sp.genGroupTip';
                const tip = t(tipKey)
                  .replace('{group}', groupName)
                  .replace('{n}', String(groupIds.length))
                  .replace('{usd}', groupCost === undefined ? '' : formatUsd(groupCost));
                return (
                  <Flexbox gap={8} key={g.id}>
                    <Flexbox align={'center'} horizontal justify={'space-between'}>
                      <Text fontSize={12} type={'secondary'} weight={600}>{groupName}</Text>
                      <Tooltip title={tip}>
                        <Button
                          data-testid={`regen-group-${g.id}`}
                          disabled={groupRunning}
                          icon={anyDone ? RefreshCw : Sparkles}
                          onClick={() => {
                            if (groupIds.length <= 1) session.regenerateGroup(groupIds);
                            else setPendingGroup({ cost: groupCost, ids: groupIds, name: groupName, redraw: anyDone });
                          }}
                          size={'small'}
                          style={{ fontSize: 12, height: 22, paddingInline: 6 }}
                          variant={'text'}
                        >
                          {anyDone ? t('sp.regenGroup') : t('sp.genGroup')}
                        </Button>
                      </Tooltip>
                    </Flexbox>
                    {layers.map((l) => <Row key={l.id} layer={l} onPreview={setPreviewId} perImage={priceOf(l.id)} session={session} />)}
                  </Flexbox>
                );
              })}
              <Text fontSize={12} type={'secondary'}>{t('sp.note')}</Text>
            </>
          )}
        </>
      )}
      <Modal
        cancelText={t('art.cancel')}
        okText={pendingGroup?.redraw ? t('sp.regenGroupOk') : t('sp.genGroupOk')}
        onCancel={() => setPendingGroup(null)}
        onOk={() => {
          if (!pendingGroup) return;
          const ids = pendingGroup.ids;
          setPendingGroup(null);
          session.regenerateGroup(ids);
        }}
        open={!!pendingGroup}
        title={pendingGroup ? t(pendingGroup.redraw ? 'sp.regenGroupAsk' : 'sp.genGroupAsk').replace('{group}', pendingGroup.name) : ''}
        width={360}
      >
        {pendingGroup && (
          <Text fontSize={13} type={'secondary'}>
            {t(
              pendingGroup.redraw
                ? pendingGroup.cost === undefined ? 'sp.regenGroupWarnNoPrice' : 'sp.regenGroupWarn'
                : pendingGroup.cost === undefined ? 'sp.genGroupWarnNoPrice' : 'sp.genGroupWarn',
            )
              .replace('{group}', pendingGroup.name)
              .replace('{n}', String(pendingGroup.ids.length))
              .replace('{usd}', pendingGroup.cost === undefined ? '' : formatUsd(pendingGroup.cost))
              .replace('{credits}', pendingGroup.cost === undefined ? '' : formatCredits(pendingGroup.cost))}
          </Text>
        )}
      </Modal>
      <LayerPreviewModal activeId={previewId} items={previewItems} onSelect={setPreviewId} />
    </Flexbox>
  );
}

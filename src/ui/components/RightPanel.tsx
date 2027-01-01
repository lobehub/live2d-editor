import { ActionIcon, Button, Flexbox, Input, Segmented, Slider, Switch, Tabs, Tag, Text, TextArea } from '@lobehub/ui';
import { RightSkeleton, useBooting } from './LoadingSkeleton.tsx';
import { PanelBlock } from './PanelBlock';
import { LayerPreviewModal, type PreviewLayerItem, PreviewThumbButton } from './LayerPreviewModal.tsx';
import { LayerPaintModal } from './LayerPaintModal.tsx';
import { LayerSplitModal } from './LayerSplitModal.tsx';
import { ProductionQaModal } from './ProductionQaModal.tsx';
import { ArrowDown, ArrowUp, Camera, ChevronDown, Eraser, Layers, Merge, Paintbrush, Redo2, Scissors, Send, ShieldCheck, SlidersHorizontal, Sparkles, Square, Trash2, Undo2, Eye, FileArchive, FileJson, EyeOff, RotateCcw, ScanSearch } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';

import type { Controller } from '../../core/controller.ts';
import { formatParam } from '../../core/format.ts';
import { findMergeDownTarget, wouldCreateClipCycle } from '../../core/layerEdit.ts';
import { LAYER_GROUPS, layerGroup, prettyId, type LayerGroup } from '../../core/layers.ts';
import { PARAMS } from '../../core/params.ts';
import { DEFAULT_SETTINGS, type PhysicsSettings } from '../../core/physics.ts';
import type { BlendMode, ParamDef, RigPart } from '../../core/types.ts';
import { isInsufficientCredits } from '../../lib/billing.ts';
import { listProjects, NotSignedInError, type ProjectRow } from '../../platform/index.ts';
import { useAccount } from '../account.tsx';
import { CreditNotice } from './workbench/CreditNotice.tsx';
import { InlineSignInBar } from './workbench/Gate.tsx';
import { VersionList } from './workbench/VersionsModal.tsx';
import { getLang, paramLabel, partLabel, t } from '../i18n.ts';
import { useLiveValues, useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { ask, runActions } from '../assistant.ts';
import { type KV, loadTurns, saveTurns, type Turn, turnsToHistory, visibleTurnNotes } from '../../lib/assistantChat.ts';

const GROUPS = ['head', 'eyes', 'brows', 'mouth', 'body', 'physics'] as const;

/** one parameter: label + value badge on a row, slider below; double-click resets */
const ParamRow = memo(function ParamRow({ def, resetRev, value }: { def: ParamDef; lang: string; resetRev: number; value: number }) {
  const studio = useStudio();
  const dragging = useRef(false);
  const [local, setLocal] = useState<number | null>(null);
  useEffect(() => {
    dragging.current = false;
    setLocal(null);
  }, [resetRev]);
  const shown = local ?? value;
  const set = (v: number) => {
    studio.setParamBase(def.id, v);
  };
  const onPointerDown = () => {
    dragging.current = true;
    const clear = () => {
      dragging.current = false;
      setLocal(null);
    };
    window.addEventListener('pointerup', clear, { once: true });
    window.addEventListener('pointercancel', clear, { once: true });
  };
  return (
    <Flexbox data-prow={def.id} gap={4} onDoubleClick={() => { dragging.current = false; setLocal(null); set(def.default); }} onPointerDown={onPointerDown} title={t('dblReset')}>
      <Flexbox align={'center'} horizontal justify={'space-between'}>
        <Text>{paramLabel(def.id)}</Text>
        <Tag className={styles.mono}>{formatParam(def, shown)}</Tag>
      </Flexbox>
      <Slider
        data-param={def.id}
        max={def.max}
        min={def.min}
        onChange={(v) => {
          if (dragging.current) setLocal(v);
          else setLocal(null);
          set(v);
        }}
        onChangeComplete={() => { dragging.current = false; setLocal(null); }}
        step={def.step}
        value={shown}
      />
    </Flexbox>
  );
});

function ParamsTab() {
  const studio = useStudio();
  const { lang, paramResetRev } = useSnapshot();
  const values = useLiveValues();
  const [closed, setClosed] = useState<Set<string>>(new Set());
  return (
    <Flexbox gap={8}>
      <PanelBlock align={'center'} horizontal justify={'space-between'} padding={'6px 8px 6px 12px'}>
        <Text fontSize={12} type={'secondary'}>{t('dblReset')}</Text>
        <Button icon={RotateCcw} id="btn-reset" onClick={studio.resetParams} size={'small'}>{t('reset')}</Button>
      </PanelBlock>
      {GROUPS.map((g) => {
        const defs = PARAMS.filter((p) => p.group === g);
        if (!defs.length) return null;
        const open = !closed.has(g);
        return (
          <PanelBlock data-group={g} key={g}>
            <Button
              block
              data-group-toggle={g}
              iconPosition={'end'}
              icon={<ChevronDown size={14} style={{ transform: open ? undefined : 'rotate(-90deg)', transition: 'transform .2s' }} />}
              onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
              style={{ height: 40, justifyContent: 'space-between', paddingInline: 12 }}
              variant={'text'}
            >
              <Text weight={600}>{t(`group.${g}`)}</Text>
            </Button>
            {open && (
              <Flexbox gap={12} padding={12} paddingBlock={'4px 12px'}>
                {defs.map((d) => <ParamRow def={d} key={d.id} lang={lang} resetRev={paramResetRev} value={values[d.id] ?? d.default} />)}
              </Flexbox>
            )}
          </PanelBlock>
        );
      })}
    </Flexbox>
  );
}

const Thumb = memo(function Thumb({
  height,
  id,
  label,
  onClick,
  tex,
  width,
}: {
  height: number;
  id: string;
  label: string;
  onClick: () => void;
  tex: HTMLCanvasElement | undefined;
  width: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !tex || width <= 0 || height <= 0) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 36, 36);
    const k = Math.min(36 / width, 36 / height);
    ctx.drawImage(tex, (36 - width * k) / 2, (36 - height * k) / 2, width * k, height * k);
  }, [tex, width, height]);
  return (
    <PreviewThumbButton iconSize={14} label={label} onClick={onClick} style={{ borderRadius: 4, height: 36, width: 36 }} testId={`layer-thumb-${id}`}>
      <canvas className={styles.checker} height={36} ref={ref} style={{ display: 'block' }} width={36} />
    </PreviewThumbButton>
  );
});

export interface LayerVisibilitySummary {
  hasOverride: boolean;
  hiddenCount: number;
  soloId: string | null;
}

/** Summarizes active visibility overrides (hidden layers and/or solo mode) across the model's layers. */
export function summarizeLayerVisibility(
  partIds: readonly string[],
  hidden: ReadonlySet<string>,
  solo: string | null,
): LayerVisibilitySummary {
  let hiddenCount = 0;
  for (const id of partIds) {
    if (hidden.has(id)) hiddenCount++;
  }
  return {
    hasOverride: hidden.size > 0 || solo !== null,
    hiddenCount,
    soloId: solo,
  };
}

function layerName(rp: RigPart): string {
  if (partLabel(rp.id) !== rp.id) return partLabel(rp.id);
  if (getLang() === 'zh' && rp.nameZh) return rp.nameZh;
  return rp.name && rp.name !== rp.id ? rp.name : prettyId(rp.id);
}

function LayersTab({ onPaintPart }: { onPaintPart: (id: string) => void }) {
  const studio = useStudio();
  const s = useSnapshot();
  const [filter, setFilter] = useState<LayerGroup | 'all'>('all');
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [splitId, setSplitId] = useState<string | null>(null);
  const [qaOpen, setQaOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const parts = s.model ? [...s.model.rig.parts].reverse() : [];
  const splitTarget = useMemo(() => (splitId && s.model ? s.model.parts.find((p) => p.id === splitId) ?? null : null), [s.model, s.modelId, splitId]);
  const splitTargetLabel = useMemo(() => {
    if (!splitId || !s.model) return '';
    const rp = s.model.rig.parts.find((p) => p.id === splitId);
    return rp ? layerName(rp) : splitId;
  }, [s.lang, s.model, s.modelId, splitId]);
  const existingIds = useMemo(() => (s.model ? s.model.parts.map((p) => p.id) : []), [s.model, s.modelId]);
  const filteredParts = parts.filter((rp) => filter === 'all' || layerGroup(rp.id, rp.group) === filter);
  const hasBrows = parts.some((rp) => /^brow_[lr]$/i.test(rp.id));
  const previewItems = useMemo<PreviewLayerItem[]>(() => {
    if (!previewId || !s.model) return [];
    const list = [...s.model.rig.parts].reverse().filter((rp) => filter === 'all' || layerGroup(rp.id, rp.group) === filter);
    const items: PreviewLayerItem[] = [];
    for (const rp of list) {
      const tex = s.model.textures.get(rp.id);
      if (!tex) continue;
      items.push({ id: rp.id, label: layerName(rp), src: rp.id === previewId ? tex.toDataURL('image/png') : '', subtitle: `Z${rp.z}` });
    }
    return items;
  }, [filter, previewId, s.lang, s.model, s.modelId]);
  const options = (['all', ...LAYER_GROUPS] as const).map((f) => ({ label: t(`filter.${f}`), value: f }));
  const vis = summarizeLayerVisibility(existingIds, s.hidden, s.solo);
  const soloPart = vis.soloId ? parts.find((rp) => rp.id === vis.soloId) ?? null : null;
  const effectiveHiddenCount = vis.hiddenCount || s.hidden.size;
  const visibilitySummary = vis.soloId
    ? (soloPart ? t('layers.soloActive').replace('{name}', layerName(soloPart)) : t('layers.soloFallback'))
    : effectiveHiddenCount > 0
      ? t('layers.hiddenCount').replace('{count}', String(effectiveHiddenCount))
      : t('layers.allVisible');
  return (
    <Flexbox gap={8}>
      <PanelBlock gap={8} padding={'8px 10px'}>
        <Flexbox align={'center'} horizontal justify={'space-between'}>
          <Text weight={600}>{t('layers')} ({parts.length})</Text>
          <Flexbox align={'center'} gap={4} horizontal>
            <ActionIcon data-testid="layers-undo" disabled={!s.canUndo} icon={Undo2} onClick={() => studio.undo()} size={'small'} title={t('layerEdit.undo')} />
            <ActionIcon data-testid="layers-redo" disabled={!s.canRedo} icon={Redo2} onClick={() => studio.redo()} size={'small'} title={t('layerEdit.redo')} />
            <ActionIcon data-testid="layers-decontaminate" disabled={!s.model} icon={Sparkles} onClick={() => { studio.autoHealModel(); }} size={'small'} title={t('prodQa.autoHealBtn')} />
            <Button data-testid="layers-prod-qa" disabled={!s.model} icon={ShieldCheck} onClick={() => setQaOpen(true)} size={'small'} variant={'outline'}>
              {t('exportPsdShort')}
            </Button>
          </Flexbox>
        </Flexbox>
        <Segmented block data-filters onChange={(v) => setFilter(v as LayerGroup | 'all')} options={options} size={'small'} value={filter} />
        {parts.length > 0 && (
          <Flexbox
            align={'center'}
            data-testid="layers-visibility-bar"
            gap={6}
            horizontal
            justify={'space-between'}
            style={{ borderBlockStart: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.2))', paddingBlockStart: 8 }}
          >
            <Text ellipsis fontSize={12} type={vis.hasOverride ? undefined : 'secondary'}>
              {visibilitySummary}
            </Text>
            <Button
              data-testid="layers-reset-visibility"
              disabled={!vis.hasOverride}
              icon={Eye}
              onClick={() => studio.resetLayerVisibility()}
              size={'small'}
              style={{ flexShrink: 0 }}
              title={t('layers.resetVisibilityTip')}
              variant={vis.hasOverride ? 'outline' : 'text'}
            >
              {t('layers.showAll')}
            </Button>
          </Flexbox>
        )}
      </PanelBlock>
      {hasBrows && (
        <PanelBlock align={'center'} horizontal justify={'space-between'} padding={'8px 12px'}>
          <Text fontSize={13}>{t('browOverlay')}</Text>
          <Switch checked={s.browOverlay} data-switch="browOverlay" onChange={(on) => studio.setBrowOverlay(on)} size={'small'} />
        </PanelBlock>
      )}
      <Flexbox gap={8}>
        {filteredParts.map((rp) => {
          const op = s.opacity.get(rp.id) ?? 1;
          const visible = !s.hidden.has(rp.id);
          const name = layerName(rp);
          const blendBadge = rp.blendMode === 'multiply' ? t('layerBadge.multiply') : rp.blendMode === 'add' ? t('layerBadge.add') : null;
          const expanded = expandedId === rp.id;
          const modelParts = s.model?.parts ?? [];
          const canMergeDown = !!findMergeDownTarget(modelParts, rp.id);
          const canDelete = modelParts.length > 1;
          const clipCandidates = expanded
            ? parts.filter((other) => other.id !== rp.id && !wouldCreateClipCycle(modelParts, rp.id, other.id))
            : [];
          return (
            <PanelBlock data-part={rp.id} gap={8} key={rp.id} padding={'8px 12px'} variant={s.solo === rp.id ? 'filled' : 'outlined'}>
              <Flexbox align={'center'} gap={6} horizontal>
                <Thumb height={rp.bounds.h} id={rp.id} label={name} onClick={() => setPreviewId(rp.id)} tex={s.model?.textures.get(rp.id)} width={rp.bounds.w} />
                <Flexbox flex={1} style={{ minWidth: 0 }}>
                  <Text ellipsis weight={600}>{name}</Text>
                  <Flexbox align={'center'} gap={4} horizontal wrap={'wrap'}>
                    <Text className={styles.mono} fontSize={12} type={'secondary'}>{rp.mesh.cols}×{rp.mesh.rows}</Text>
                    {rp.clippingId && <Tag size={'small'}>{t('layerBadge.clip')}</Tag>}
                    {blendBadge && <Tag size={'small'}>{blendBadge}</Tag>}
                  </Flexbox>
                </Flexbox>
                <Text className={styles.mono} fontSize={12} type={'secondary'}>Z{rp.z}</Text>
                <ActionIcon data-paint-part={rp.id} icon={Paintbrush} onClick={() => onPaintPart(rp.id)} size={'small'} title={t('layerPaint.open')} />
                <ActionIcon data-split-part={rp.id} icon={Scissors} onClick={() => setSplitId(rp.id)} size={'small'} title={t('layerSplit.open')} />
                <ActionIcon active={expanded} data-props-part={rp.id} icon={SlidersHorizontal} onClick={() => setExpandedId(expanded ? null : rp.id)} size={'small'} title={t('layerEdit.props')} />
                <ActionIcon active={s.solo === rp.id} data-solo={rp.id} icon={ScanSearch} onClick={() => studio.setSolo(s.solo === rp.id ? null : rp.id)} size={'small'} title={t('solo')} />
                <ActionIcon active={visible} data-layer={rp.id} icon={visible ? Eye : EyeOff} onClick={() => studio.toggleHidden(rp.id)} size={'small'} title={t('visible')} />
              </Flexbox>
              <Slider data-opacity={rp.id} max={100} min={0} onChange={(v) => studio.setOpacity(rp.id, v / 100)} step={1} unit={'%'} value={Math.round(op * 100)} />
              {expanded && (
                <Flexbox gap={8} style={{ borderBlockStart: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.2))', paddingBlockStart: 8 }}>
                  <Flexbox align={'center'} gap={4} horizontal justify={'space-between'}>
                    <Flexbox align={'center'} gap={4} horizontal>
                      <Button icon={ArrowUp} onClick={() => studio.reorderPart(rp.id, 'up')} size={'small'} title={t('layerEdit.moveUp')} variant={'outline'} />
                      <Button icon={ArrowDown} onClick={() => studio.reorderPart(rp.id, 'down')} size={'small'} title={t('layerEdit.moveDown')} variant={'outline'} />
                      <Button
                        disabled={!canMergeDown}
                        icon={Merge}
                        onClick={() => {
                          if (studio.mergePartDown(rp.id)) {
                            setExpandedId(null);
                            studio.say(t('layerEdit.merged').replace('{name}', name));
                          }
                        }}
                        size={'small'}
                        title={t('layerEdit.mergeDown')}
                        variant={'outline'}
                      />
                    </Flexbox>
                    <Button
                      danger
                      disabled={!canDelete}
                      icon={Trash2}
                      onClick={() => {
                        if (studio.deletePart(rp.id)) {
                          setExpandedId(null);
                          studio.say(t('layerEdit.deleted').replace('{name}', name));
                        }
                      }}
                      size={'small'}
                      title={t('layerEdit.delete')}
                      variant={'text'}
                    />
                  </Flexbox>
                  <Flexbox gap={4}>
                    <Text fontSize={12} type={'secondary'}>{t('layerEdit.blendMode')}</Text>
                    <Segmented
                      block
                      onChange={(v) => studio.updatePartProps(rp.id, { blendMode: v as BlendMode })}
                      options={[
                        { label: t('layerEdit.blend.normal'), value: 'normal' },
                        { label: t('layerBadge.multiply'), value: 'multiply' },
                        { label: t('layerBadge.add'), value: 'add' },
                      ]}
                      size={'small'}
                      value={rp.blendMode ?? 'normal'}
                    />
                  </Flexbox>
                  <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                    <Text fontSize={12} type={'secondary'}>{t('layerEdit.clipping')}</Text>
                    <select
                      aria-label={t('layerEdit.clipping')}
                      onChange={(e) => studio.updatePartProps(rp.id, { clippingId: e.target.value || null })}
                      style={{
                        background: 'var(--lobe-color-bg-container, transparent)',
                        border: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.3))',
                        borderRadius: 6,
                        color: 'inherit',
                        fontSize: 12,
                        maxWidth: 168,
                        padding: '3px 6px',
                      }}
                      value={rp.clippingId ?? ''}
                    >
                      <option value="">{t('layerEdit.clippingNone')}</option>
                      {clipCandidates.map((other) => (
                        <option key={other.id} value={other.id}>{layerName(other)}</option>
                      ))}
                    </select>
                  </Flexbox>
                  {(() => {
                    const srcPart = modelParts.find((p) => p.id === rp.id);
                    if (!srcPart) return null;
                    const resolvedHead = !!rp.head;
                    const resolvedDepth = rp.depth;
                    const pivotX = Math.max(0, Math.min(100, Math.round(((rp.anchor.x - rp.bounds.x) / Math.max(1, rp.bounds.w)) * 100)));
                    const pivotY = Math.max(0, Math.min(100, Math.round(((rp.anchor.y - rp.bounds.y) / Math.max(1, rp.bounds.h)) * 100)));
                    const setPivotPct = (pctX: number, pctY: number) => {
                      studio.updatePartProps(rp.id, {
                        pivot: {
                          x: rp.bounds.x + (rp.bounds.w * pctX) / 100,
                          y: rp.bounds.y + (rp.bounds.h * pctY) / 100,
                        },
                      });
                    };
                    return (
                      <>
                        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                          <Text fontSize={12} type={'secondary'}>{t('layerEdit.bone')}</Text>
                          <Segmented
                            data-testid={`layer-bone-${rp.id}`}
                            onChange={(v) => studio.updatePartProps(rp.id, { head: v === 'head' })}
                            options={[
                              { label: t('layerEdit.boneHead'), value: 'head' },
                              { label: t('layerEdit.boneBody'), value: 'body' },
                            ]}
                            size={'small'}
                            value={resolvedHead ? 'head' : 'body'}
                          />
                        </Flexbox>
                        <Flexbox gap={4}>
                          <Flexbox align={'center'} horizontal justify={'space-between'}>
                            <Text fontSize={12} type={'secondary'}>{t('layerEdit.depth')}</Text>
                            <Flexbox align={'center'} gap={4} horizontal>
                              <Tag className={styles.mono} size={'small'}>{resolvedDepth.toFixed(2)}</Tag>
                              {srcPart.depth !== undefined && (
                                <Button onClick={() => studio.updatePartProps(rp.id, { depth: null })} size={'small'} variant={'text'}>
                                  {t('layerEdit.resetAuto')}
                                </Button>
                              )}
                            </Flexbox>
                          </Flexbox>
                          <Slider
                            data-testid={`layer-depth-${rp.id}`}
                            max={2}
                            min={-0.5}
                            onChange={(v) => studio.updatePartProps(rp.id, { depth: v })}
                            step={0.05}
                            value={resolvedDepth}
                          />
                        </Flexbox>
                        <Flexbox gap={4}>
                          <Flexbox align={'center'} horizontal justify={'space-between'}>
                            <Text fontSize={12} type={'secondary'}>{t('layerEdit.pivot')}</Text>
                            <Flexbox align={'center'} gap={4} horizontal>
                              <Button onClick={() => setPivotPct(50, 4)} size={'small'} variant={'outline'}>{t('layerEdit.pivotTop')}</Button>
                              <Button onClick={() => setPivotPct(50, 50)} size={'small'} variant={'outline'}>{t('layerEdit.pivotCenter')}</Button>
                              {srcPart.pivot && (
                                <Button onClick={() => studio.updatePartProps(rp.id, { pivot: null })} size={'small'} variant={'text'}>
                                  {t('layerEdit.resetAuto')}
                                </Button>
                              )}
                            </Flexbox>
                          </Flexbox>
                          <Flexbox align={'center'} gap={8} horizontal>
                            <Text className={styles.mono} fontSize={11} type={'secondary'}>X {pivotX}%</Text>
                            <div style={{ flex: 1 }}>
                              <Slider
                                data-testid={`layer-pivot-x-${rp.id}`}
                                max={100}
                                min={0}
                                onChange={(v) => setPivotPct(v, pivotY)}
                                step={1}
                                value={pivotX}
                              />
                            </div>
                            <Text className={styles.mono} fontSize={11} type={'secondary'}>Y {pivotY}%</Text>
                            <div style={{ flex: 1 }}>
                              <Slider
                                data-testid={`layer-pivot-y-${rp.id}`}
                                max={100}
                                min={0}
                                onChange={(v) => setPivotPct(pivotX, v)}
                                step={1}
                                value={pivotY}
                              />
                            </div>
                          </Flexbox>
                        </Flexbox>
                      </>
                    );
                  })()}
                </Flexbox>
              )}
            </PanelBlock>
          );
        })}
      </Flexbox>
      <LayerPreviewModal activeId={previewId} items={previewItems} onSelect={setPreviewId} />
      <LayerSplitModal
        existingIds={existingIds}
        label={splitTargetLabel}
        onApply={(res) => {
          if (!splitTarget) return;
          if (studio.applyLocalPartSplit(splitTarget.id, res)) {
            studio.say(t('layerSplit.done').replace('{name}', splitTargetLabel));
          }
        }}
        onClose={() => setSplitId(null)}
        part={splitTarget}
      />
      <ProductionQaModal onClose={() => setQaOpen(false)} onTouchUpPart={onPaintPart} open={qaOpen} />
    </Flexbox>
  );
}

const SETTINGS: { key: keyof PhysicsSettings; max: number; min: number; step: number; unit?: string }[] = [
  { key: 'eyeJelly', max: 2, min: 0, step: 0.01 },
  { key: 'clothSway', max: 2, min: 0, step: 0.01 },
  { key: 'hairSpring', max: 2, min: 0.2, step: 0.01 },
  { key: 'damping', max: 2, min: 0.2, step: 0.01 },
  { key: 'accBounce', max: 2, min: 0, step: 0.01 },
  { key: 'breathRate', max: 2.5, min: 0.3, step: 0.01 },
  { key: 'blinkInterval', max: 8, min: 1, step: 0.1, unit: 's' },
];

function SettingRow({ def }: { def: (typeof SETTINGS)[number] }) {
  const studio = useStudio();
  const c = studio.controller;
  const [v, setV] = useState(c.settings[def.key]);
  const set = (n: number) => { c.settings[def.key] = n; setV(n); };
  return (
    <Flexbox data-setting={def.key} gap={4} onDoubleClick={() => set(DEFAULT_SETTINGS[def.key])} title={t('dblReset')}>
      <Flexbox align={'center'} horizontal justify={'space-between'}>
        <Text>{t(`set.${def.key}`)}</Text>
        <Tag className={styles.mono}>{def.unit ? `${v.toFixed(2)}${def.unit}` : v.toFixed(2)}</Tag>
      </Flexbox>
      <Slider max={def.max} min={def.min} onChange={set} step={def.step} value={v} />
    </Flexbox>
  );
}

function PhysicsTab() {
  const studio = useStudio();
  const s = useSnapshot();
  const rows: [keyof Controller['toggles'], string][] = [['follow', t('follow')], ['physics', t('physics')], ['breath', t('breath')], ['blink', t('blink')], ['glow', t('glow')]];
  return (
    <Flexbox gap={8}>
      <PanelBlock padding={'0 12px'}>
        {rows.map(([key, label], i) => (
          <Flexbox align={'center'} horizontal justify={'space-between'} key={key} paddingBlock={12} style={i ? { borderBlockStart: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.2))' } : undefined}>
            <Text>{label}</Text>
            <Switch checked={s.toggles[key]} data-switch={key} onChange={(on) => studio.setToggle(key, on)} />
          </Flexbox>
        ))}
      </PanelBlock>
      <PanelBlock gap={12} padding={12}>
        {SETTINGS.map((d) => <SettingRow def={d} key={d.key} />)}
      </PanelBlock>
    </Flexbox>
  );
}

/** The work being edited: its saved versions (go back to any of them) and the ways to take the model out. */
function SettingsTab({ onPaintPart }: { onPaintPart: (id: string) => void }) {
  const studio = useStudio();
  const s = useSnapshot();
  const [project, setProject] = useState<ProjectRow | null>(null);
  useEffect(() => {
    if (!s.projectId) { setProject(null); return; }
    let live = true;
    listProjects().then((rows) => { if (live) setProject(rows.find((p) => p.id === s.projectId) ?? null); }, () => { if (live) setProject(null); });
    return () => { live = false; };
  }, [s.projectId, s.projectsRev]);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  useEffect(() => { setName(project?.name ?? ''); }, [project?.id, project?.name]);
  const trimmed = name.trim();
  const saveName = async () => {
    if (!project || !trimmed || trimmed === project.name || renaming) return;
    setRenaming(true);
    await studio.renameProject(project.id, trimmed).catch((e: Error) => studio.say(e.message));
    setRenaming(false);
  };
  const currentId = s.projectId ?? s.draftId ?? undefined;
  const rows = [
    { icon: Camera, id: 'btn-export-png', label: t('snapshot'), run: () => void studio.takeSnapshot() },
    { icon: Layers, id: 'btn-export-psd', label: t('exportPsd'), run: () => studio.exportPsd() },
    { icon: FileArchive, id: 'btn-export-zip', label: t('exportZip'), run: () => void studio.exportZip() },
    { icon: FileJson, id: 'btn-export-json', label: t('exportJson'), run: () => studio.exportJson() },
  ];
  return (
    <Flexbox gap={8}>
      {project && (
        <PanelBlock data-testid="settings-name" gap={8} padding={12}>
          <Text weight={600}>{t('proj.nameLabel')}</Text>
          <Flexbox gap={6} horizontal>
            <Input data-testid="settings-name-input" maxLength={80} onChange={(e) => setName(e.target.value)} onPressEnter={() => void saveName()} placeholder={t('proj.namePlaceholder')} value={name} />
            <Button data-testid="settings-name-save" disabled={!trimmed || trimmed === project.name} loading={renaming} onClick={() => void saveName()} variant={'primary'}>{t('proj.ok')}</Button>
          </Flexbox>
        </PanelBlock>
      )}
      <PanelBlock data-testid="settings-versions" gap={8} padding={12}>
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text weight={600}>{t('ver.title')}</Text>
          {project && <Text ellipsis fontSize={12} type={'secondary'}>{studio.currentLookName() || t('looks.main')}</Text>}
        </Flexbox>
        {project ? <VersionList lookId={s.lookId} project={project} rev={s.projectsRev} /> : <Text fontSize={12} type={'secondary'}>{t('ver.none')}</Text>}
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <Text weight={600}>{t('tab.export')}</Text>
        <Button block data-testid="settings-prod-qa" disabled={!s.model} icon={ShieldCheck} onClick={() => setQaOpen(true)} variant={'primary'}>
          {t('prodQa.openBtn')}
        </Button>
        {rows.map((r) => (
          <Button block disabled={!s.model} icon={r.icon} id={r.id} key={r.id} onClick={r.run}>{r.label}</Button>
        ))}
      </PanelBlock>
      <ProductionQaModal onClose={() => setQaOpen(false)} onTouchUpPart={onPaintPart} open={qaOpen} />
      {currentId && (
        <PanelBlock data-testid="settings-advanced" gap={8} padding={12}>
          <Text weight={600}>{t('tab.advanced')}</Text>
          {confirming ? (
            <Flexbox align={'center'} data-testid="confirm-delete-project" gap={6} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('proj.deleteAsk')}</Text>
              <Flexbox gap={6} horizontal>
                <Button disabled={removing} onClick={() => setConfirming(false)} size={'small'}>{t('art.cancel')}</Button>
                <Button danger loading={removing} onClick={async () => {
                  if (removing) return;
                  setRemoving(true);
                  try {
                    await (s.projectId ? studio.removeProject(currentId) : studio.removeDraft(currentId));
                    setConfirming(false);
                  } catch (e) {
                    studio.say((e as Error).message);
                  } finally {
                    setRemoving(false);
                  }
                }} size={'small'} variant={'primary'}>{t('wb.confirmDelete')}</Button>
              </Flexbox>
            </Flexbox>
          ) : (
            <Button block danger data-testid="delete-project" icon={Trash2} onClick={() => setConfirming(true)}>{t('proj.delete')}</Button>
          )}
        </PanelBlock>
      )}
    </Flexbox>
  );
}


const chatKV = (): KV => ({ getItem: (k) => window.localStorage.getItem(k), setItem: (k, v) => window.localStorage.setItem(k, v) });

/** One continuous conversation with an assistant that changes the open character through a fixed set of actions. Saved per character, so the user can keep adjusting later. */
function AssistantTab() {
  const studio = useStudio();
  const account = useAccount();
  const s = useSnapshot();
  const character = s.model?.name ?? '';
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [billingError, setBillingError] = useState<unknown>(null);
  const lastPrompt = useRef('');
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const loaded = useRef('');
  useEffect(() => {
    setTurns(character ? loadTurns(chatKV(), character) : []);
    setBillingError(null);
    loaded.current = character;
  }, [character]);
  const commit = (next: Turn[]) => {
    setTurns(next);
    if (character && loaded.current === character) saveTurns(chatKV(), character, next);
  };
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, busy]);
  const nameOf = (id: string): string => {
    const rp = studio.getSnapshot().model?.rig.parts.find((p) => p.id === id);
    return rp ? layerName(rp) : id;
  };
  const send = async (overrideMsg?: string) => {
    const msg = (overrideMsg ?? text).trim();
    if (!msg || busy || !s.model || !account.user) return;
    if (!overrideMsg) setText('');
    lastPrompt.current = msg;
    setBillingError(null);
    const history = turnsToHistory([...turns, { role: 'user', text: msg }]);
    let cur: Turn[] = overrideMsg ? turns : [...turns, { role: 'user', text: msg }];
    commit(cur);
    setBusy(t('ai.thinking'));
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const res = await ask(studio, history, nameOf);
      const notes = await runActions(studio, res.actions, nameOf, ctl.signal, (name) => setBusy(`${t('ai.drawing')}${name}`));
      const errors = res.dropped ? [t('ai.dropped').replace('{n}', String(res.dropped))] : undefined;
      cur = [...cur, { ...(errors ? { errors } : {}), notes, role: 'assistant', text: res.reply || (res.actions.length ? '✓' : '…') }];
      void account.refreshBilling();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        if (e instanceof NotSignedInError) {
          account.expire();
        } else if (isInsufficientCredits(e)) {
          setBillingError(e);
          void account.refreshBilling();
        } else {
          cur = [...cur, { role: 'assistant', text: `${t('failed')}: ${(e as Error).message}` }];
        }
      }
    } finally {
      commit(cur);
      setBusy(null);
      abort.current = null;
    }
  };
  return (
    <Flexbox data-testid="assistant" gap={8}>
      <InlineSignInBar intent={{ tab: 'assistant' }} messageKey="wb.signInInlineAssistant" />
      {!!billingError && (
        <CreditNotice
          error={billingError}
          onRetry={lastPrompt.current ? () => { void send(lastPrompt.current); } : undefined}
        />
      )}
      <PanelBlock gap={8} padding={12}>
        {turns.length === 0 && <Text fontSize={12} type={'secondary'}>{s.model ? t('ai.hint') : t('ai.noModel')}</Text>}
        {turns.length === 0 && s.model && <Text fontSize={12} type={'secondary'}>{t('ai.continueHint')}</Text>}
        {turns.map((b, i) => (
          <Flexbox align={b.role === 'user' ? 'flex-end' : 'flex-start'} gap={4} key={i}>
            <Text style={{ background: b.role === 'user' ? 'var(--lobe-color-fill-secondary, rgba(128,128,128,.15))' : undefined, borderRadius: 8, maxWidth: '92%', padding: b.role === 'user' ? '6px 10px' : 0, whiteSpace: 'pre-wrap' }}>{b.text}</Text>
            {visibleTurnNotes(b).map((n, j) => <Text fontSize={12} key={j} type={'danger'}>{n}</Text>)}
          </Flexbox>
        ))}
        {busy && <Text fontSize={12} type={'secondary'}>{busy}</Text>}
        <div ref={end} />
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <TextArea autoSize={{ maxRows: 6, minRows: 2 }} data-testid="assistant-input" disabled={!s.model || !account.user} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} placeholder={t('ai.placeholder')} value={text} />
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'}>{t('ai.cost')}</Text>
          <Flexbox gap={6} horizontal>
            <ActionIcon disabled={!turns.length || !!busy} icon={Eraser} onClick={() => commit([])} size={'small'} title={t('ai.clear')} />
            {busy ? <Button icon={Square} onClick={() => abort.current?.abort()} size={'small'}>{t('ai.stop')}</Button> : <Button data-testid="assistant-send" disabled={!text.trim() || !s.model || !account.user} icon={Send} onClick={() => void send()} size={'small'} variant={'primary'}>{t('ai.send')}</Button>}
          </Flexbox>
        </Flexbox>
      </PanelBlock>
    </Flexbox>
  );
}

export function RightPanel() {
  const studio = useStudio();
  const s = useSnapshot();
  const [tab, setTab] = useState('params');
  const [paintId, setPaintId] = useState<string | null>(null);
  const booting = useBooting();
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<string>).detail);
    window.addEventListener('studio:right-tab', on);
    return () => window.removeEventListener('studio:right-tab', on);
  }, []);
  const paintTarget = useMemo(() => (paintId && s.model ? s.model.parts.find((p) => p.id === paintId) ?? null : null), [s.model, s.modelId, paintId]);
  const paintTargetLabel = useMemo(() => {
    if (!paintId || !s.model) return '';
    const rp = s.model.rig.parts.find((p) => p.id === paintId);
    return rp ? layerName(rp) : paintId;
  }, [s.lang, s.model, s.modelId, paintId]);
  return (
    <Flexbox className={styles.right} data-panel="right" gap={8}>
      {!booting && (
        <PanelBlock padding={4} style={{ flex: 'none' }}>
          <Tabs
            activeKey={tab}
            items={[
              { key: 'params', label: t('tab.params') },
              { key: 'layers', label: t('tab.layers') },
              { key: 'physics', label: t('tab.physics') },
              { key: 'assistant', label: t('tab.assistant') },
              { key: 'settings', label: t('tab.settings') },
            ]}
            onChange={setTab}
            size={'small'}
            variant={'rounded'}
          />
        </PanelBlock>
      )}
      <Flexbox gap={8} style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'thin' }}>
        {/* the chat stays mounted so a conversation (and a redraw in flight) survives a visit to another tab */}
        <div hidden={booting || tab !== 'assistant'}><AssistantTab /></div>
        {booting ? <RightSkeleton /> : tab === 'params' ? <ParamsTab /> : tab === 'layers' ? <LayersTab onPaintPart={setPaintId} /> : tab === 'settings' ? <SettingsTab onPaintPart={setPaintId} /> : tab === 'physics' ? <PhysicsTab /> : null}
      </Flexbox>
      <LayerPaintModal
        canvasSize={s.model?.canvas ?? { height: 1, width: 1 }}
        label={paintTargetLabel}
        onApply={(nextPart) => {
          if (!paintTarget) return;
          if (studio.applyPartEdit(paintTarget.id, nextPart)) {
            studio.say(t('layerPaint.done').replace('{name}', paintTargetLabel));
          }
        }}
        onClose={() => setPaintId(null)}
        part={paintTarget}
        source={s.model?.source ?? null}
      />
    </Flexbox>
  );
}

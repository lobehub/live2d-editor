import { ActionIcon, Button, Flexbox, Slider, Tag, Text, Tooltip } from '@lobehub/ui';
import { Box, GripHorizontal, Layers, Pin, PinOff, RotateCcw, Ruler, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { prettyId } from '../../core/layers.ts';
import type { RigPart } from '../../core/types.ts';
import {
  buildExplodeScene,
  EXPLODE_AXES,
  EXPLODE_AXIS_HEX,
  EXPLODE_GROUP_HEX,
} from '../../render/explode.ts';
import { planPasses } from '../../render/passes.ts';
import type { ExplodeAxis, ExplodeCameraPreset } from '../../render/types.ts';
import { getLang, partLabel, t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

export const EXPLODE_PANEL_WIDTH = 296;
export const EXPLODE_PANEL_MARGIN = 12;

const CAMERA_PRESETS: readonly ExplodeCameraPreset[] = ['perspective', 'iso', 'side'];

export interface FloatingPos {
  x: number;
  y: number;
}

/** Clamp a floating HUD panel's top-left offset so it always stays fully reachable inside the viewport. */
export function clampFloatingPos(
  pos: FloatingPos,
  viewportW: number,
  viewportH: number,
  panelW: number,
  panelH: number,
  margin = EXPLODE_PANEL_MARGIN,
): FloatingPos {
  const maxX = Math.max(margin, viewportW - panelW - margin);
  const maxY = Math.max(margin, viewportH - panelH - margin);
  return {
    x: Math.round(Math.min(maxX, Math.max(margin, pos.x))),
    y: Math.round(Math.min(maxY, Math.max(margin, pos.y))),
  };
}

/** Initial stage placement for the 3D explode HUD: tucked just inside the stage top-left, off the centered character. */
export function defaultExplodePanelPos(viewportW: number, viewportH: number): FloatingPos {
  const x = viewportW > 768 ? 344 : EXPLODE_PANEL_MARGIN;
  const y = viewportW > 768 ? 60 : 56;
  return clampFloatingPos({ x, y }, viewportW, viewportH, EXPLODE_PANEL_WIDTH, 260);
}

function formatPartName(id: string, parts: readonly RigPart[]): string {
  const tr = partLabel(id);
  if (tr !== id) return tr;
  const rp = parts.find((p) => p.id === id);
  if (rp) {
    if (getLang() === 'zh' && rp.nameZh) return rp.nameZh;
    if (rp.name && rp.name !== rp.id) return rp.name;
  }
  return prettyId(id);
}

/** Draggable floating HUD panel for 3-axis (X / Y / Z) 3D layer explode inspection, camera presets, and depth guides. */
export function ExplodePanel() {
  const studio = useStudio();
  const s = useSnapshot();
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<FloatingPos>(() =>
    typeof window === 'undefined'
      ? { x: 344, y: 60 }
      : defaultExplodePanelPos(window.innerWidth, window.innerHeight),
  );
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ originX: number; originY: number; pointerId: number; startX: number; startY: number } | null>(null);

  // Keep panel inside the viewport when the window resizes or when reopened after a resize.
  useEffect(() => {
    if (!s.explode || !s.model) return;
    const clampNow = () => {
      const rect = panelRef.current?.getBoundingClientRect();
      const w = rect?.width || EXPLODE_PANEL_WIDTH;
      const h = rect?.height || 260;
      setPos((cur) => clampFloatingPos(cur, window.innerWidth, window.innerHeight, w, h));
    };
    clampNow();
    window.addEventListener('resize', clampNow);
    return () => window.removeEventListener('resize', clampNow);
  }, [s.explode, s.model]);

  const structuralScene = useMemo(() => {
    if (!s.explode || !s.model) return null;
    const plan = planPasses(s.model.rig.parts);
    return buildExplodeScene(
      s.model.rig,
      plan,
      { amount: s.explodeAmount, yaw: 0, pitch: 0, axis: s.explodeAxis },
      s.hidden,
      s.solo,
    );
  }, [s.explode, s.model, s.modelId, s.hidden, s.solo, s.explodeAxis, s.explodeAmount]);

  if (!s.explode || !s.model) return null;

  const scene = studio.getExplodeScene() ?? structuralScene;
  const strataCount = scene?.strata.length ?? s.model.rig.parts.length;
  const visiblePartsCount = scene
    ? scene.strata.reduce((acc, st) => acc + st.partIds.length, 0)
    : s.model.rig.parts.length;
  const activeStratumId = s.explodeHover ?? s.explodeFocus;
  const activeStratum = activeStratumId && scene
    ? scene.strata.find((st) => st.id === activeStratumId) ?? null
    : null;
  const isPinned = !!activeStratum && s.explodeFocus === activeStratum.id;
  const activeAxisColor = EXPLODE_AXIS_HEX[s.explodeAxis];

  const onHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      originX: pos.x,
      originY: pos.y,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
    };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = panelRef.current?.getBoundingClientRect();
    const w = rect?.width || EXPLODE_PANEL_WIDTH;
    const h = rect?.height || 260;
    setPos(
      clampFloatingPos(
        { x: drag.originX + (e.clientX - drag.startX), y: drag.originY + (e.clientY - drag.startY) },
        window.innerWidth,
        window.innerHeight,
        w,
        h,
      ),
    );
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  return (
    <div
      className={styles.explodeHud}
      data-axis={s.explodeAxis}
      data-dragging={dragging ? '' : undefined}
      data-explode-panel=""
      onPointerDown={(e) => e.stopPropagation()}
      ref={panelRef}
      style={{ transform: `translate3d(${pos.x}px, ${pos.y}px, 0)` }}
    >
      <div
        className={styles.explodeHudHeader}
        data-testid="explode-drag-handle"
        onPointerCancel={endDrag}
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={endDrag}
      >
        <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
          <GripHorizontal size={13} style={{ flex: 'none', opacity: 0.45 }} />
          <Box size={14} style={{ color: activeAxisColor, flex: 'none' }} />
          <Text ellipsis fontSize={12} weight={600}>{t('explode.amount')}</Text>
        </Flexbox>
        <Flexbox align={'center'} gap={4} horizontal style={{ flex: 'none' }}>
          <Tag className={styles.mono} style={{ fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}>
            {t('explode.count')
              .replace('{strata}', String(strataCount))
              .replace('{parts}', String(visiblePartsCount))}
          </Tag>
          <ActionIcon
            aria-label={t('explode.btn')}
            data-testid="explode-close"
            icon={X}
            onClick={() => studio.setExplode(false)}
            size={'small'}
          />
        </Flexbox>
      </div>

      <Flexbox gap={12} padding={'10px 12px 12px'}>
        {/* 3-axis selector: Z / X / Y with DCC color coding */}
        <Flexbox gap={6}>
          <Flexbox align={'center'} horizontal justify={'space-between'}>
            <Text fontSize={11} type={'secondary'} weight={500}>{t('explode.axis')}</Text>
            <Text fontSize={11} style={{ color: activeAxisColor }} weight={500}>
              {t(`explode.axisDesc.${s.explodeAxis}`)}
            </Text>
          </Flexbox>
          <div className={styles.explodeAxisGroup} data-testid="explode-axis-switcher" role="radiogroup">
            {EXPLODE_AXES.map((axis: ExplodeAxis) => {
              const active = s.explodeAxis === axis;
              const hex = EXPLODE_AXIS_HEX[axis];
              return (
                <button
                  aria-checked={active}
                  className={styles.explodeAxisBtn}
                  data-active={active ? '' : undefined}
                  data-explode-axis={axis}
                  key={axis}
                  onClick={() => studio.setExplodeAxis(axis)}
                  role="radio"
                  style={{ '--axis-color': hex } as React.CSSProperties}
                  type="button"
                >
                  <span className={styles.explodeAxisDot} style={{ background: hex }} />
                  <span>{t(`explode.axis.${axis}`)}</span>
                </button>
              );
            })}
          </div>
        </Flexbox>

        {/* Explode spacing slider */}
        <Flexbox gap={4}>
          <Flexbox align={'center'} horizontal justify={'space-between'}>
            <Text fontSize={11} type={'secondary'} weight={500}>{t('explode.spacing')}</Text>
            <Text className={styles.mono} fontSize={11} weight={600}>
              {Math.round(s.explodeAmount * 100)}%
            </Text>
          </Flexbox>
          <Slider
            data-explode-amount=""
            max={100}
            min={0}
            onChange={(v) => studio.setExplodeAmount(v / 100)}
            step={1}
            value={Math.round(s.explodeAmount * 100)}
          />
        </Flexbox>

        {/* Camera angle presets + quick reset */}
        <Flexbox gap={6}>
          <Flexbox align={'center'} horizontal justify={'space-between'}>
            <Text fontSize={11} type={'secondary'} weight={500}>{t('explode.camera')}</Text>
            <Tooltip title={t('explode.reset')}>
              <Button
                data-testid="explode-reset-orbit"
                icon={RotateCcw}
                onClick={studio.resetOrbit}
                size={'small'}
                style={{ height: 22, paddingInline: 6 }}
                variant={'text'}
              >
                {t('explode.reset')}
              </Button>
            </Tooltip>
          </Flexbox>
          <div className={styles.explodePresetRow} data-testid="explode-camera-presets">
            {CAMERA_PRESETS.map((preset) => {
              const active = s.explodePreset === preset;
              return (
                <button
                  aria-pressed={active}
                  className={styles.explodeChipBtn}
                  data-active={active ? '' : undefined}
                  data-explode-preset={preset}
                  key={preset}
                  onClick={() => studio.setExplodePreset(preset)}
                  type="button"
                >
                  {t(`explode.preset.${preset}`)}
                </button>
              );
            })}
          </div>
        </Flexbox>

        {/* Visual hierarchy toggles */}
        <div className={styles.explodeToggleRow}>
          <button
            aria-pressed={s.explodeGuides}
            className={styles.explodeChipBtn}
            data-active={s.explodeGuides ? '' : undefined}
            data-testid="explode-toggle-guides"
            onClick={() => studio.setExplodeGuides(!s.explodeGuides)}
            type="button"
          >
            <Layers size={12} />
            <span>{t('explode.guides')}</span>
          </button>
          <button
            aria-pressed={s.explodeLabels}
            className={styles.explodeChipBtn}
            data-active={s.explodeLabels ? '' : undefined}
            data-testid="explode-toggle-labels"
            onClick={() => studio.setExplodeLabels(!s.explodeLabels)}
            type="button"
          >
            <Ruler size={12} />
            <span>{t('explode.labels')}</span>
          </button>
        </div>

        {/* Contextual focused/hovered stratum readout OR compact gesture hint */}
        {activeStratum ? (
          <div className={styles.explodeFocusBar} data-testid="explode-focus-bar">
            <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
              <span
                className={styles.explodeAxisDot}
                style={{ background: EXPLODE_GROUP_HEX[activeStratum.group] }}
              />
              <Text ellipsis fontSize={11} weight={600}>
                {formatPartName(activeStratum.labelPartId, s.model.rig.parts)}
              </Text>
              <Text className={styles.mono} fontSize={10} style={{ flex: 'none' }} type={'secondary'}>
                {t('explode.rank')
                  .replace('{rank}', String(activeStratum.rank))
                  .replace('{total}', String(strataCount))}
              </Text>
            </Flexbox>
            {isPinned ? (
              <Tooltip title={t('explode.clearFocus')}>
                <ActionIcon
                  aria-label={t('explode.clearFocus')}
                  data-testid="explode-unpin"
                  icon={PinOff}
                  onClick={() => studio.setExplodeFocus(null)}
                  size={'small'}
                />
              </Tooltip>
            ) : (
              <Pin size={12} style={{ flex: 'none', opacity: 0.45 }} />
            )}
          </div>
        ) : (
          <Text fontSize={11} style={{ lineHeight: 1.4, opacity: 0.8 }} type={'secondary'}>
            {t('explode.tip')}
          </Text>
        )}
      </Flexbox>
    </div>
  );
}

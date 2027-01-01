import { ActionIcon, Button, Flexbox, Slider, Text } from '@lobehub/ui';
import { Box, GripHorizontal, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

export const EXPLODE_PANEL_WIDTH = 280;
export const EXPLODE_PANEL_MARGIN = 12;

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
  return clampFloatingPos({ x, y }, viewportW, viewportH, EXPLODE_PANEL_WIDTH, 148);
}

/** Draggable floating HUD panel for adjusting 3D Z-axis layer explode depth and orbiting the stage. */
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
      const h = rect?.height || 148;
      setPos((cur) => clampFloatingPos(cur, window.innerWidth, window.innerHeight, w, h));
    };
    clampNow();
    window.addEventListener('resize', clampNow);
    return () => window.removeEventListener('resize', clampNow);
  }, [s.explode, s.model]);

  if (!s.explode || !s.model) return null;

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
    const h = rect?.height || 148;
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
          <GripHorizontal size={14} style={{ flex: 'none', opacity: 0.5 }} />
          <Box size={14} style={{ flex: 'none' }} />
          <Text ellipsis fontSize={12} weight={600}>{t('explode.amount')}</Text>
        </Flexbox>
        <ActionIcon
          aria-label={t('explode.btn')}
          data-testid="explode-close"
          icon={X}
          onClick={() => studio.setExplode(false)}
          size={'small'}
        />
      </div>

      <Flexbox gap={8} padding={'8px 12px 12px'}>
        <Slider
          data-explode-amount=""
          max={100}
          min={0}
          onChange={(v) => studio.setExplodeAmount(v / 100)}
          step={1}
          unit={'%'}
          value={Math.round(s.explodeAmount * 100)}
        />
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text fontSize={11} style={{ lineHeight: 1.4 }} type={'secondary'}>{t('explode.tip')}</Text>
          <Button
            data-testid="explode-reset-orbit"
            icon={RotateCcw}
            onClick={studio.resetOrbit}
            size={'small'}
            style={{ flex: 'none' }}
            variant={'outline'}
          >
            {t('explode.reset')}
          </Button>
        </Flexbox>
      </Flexbox>
    </div>
  );
}

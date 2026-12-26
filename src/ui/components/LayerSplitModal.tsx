import { Button, Flexbox, Modal, Segmented, Slider, Switch, Tag, Text } from '@lobehub/ui';
import { MousePointerClick, Scissors, Slash } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  computeLineSplitMask,
  computePointSplitMask,
  type LocalSplitMode,
  type LocalSplitResult,
  splitPartAtPoint,
  splitPartByLine,
  type SplitPreviewMask,
} from '../../core/layerSplit.ts';
import type { Part } from '../../core/types.ts';
import { t } from '../i18n.ts';
import { rawToCanvas } from '../imageio.ts';

type SplitTool = 'point' | 'line';

const CHECKER_BG =
  'repeating-conic-gradient(rgba(128,128,128,.22) 0% 25%, rgba(128,128,128,.08) 0% 50%) 50% / 16px 16px';

/**
 * Interactive local layer re-segmentation modal: lets the user click an island/color region
 * or drag a cut line across any part to split it cleanly into two riggable layers on the spot.
 */
export function LayerSplitModal({
  existingIds,
  label,
  onApply,
  onClose,
  part,
}: {
  existingIds: string[];
  label: string;
  onApply: (result: LocalSplitResult) => void;
  onClose: () => void;
  part: Part | null;
}) {
  const [tool, setTool] = useState<SplitTool>('point');
  const [pointMode, setPointMode] = useState<LocalSplitMode>('auto');
  const [tolerance, setTolerance] = useState(38);
  const [fillParentHole, setFillParentHole] = useState(true);
  const [feather, setFeather] = useState(10);
  const [seed, setSeed] = useState<{ x: number; y: number } | null>(null);
  const [line, setLine] = useState<{ p0: { x: number; y: number }; p1: { x: number; y: number } } | null>(null);
  const [draggingLine, setDraggingLine] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseCanvas = useMemo(() => (part ? rawToCanvas(part.image) : null), [part]);

  useEffect(() => {
    setSeed(null);
    setLine(null);
    setDraggingLine(false);
  }, [part?.id]);

  const preview: SplitPreviewMask | null = useMemo(() => {
    if (!part) return null;
    if (tool === 'point') {
      if (!seed) return null;
      return computePointSplitMask(part, seed.x, seed.y, { mode: pointMode, tolerance });
    }
    if (!line) return null;
    return computeLineSplitMask(part, line.p0, line.p1, { feather });
  }, [feather, line, part, pointMode, seed, tolerance, tool]);

  // Draw part artwork + translucent child mask overlay + seed/line guides onto the preview canvas
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !part || !baseCanvas) return;
    const { width: w, height: h } = part.image;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, w, h);
    g.drawImage(baseCanvas, 0, 0);

    if (preview) {
      const overlay = document.createElement('canvas');
      overlay.width = w;
      overlay.height = h;
      const og = overlay.getContext('2d')!;
      const imgData = og.createImageData(w, h);
      const od = imgData.data;
      const pm = preview.mask;
      const sd = part.image.data;
      for (let i = 0; i < pm.length; i++) {
        const m = pm[i];
        if (m === 0 || sd[i * 4 + 3] < 8) continue;
        const o = i * 4;
        od[o] = 56;
        od[o + 1] = 189;
        od[o + 2] = 248;
        od[o + 3] = Math.round((m / 255) * 145);
      }
      og.putImageData(imgData, 0, 0);
      g.drawImage(overlay, 0, 0);
    }

    const strokeScale = Math.max(1, Math.max(w, h) / 280);
    if (tool === 'point' && seed) {
      g.save();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 2.5 * strokeScale;
      g.beginPath();
      g.arc(seed.x, seed.y, 6 * strokeScale, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = '#0284c7';
      g.lineWidth = 1.5 * strokeScale;
      g.beginPath();
      g.arc(seed.x, seed.y, 6 * strokeScale, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    } else if (tool === 'line' && line) {
      g.save();
      g.strokeStyle = '#ffffff';
      g.lineWidth = 3 * strokeScale;
      g.setLineDash([6 * strokeScale, 4 * strokeScale]);
      g.beginPath();
      g.moveTo(line.p0.x, line.p0.y);
      g.lineTo(line.p1.x, line.p1.y);
      g.stroke();
      g.strokeStyle = '#0284c7';
      g.lineWidth = 1.6 * strokeScale;
      g.beginPath();
      g.moveTo(line.p0.x, line.p0.y);
      g.lineTo(line.p1.x, line.p1.y);
      g.stroke();
      g.restore();
    }
  }, [baseCanvas, line, part, preview, seed, tool]);

  const toLocal = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } | null => {
      const c = canvasRef.current;
      if (!c || !part) return null;
      const r = c.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      const x = ((e.clientX - r.left) / r.width) * part.image.width;
      const y = ((e.clientY - r.top) / r.height) * part.image.height;
      return {
        x: Math.max(0, Math.min(part.image.width - 1, x)),
        y: Math.max(0, Math.min(part.image.height - 1, y)),
      };
    },
    [part],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toLocal(e);
    if (!pt) return;
    if (tool === 'point') {
      setSeed(pt);
    } else {
      e.currentTarget.setPointerCapture(e.pointerId);
      setLine({ p0: pt, p1: pt });
      setDraggingLine(true);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool !== 'line' || !draggingLine) return;
    const pt = toLocal(e);
    if (!pt) return;
    setLine((prev) => (prev ? { ...prev, p1: pt } : null));
  };

  const onPointerUp = () => {
    if (draggingLine) setDraggingLine(false);
  };

  const handleApply = () => {
    if (!part || !preview) return;
    const res =
      tool === 'point' && seed
        ? splitPartAtPoint(part, seed.x, seed.y, {
            existingIds,
            fillParentHole,
            mode: pointMode,
            tolerance,
          })
        : tool === 'line' && line
          ? splitPartByLine(part, line.p0, line.p1, {
              existingIds,
              feather,
            })
          : null;
    if (!res) return;
    onApply(res);
    onClose();
  };

  const pct = preview && preview.totalOpaquePixels > 0
    ? Math.max(1, Math.round((preview.selectedPixels / preview.totalOpaquePixels) * 100))
    : null;

  return (
    <Modal
      cancelText={t('art.cancel')}
      destroyOnHidden
      okButtonProps={{ disabled: !preview }}
      okText={t('layerSplit.apply')}
      onCancel={onClose}
      onOk={handleApply}
      open={!!part}
      title={
        <Flexbox align={'center'} gap={8} horizontal>
          <Scissors size={16} />
          <Text ellipsis weight={600}>{t('layerSplit.title').replace('{name}', label)}</Text>
          {part && <Tag size={'small'}>{part.image.width}×{part.image.height}</Tag>}
        </Flexbox>
      }
      width={'min(640px, 92vw)'}
    >
      {part && (
        <Flexbox data-testid="layer-split-modal" gap={12}>
          <Segmented
            block
            onChange={(v) => {
              setTool(v as SplitTool);
              setSeed(null);
              setLine(null);
            }}
            options={[
              {
                label: (
                  <Flexbox align={'center'} gap={6} horizontal justify={'center'}>
                    <MousePointerClick size={14} />
                    <span>{t('layerSplit.mode.point')}</span>
                  </Flexbox>
                ),
                value: 'point',
              },
              {
                label: (
                  <Flexbox align={'center'} gap={6} horizontal justify={'center'}>
                    <Slash size={14} />
                    <span>{t('layerSplit.mode.line')}</span>
                  </Flexbox>
                ),
                value: 'line',
              },
            ]}
            size={'small'}
            value={tool}
          />

          <div
            style={{
              alignItems: 'center',
              background: CHECKER_BG,
              border: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.2))',
              borderRadius: 8,
              display: 'flex',
              justifyContent: 'center',
              maxHeight: '50vh',
              minHeight: 220,
              overflow: 'hidden',
              padding: 12,
            }}
          >
            <canvas
              data-testid="layer-split-canvas"
              onPointerCancel={onPointerUp}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              ref={canvasRef}
              style={{
                cursor: 'crosshair',
                display: 'block',
                maxHeight: '46vh',
                maxWidth: '100%',
                objectFit: 'contain',
                touchAction: 'none',
              }}
            />
          </div>

          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
            <Text fontSize={12} type={preview ? 'success' : 'secondary'}>
              {preview
                ? t('layerSplit.selected')
                    .replace('{pct}', String(pct ?? 0))
                    .replace('{strategy}', t(`layerSplit.strategy.${preview.strategy}`))
                : t(tool === 'point' ? 'layerSplit.hint.point' : 'layerSplit.hint.line')}
            </Text>
            {(seed || line) && (
              <Button
                onClick={() => {
                  setSeed(null);
                  setLine(null);
                }}
                size={'small'}
                variant={'text'}
              >
                {t('layerSplit.clear')}
              </Button>
            )}
          </Flexbox>

          {tool === 'point' ? (
            <Flexbox gap={8}>
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerSplit.regionMode')}</Text>
                <Segmented
                  onChange={(v) => setPointMode(v as LocalSplitMode)}
                  options={[
                    { label: t('layerSplit.regionMode.auto'), value: 'auto' },
                    { label: t('layerSplit.regionMode.color'), value: 'color' },
                  ]}
                  size={'small'}
                  value={pointMode}
                />
              </Flexbox>
              <Flexbox gap={4}>
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Text fontSize={12} type={'secondary'}>{t('layerSplit.tolerance')}</Text>
                  <Tag size={'small'}>{tolerance}</Tag>
                </Flexbox>
                <Slider max={100} min={8} onChange={setTolerance} step={2} value={tolerance} />
              </Flexbox>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerSplit.fillHole')}</Text>
                <Switch checked={fillParentHole} onChange={setFillParentHole} size={'small'} />
              </Flexbox>
            </Flexbox>
          ) : (
            <Flexbox gap={4}>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerSplit.feather')}</Text>
                <Tag size={'small'}>{feather}px</Tag>
              </Flexbox>
              <Slider max={32} min={0} onChange={setFeather} step={1} value={feather} />
            </Flexbox>
          )}
        </Flexbox>
      )}
    </Modal>
  );
}

import { Button, Flexbox, Modal, Segmented, Slider, Switch, Tag, Text } from '@lobehub/ui';
import { Eraser, PaintBucket, Paintbrush, Pipette, Sparkles, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { applyBrushStroke, type BrushMode, type BrushPoint } from '../../core/layerEdit.ts';
import type { Part, RawImage } from '../../core/types.ts';
import { t } from '../i18n.ts';
import { rawToCanvas } from '../imageio.ts';

const CHECKER_BG =
  'repeating-conic-gradient(rgba(128,128,128,.22) 0% 25%, rgba(128,128,128,.08) 0% 50%) 50% / 16px 16px';

const toHex = ([r, g, b]: [number, number, number]): string =>
  `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;

const fromHex = (hex: string): [number, number, number] => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [240, 220, 210];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/**
 * Surgical layer paint & repair modal: lets the user restore missing source pixels, fill holes with
 * inward harmonic healing, erase stray bleed, or paint with an eyedropped color — directly on canvas
 * coordinates with a subtle full-character reference underlay.
 */
export function LayerPaintModal({
  canvasSize,
  label,
  onApply,
  onClose,
  part,
  source,
}: {
  canvasSize: { height: number; width: number };
  label: string;
  onApply: (nextPart: Part) => void;
  onClose: () => void;
  part: Part | null;
  source: RawImage | null;
}) {
  const [mode, setMode] = useState<BrushMode>('restore');
  const [radius, setRadius] = useState(18);
  const [hardness, setHardness] = useState(70);
  const [showRef, setShowRef] = useState(true);
  const [color, setColor] = useState<[number, number, number]>([242, 218, 206]);
  const [pickingColor, setPickingColor] = useState(false);
  const [history, setHistory] = useState<Part[]>([]);
  const [cursor, setCursor] = useState<BrushPoint | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePointsRef = useRef<BrushPoint[] | null>(null);

  useEffect(() => {
    if (part) {
      setHistory([part]);
      setPickingColor(false);
      setCursor(null);
    } else {
      setHistory([]);
    }
  }, [part?.id]);

  const current = history.length > 0 ? history[history.length - 1] : part;
  const dirty = history.length > 1;

  // Viewport ROI centered around the part with generous margin so artists can extend edges or restore nearby strands
  const viewBox = useMemo(() => {
    if (!part) return { h: 1, w: 1, x: 0, y: 0 };
    const margin = Math.max(48, Math.round(Math.max(part.image.width, part.image.height) * 0.25));
    const x0 = Math.max(0, Math.floor(part.x - margin));
    const y0 = Math.max(0, Math.floor(part.y - margin));
    const x1 = Math.min(canvasSize.width, Math.ceil(part.x + part.image.width + margin));
    const y1 = Math.min(canvasSize.height, Math.ceil(part.y + part.image.height + margin));
    return { h: Math.max(1, y1 - y0), w: Math.max(1, x1 - x0), x: x0, y: y0 };
  }, [canvasSize.height, canvasSize.width, part]);

  const sourceCanvas = useMemo(() => (source ? rawToCanvas(source) : null), [source]);
  const partCanvas = useMemo(() => (current ? rawToCanvas(current.image) : null), [current]);

  const redraw = useCallback(
    (livePts?: BrushPoint[] | null) => {
      const c = canvasRef.current;
      if (!c || !current || !partCanvas) return;
      if (c.width !== viewBox.w || c.height !== viewBox.h) {
        c.width = viewBox.w;
        c.height = viewBox.h;
      }
      const g = c.getContext('2d')!;
      g.clearRect(0, 0, viewBox.w, viewBox.h);

      if (showRef && sourceCanvas) {
        g.save();
        g.globalAlpha = 0.24;
        g.drawImage(sourceCanvas, viewBox.x, viewBox.y, viewBox.w, viewBox.h, 0, 0, viewBox.w, viewBox.h);
        g.restore();
      }

      g.drawImage(partCanvas, Math.round(current.x) - viewBox.x, Math.round(current.y) - viewBox.y);

      if (livePts && livePts.length > 0) {
        g.save();
        g.lineCap = 'round';
        g.lineJoin = 'round';
        g.lineWidth = radius * 2;
        g.strokeStyle =
          mode === 'erase'
            ? 'rgba(239, 68, 68, 0.35)'
            : mode === 'restore'
              ? 'rgba(34, 197, 94, 0.35)'
              : mode === 'heal'
                ? 'rgba(56, 189, 248, 0.35)'
                : `rgba(${color[0]}, ${color[1]}, ${color[2]}, 0.55)`;
        g.beginPath();
        g.moveTo(livePts[0].x - viewBox.x, livePts[0].y - viewBox.y);
        for (let i = 1; i < livePts.length; i++) {
          g.lineTo(livePts[i].x - viewBox.x, livePts[i].y - viewBox.y);
        }
        if (livePts.length === 1) {
          g.lineTo(livePts[0].x - viewBox.x + 0.1, livePts[0].y - viewBox.y + 0.1);
        }
        g.stroke();
        g.restore();
      }

      if (cursor && !pickingColor) {
        const strokeScale = Math.max(1, Math.max(viewBox.w, viewBox.h) / 360);
        g.save();
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2 * strokeScale;
        g.beginPath();
        g.arc(cursor.x - viewBox.x, cursor.y - viewBox.y, radius, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = '#0284c7';
        g.lineWidth = 1.2 * strokeScale;
        g.beginPath();
        g.arc(cursor.x - viewBox.x, cursor.y - viewBox.y, radius, 0, Math.PI * 2);
        g.stroke();
        g.restore();
      }
    },
    [color, current, cursor, mode, partCanvas, pickingColor, radius, showRef, sourceCanvas, viewBox],
  );

  useEffect(() => {
    redraw(activePointsRef.current);
  }, [redraw]);

  const toCanvasPoint = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>): BrushPoint | null => {
      const c = canvasRef.current;
      if (!c) return null;
      const r = c.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return null;
      const x = viewBox.x + ((e.clientX - r.left) / r.width) * viewBox.w;
      const y = viewBox.y + ((e.clientY - r.top) / r.height) * viewBox.h;
      return {
        x: Math.max(0, Math.min(canvasSize.width - 1, x)),
        y: Math.max(0, Math.min(canvasSize.height - 1, y)),
      };
    },
    [canvasSize.height, canvasSize.width, viewBox],
  );

  const sampleColorAt = (pt: BrushPoint) => {
    if (!current) return;
    const lx = Math.round(pt.x - current.x);
    const ly = Math.round(pt.y - current.y);
    if (lx >= 0 && lx < current.image.width && ly >= 0 && ly < current.image.height) {
      const o = (ly * current.image.width + lx) * 4;
      if (current.image.data[o + 3] >= 16) {
        setColor([current.image.data[o], current.image.data[o + 1], current.image.data[o + 2]]);
        setPickingColor(false);
        setMode('color');
        return;
      }
    }
    if (source) {
      const sx = Math.round(pt.x);
      const sy = Math.round(pt.y);
      if (sx >= 0 && sx < source.width && sy >= 0 && sy < source.height) {
        const o = (sy * source.width + sx) * 4;
        setColor([source.data[o], source.data[o + 1], source.data[o + 2]]);
      }
    }
    setPickingColor(false);
    setMode('color');
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasPoint(e);
    if (!pt) return;
    if (pickingColor) {
      sampleColorAt(pt);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    activePointsRef.current = [pt];
    setCursor(pt);
    redraw(activePointsRef.current);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasPoint(e);
    if (!pt) return;
    setCursor(pt);
    const pts = activePointsRef.current;
    if (!pts) return;
    const prev = pts[pts.length - 1];
    if (Math.hypot(pt.x - prev.x, pt.y - prev.y) >= Math.max(1.5, radius * 0.2)) {
      pts.push(pt);
      redraw(pts);
    }
  };

  const onPointerUp = () => {
    const pts = activePointsRef.current;
    activePointsRef.current = null;
    if (!pts || pts.length === 0 || !current) return;
    const next = applyBrushStroke(
      current,
      { color, hardness: hardness / 100, mode, points: pts, radius, strength: 1 },
      source,
      canvasSize,
    );
    setHistory((prev) => [...prev.slice(-19), next]);
  };

  return (
    <Modal
      cancelText={t('art.cancel')}
      destroyOnHidden
      okButtonProps={{ disabled: !dirty || !current }}
      okText={t('layerPaint.apply')}
      onCancel={onClose}
      onOk={() => {
        if (!current) return;
        onApply(current);
        onClose();
      }}
      open={!!part}
      title={
        <Flexbox align={'center'} gap={8} horizontal>
          <Paintbrush size={16} />
          <Text ellipsis weight={600}>{t('layerPaint.title').replace('{name}', label)}</Text>
          {current && <Tag size={'small'}>{current.image.width}×{current.image.height}</Tag>}
        </Flexbox>
      }
      width={'min(680px, 92vw)'}
    >
      {current && (
        <Flexbox data-testid="layer-paint-modal" gap={12}>
          <Segmented
            block
            onChange={(v) => {
              setPickingColor(false);
              setMode(v as BrushMode);
            }}
            options={[
              {
                label: (
                  <Flexbox align={'center'} gap={4} horizontal justify={'center'}>
                    <Sparkles size={13} />
                    <span>{t('layerPaint.mode.restore')}</span>
                  </Flexbox>
                ),
                value: 'restore',
              },
              {
                label: (
                  <Flexbox align={'center'} gap={4} horizontal justify={'center'}>
                    <PaintBucket size={13} />
                    <span>{t('layerPaint.mode.heal')}</span>
                  </Flexbox>
                ),
                value: 'heal',
              },
              {
                label: (
                  <Flexbox align={'center'} gap={4} horizontal justify={'center'}>
                    <Eraser size={13} />
                    <span>{t('layerPaint.mode.erase')}</span>
                  </Flexbox>
                ),
                value: 'erase',
              },
              {
                label: (
                  <Flexbox align={'center'} gap={4} horizontal justify={'center'}>
                    <Paintbrush size={13} />
                    <span>{t('layerPaint.mode.color')}</span>
                  </Flexbox>
                ),
                value: 'color',
              },
            ]}
            size={'small'}
            value={mode}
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
              minHeight: 240,
              overflow: 'hidden',
              padding: 12,
            }}
          >
            <canvas
              data-testid="layer-paint-canvas"
              onPointerCancel={onPointerUp}
              onPointerDown={onPointerDown}
              onPointerLeave={() => setCursor(null)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              ref={canvasRef}
              style={{
                cursor: pickingColor ? 'copy' : 'crosshair',
                display: 'block',
                maxHeight: '46vh',
                maxWidth: '100%',
                objectFit: 'contain',
                touchAction: 'none',
              }}
            />
          </div>

          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
            <Text fontSize={12} type={'secondary'}>{t(`layerPaint.hint.${mode}`)}</Text>
            <Button
              disabled={!dirty}
              icon={Undo2}
              onClick={() => setHistory((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))}
              size={'small'}
              variant={'text'}
            >
              {t('layerEdit.undo')}
            </Button>
          </Flexbox>

          <Flexbox gap={8}>
            <Flexbox gap={4}>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerPaint.radius')}</Text>
                <Tag size={'small'}>{radius}px</Tag>
              </Flexbox>
              <Slider max={80} min={4} onChange={setRadius} step={1} value={radius} />
            </Flexbox>

            <Flexbox gap={4}>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerPaint.hardness')}</Text>
                <Tag size={'small'}>{hardness}%</Tag>
              </Flexbox>
              <Slider max={100} min={0} onChange={setHardness} step={5} value={hardness} />
            </Flexbox>

            {mode === 'color' && (
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerPaint.color')}</Text>
                <Flexbox align={'center'} gap={6} horizontal>
                  <input
                    onChange={(e) => setColor(fromHex(e.target.value))}
                    style={{ border: 'none', cursor: 'pointer', height: 26, padding: 0, width: 32 }}
                    type="color"
                    value={toHex(color)}
                  />
                  <Button
                    icon={Pipette}
                    onClick={() => setPickingColor((v) => !v)}
                    size={'small'}
                    variant={pickingColor ? 'primary' : 'outline'}
                  >
                    {t('layerPaint.eyedropper')}
                  </Button>
                </Flexbox>
              </Flexbox>
            )}

            {source && (
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('layerPaint.showRef')}</Text>
                <Switch checked={showRef} onChange={setShowRef} size={'small'} />
              </Flexbox>
            )}
          </Flexbox>
        </Flexbox>
      )}
    </Modal>
  );
}

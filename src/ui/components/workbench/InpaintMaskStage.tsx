import { Button, createStaticStyles, cssVar, Flexbox, Input, Segmented, Slider, Text, Tooltip } from '@lobehub/ui';
import { Brush, Eraser, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from 'react';

import { t } from '../../i18n.ts';

export interface InpaintMaskPayload {
  guideBlob: Blob;
  instruction: string;
  mask: Uint8Array;
  maskHeight: number;
  maskWidth: number;
}

type ToolMode = 'brush' | 'eraser';

interface MaskStroke {
  mode: ToolMode;
  points: { x: number; y: number }[];
  radius: number;
}

const INPAINT_QUICK_FIX_IDS = [
  'hands',
  'glasses',
  'hairOverlap',
  'armsRelax',
  'cleanBg',
] as const;

const styles = createStaticStyles(({ css }) => ({
  bar: css`
    flex: none;
    padding: 12px 20px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  canvasBox: css`
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    border-radius: 16px;
    border: 1px solid ${cssVar.colorPrimaryBorder};
    overflow: hidden;
    user-select: none;
    touch-action: none;
  `,
  chip: css`
    flex: none;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
    color: ${cssVar.colorTextSecondary};
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 12px;
    line-height: 1.5;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;

    &:hover {
      border-color: ${cssVar.colorPrimary};
      color: ${cssVar.colorText};
    }
  `,
  chipRow: css`
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  `,
  cursorRing: css`
    position: absolute;
    pointer-events: none;
    border-radius: 999px;
    border: 2px solid ${cssVar.colorError};
    box-shadow: 0 0 0 1px ${cssVar.colorBgContainer};
    background: transparent;
    transform: translate(-50%, -50%);
    z-index: 4;
  `,
  guideBanner: css`
    position: absolute;
    top: 12px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 5;
    padding: 4px 12px;
    border-radius: 999px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 12px;
    white-space: nowrap;
    pointer-events: none;
  `,
  overlayCanvas: css`
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: crosshair;
    z-index: 3;
  `,
  stageWrap: css`
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 44px 28px 20px;
  `,
}));

function drawStroke(ctx: CanvasRenderingContext2D, stroke: MaskStroke, solidColor: string) {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = stroke.radius * 2;
  if (stroke.mode === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = solidColor;
    ctx.fillStyle = solidColor;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = solidColor;
    ctx.fillStyle = solidColor;
  }

  if (stroke.points.length === 1) {
    const p = stroke.points[0];
    ctx.beginPath();
    ctx.arc(p.x, p.y, stroke.radius, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
    for (let i = 1; i < stroke.points.length; i++) {
      ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function InpaintMaskStage({
  backdropClass,
  busy,
  imageUrl,
  onCancel,
  onSubmit,
}: {
  backdropClass: string;
  busy: boolean;
  imageUrl: string;
  onCancel: () => void;
  onSubmit: (payload: InpaintMaskPayload) => Promise<void>;
}) {
  const [tool, setTool] = useState<ToolMode>('brush');
  const [brushSize, setBrushSize] = useState(44);
  const [instruction, setInstruction] = useState('');
  const [strokeCount, setStrokeCount] = useState(0);
  const [naturalSize, setNaturalSize] = useState<{ h: number; w: number }>({ h: 1024, w: 768 });
  const [cursorPos, setCursorPos] = useState<{ visible: boolean; x: number; y: number }>({
    visible: false,
    x: 0,
    y: 0,
  });

  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<MaskStroke[]>([]);
  const activeStrokeRef = useRef<MaskStroke | null>(null);

  const maskScale = Math.min(1, 1024 / Math.max(1, naturalSize.w, naturalSize.h));
  const maskW = Math.max(64, Math.round(naturalSize.w * maskScale));
  const maskH = Math.max(64, Math.round(naturalSize.h * maskScale));

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw strokes into an offscreen alpha buffer first so overlapping strokes keep uniform 0.48 translucency
    const buf = document.createElement('canvas');
    buf.width = canvas.width;
    buf.height = canvas.height;
    const bctx = buf.getContext('2d');
    if (!bctx) return;

    const all = activeStrokeRef.current
      ? [...strokesRef.current, activeStrokeRef.current]
      : strokesRef.current;
    for (const s of all) {
      /* lobe-design-ignore LOBE-RAW-COLOR: Canvas2D brush overlay pixel color */
      drawStroke(bctx, s, 'rgb(236, 72, 153)');
    }

    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.drawImage(buf, 0, 0);
    ctx.restore();
  }, []);

  useEffect(() => {
    redraw();
  }, [maskH, maskW, redraw]);

  const toCanvasPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      dispX: e.clientX - rect.left,
      dispY: e.clientY - rect.top,
      scaleRatio: rect.width > 0 ? canvas.width / rect.width : 1,
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (busy || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toCanvasPoint(e);
    activeStrokeRef.current = {
      mode: tool,
      points: [{ x: pt.x, y: pt.y }],
      radius: (brushSize / 2) * pt.scaleRatio,
    };
    setCursorPos({ visible: true, x: pt.dispX, y: pt.dispY });
    redraw();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasPoint(e);
    setCursorPos({ visible: true, x: pt.dispX, y: pt.dispY });
    if (!activeStrokeRef.current) return;
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 2) {
      pts.push({ x: pt.x, y: pt.y });
      redraw();
    }
  };

  const finishStroke = () => {
    if (!activeStrokeRef.current) return;
    strokesRef.current = [...strokesRef.current, activeStrokeRef.current];
    activeStrokeRef.current = null;
    setStrokeCount(strokesRef.current.length);
    redraw();
  };

  const undoStroke = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    setStrokeCount(strokesRef.current.length);
    redraw();
  };

  const clearMask = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setStrokeCount(0);
    redraw();
  };

  const submitInpaint = async () => {
    if (busy || strokeCount === 0 || !instruction.trim() || !imgRef.current) return;

    // 1. Build clean binary mask buffer
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = maskW;
    maskCanvas.height = maskH;
    const mctx = maskCanvas.getContext('2d', { willReadFrequently: true })!;
    for (const s of strokesRef.current) {
      /* lobe-design-ignore LOBE-RAW-COLOR: Canvas2D semantic #FF00FF inpaint mask color */
      drawStroke(mctx, s, 'rgb(255, 0, 255)');
    }
    const maskImgData = mctx.getImageData(0, 0, maskW, maskH).data;
    const mask = new Uint8Array(maskW * maskH);
    let paintedPixels = 0;
    for (let i = 0; i < maskW * maskH; i++) {
      if (maskImgData[i * 4 + 3] > 16) {
        mask[i] = 1;
        paintedPixels++;
      }
    }
    if (paintedPixels === 0) return;

    // 2. Build visual magenta-highlighted guide image for Nano Banana 3
    const guideCanvas = document.createElement('canvas');
    guideCanvas.width = maskW;
    guideCanvas.height = maskH;
    const gctx = guideCanvas.getContext('2d')!;
    gctx.drawImage(imgRef.current, 0, 0, maskW, maskH);
    gctx.save();
    gctx.globalAlpha = 0.62;
    gctx.drawImage(maskCanvas, 0, 0);
    gctx.restore();

    const guideBlob = await new Promise<Blob>((resolve, reject) => {
      guideCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode inpaint guide'))),
        'image/png',
      );
    });

    await onSubmit({
      guideBlob,
      instruction: instruction.trim(),
      mask,
      maskHeight: maskH,
      maskWidth: maskW,
    });
  };

  const canSubmit = !busy && strokeCount > 0 && Boolean(instruction.trim());

  return (
    <>
      <div className={styles.stageWrap} data-testid="wb-inpaint-stage">
        <div className={styles.guideBanner}>
          {strokeCount === 0 ? t('wb.inpaint.guideEmpty') : t('wb.inpaint.guideReady')}
        </div>
        <div
          className={[styles.canvasBox, backdropClass].filter(Boolean).join(' ')}
          style={{ aspectRatio: `${naturalSize.w} / ${naturalSize.h}` }}
        >
          <img
            alt=""
            crossOrigin="anonymous"
            draggable={false}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize({ h: img.naturalHeight, w: img.naturalWidth });
              }
            }}
            ref={imgRef}
            src={imageUrl}
            style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }}
          />
          <canvas
            className={styles.overlayCanvas}
            data-testid="wb-inpaint-canvas"
            height={maskH}
            onPointerCancel={finishStroke}
            onPointerDown={handlePointerDown}
            onPointerLeave={() => {
              setCursorPos((p) => ({ ...p, visible: false }));
              finishStroke();
            }}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            ref={canvasRef}
            width={maskW}
          />
          {cursorPos.visible && !busy && (
            <div
              className={styles.cursorRing}
              style={{
                height: brushSize,
                left: cursorPos.x,
                top: cursorPos.y,
                width: brushSize,
              }}
            />
          )}
        </div>
      </div>

      {/* Bottom Inpaint Brush & Prompt Toolbar */}
      <Flexbox className={styles.bar} data-testid="wb-inpaint-bar" gap={12}>
        <Flexbox align={'center'} gap={12} horizontal justify={'space-between'} wrap={'wrap'}>
          <Flexbox align={'center'} gap={12} horizontal wrap={'wrap'}>
            <Segmented
              onChange={(v) => setTool(v as ToolMode)}
              options={[
                { icon: <Brush size={13} />, label: t('wb.inpaint.brush'), value: 'brush' },
                { icon: <Eraser size={13} />, label: t('wb.inpaint.eraser'), value: 'eraser' },
              ]}
              size={'small'}
              value={tool}
            />
            <Flexbox align={'center'} gap={8} horizontal style={{ width: 160 }}>
              <Text fontSize={12} style={{ flex: 'none' }} type={'secondary'}>
                {t('wb.inpaint.size')}
              </Text>
              <Slider
                max={96}
                min={16}
                onChange={(v) => { if (typeof v === 'number') setBrushSize(v); }}
                step={4}
                style={{ flex: 1 }}
                value={brushSize}
              />
            </Flexbox>
            <Flexbox align={'center'} gap={4} horizontal>
              <Tooltip title={t('wb.inpaint.undo')}>
                <Button
                  disabled={busy || strokeCount === 0}
                  icon={RotateCcw}
                  onClick={undoStroke}
                  size={'small'}
                >
                  {t('wb.inpaint.undo')}
                </Button>
              </Tooltip>
              <Tooltip title={t('wb.inpaint.clear')}>
                <Button
                  disabled={busy || strokeCount === 0}
                  icon={Trash2}
                  onClick={clearMask}
                  size={'small'}
                >
                  {t('wb.inpaint.clear')}
                </Button>
              </Tooltip>
            </Flexbox>
          </Flexbox>

          <Flexbox className={styles.chipRow} gap={6} horizontal>
            {INPAINT_QUICK_FIX_IDS.map((id) => {
              const label = t(`wb.inpaint.quick.${id}`);
              return (
                <button
                  className={styles.chip}
                  key={id}
                  onClick={() => setInstruction((prev) => (prev.trim() ? `${prev.trim()}，${label}` : label))}
                  type="button"
                >
                  {`+ ${label}`}
                </button>
              );
            })}
          </Flexbox>
        </Flexbox>

        <Flexbox align={'center'} gap={8} horizontal>
          <Input
            data-testid="wb-inpaint-input"
            disabled={busy}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void submitInpaint();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                onCancel();
              }
            }}
            placeholder={t('wb.inpaint.placeholder')}
            style={{ flex: 1 }}
            value={instruction}
          />
          <Button disabled={busy} icon={X} onClick={onCancel}>
            {t('wb.inpaint.cancel')}
          </Button>
          <Button
            data-testid="wb-inpaint-submit"
            disabled={!canSubmit}
            icon={Sparkles}
            loading={busy}
            onClick={() => void submitInpaint()}
            variant={'primary'}
          >
            {busy ? t('wb.inpaint.running') : t('wb.inpaint.apply')}
          </Button>
        </Flexbox>
      </Flexbox>
    </>
  );
}

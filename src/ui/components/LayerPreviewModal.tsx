import { Button, Flexbox, Modal, Segmented, Tag, Text } from '@lobehub/ui';
import { ChevronLeft, ChevronRight, Download, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { t } from '../i18n.ts';
import { downloadImageUrl } from '../imageio.ts';
import { styles } from '../styles.ts';

export interface PreviewLayerItem {
  downloadName?: string;
  downloadSrc?: string;
  id: string;
  label: string;
  src: string;
  subtitle?: string;
}

/** Clickable thumbnail wrapper that reveals a centered magnifying-glass overlay on hover / keyboard focus. */
export function PreviewThumbButton({
  children,
  className,
  iconSize = 15,
  label,
  onClick,
  style,
  testId,
}: {
  children: ReactNode;
  className?: string;
  iconSize?: number;
  label: string;
  onClick: () => void;
  style?: CSSProperties;
  testId?: string;
}) {
  return (
    <button
      aria-label={`${t('sp.preview')}: ${label}`}
      className={className ? `${styles.previewThumb} ${className}` : styles.previewThumb}
      data-testid={testId}
      onClick={onClick}
      style={style}
      title={t('sp.preview')}
      type="button"
    >
      {children}
      <span aria-hidden data-zoom-badge="">
        <ZoomIn size={iconSize} />
      </span>
    </button>
  );
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 5;
const clampZoom = (z: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z * 100) / 100));

type PreviewBg = 'checker' | 'light' | 'dark';

const BACKDROPS: Record<PreviewBg, string> = {
  checker: 'repeating-conic-gradient(rgba(128,128,128,.22) 0% 25%, rgba(128,128,128,.08) 0% 50%) 50% / 16px 16px',
  dark: '#141416',
  light: '#f4f4f6',
};

/** Lightbox modal for inspecting a split or model layer image at full resolution with zoom, pan, and prev/next navigation. */
export function LayerPreviewModal({
  activeId,
  items,
  onSelect,
}: {
  activeId: string | null;
  items: PreviewLayerItem[];
  onSelect: (id: string | null) => void;
}) {
  const index = activeId ? items.findIndex((item) => item.id === activeId) : -1;
  const item = index >= 0 ? items[index] : null;
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [bg, setBg] = useState<PreviewBg>('checker');
  const [naturalSize, setNaturalSize] = useState<{ h: number; w: number } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ ox: number; oy: number; sx: number; sy: number } | null>(null);
  const [stageEl, setStageEl] = useState<HTMLDivElement | null>(null);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    resetView();
    setNaturalSize(null);
    setDownloading(false);
  }, [item?.id, item?.src, resetView]);

  const downloadUrl = item ? (item.downloadSrc || item.src) : '';
  const handleDownload = useCallback(async () => {
    if (!item || !downloadUrl || downloading) return;
    setDownloading(true);
    try {
      await downloadImageUrl(downloadUrl, item.downloadName || item.label);
    } finally {
      setDownloading(false);
    }
  }, [downloadUrl, downloading, item]);

  const step = useCallback(
    (delta: number) => {
      if (index < 0 || items.length <= 1) return;
      const next = (index + delta + items.length) % items.length;
      onSelect(items[next].id);
    },
    [index, items, onSelect],
  );

  const zoomBy = useCallback((factor: number) => {
    setZoom((prev) => {
      const next = clampZoom(prev * factor);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomBy(1.25);
      } else if (e.key === '-') {
        e.preventDefault();
        zoomBy(0.8);
      } else if (e.key === '0') {
        e.preventDefault();
        resetView();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, resetView, step, zoomBy]);

  useEffect(() => {
    if (!stageEl || !item) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => stageEl.removeEventListener('wheel', onWheel);
  }, [item, stageEl, zoomBy]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (zoom <= 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { ox: pan.x, oy: pan.y, sx: e.clientX, sy: e.clientY };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setPan({ x: d.ox + (e.clientX - d.sx), y: d.oy + (e.clientY - d.sy) });
  };

  const onPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
  };

  const onDoubleClick = () => {
    if (zoom > 1.05) {
      resetView();
    } else {
      setZoom(2.5);
    }
  };

  return (
    <Modal
      destroyOnHidden
      footer={null}
      onCancel={() => onSelect(null)}
      open={!!item}
      title={
        item ? (
          <Flexbox align={'center'} gap={8} horizontal>
            <Text ellipsis weight={600}>{item.label}</Text>
            {item.subtitle && <Text fontSize={12} type={'secondary'}>{item.subtitle}</Text>}
            {naturalSize && !item.subtitle?.includes(`${naturalSize.w}×${naturalSize.h}`) && <Tag className={styles.mono} size={'small'}>{naturalSize.w}×{naturalSize.h}</Tag>}
          </Flexbox>
        ) : null
      }
      width={'min(780px, 92vw)'}
    >
      {item && (
        <Flexbox data-testid="layer-preview-modal" gap={10}>
          <div
            onDoubleClick={onDoubleClick}
            onPointerCancel={onPointerUp}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            ref={setStageEl}
            style={{
              alignItems: 'center',
              background: BACKDROPS[bg],
              border: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.2))',
              borderRadius: 8,
              cursor: zoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in',
              display: 'flex',
              height: 'min(66vh, 540px)',
              justifyContent: 'center',
              overflow: 'hidden',
              position: 'relative',
              touchAction: 'none',
              userSelect: 'none',
              width: '100%',
            }}
          >
            <img
              alt={item.label}
              data-testid="layer-preview-img"
              draggable={false}
              onLoad={(e) => setNaturalSize({ h: e.currentTarget.naturalHeight, w: e.currentTarget.naturalWidth })}
              src={item.src}
              style={{
                maxHeight: '92%',
                maxWidth: '92%',
                objectFit: 'contain',
                pointerEvents: 'none',
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: 'center center',
                transition: dragging ? 'none' : 'transform 120ms ease-out',
              }}
            />
          </div>
          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
            <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
              {items.length > 1 && (
                <>
                  <Button data-testid="preview-prev" icon={ChevronLeft} onClick={() => step(-1)} size={'small'} title={t('preview.prev')} variant={'outline'} />
                  <Tag className={styles.mono} size={'small'}>{index + 1} / {items.length}</Tag>
                  <Button data-testid="preview-next" icon={ChevronRight} onClick={() => step(1)} size={'small'} title={t('preview.next')} variant={'outline'} />
                </>
              )}
              <Button
                data-testid="preview-download"
                disabled={!downloadUrl || downloading}
                icon={Download}
                loading={downloading}
                onClick={() => void handleDownload()}
                size={'small'}
                title={t('preview.download')}
                variant={'outline'}
              >
                {t('preview.download')}
              </Button>
            </Flexbox>
            <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
              <Segmented
                data-testid="preview-bg"
                onChange={(v) => setBg(v as PreviewBg)}
                options={[
                  { label: t('preview.bg.checker'), value: 'checker' },
                  { label: t('preview.bg.light'), value: 'light' },
                  { label: t('preview.bg.dark'), value: 'dark' },
                ]}
                size={'small'}
                value={bg}
              />
              <Button data-testid="preview-zoom-out" disabled={zoom <= MIN_ZOOM} icon={ZoomOut} onClick={() => zoomBy(0.8)} size={'small'} title={t('preview.zoomOut')} variant={'outline'} />
              <Tag className={styles.mono} data-testid="preview-zoom-value" size={'small'}>{Math.round(zoom * 100)}%</Tag>
              <Button data-testid="preview-zoom-in" disabled={zoom >= MAX_ZOOM} icon={ZoomIn} onClick={() => zoomBy(1.25)} size={'small'} title={t('preview.zoomIn')} variant={'outline'} />
              <Button data-testid="preview-reset" disabled={zoom === 1 && pan.x === 0 && pan.y === 0} icon={RotateCcw} onClick={resetView} size={'small'} title={t('preview.reset')} variant={'outline'} />
            </Flexbox>
          </Flexbox>
          <Text fontSize={12} type={'secondary'}>{t('preview.hint')}</Text>
        </Flexbox>
      )}
    </Modal>
  );
}

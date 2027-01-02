import { Block, Button, Checkbox, Flexbox, Modal, Tabs, Text } from '@lobehub/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { prettyId } from '../../core/layers.ts';
import { ownershipOverlay, PART_COLORS, PART_IDS } from '../../core/segmentation.ts';
import type { Box, Layout } from '../../core/types.ts';
import { getLang, partLabel, t } from '../i18n.ts';
import { rawToCanvas } from '../imageio.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { LayerPreviewModal, type PreviewLayerItem, PreviewThumbButton } from './LayerPreviewModal.tsx';

type BoxKey = 'face' | 'eyeL' | 'eyeR' | 'mouth';
const BOXES: BoxKey[] = ['face', 'eyeL', 'eyeR', 'mouth'];
const COLORS: Record<BoxKey, string> = { face: '#ff7aa8', eyeL: '#46e07a', eyeR: '#b6f23c', mouth: '#ff5050' };
type Drag = { key: BoxKey | 'neck'; mode: 'move' | 'resize'; sx: number; sy: number; orig: Box; origNeck: number };

function Thumb({ label, onClick, part }: { label: string; onClick: () => void; part: { id: string; image: { width: number; height: number; data: Uint8ClampedArray } } }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const cv = rawToCanvas(part.image as never);
    cv.style.cssText = 'display:block;width:100%;height:84px;object-fit:contain';
    host.replaceChildren(cv);
  }, [part]);
  return (
    <PreviewThumbButton className={styles.checker} iconSize={18} label={label} onClick={onClick} style={{ width: '100%' }} testId={`inspector-thumb-${part.id}`}>
      <div ref={ref} style={{ width: '100%' }} />
    </PreviewThumbButton>
  );
}

type Category = 'accessory' | 'body' | 'face' | 'hair' | 'other';
const CATEGORIES: Category[] = ['hair', 'face', 'body', 'accessory', 'other'];

/** which tab a part is listed under: by the group its layer set declares, else by what its id says */
function categoryOf(p: { group?: string; id: string }): Category {
  const g = p.group;
  if (g === 'hair') return 'hair';
  if (g === 'face' || g === 'head' || g === 'eyes' || g === 'brows' || g === 'mouth') return 'face';
  if (g === 'body') return 'body';
  if (g === 'accessory') return 'accessory';
  const id = p.id;
  if (/hair|bang|fringe|twintail|ponytail|ahoge/.test(id)) return 'hair';
  if (/^(face|eye|brow|mouth|nose|blush)/.test(id)) return 'face';
  if (/^(body|arm|leg|skirt|tail|torso)/.test(id)) return 'body';
  if (/ornament|bow|ear|headwear|scarf|cape|wing|bag|glass|halo/.test(id)) return 'accessory';
  return 'other';
}

function partDisplayName(p: { id: string; name?: string; nameZh?: string }): string {
  const labeled = partLabel(p.id);
  if (labeled !== p.id) return labeled;
  if (getLang() === 'zh' && p.nameZh) return p.nameZh;
  return p.name && p.name !== p.id ? p.name : prettyId(p.id);
}

/** the split inspector: shows the detected face / eye / mouth / neck boxes, lets you drag them, and lists the parts */
export function SplitInspector() {
  const studio = useStudio();
  const s = useSnapshot();
  const m = s.model;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layoutRef = useRef<Layout | null>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [showMask, setShowMask] = useState(true);
  const [cat, setCat] = useState<'all' | Category>('all');
  const [previewId, setPreviewId] = useState<string | null>(null);

  const previewItems = useMemo<PreviewLayerItem[]>(() => {
    if (!previewId || !m) return [];
    const list = m.parts.filter((p) => cat === 'all' || categoryOf(p) === cat);
    const items: PreviewLayerItem[] = [];
    for (const p of list) {
      const src = p.id === previewId ? (m.textures.get(p.id) ?? rawToCanvas(p.image)).toDataURL('image/png') : '';
      const label = partDisplayName(p);
      items.push({
        downloadName: m.name ? `${m.name}-${label}` : label,
        id: p.id,
        label,
        src,
        subtitle: `${p.image.width}×${p.image.height}`,
      });
    }
    return items;
  }, [cat, m, previewId, s.lang, s.modelId]);

  const draw = useCallback((keepCache = false) => {
    const model = studio.getSnapshot().model;
    const canvas = canvasRef.current;
    if (!model || !canvas) return;
    layoutRef.current ??= structuredClone(model.layout);
    const layout = layoutRef.current;
    if (!keepCache || !baseRef.current) {
      baseRef.current = rawToCanvas(model.source);
      overlayRef.current = model.owner ? rawToCanvas(ownershipOverlay(model.owner, model.source.width, model.source.height)) : null;
    }
    canvas.width = model.source.width;
    canvas.height = model.source.height;
    const c = canvas.getContext('2d')!;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.drawImage(baseRef.current!, 0, 0);
    if (showMask && overlayRef.current) c.drawImage(overlayRef.current, 0, 0);
    const lw = Math.max(2, canvas.width / 320);
    c.lineWidth = lw;
    for (const key of BOXES) {
      const b = layout[key];
      c.strokeStyle = COLORS[key];
      c.setLineDash(key === 'face' ? [lw * 4, lw * 3] : []);
      c.strokeRect(b.x, b.y, b.w, b.h);
      c.fillStyle = COLORS[key];
      c.fillRect(b.x + b.w - lw * 3, b.y + b.h - lw * 3, lw * 6, lw * 6);
      c.font = `${Math.round(lw * 5)}px sans-serif`;
      c.fillText(key === 'eyeL' ? 'L' : key === 'eyeR' ? 'R' : key === 'mouth' ? 'M' : 'FACE', b.x + lw, b.y - lw * 2);
    }
    c.setLineDash([lw * 5, lw * 3]);
    c.strokeStyle = '#ffd24a';
    c.beginPath();
    c.moveTo(0, layout.neckY);
    c.lineTo(canvas.width, layout.neckY);
    c.stroke();
    c.setLineDash([]);
  }, [studio, showMask]);

  // a new model (or a re-split) resets the working layout and redraws
  useEffect(() => {
    layoutRef.current = null;
    if (s.inspector) draw();
  }, [s.inspector, s.modelId, draw]);

  // the modal body mounts after its enter animation starts: draw when the canvas actually appears
  const setCanvas = useCallback((el: HTMLCanvasElement | null) => {
    canvasRef.current = el;
    if (el) draw();
  }, [draw]);

  const toImg = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * canvas.width, y: ((e.clientY - r.top) / r.height) * canvas.height, k: canvas.width / r.width };
  };
  const hit = (x: number, y: number, k: number): { key: BoxKey | 'neck'; mode: 'move' | 'resize' } | null => {
    const layout = layoutRef.current!;
    const handle = 12 * k;
    for (const key of ['eyeL', 'eyeR', 'mouth', 'face'] as BoxKey[]) {
      const b = layout[key];
      if (Math.abs(x - (b.x + b.w)) < handle && Math.abs(y - (b.y + b.h)) < handle) return { key, mode: 'resize' };
    }
    if (Math.abs(y - layout.neckY) < 7 * k) return { key: 'neck', mode: 'move' };
    for (const key of ['eyeL', 'eyeR', 'mouth', 'face'] as BoxKey[]) {
      const b = layout[key];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { key, mode: 'move' };
    }
    return null;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = toImg(e);
    const h = hit(p.x, p.y, p.k);
    if (!h) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const layout = layoutRef.current!;
    dragRef.current = { ...h, sx: p.x, sy: p.y, orig: h.key === 'neck' ? { x: 0, y: 0, w: 0, h: 0 } : { ...layout[h.key] }, origNeck: layout.neckY };
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = toImg(e);
    const drag = dragRef.current;
    const layout = layoutRef.current!;
    if (!drag) {
      const h = hit(p.x, p.y, p.k);
      e.currentTarget.style.cursor = !h ? 'default' : h.mode === 'resize' ? 'nwse-resize' : h.key === 'neck' ? 'ns-resize' : 'move';
      return;
    }
    const dx = p.x - drag.sx;
    const dy = p.y - drag.sy;
    if (drag.key === 'neck') layout.neckY = Math.round(drag.origNeck + dy);
    else if (drag.mode === 'move') layout[drag.key] = { ...drag.orig, x: Math.round(drag.orig.x + dx), y: Math.round(drag.orig.y + dy) };
    else layout[drag.key] = { ...drag.orig, w: Math.max(8, Math.round(drag.orig.w + dx)), h: Math.max(8, Math.round(drag.orig.h + dy)) };
    draw(true);
  };
  const onUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    studio.relayout(layoutRef.current!);
  };

  if (!m) return null;
  const modeKey = m.mode === 'layered' ? 'modeLayered' : m.mode === 'ai' ? 'modeAi' : 'modeLocal';
  return (
    <Modal footer={null} onCancel={studio.closeInspector} open={s.inspector} title={t('split')} width={'min(1080px, 95vw)'}>
      <Flexbox data-testid="inspector" gap={16} horizontal style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Flexbox flex={1} gap={8} style={{ minWidth: 'min(320px, 100%)' }}>
          <div className={styles.checker} style={{ overflow: 'hidden', touchAction: 'none' }}>
            <canvas onPointerCancel={onUp} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} ref={setCanvas} style={{ display: 'block', height: 'auto', width: '100%' }} />
          </div>
          <Text fontSize={12} type={'secondary'}>{t('splitHelp')}</Text>
          <Flexbox gap={12} horizontal style={{ flexWrap: 'wrap' }}>
            {PART_IDS.map((id) => {
              const c = PART_COLORS[id];
              return (
                <Flexbox align={'center'} gap={4} horizontal key={id}>
                  <i style={{ background: `rgb(${c[0]},${c[1]},${c[2]})`, borderRadius: 4, display: 'inline-block', height: 10, width: 10 }} />
                  <Text fontSize={12} type={'secondary'}>{partLabel(id)}</Text>
                </Flexbox>
              );
            })}
          </Flexbox>
        </Flexbox>
        <Flexbox flex={1} gap={12} style={{ minWidth: 'min(320px, 100%)' }}>
          <Flexbox align={'center'} horizontal justify={'space-between'}>
            <Checkbox checked={showMask} id="mask-toggle" onChange={(v) => { setShowMask(v); }}>{t('showMask')}</Checkbox>
            <Button id="redetect" onClick={studio.redetect} size={'small'}>{t('autoDetect')}</Button>
          </Flexbox>
          <Text fontSize={12} type={'secondary'}>
            {t('mode')}: {t(modeKey)} · {t('parts')}: {m.parts.length} · {m.source.width}×{m.source.height}
            {m.notes.length ? ` · ${m.notes.join('; ')}` : ''}
          </Text>
          <Tabs
            activeKey={cat}
            size={'small'}
            variant={'rounded'}
            items={[{ key: 'all', label: `${t('cat.all')} ${m.parts.length}` }, ...CATEGORIES.map((c) => ({ c, n: m.parts.filter((p) => categoryOf(p) === c).length })).filter((x) => x.n > 0).map((x) => ({ key: x.c, label: `${t(`cat.${x.c}`)} ${x.n}` }))]}
            onChange={(k) => setCat(k as 'all' | Category)}
          />
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))' }}>
            {m.parts.filter((p) => cat === 'all' || categoryOf(p) === cat).map((p) => {
              const mesh = m.rig.parts.find((r) => r.id === p.id)!.mesh;
              const label = partDisplayName(p);
              return (
                <Block data-part={p.id} gap={4} key={p.id} padding={8} variant={'filled'}>
                  <Thumb label={label} onClick={() => setPreviewId(p.id)} part={p} />
                  <Text align={'center'} fontSize={12}>{label}</Text>
                  <Text align={'center'} className={styles.mono} fontSize={12} type={'secondary'}>{p.image.width}×{p.image.height} · {mesh.cols}x{mesh.rows}</Text>
                </Block>
              );
            })}
          </div>
        </Flexbox>
      </Flexbox>
      <LayerPreviewModal activeId={previewId} items={previewItems} onSelect={setPreviewId} />
    </Modal>
  );
}

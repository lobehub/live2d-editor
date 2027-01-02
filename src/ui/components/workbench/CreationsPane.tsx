import { Button, createStaticStyles, DropdownMenu, Flexbox, Segmented, Text } from '@lobehub/ui';
import { Download, ImagePlus, Loader2, MoreHorizontal, ScanFace, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { addToGallery, deleteGalleryItem, fetchGalleryBlob, type GalleryItem, galleryFileUrl, listGallery, REUSE_PROMPT_EVENT } from '../../../platform/index.ts';
import { t } from '../../i18n.ts';
import { useStudio } from '../../store.tsx';
import { Gate } from './Gate.tsx';
import type { Workbench } from './useWorkbench.ts';

const GRID_HEIGHT = 'min(68vh, 640px)';
const SKELETON_FILL = 'var(--lobe-color-fill-tertiary, rgba(128,128,128,.16))';

const creationsStyles = createStaticStyles(({ css }) => ({
  responsiveGrid: css`
    @media (max-width: 640px) {
      grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
    }
  `,
}));

export const GALLERY_GRID_STYLE = {
  alignContent: 'start',
  display: 'grid',
  gap: 8,
  gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
  height: GRID_HEIGHT,
  paddingRight: 4,
} as const;

export type GalleryFilter = 'all' | GalleryItem['origin'];

export function galleryToolbarActions(filter: GalleryFilter): { generate: boolean; upload: boolean } {
  return {
    generate: filter === 'all' || filter === 'generated',
    upload: filter === 'all' || filter === 'uploaded',
  };
}

function timeAgo(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return t('wb.justNow');
  if (minutes < 60) return t('wb.minutesAgo').replace('{n}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('wb.hoursAgo').replace('{n}', String(hours));
  return t('wb.daysAgo').replace('{n}', String(Math.floor(hours / 24)));
}

/** A small label saying where a picture came from. */
export function OriginBadge({ origin }: { origin: GalleryItem['origin'] }) {
  return (
    <span
      data-origin={origin}
      style={{ background: origin === 'uploaded' ? 'rgba(22,119,255,.9)' : 'rgba(0,0,0,.55)', borderRadius: 4, color: '#fff', fontSize: 11, left: 4, lineHeight: 1, padding: '3px 6px', position: 'absolute', top: 4 }}
    >
      {t(`origin.${origin}`)}
    </span>
  );
}

const baseName = (n: string) => n.replace(/\.[^.]+$/, '').slice(0, 60) || 'image';

/** The person's gallery, kept in our own database and storage: pictures generated here and pictures uploaded, told apart and filterable. */
function Gallery({ onAiSplit, onClose, onGenerate, refreshKey }: { onAiSplit: (item: GalleryItem) => void; onClose?: () => void; onGenerate?: () => void; refreshKey: number }) {
  const studio = useStudio();
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<GalleryFilter>('all');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setError('');
    listGallery().then(setItems, (e: Error) => { setError(e.message); setItems([]); });
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);

  const upload = async (file: File) => {
    setUploading(true);
    setUploadError('');
    try {
      await addToGallery(file, { name: baseName(file.name), origin: 'uploaded' });
      load();
    } catch (e) {
      setUploadError((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const withBlob = async (c: GalleryItem, run: (blob: Blob) => Promise<void> | void) => {
    if (busyId) return;
    setBusyId(c.id);
    try {
      await run(await fetchGalleryBlob(c.id));
      onClose?.();
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusyId((cur) => (cur === c.id ? null : cur));
    }
  };

  const handleGenerate = () => {
    if (onGenerate) {
      onGenerate();
      return;
    }
    onClose?.();
    window.dispatchEvent(new CustomEvent('studio:newwork'));
  };

  if (items === null) {
    return (
      <Flexbox data-testid="creations-skeleton" gap={10}>
        <style>{'@keyframes creations-pulse{0%,100%{opacity:.35}50%{opacity:.7}}'}</style>
        <Flexbox align={'center'} gap={8} horizontal>
          <div style={{ animation: 'creations-pulse 1.4s ease-in-out infinite', background: SKELETON_FILL, borderRadius: 8, flex: 1, height: 32 }} />
          <div style={{ animation: 'creations-pulse 1.4s ease-in-out infinite', background: SKELETON_FILL, borderRadius: 8, height: 32, width: 92 }} />
        </Flexbox>
        <div className={creationsStyles.responsiveGrid} data-testid="creations-skeleton-grid" style={{ ...GALLERY_GRID_STYLE, overflow: 'hidden' }}>
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} style={{ animation: 'creations-pulse 1.4s ease-in-out infinite', animationDelay: `${i * 80}ms`, aspectRatio: '1 / 1', background: SKELETON_FILL, borderRadius: 8 }} />
          ))}
        </div>
      </Flexbox>
    );
  }
  const shown = items.filter((c) => filter === 'all' || c.origin === filter);
  const actions = galleryToolbarActions(filter);
  const bar = { background: 'rgba(0,0,0,.55)', borderRadius: 6, color: '#fff' } as const;
  return (
    <Flexbox data-testid="creations" gap={10}>
      <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
        <Segmented
          onChange={(v) => setFilter(v as GalleryFilter)}
          options={[{ label: t('origin.all'), value: 'all' }, { label: t('origin.generated'), value: 'generated' }, { label: t('origin.uploaded'), value: 'uploaded' }]}
          size={'small'}
          style={{ flex: 1, minWidth: 180 }}
          value={filter}
        />
        {actions.generate && (
          <Button icon={Sparkles} id="art-generate" onClick={handleGenerate} size={'small'}>{t('art.generate')}</Button>
        )}
        {actions.upload && (
          <Button icon={ImagePlus} id="art-upload" loading={uploading} onClick={() => fileRef.current?.click()} size={'small'}>{t('art.upload')}</Button>
        )}
        <input accept="image/png,image/jpeg,image/webp" hidden id="art-upload-input" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} ref={fileRef} type="file" />
      </Flexbox>
      {uploadError && <Text fontSize={12} type={'danger'}>{uploadError}</Text>}
      {error && <Text type={'danger'}>{error}</Text>}
      {!shown.length && !error && (
        <Text fontSize={12} type={'secondary'}>
          {filter === 'uploaded' ? t('art.noUploads') : filter === 'generated' ? t('art.noGenerated') : t('wb.noCreations')}
        </Text>
      )}
      <div className={creationsStyles.responsiveGrid} data-testid="creations-grid" style={{ ...GALLERY_GRID_STYLE, overflowY: 'auto' }}>
        {shown.map((c) => (
          <div data-creation={c.id} data-origin={c.origin} key={c.id} style={{ aspectRatio: '1 / 1', background: '#fff', borderRadius: 8, overflow: 'hidden', position: 'relative' }} title={`${c.name}\n${timeAgo(c.createdAt)}`}>
            <img alt="" loading="lazy" src={galleryFileUrl(c.id, 'thumb')} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />
            <OriginBadge origin={c.origin} />
            <Flexbox gap={4} horizontal style={{ bottom: 4, left: 4, position: 'absolute', right: 4 }}>
              <Button disabled={busyId !== null} icon={Wand2} onClick={() => onAiSplit(c)} size={'small'} style={{ ...bar, flex: 1, minWidth: 0 }} title={t('split.open')} variant={'text'}>
                {t('tab.split')}
              </Button>
              <DropdownMenu
                items={[
                  ...(c.description
                    ? [{
                        icon: Sparkles,
                        key: 'reuse',
                        label: t('wb.gallery.reusePrompt'),
                        onClick: () => {
                          onClose?.();
                          window.dispatchEvent(new CustomEvent(REUSE_PROMPT_EVENT, { detail: { prompt: c.description } }));
                        },
                      }]
                    : []),
                  { icon: ScanFace, key: 'quick', label: t('wb.useThis'), onClick: () => void withBlob(c, (b) => studio.loadImageFile(new File([b], `${c.name}.${b.type === 'image/jpeg' ? 'jpg' : b.type === 'image/webp' ? 'webp' : 'png'}`, { type: b.type }))) },
                  { icon: Download, key: 'download', label: t('wb.download'), onClick: () => { window.open(galleryFileUrl(c.id, 'full'), '_blank', 'noopener'); } },
                  { type: 'divider' },
                  { danger: true, icon: Trash2, key: 'delete', label: t('wb.delete'), onClick: () => setConfirming(c.id) },
                ]}
                placement={'topRight'}
              >
                <Button aria-label={t('art.more')} data-testid={`more-${c.id}`} disabled={busyId !== null} icon={MoreHorizontal} size={'small'} style={bar} variant={'text'} />
              </DropdownMenu>
            </Flexbox>
            {busyId === c.id && (
              <Flexbox align={'center'} data-testid={`busy-${c.id}`} justify={'center'} style={{ background: 'rgba(0,0,0,.55)', inset: 0, position: 'absolute' }}>
                <Loader2 className="spin" size={22} style={{ color: '#fff' }} />
              </Flexbox>
            )}
            {confirming === c.id && (
              <Flexbox align={'center'} data-testid="confirm-delete" gap={8} justify={'center'} style={{ background: 'rgba(0,0,0,.65)', inset: 0, position: 'absolute' }}>
                <Text style={{ color: '#fff' }}>{t('art.deleteAsk')}</Text>
                <Flexbox gap={6} horizontal>
                  <Button onClick={() => setConfirming(null)} size={'small'}>{t('art.cancel')}</Button>
                  <Button danger onClick={async () => { await deleteGalleryItem(c.id).catch((e: Error) => studio.say(e.message)); setConfirming(null); load(); }} size={'small'} variant={'primary'}>{t('wb.confirmDelete')}</Button>
                </Flexbox>
              </Flexbox>
            )}
          </div>
        ))}
      </div>
    </Flexbox>
  );
}

export function CreationsPane({ onAiSplit, onClose, onGenerate, wb }: { onAiSplit: (item: GalleryItem) => void; onClose?: () => void; onGenerate?: () => void; wb: Workbench }) {
  return (
    <Gate intent={{ modal: 'gallery' }} wb={wb}>
      <Gallery onAiSplit={onAiSplit} onClose={onClose} onGenerate={onGenerate} refreshKey={wb.refreshKey} />
    </Gate>
  );
}

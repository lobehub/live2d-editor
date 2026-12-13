import { Flexbox, Modal, Text } from '@lobehub/ui';
import { useEffect, useState } from 'react';

import { type GalleryItem, galleryFileUrl, listGallery } from '../../../platform/index.ts';
import { t } from '../../i18n.ts';
import { OriginBadge } from './CreationsPane.tsx';

/** The gallery as a two-column grid of square cards; clicking one hands it to `onPick`. */
export function ArtworkGrid({ onPick, refreshKey = 0 }: { onPick: (c: GalleryItem) => void; refreshKey?: number }) {
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    listGallery().then(setItems, (e: Error) => { setError(e.message); setItems([]); });
  }, [refreshKey]);
  if (items === null) return <Text fontSize={12} type={'secondary'}>{t('wb.loadingCreations')}</Text>;
  return (
    <Flexbox data-testid="artwork-grid" gap={8}>
      {error && <Text type={'danger'}>{error}</Text>}
      {!items.length && !error && <Text fontSize={12} type={'secondary'}>{t('wb.noCreations')}</Text>}
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: '1fr 1fr' }}>
        {items.map((c) => (
          <button
            data-artwork={c.id}
            key={c.id}
            onClick={() => onPick(c)}
            style={{ aspectRatio: '1 / 1', background: '#fff', border: 0, borderRadius: 8, cursor: 'pointer', overflow: 'hidden', padding: 0, position: 'relative' }}
            title={c.name}
            type="button"
          >
            <img alt="" loading="lazy" src={galleryFileUrl(c.id, 'thumb')} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />
            <OriginBadge origin={c.origin} />
          </button>
        ))}
      </div>
    </Flexbox>
  );
}

/** A dialog to choose one picture from the gallery. */
export function ArtworkPickerModal({ onClose, onPick, open }: { onClose: () => void; onPick: (c: GalleryItem) => void; open: boolean }) {
  return (
    <Modal footer={null} onCancel={onClose} open={open} title={t('pick.title')} width={420}>
      <ArtworkGrid onPick={(c) => { onClose(); onPick(c); }} />
    </Modal>
  );
}

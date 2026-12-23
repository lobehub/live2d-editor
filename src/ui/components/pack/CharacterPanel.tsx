import { Flexbox, Modal, Text } from '@lobehub/ui';
import { Fingerprint, Mic, PackageOpen, Pointer, ScrollText } from 'lucide-react';
import { useEffect, useState } from 'react';

import { t } from '../../i18n.ts';
import { projectThumbnail } from '../../model.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { InfoBlock, PersonaBlock } from './CharacterPane.tsx';
import { PackExport, packIdentity } from './PackExport.tsx';
import { TouchPane } from './TouchPane.tsx';
import { VoicePane } from './VoicePane.tsx';

const SECTIONS = [
  { icon: Fingerprint, key: 'info' },
  { icon: ScrollText, key: 'persona' },
  { icon: Mic, key: 'voice' },
  { icon: Pointer, key: 'touch' },
  { icon: PackageOpen, key: 'export' },
] as const;
type Key = (typeof SECTIONS)[number]['key'];

/**
 * 角色面板: one character's settings in a window of their own, laid out like LobePet's character editor — her picture and name over
 * the sections as a vertical nav on the left, the section on the right. Changes are kept with the work as they are made, so there is
 * no apply / cancel; 导出 is the only thing that leaves Studio.
 */
export function CharacterPanel({ onClose, open, initialSection = 'info' }: { onClose: () => void; open: boolean; initialSection?: Key }) {
  const studio = useStudio();
  const model = useSnapshot().model;
  const p = usePack(studio.pack);
  const [section, setSection] = useState<Key>('info');
  useEffect(() => { if (open) setSection(initialSection); }, [open, initialSection]);
  const [thumb, setThumb] = useState('');
  useEffect(() => {
    if (!open || !model) return;
    let url = '';
    void projectThumbnail(studio.characterModel() ?? model, 320).then((b) => { url = URL.createObjectURL(b); setThumb(url); });
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [open, model === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const who = packIdentity(p, studio.characterName());
  return (
    <Modal destroyOnHidden footer={null} onCancel={onClose} open={open} styles={{ body: { padding: 0 } }} title={t('pack.panelTitle')} width={'min(960px, 94vw)'}>
      <Flexbox data-testid="character-panel" horizontal style={{ height: 'min(680px, 78vh)' }}>
        <Flexbox gap={12} padding={12} style={{ borderInlineEnd: '1px solid var(--lobe-color-border-secondary, #8883)', flex: 'none', width: 196 }}>
          <Flexbox align={'center'} gap={6}>
            {thumb && <img alt="" draggable={false} src={thumb} style={{ borderRadius: 8, height: 150, objectFit: 'contain', width: '100%' }} />}
            <Text ellipsis fontSize={14} weight={600}>{who.name || '—'}</Text>
            <Text ellipsis fontSize={12} type={'secondary'}>{who.id}</Text>
          </Flexbox>
          <Flexbox gap={2} role="tablist">
            {SECTIONS.map(({ icon: Icon, key }) => (
              <Flexbox
                align={'center'}
                aria-selected={section === key}
                data-section={key}
                gap={8}
                horizontal
                key={key}
                onClick={() => setSection(key)}
                role="tab"
                style={{ background: section === key ? 'var(--lobe-color-fill-secondary, #8882)' : undefined, borderRadius: 6, cursor: 'pointer', fontSize: 13, padding: '6px 10px' }}
              >
                <Icon size={15} />{t(`pack.section.${key}`)}
              </Flexbox>
            ))}
          </Flexbox>
        </Flexbox>
        <Flexbox gap={8} padding={12} style={{ flex: 1, minWidth: 0, overflowY: 'auto' }}>
          {section === 'info' && <InfoBlock />}
          {section === 'persona' && <PersonaBlock />}
          {section === 'voice' && <VoicePane />}
          {section === 'touch' && <TouchPane />}
          {section === 'export' && <PackExport />}
        </Flexbox>
      </Flexbox>
    </Modal>
  );
}

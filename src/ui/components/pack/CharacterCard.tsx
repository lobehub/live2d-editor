import { ActionIcon, Flexbox, Tag, Text } from '@lobehub/ui';
import { Pencil, Plus, Repeat2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { t } from '../../i18n.ts';
import { projectThumbnail } from '../../model.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { packIdentity } from './PackExport.tsx';

/** the character on the stage, as a small card under the title: her picture, her name, and the button that opens the character panel */
export function CharacterCard({ onEdit, onSwitch }: { onEdit: () => void; onSwitch: () => void }) {
  const studio = useStudio();
  const { model, modelId, looks, lookId } = useSnapshot();
  const p = usePack(studio.pack);
  const [thumb, setThumb] = useState('');
  useEffect(() => {
    if (!model) { setThumb(''); return; }
    let url = '';
    let gone = false;
    // her own picture, not the look on the stage
    void projectThumbnail(studio.characterModel() ?? model, 96).then((b) => { if (gone) return; url = URL.createObjectURL(b); setThumb(url); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [modelId, looks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  void lookId;
  if (!model) return null;
  const who = packIdentity(p, studio.characterName());
  return (
    <PanelBlock clickable data-testid="character-card" gap={8} onClick={onSwitch} padding={8} style={{ cursor: 'pointer' }} title={t('chars.switch')}>
      <Flexbox align={'center'} gap={8} horizontal>
        <Repeat2 aria-hidden data-testid="open-character-list" size={16} style={{ flex: 'none', opacity: 0.6 }} />
        <div style={{ background: 'var(--lobe-color-fill-secondary, #8882)', borderRadius: '50%', flex: 'none', height: 40, overflow: 'hidden', width: 40 }}>
          {thumb && <img alt="" draggable={false} src={thumb} style={{ height: '100%', objectFit: 'cover', objectPosition: 'center', transform: 'scale(1.9)', transformOrigin: '50% 24%', width: '100%' }} />}
        </div>
        <Flexbox flex={1} style={{ minWidth: 0 }}>
          <Flexbox align={'center'} gap={6} horizontal>
            <Text ellipsis fontSize={13} style={{ minWidth: 0 }} weight={600}>{who.name}</Text>
            {looks.length > 0 && <Tag data-testid="current-look-tag" size={'small'} style={{ flex: 'none' }}>{studio.currentLookName()}</Tag>}
          </Flexbox>
          <Text ellipsis fontSize={11} type={'secondary'}>{who.id}</Text>
        </Flexbox>
        <Flexbox gap={2} horizontal style={{ flex: 'none' }}>
          <ActionIcon aria-label={t('create.character')} data-testid="new-character" icon={Plus} onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('studio:create', { detail: 'character' })); }} size={'small'} title={t('create.character')} />
          <ActionIcon aria-label={t('pack.editShort')} data-testid="open-character-panel" icon={Pencil} onClick={(e) => { e.stopPropagation(); onEdit(); }} size={'small'} title={t('pack.editShort')} />
        </Flexbox>
      </Flexbox>
    </PanelBlock>
  );
}

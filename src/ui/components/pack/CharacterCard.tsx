import { ActionIcon, Flexbox, Tag, Text, cssVar } from '@lobehub/ui';
import { Plus, Repeat2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { t } from '../../i18n.ts';
import { projectAvatar } from '../../model.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { packIdentity } from './PackExport.tsx';

/** the character on the stage, as a small card under the title: her picture, her name, switch trigger, and quick-create button */
export function CharacterCard({ onPrefetch, onSwitch }: { onPrefetch?: () => void; onSwitch: () => void }) {
  const studio = useStudio();
  const { model, modelId, looks, lookId, lookName, projectName } = useSnapshot();
  const p = usePack(studio.pack);
  const [thumb, setThumb] = useState('');
  useEffect(() => {
    if (!model) { setThumb(''); return; }
    let url = '';
    let gone = false;
    // her own picture, not the look on the stage — cropped from full-res source so 40px Retina avatars stay crisp
    void projectAvatar(studio.characterModel() ?? model, 160).then((b) => { if (gone) return; url = URL.createObjectURL(b); setThumb(url); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [modelId, looks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  void lookId;
  void lookName;
  void projectName;
  if (!model) return null;
  const who = packIdentity(p, studio.characterName());
  return (
    <PanelBlock clickable data-testid="character-card" gap={8} onClick={onSwitch} onFocus={onPrefetch} onMouseEnter={onPrefetch} padding={8} style={{ cursor: 'pointer' }} title={t('chars.switch')}>
      <Flexbox align={'center'} gap={8} horizontal>
        <Repeat2 aria-hidden data-testid="open-character-list" size={16} style={{ flex: 'none', opacity: 0.6 }} />
        <div style={{ background: cssVar.colorFillSecondary, borderRadius: '50%', flex: 'none', height: 40, overflow: 'hidden', width: 40 }}>
          {thumb && <img alt="" draggable={false} src={thumb} style={{ display: 'block', height: '100%', objectFit: 'cover', width: '100%' }} />}
        </div>
        <Flexbox flex={1} style={{ minWidth: 0 }}>
          <Text ellipsis fontSize={13} weight={600}>{who.name}</Text>
          {/* the look on the stage: the first look is the default one */}
          <Flexbox horizontal>
            <Tag data-testid="current-look-tag" size={'small'} style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{studio.currentLookName() || t('looks.defaultTag')}</Tag>
          </Flexbox>
        </Flexbox>
        <ActionIcon aria-label={t('create.character')} data-testid="new-character" icon={Plus} onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('studio:create', { detail: 'character' })); }} size={'small'} style={{ flex: 'none' }} title={t('create.character')} />
      </Flexbox>
    </PanelBlock>
  );
}

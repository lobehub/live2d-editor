import { Block, Flexbox, Tag, Text } from '@lobehub/ui';
import { useEffect, useState } from 'react';

import { projectThumbnail } from '../model.ts';
import { t } from '../i18n.ts';
import { usePack } from '../packDraft.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { PanelBlock } from './PanelBlock.tsx';
import { packIdentity } from './pack/PackExport.tsx';

/** the looks of the character on the stage; for now she has the one she is made of (more looks under one character come next) */
export function LooksPane() {
  const studio = useStudio();
  const { model, modelId } = useSnapshot();
  const p = usePack(studio.pack);
  const [thumb, setThumb] = useState('');
  useEffect(() => {
    if (!model) { setThumb(''); return; }
    let url = '';
    let gone = false;
    void projectThumbnail(model, 240).then((b) => { if (gone) return; url = URL.createObjectURL(b); setThumb(url); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [modelId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!model) return <PanelBlock padding={12}><Text fontSize={12} type={'secondary'}>{t('stage.empty')}</Text></PanelBlock>;
  const who = packIdentity(p, model.name);
  return (
    <PanelBlock gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'}>{t('looks.hint')}</Text>
      <Block data-testid="look-item" gap={8} padding={8} variant={'filled'}>
        <div style={{ alignItems: 'center', background: 'var(--lobe-color-fill-quaternary, #8881)', borderRadius: 8, display: 'flex', height: 150, justifyContent: 'center', overflow: 'hidden' }}>
          {thumb && <img alt="" draggable={false} src={thumb} style={{ height: '100%', objectFit: 'contain', width: '100%' }} />}
        </div>
        <Flexbox align={'center'} gap={6} horizontal>
          <Text ellipsis style={{ flex: 1, minWidth: 0 }} weight={600}>{who.name}</Text>
          <Tag size={'small'}>{t('chars.current')}</Tag>
        </Flexbox>
      </Block>
    </PanelBlock>
  );
}

import { Button, Flexbox, Input, Text } from '@lobehub/ui';
import { PackageOpen } from 'lucide-react';
import { useState } from 'react';

import { t } from '../../i18n.ts';
import { slugId, usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';

/** the pack's name and id, and the button that downloads the LobePet character pack */
export function PackExport() {
  const studio = useStudio();
  const s = useSnapshot();
  const p = usePack(studio.pack);
  const [name, setName] = useState('');
  const m = s.model;
  const shownName = name || m?.name || '';
  const id = p.id || slugId(shownName);
  return (
    <PanelBlock gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.exportTitle')}</Text>
      <Flexbox gap={6}>
        <Input onChange={(e) => setName(e.target.value)} placeholder={t('pack.name')} value={shownName} />
        <Input onChange={(e) => studio.pack.setId(e.target.value.toLowerCase())} placeholder={t('pack.id')} value={id} />
      </Flexbox>
      <Text fontSize={12} type={'secondary'}>{t('pack.exportHint')}</Text>
      <Button block data-testid="export-pack" disabled={!m} icon={PackageOpen} onClick={() => void studio.exportPack({ id, name: shownName })} variant={'primary'}>{t('pack.export')}</Button>
    </PanelBlock>
  );
}

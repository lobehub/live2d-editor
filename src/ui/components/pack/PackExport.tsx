import { Button, Text } from '@lobehub/ui';
import { PackageOpen } from 'lucide-react';

import { t } from '../../i18n.ts';
import { slugId, usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';

/** the name and id the pack is exported under (set in the 角色 tab; the model's name and an id made from it until then) */
export const packIdentity = (p: { id: string; profile: { name: string } }, modelName: string): { id: string; name: string } => {
  const name = p.profile.name.trim() || modelName;
  return { id: p.id || slugId(name), name };
};

/** the button that downloads the LobePet character pack */
export function PackExport() {
  const studio = useStudio();
  const s = useSnapshot();
  const p = usePack(studio.pack);
  const m = s.model;
  const who = packIdentity(p, studio.characterName());
  return (
    <PanelBlock gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.exportTitle')}</Text>
      <Text fontSize={12} type={'secondary'}>{t('pack.exportHint')}</Text>
      <Button block data-testid="export-pack" disabled={!m} icon={PackageOpen} onClick={() => void studio.exportPack({ ...who, ...(p.profile.author.trim() ? { author: p.profile.author.trim() } : {}) })} variant={'primary'}>{t('pack.export')}</Button>
    </PanelBlock>
  );
}

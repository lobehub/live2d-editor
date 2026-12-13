import { Flexbox, Input, Segmented, Text, TextArea } from '@lobehub/ui';

import { t } from '../../i18n.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { PackExport, packIdentity } from './PackExport.tsx';

/** 角色: who she is. Everything the pack says about her is set here; 语音 and 触摸 are her voice and her reactions. */
export function CharacterPane() {
  const studio = useStudio();
  const pack = studio.pack;
  const p = usePack(pack);
  const m = useSnapshot().model;
  const who = packIdentity(p, m?.name ?? '');
  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.infoTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.infoHint')}</Text>
        <Flexbox gap={6}>
          <Input data-testid="char-name" maxLength={40} onChange={(e) => pack.setProfile({ name: e.target.value })} placeholder={t('pack.name')} value={p.profile.name || who.name} />
          <Input data-testid="char-id" onChange={(e) => pack.setId(e.target.value.toLowerCase())} placeholder={t('pack.id')} value={who.id} />
          <Input onChange={(e) => pack.setProfile({ author: e.target.value })} placeholder={t('pack.author')} value={p.profile.author} />
          <Segmented
            block
            onChange={(v) => pack.setProfile({ gender: v as '' | 'female' | 'male' })}
            options={[{ label: t('pack.gender.none'), value: '' }, { label: t('pack.gender.female'), value: 'female' }, { label: t('pack.gender.male'), value: 'male' }]}
            size={'small'}
            value={p.profile.gender}
          />
          <TextArea autoSize={{ maxRows: 4, minRows: 2 }} maxLength={200} onChange={(e) => pack.setProfile({ description: e.target.value })} placeholder={t('pack.description')} value={p.profile.description} />
        </Flexbox>
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.personaTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.personaHint')}</Text>
        <TextArea autoSize={{ maxRows: 10, minRows: 4 }} data-testid="persona" onChange={(e) => pack.setPersona(e.target.value)} placeholder={t('pack.personaPlaceholder')} value={p.persona} />
      </PanelBlock>
      <PackExport />
    </>
  );
}

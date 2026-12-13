import { Flexbox, Input, Segmented, Text, TextArea } from '@lobehub/ui';

import { t } from '../../i18n.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { packIdentity } from './PackExport.tsx';

/** a labelled field, with an optional note under it */
function Field({ children, hint, label }: { children: React.ReactNode; hint?: string; label: string }) {
  return (
    <Flexbox gap={4}>
      <Text fontSize={12} weight={500}>{label}</Text>
      {children}
      {hint && <Text fontSize={11} type={'secondary'}>{hint}</Text>}
    </Flexbox>
  );
}

/** 信息: who she is in the pack, in groups — how she is called, who made her, and a few words about her */
export function InfoBlock() {
  const studio = useStudio();
  const pack = studio.pack;
  const p = usePack(pack);
  const m = useSnapshot().model;
  const who = packIdentity(p, m?.name ?? '');
  return (
    <>
      <PanelBlock gap={10} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.group.name')}</Text>
        <Field label={t('pack.name')}>
          <Input data-testid="char-name" maxLength={40} onChange={(e) => pack.setProfile({ name: e.target.value })} value={p.profile.name || who.name} />
        </Field>
        <Field hint={t('pack.idHint')} label={t('pack.id')}>
          <Input data-testid="char-id" onChange={(e) => pack.setId(e.target.value.toLowerCase())} value={who.id} />
        </Field>
      </PanelBlock>
      <PanelBlock gap={10} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.group.about')}</Text>
        <Field label={t('pack.gender')}>
          <Segmented
            block
            onChange={(v) => pack.setProfile({ gender: v as '' | 'female' | 'male' })}
            options={[{ label: t('pack.gender.none'), value: '' }, { label: t('pack.gender.female'), value: 'female' }, { label: t('pack.gender.male'), value: 'male' }]}
            size={'small'}
            value={p.profile.gender}
          />
        </Field>
        <Field hint={t('pack.framingHint')} label={t('pack.framing')}>
          <Segmented
            block
            onChange={(v) => pack.setProfile({ framing: v as '' | 'full' | 'half' })}
            options={[{ label: t('pack.framing.none'), value: '' }, { label: t('framing.full'), value: 'full' }, { label: t('framing.half'), value: 'half' }]}
            size={'small'}
            value={p.profile.framing}
          />
        </Field>
        <Field hint={`${p.profile.description.length} / 200`} label={t('pack.description')}>
          <TextArea autoSize={{ maxRows: 6, minRows: 3 }} maxLength={200} onChange={(e) => pack.setProfile({ description: e.target.value })} placeholder={t('pack.descriptionPh')} value={p.profile.description} />
        </Field>
      </PanelBlock>
      <PanelBlock gap={10} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.group.credit')}</Text>
        <Field label={t('pack.author')}>
          <Input onChange={(e) => pack.setProfile({ author: e.target.value })} placeholder={t('pack.authorPh')} value={p.profile.author} />
        </Field>
      </PanelBlock>
    </>
  );
}

/** 人设: who she is, in words; the touch lines are written from it */
export function PersonaBlock() {
  const pack = useStudio().pack;
  const p = usePack(pack);
  return (
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.personaTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.personaHint')}</Text>
        <TextArea autoSize={{ maxRows: 10, minRows: 4 }} data-testid="persona" onChange={(e) => pack.setPersona(e.target.value)} placeholder={t('pack.personaPlaceholder')} value={p.persona} />
      </PanelBlock>
  );
}

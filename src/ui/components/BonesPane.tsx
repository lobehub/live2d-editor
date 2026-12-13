import { ActionIcon, Button, Flexbox, Input, Text } from '@lobehub/ui';
import { Trash2 } from 'lucide-react';
import { useEffect } from 'react';

import type { Bone } from '../../core/types.ts';
import { poseKey } from '../../core/skeleton.ts';
import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { PanelBlock } from './PanelBlock';
import { ToggleButton } from './ToggleButton.tsx';

/** bones in tree order with their depth */
function tree(bones: Bone[]): { bone: Bone; depth: number }[] {
  const out: { bone: Bone; depth: number }[] = [];
  const ids = new Set(bones.map((b) => b.id));
  const walk = (parent: string | null, depth: number) => {
    for (const b of bones) if ((b.parent && ids.has(b.parent) ? b.parent : null) === parent) { out.push({ bone: b, depth }); walk(b.id, depth + 1); }
  };
  walk(null, 0);
  return out;
}

export function BonesPane() {
  const studio = useStudio();
  const s = useSnapshot();
  // the stage pointer draws / poses bones while this pane is open
  useEffect(() => {
    studio.setBoneTool('pose');
    return () => studio.setBoneTool('off');
  }, [studio]);
  const rows = tree(s.bones);
  const sel = s.bones.find((b) => b.id === s.boneId) ?? null;
  const bound = !!s.model?.skeleton && Object.keys(s.model.skeleton.skins).length > 0;
  const rot = sel ? studio.controller.values[poseKey(sel.id, 'rot')] ?? 0 : 0;
  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('bones.title')}</Text>
        <Flexbox gap={6} horizontal>
          <ToggleButton data-bone-tool="draw" onClick={() => studio.setBoneTool('draw')} pressed={s.boneTool === 'draw'} size={'small'}>{t('bones.draw')}</ToggleButton>
          <ToggleButton data-bone-tool="pose" onClick={() => studio.setBoneTool('pose')} pressed={s.boneTool === 'pose'} size={'small'}>{t('bones.pose')}</ToggleButton>
        </Flexbox>
        <Text fontSize={12} type={'secondary'}>{s.boneTool === 'draw' ? t('bones.hintDraw') : t('bones.hintPose')}</Text>
      </PanelBlock>
      <PanelBlock gap={4} padding={12}>
        {rows.length === 0 && <Text fontSize={12} type={'secondary'}>{t('bones.empty')}</Text>}
        {rows.map(({ bone, depth }) => (
          <Flexbox align={'center'} data-bone={bone.id} gap={4} horizontal key={bone.id} onClick={() => studio.selectBone(bone.id)} style={{ background: bone.id === s.boneId ? 'var(--lobe-color-fill-secondary, #8882)' : undefined, borderRadius: 6, cursor: 'pointer', padding: '2px 4px', paddingLeft: 4 + depth * 14 }}>
            <Input key={bone.name} defaultValue={bone.name} onBlur={(e) => studio.renameBone(bone.id, e.target.value)} onClick={(e) => e.stopPropagation()} size={'small'} style={{ flex: 1 }} variant={'borderless'} />
            <ActionIcon icon={Trash2} onClick={(e) => { e.stopPropagation(); studio.removeBone(bone.id); }} size={'small'} />
          </Flexbox>
        ))}
      </PanelBlock>
      {rows.length > 0 && (
        <PanelBlock gap={8} padding={12}>
          <Button data-testid="bones-bind" onClick={studio.autoBind} size={'small'} type={bound ? 'default' : 'primary'}>{bound ? t('bones.rebind') : t('bones.bind')}</Button>
          {sel && (
            <Flexbox gap={4}>
              <Text fontSize={12} type={'secondary'}>{sel.name} · {t('bones.rot')} {Math.round(rot)}°</Text>
              <input data-testid="bone-rot" max={180} min={-180} onChange={(e) => studio.setBoneRot(sel.id, Number(e.target.value))} step={1} type="range" value={rot} />
            </Flexbox>
          )}
          <Button onClick={studio.resetPose} size={'small'}>{t('bones.reset')}</Button>
        </PanelBlock>
      )}
    </>
  );
}

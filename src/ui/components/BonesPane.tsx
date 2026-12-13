import { ActionIcon, Button, Flexbox, Input, Text } from '@lobehub/ui';
import { Eye, EyeOff, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import type { Bone } from '../../core/types.ts';
import { poseKey } from '../../core/skeleton.ts';
import { t } from '../i18n.ts';
import type { BoneTool } from '../runtime.ts';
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

const TOOLS: { key: BoneTool; hot: string; setupOnly?: boolean }[] = [
  { key: 'create', hot: 'B', setupOnly: true },
  { key: 'select', hot: 'V' },
  { key: 'rotate', hot: 'R' },
  { key: 'translate', hot: 'T' },
  { key: 'weights', hot: 'W', setupOnly: true },
];

export function BonesPane() {
  const studio = useStudio();
  const s = useSnapshot();
  const [dragId, setDragId] = useState<string | null>(null);
  // while this pane is open the stage pointer works the bones; Spine's hotkeys switch the tool
  useEffect(() => {
    studio.setBoneTool('rotate');
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tool = TOOLS.find((x) => x.hot.toLowerCase() === e.key.toLowerCase());
      if (!tool) return;
      if (tool.setupOnly && studio.getSnapshot().boneMode !== 'setup') return;
      studio.setBoneTool(tool.key);
    };
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('keydown', key); studio.setBoneTool('off'); };
  }, [studio]);
  const setup = s.boneMode === 'setup';
  const rows = tree(s.bones);
  const sel = s.bones.find((b) => b.id === s.boneId) ?? null;
  const bound = !!s.model?.skeleton && Object.keys(s.model.skeleton.skins).length > 0;
  const rot = sel ? studio.controller.values[poseKey(sel.id, 'rot')] ?? 0 : 0;
  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Flexbox gap={6} horizontal>
          <ToggleButton data-bone-mode="setup" onClick={() => studio.setBoneMode('setup')} pressed={setup} size={'small'}>{t('bones.setup')}</ToggleButton>
          <ToggleButton data-bone-mode="animate" onClick={() => studio.setBoneMode('animate')} pressed={!setup} size={'small'}>{t('bones.animate')}</ToggleButton>
        </Flexbox>
        <Flexbox gap={6} horizontal style={{ flexWrap: 'wrap' }}>
          {TOOLS.filter((x) => setup || !x.setupOnly).map((x) => (
            <ToggleButton data-bone-tool={x.key} key={x.key} onClick={() => studio.setBoneTool(x.key)} pressed={s.boneTool === x.key} size={'small'}>{t(`bones.tool.${x.key}`)} {x.hot}</ToggleButton>
          ))}
        </Flexbox>
        <Text fontSize={12} type={'secondary'}>{t(`bones.hint.${s.boneTool}`)}</Text>
        {s.boneTool === 'weights' && (
          <Flexbox gap={6}>
            <Flexbox gap={6} horizontal>
              {(['add', 'subtract', 'smooth'] as const).map((m) => (
                <ToggleButton data-brush={m} key={m} onClick={() => studio.setBrush({ mode: m })} pressed={s.brush.mode === m} size={'small'}>{t(`bones.brush.${m}`)}</ToggleButton>
              ))}
            </Flexbox>
            <Text fontSize={12} type={'secondary'}>{t('bones.radius')} {s.brush.radius}</Text>
            <input max={200} min={10} onChange={(e) => studio.setBrush({ radius: Number(e.target.value) })} type="range" value={s.brush.radius} />
            <Text fontSize={12} type={'secondary'}>{t('bones.strength')} {Math.round(s.brush.strength * 100)}%</Text>
            <input max={100} min={5} onChange={(e) => studio.setBrush({ strength: Number(e.target.value) / 100 })} type="range" value={Math.round(s.brush.strength * 100)} />
          </Flexbox>
        )}
      </PanelBlock>
      <PanelBlock gap={4} padding={12}>
        {setup && (
          <Button data-testid="bones-generate" onClick={studio.generateBones} size={'small'} type={rows.length ? 'default' : 'primary'}>{t('bones.generate')}</Button>
        )}
        {rows.length === 0 && <Text fontSize={12} type={'secondary'}>{t('bones.empty')}</Text>}
        {rows.map(({ bone, depth }) => (
          <Flexbox align={'center'} data-bone={bone.id} draggable gap={4} horizontal key={bone.id}
            onClick={() => studio.selectBone(bone.id)}
            onDragOver={(e) => { if (dragId) e.preventDefault(); }}
            onDragStart={() => setDragId(bone.id)}
            onDrop={(e) => { e.preventDefault(); if (dragId) studio.reparentBone(dragId, bone.id); setDragId(null); }}
            style={{ background: bone.id === s.boneId ? 'var(--lobe-color-fill-secondary, #8882)' : undefined, borderRadius: 6, cursor: 'pointer', padding: '2px 4px', paddingLeft: 4 + depth * 14 }}>
            <Input key={bone.name} defaultValue={bone.name} onBlur={(e) => studio.renameBone(bone.id, e.target.value)} onClick={(e) => e.stopPropagation()} size={'small'} style={{ flex: 1 }} variant={'borderless'} />
            <ActionIcon icon={s.hiddenBones.includes(bone.id) ? EyeOff : Eye} onClick={(e) => { e.stopPropagation(); studio.toggleBoneHidden(bone.id); }} size={'small'} />
            {setup && <ActionIcon icon={Trash2} onClick={(e) => { e.stopPropagation(); studio.removeBone(bone.id); }} size={'small'} />}
          </Flexbox>
        ))}
        {rows.length > 1 && setup && <Text fontSize={11} type={'secondary'}>{t('bones.dragHint')}</Text>}
      </PanelBlock>
      {rows.length > 0 && (
        <PanelBlock gap={8} padding={12}>
          {setup && <Button data-testid="bones-bind" onClick={studio.autoBind} size={'small'} type={bound ? 'default' : 'primary'}>{bound ? t('bones.rebind') : t('bones.bind')}</Button>}
          {sel && (
            <Flexbox gap={4}>
              <Text fontSize={12} type={'secondary'}>{sel.name} · {setup ? `${t('bones.angle')} ${Math.round(sel.angle)}°` : `${t('bones.rot')} ${Math.round(rot)}°`}</Text>
              {setup
                ? <input data-testid="bone-angle" max={180} min={-180} onChange={(e) => studio.setBoneAngle(sel.id, Number(e.target.value))} step={1} type="range" value={Math.round(sel.angle)} />
                : <input data-testid="bone-rot" max={180} min={-180} onChange={(e) => studio.setBoneRot(sel.id, Number(e.target.value))} step={1} type="range" value={rot} />}
            </Flexbox>
          )}
          {!setup && <Button onClick={studio.resetPose} size={'small'}>{t('bones.reset')}</Button>}
        </PanelBlock>
      )}
    </>
  );
}

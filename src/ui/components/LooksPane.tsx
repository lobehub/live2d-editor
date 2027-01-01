import { ActionIcon, Block, Button, Flexbox, Input, Tag, Text } from '@lobehub/ui';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { projectThumbnail } from '../model.ts';
import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { PanelBlock } from './PanelBlock.tsx';

/** the looks of the character on the stage: she may have several, each its own model; her voice, lines and touch settings are shared */
export function LooksPane() {
  const studio = useStudio();
  const { model, modelId, lookId, lookName, looks, loading } = useSnapshot();
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const cancelEditRef = useRef(false);
  void lookName;
  useEffect(() => {
    let gone = false;
    const urls: string[] = [];
    void (async () => {
      const next: Record<string, string> = {};
      for (const l of studio.looksWithModels()) {
        const u = URL.createObjectURL(await projectThumbnail(l.model, 240));
        urls.push(u);
        next[l.id] = u;
      }
      if (!gone) setThumbs(next);
    })();
    return () => { gone = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [modelId, looks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!model) return <PanelBlock gap={8} padding={12}><Text fontSize={12} type={'secondary'}>{t('stage.empty')}</Text><Button data-testid="create-character" icon={Plus} onClick={() => window.dispatchEvent(new CustomEvent('studio:create', { detail: 'character' }))} variant={'primary'}>{t('create.character')}</Button></PanelBlock>;
  const items = studio.looksWithModels();
  const commitRename = (id: string) => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditing(null);
      return;
    }
    if (editing !== id) return;
    studio.renameLook(id, draftName);
    setEditing(null);
  };
  return (
    <PanelBlock gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'}>{t('looks.hint')}</Text>
      {items.map((it) => {
        const current = it.id === lookId;
        return (
          <Block clickable={!current} data-testid="look-item" gap={8} key={it.id} onClick={() => !current && studio.switchLook(it.id)} padding={8} variant={'filled'}>
            <div style={{ alignItems: 'center', background: 'var(--lobe-color-fill-quaternary, #8881)', borderRadius: 8, display: 'flex', height: 120, justifyContent: 'center', overflow: 'hidden' }}>
              {thumbs[it.id] && <img alt="" draggable={false} src={thumbs[it.id]} style={{ height: '100%', objectFit: 'contain', width: '100%' }} />}
            </div>
            <Flexbox align={'center'} gap={6} horizontal onClick={(e) => e.stopPropagation()}>
              {editing === it.id ? (
                <Input
                  autoFocus
                  data-testid="look-rename-input"
                  maxLength={60}
                  onBlur={() => commitRename(it.id)}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      cancelEditRef.current = true;
                      setEditing(null);
                    }
                  }}
                  onPressEnter={() => commitRename(it.id)}
                  size={'small'}
                  style={{ flex: 1 }}
                  value={draftName}
                />
              ) : (
                <Text ellipsis style={{ flex: 1, minWidth: 0 }} weight={600}>{it.name}</Text>
              )}
              {current && <Tag size={'small'}>{t('chars.current')}</Tag>}
              {editing !== it.id && <ActionIcon aria-label={t('looks.rename')} data-testid="look-rename" icon={Pencil} onClick={() => { cancelEditRef.current = false; setDraftName(it.name); setEditing(it.id); }} size={'small'} title={t('looks.rename')} />}
              {looks.length > 1 && <ActionIcon aria-label={t('looks.remove')} data-testid="look-remove" icon={Trash2} onClick={() => { if (window.confirm(t('looks.removeAsk'))) studio.removeLook(it.id); }} size={'small'} title={t('looks.remove')} />}
            </Flexbox>
          </Block>
        );
      })}
      <Button data-testid="create-look" disabled={loading} icon={Plus} onClick={() => window.dispatchEvent(new CustomEvent('studio:create', { detail: 'look' }))} title={t('looks.addHint')}>{t('create.look')}</Button>
    </PanelBlock>
  );
}

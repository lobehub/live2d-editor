import { ActionIcon, Block, Button, DropdownMenu, Flexbox, Input, Modal, Skeleton, Tag, Text, Tooltip } from '@lobehub/ui';
import { LobeHub } from '@lobehub/icons';
import { Check, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';

import { fetchSamples, type SampleEntry } from '../../lib/samples.ts';
import { type DraftRow, listDrafts, listProjects, type ProjectRow, projectFileUrl, renameProject } from '../../lib/projects.ts';
import { t } from '../i18n.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { NameModal } from './NameModal.tsx';
import { PanelBlock } from './PanelBlock.tsx';
import { GeneratePane } from './workbench/GeneratePane.tsx';
import type { Workbench } from './workbench/useWorkbench.ts';

const BUILTIN = 'builtin:';

/** “AI generate”: the form and the picture side by side. */
function GenerateModal({ onAiSplit, onClose, open, wb }: { onAiSplit: (url: string) => void; onClose: () => void; open: boolean; wb: Workbench }) {
  return (
    <Modal footer={null} onCancel={onClose} open={open} title={t('sw.byGenerate')} width={960}>
      <div data-testid="new-work-generate" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
        <GeneratePane onAiSplit={(url) => { onClose(); onAiSplit(url); }} wb={wb} />
      </div>
    </Modal>
  );
}

/** The picture of the work on the stage (a built-in sample or one of the account's works), if it has one. */
function useCurrentThumb(wb: Workbench): string | undefined {
  const { draftId, model, projectId, projectsRev, unsaved } = useSnapshot();
  const [samples, setSamples] = useState<SampleEntry[]>([]);
  const [items, setItems] = useState<ProjectRow[]>([]);
  const usable = !!wb.user && wb.ready;
  useEffect(() => { void fetchSamples().then(setSamples, () => setSamples([])); }, []);
  useEffect(() => { if (usable) void listProjects().then(setItems, () => setItems([])); }, [usable, projectsRev]);
  const id = projectId ?? draftId ?? undefined;
  if (id) return items.find((p) => p.id === id)?.thumb ? projectFileUrl(id, 'thumb.png') : undefined;
  return !unsaved ? samples.find((x) => x.id === model?.name)?.thumb : undefined;
}

/** The brand header (logo, theme, GitHub) with the generate dialog, which other panels can open. */
export function ProjectSwitcher({ actions, onAiSplit, wb }: { actions?: ReactNode; onAiSplit: (url: string) => void; wb: Workbench }) {
  const [dialog, setDialog] = useState<'generate' | null>(null);
  const thumb = useCurrentThumb(wb);
  useEffect(() => {
    const on = () => setDialog('generate');
    window.addEventListener('studio:newwork', on);
    return () => window.removeEventListener('studio:newwork', on);
  }, []);
  return (
    <>
      <PanelBlock align={'center'} gap={8} horizontal padding={12}>
        {thumb ? <span data-testid="brand-avatar" style={{ alignItems: 'center', background: '#fff', borderRadius: '50%', display: 'inline-flex', flex: 'none', height: 28, justifyContent: 'center', overflow: 'hidden', width: 28 }}><img alt="" src={thumb} style={{ height: '88%', objectFit: 'contain', width: '88%' }} /></span> : <LobeHub.Color size={22} />}
        <Text fontSize={15} style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap' }} weight={600}>{t('title')}</Text>
        {actions}
      </PanelBlock>
      <GenerateModal onAiSplit={onAiSplit} onClose={() => setDialog(null)} open={dialog === 'generate'} wb={wb} />
    </>
  );
}

/**
 * The works tab: every work on the account (and the built-in ones) as a list. Picking
 * a row opens it on the stage; every other tab edits that work.
 */
export function WorksPane({ cards = false, onNew, onPicked, wb }: { cards?: boolean; onNew?: () => void; onPicked?: () => void; wb: Workbench }) {
  const studio = useStudio();
  const { draftId, lang, model, projectId, projectsRev, unsaved } = useSnapshot();
  const [items, setItems] = useState<ProjectRow[]>([]);
  const [drafts, setDrafts] = useState<DraftRow[]>([]);
  const [samples, setSamples] = useState<SampleEntry[]>([]);
  const [renaming, setRenaming] = useState<ProjectRow | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; label: string } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const usable = !!wb.user && wb.ready;

  useEffect(() => { void fetchSamples().then(setSamples, () => setSamples([])); }, []);
  const load = useCallback(() => {
    const p = listProjects().then(setItems, () => setItems([]));
    const d = listDrafts().then(setDrafts, () => setDrafts([]));
    void Promise.all([p, d]).then(() => setLoaded(true));
  }, []);
  useEffect(() => { if (usable) load(); }, [usable, load, projectsRev]);

  const ids = new Set(items.map((p) => p.id));
  const pending = new Set(drafts.filter((d) => ids.has(d.id)).map((d) => d.id));
  const loose = drafts.filter((d) => !ids.has(d.id));
  const currentId = projectId ?? draftId ?? undefined;
  // a sample on the stage is only a preview until it is edited: it is neither a work nor a draft
  const isSample = !projectId && !draftId && !unsaved && samples.some((x) => x.id === model?.name);
  const mine = [
    ...items.map((p) => ({ at: pending.has(p.id) ? (drafts.find((d) => d.id === p.id)?.updatedAt ?? p.updatedAt) : p.updatedAt, label: p.name, thumb: p.thumb ? projectFileUrl(p.id, 'thumb.png') : undefined, value: p.id })),
    ...loose.map((d) => ({ at: d.updatedAt, label: d.name, thumb: undefined as string | undefined, value: d.id })),
  ].sort((x, y) => (x.at < y.at ? 1 : -1));
  const builtin = samples.map((x) => ({ label: lang === 'zh' && x.nameZh ? x.nameZh : x.name, tag: t('sw.sample'), thumb: x.thumb, value: `${BUILTIN}${x.id}` }));
  const currentValue = currentId && mine.some((o) => o.value === currentId) ? currentId : isSample ? `${BUILTIN}${model?.name}` : undefined;

  const choose = (id: string) => {
    if (id.startsWith(BUILTIN)) { void studio.loadSample(id.slice(BUILTIN.length)); onPicked?.(); return; }
    if (id === currentId) return;
    const p = items.find((x) => x.id === id);
    void (p ? (pending.has(id) ? studio.openDraft(id, true) : studio.openProject(id)) : studio.openDraft(id));
    onPicked?.();
  };

  const avatar = (name: string, thumb: string | undefined, size: number) => thumb
    ? <span style={{ alignItems: 'center', background: '#fff', borderRadius: '50%', display: 'inline-flex', flex: 'none', height: size, justifyContent: 'center', overflow: 'hidden', width: size }}><img alt={name} src={thumb} style={{ height: '88%', objectFit: 'contain', width: '88%' }} title={name} /></span>
    : <span aria-hidden style={{ alignItems: 'center', background: 'var(--lobe-color-fill-secondary, rgba(128,128,128,.16))', borderRadius: '50%', display: 'inline-flex', flex: 'none', fontSize: size / 2, fontWeight: 600, height: size, justifyContent: 'center', width: size }}>{name.slice(0, 1).toUpperCase()}</span>;

  const row = (o: { label: string; tag?: string; thumb?: string; value: string }, own = false, locked = false) => (
    <Block
      align={'center'}
      clickable
      data-testid="work-row"
      gap={8}
      horizontal
      key={o.value}
      onClick={() => choose(o.value)}
      padding={6}
      variant={o.value === currentValue ? 'filled' : 'borderless'}
    >
      {avatar(o.label, o.thumb, 28)}
      <Text ellipsis style={{ flex: 1, minWidth: 0 }}>{o.label}</Text>
      {o.tag && <Tag size={'small'}>{o.tag}</Tag>}
      {o.value === currentValue && <Check size={14} />}
      {locked && (
        <Tooltip title={t('sw.builtinNoDelete')}>
          <span data-testid="work-delete-locked" onClick={(e) => e.stopPropagation()} style={{ cursor: 'not-allowed', display: 'inline-flex', flex: 'none' }}>
            <ActionIcon aria-label={t('wb.delete')} disabled icon={Trash2} size={'small'} style={{ pointerEvents: 'none' }} />
          </span>
        </Tooltip>
      )}
      {own && (
        <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', flex: 'none' }}>
          <DropdownMenu
            items={[
              ...(items.some((p) => p.id === o.value) ? [{ icon: Pencil, key: 'rename', label: t('proj.rename'), onClick: () => setRenaming(items.find((p) => p.id === o.value) ?? null) }] : []),
              { danger: true, icon: Trash2, key: 'delete', label: t('wb.delete'), onClick: () => setDeleting({ id: o.value, label: o.label }) },
            ]}
            placement={'bottomRight'}
          >
            <ActionIcon aria-label={t('art.more')} data-testid="work-more" icon={MoreHorizontal} size={'small'} />
          </DropdownMenu>
        </span>
      )}
    </Block>
  );

  const match = (o: { label: string }) => !query.trim() || o.label.toLowerCase().includes(query.trim().toLowerCase());
  // LobePet's character list: a search box, a count, and a grid of cards (her picture, name, 切换); double click switches too
  const card = (o: { label: string; tag?: string; thumb?: string; value: string }, own: boolean) => {
    const current = o.value === currentValue;
    return (
      <Block
        clickable
        data-testid="character-card-item"
        gap={8}
        key={o.value}
        onDoubleClick={() => choose(o.value)}
        padding={8}
        style={{ position: 'relative' }}
        variant={current ? 'filled' : 'outlined'}
      >
        <div style={{ alignItems: 'center', background: 'var(--lobe-color-fill-quaternary, #8881)', borderRadius: 8, display: 'flex', height: 150, justifyContent: 'center', overflow: 'hidden' }}>
          {o.thumb ? <img alt={o.label} draggable={false} src={o.thumb} style={{ height: '100%', objectFit: 'contain', width: '100%' }} /> : <Text fontSize={28} type={'secondary'}>{o.label.slice(0, 1).toUpperCase()}</Text>}
        </div>
        <Flexbox align={'center'} gap={6} horizontal>
          <Text ellipsis style={{ flex: 1, minWidth: 0 }} weight={600}>{o.label}</Text>
          {o.tag && <Tag size={'small'}>{o.tag}</Tag>}
          {own && (
            <span onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', flex: 'none' }}>
              <DropdownMenu
                items={[
                  ...(items.some((p) => p.id === o.value) ? [{ icon: Pencil, key: 'rename', label: t('proj.rename'), onClick: () => setRenaming(items.find((p) => p.id === o.value) ?? null) }] : []),
                  { danger: true, icon: Trash2, key: 'delete', label: t('wb.delete'), onClick: () => setDeleting({ id: o.value, label: o.label }) },
                ]}
                placement={'bottomRight'}
              >
                <ActionIcon aria-label={t('art.more')} data-testid="work-more" icon={MoreHorizontal} size={'small'} />
              </DropdownMenu>
            </span>
          )}
        </Flexbox>
        <Button data-testid="character-switch" disabled={current} icon={current ? Check : undefined} onClick={() => choose(o.value)} size={'small'} variant={current ? 'outline' : 'primary'}>{current ? t('chars.current') : t('chars.switch')}</Button>
      </Block>
    );
  };
  const cardsView = (
    <Flexbox gap={12}>
      <Flexbox align={'center'} gap={8} horizontal>
        <Input allowClear onChange={(e) => setQuery(e.target.value)} placeholder={t('sw.search')} prefix={<Search size={14} />} style={{ flex: 1 }} value={query} />
        {onNew && <Button data-testid="character-new" icon={Plus} onClick={onNew}>{t('sw.new')}</Button>}
      </Flexbox>
      <Text fontSize={12} type={'secondary'}>{t('chars.hint').replace('{n}', String(mine.length + builtin.length))}</Text>
      {usable && !loaded ? (
        <Flexbox data-testid="works-skeleton" gap={8}><Skeleton.Avatar shape={'square'} size={96} /></Flexbox>
      ) : (
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(176px, 1fr))' }}>
          {mine.filter(match).map((o) => card({ ...o, tag: undefined }, true))}
          {builtin.filter(match).map((o) => card(o, false))}
        </div>
      )}
      {(loaded || !usable) && !mine.some(match) && !builtin.some(match) && <Text fontSize={12} type={'secondary'}>{t('sw.noMatch')}</Text>}
    </Flexbox>
  );

  return (
    <>
      {cards ? cardsView : usable ? (
        <>
          <PanelBlock gap={4} padding={8}>
            <Text fontSize={12} style={{ paddingInline: 4 }} type={'secondary'} weight={600}>{t('sw.mine')}</Text>
            {!loaded ? (
              <Flexbox data-testid="works-skeleton" gap={4}>
                {[0, 1, 2].map((i) => (
                  <Flexbox align={'center'} gap={8} horizontal key={i} style={{ padding: 6 }}>
                    <Skeleton.Avatar shape={'square'} size={28} />
                    <Skeleton.Text rows={1} width={'70%'} />
                  </Flexbox>
                ))}
              </Flexbox>
            ) : mine.length > 0 ? mine.map((o) => row({ ...o, tag: undefined }, true)) : <Text fontSize={12} style={{ paddingInline: 4 }} type={'secondary'}>{t('sw.none')}</Text>}
          </PanelBlock>
          {builtin.length > 0 && (
            <PanelBlock gap={4} padding={8}>
              <Text fontSize={12} style={{ paddingInline: 4 }} type={'secondary'} weight={600}>{t('sw.builtin')}</Text>
              {builtin.map((o) => row(o, false, true))}
            </PanelBlock>
          )}
        </>
      ) : null}
      <Modal
        cancelText={t('art.cancel')}
        okButtonProps={{ danger: true }}
        okText={t('wb.confirmDelete')}
        onCancel={() => setDeleting(null)}
        onOk={async () => {
          const d = deleting;
          setDeleting(null);
          if (!d) return;
          await (ids.has(d.id) ? studio.removeProject(d.id) : studio.removeDraft(d.id)).catch((e: Error) => studio.say(e.message));
        }}
        open={deleting !== null}
        title={t('proj.deleteAsk')}
        width={360}
      >
        <Flexbox gap={8}>
          <Text ellipsis weight={600}>{deleting?.label}</Text>
          <Text fontSize={13} type={'danger'}>{t('proj.deleteWarn')}</Text>
        </Flexbox>
      </Modal>
      <NameModal
        initial={renaming?.name ?? ''}
        onClose={() => setRenaming(null)}
        onOk={async (n) => { const p = renaming; setRenaming(null); if (p) { await renameProject(p.id, n).catch((e: Error) => studio.say(e.message)); studio.touchProjects(); } }}
        open={renaming !== null}
        title={t('proj.rename')}
      />
    </>
  );
}

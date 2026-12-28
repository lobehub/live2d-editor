import { Button, DropdownMenu, Flexbox, Modal, Tag, Text } from '@lobehub/ui';
import { MoreHorizontal, Pencil, Pin, PinOff, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { listVersions, noteVersion, type ProjectRow, pinVersion, projectFileUrl, removeVersion, restoreVersion, type VersionRow } from '../../../platform/index.ts';
import { localeOf, t, type Lang } from '../../i18n.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { NameModal } from '../NameModal.tsx';

const when = (iso: string, lang: Lang) => new Date(iso).toLocaleString(localeOf(lang));

/** The saved versions of one project: open any of them, make an old one the current again, pin the ones to keep, add a note. */
export function VersionsModal({ onClose, project }: { onClose: () => void; project: ProjectRow | null }) {
  return (
    <Modal footer={null} onCancel={onClose} open={project !== null} title={project ? `${project.name} · ${t('ver.title')}` : ''} width={460}>
      {project && <VersionList onOpen={onClose} project={project} />}
    </Modal>
  );
}

/** The version timeline itself: shown in a dialog for any work, and inline in the panel for the work being edited. */
export function VersionList({ maxHeight, onOpen, project, rev }: { maxHeight?: number; onOpen?: () => void; project: ProjectRow; rev?: number }) {
  const studio = useStudio();
  const { lang, loading } = useSnapshot();
  const [rows, setRows] = useState<VersionRow[] | null>(null);
  const [error, setError] = useState('');
  const [noting, setNoting] = useState<VersionRow | null>(null);
  const [busyVersion, setBusyVersion] = useState<number | null>(null);
  const id = project.id;

  const load = useCallback(() => {
    if (!id) return;
    setError('');
    listVersions(id).then(setRows, (e: Error) => { setError(e.message); setRows([]); });
  }, [id, rev]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setRows(null); }, [id]);

  const run = async (version: number, job: () => Promise<unknown>) => {
    if (busyVersion !== null) return;
    setBusyVersion(version);
    setError('');
    try {
      await job();
      studio.touchProjects();
      // When `rev` is controlled by the parent (`s.projectsRev`), `touchProjects()` already re-triggers `load` via `rev`.
      if (rev === undefined) load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyVersion(null);
    }
  };

  return (
    <>
      <Flexbox data-testid="versions" gap={8} style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}>
        {error && <Text type={'danger'}>{error}</Text>}
        {rows === null && <Text fontSize={12} type={'secondary'}>{t('proj.loading')}</Text>}
        {rows?.map((v) => {
          const current = v.version === project.version;
          const busy = busyVersion === v.version;
          const anyBusy = busyVersion !== null || loading;
          return (
            <Flexbox align={'center'} data-version={v.version} gap={10} horizontal key={v.version} style={{ borderBottom: '1px solid rgba(128,128,128,.2)', paddingBottom: 8 }}>
              <div style={{ background: '#fff', borderRadius: 6, flex: 'none', height: 56, overflow: 'hidden', width: 42 }}>
                {v.thumb && <img alt="" loading="lazy" src={projectFileUrl(project.id, 'thumb.png', v.version)} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />}
              </div>
              <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
                <Flexbox align={'center'} gap={6} horizontal>
                  <Text weight={600}>v{v.version}</Text>
                  {current && <Tag color={'success'} size={'small'}>{t('ver.current')}</Tag>}
                  {v.pinned && <Tag size={'small'}>{t('ver.pinned')}</Tag>}
                </Flexbox>
                {v.note && <Text ellipsis fontSize={12}>{v.note}</Text>}
                <Text fontSize={12} type={'secondary'}>{when(v.createdAt, lang)} · {t('proj.meta').replace('{n}', String(v.parts)).replace(' · {ago}', '')}</Text>
              </Flexbox>
              <Button data-testid={`open-version-${v.version}`} disabled={anyBusy && !busy} loading={busy} onClick={() => { onOpen?.(); void studio.openProject(project.id, v.version); }} size={'small'}>{t('proj.open')}</Button>
              <DropdownMenu
                items={[
                  ...(current ? [] : [{
                    disabled: anyBusy,
                    icon: RotateCcw,
                    key: 'restore',
                    label: t('ver.restore'),
                    onClick: () => void run(v.version, async () => {
                      const restored = await restoreVersion(project.id, v.version);
                      if (studio.getSnapshot().projectId === project.id) {
                        onOpen?.();
                        void studio.openProject(project.id, restored?.version);
                      }
                    }),
                  }]),
                  { disabled: anyBusy, icon: Pencil, key: 'note', label: t('ver.editNote'), onClick: () => setNoting(v) },
                  { disabled: anyBusy, icon: v.pinned ? PinOff : Pin, key: 'pin', label: v.pinned ? t('ver.unpin') : t('ver.pin'), onClick: () => void run(v.version, () => pinVersion(project.id, v.version, !v.pinned)) },
                  ...(current ? [] : [{ type: 'divider' as const }, { danger: true, disabled: anyBusy, icon: Trash2, key: 'delete', label: t('wb.delete'), onClick: () => void run(v.version, () => removeVersion(project.id, v.version)) }]),
                ]}
                placement={'bottomRight'}
              >
                <Button aria-label={t('art.more')} disabled={anyBusy} icon={MoreHorizontal} size={'small'} variant={'text'} />
              </DropdownMenu>
            </Flexbox>
          );
        })}
        <Text fontSize={12} type={'secondary'}>{t('ver.limit')}</Text>
      </Flexbox>
      <NameModal
        initial={project.name}
        initialNote={noting?.note ?? ''}
        note
        onClose={() => setNoting(null)}
        onOk={(_name, note) => { const v = noting; setNoting(null); if (v) void run(v.version, () => noteVersion(project.id, v.version, note)); }}
        open={noting !== null}
        title={t('ver.editNote')}
      />
    </>
  );
}

import { Button, DropdownMenu, Flexbox, Modal, Tag, Text } from '@lobehub/ui';
import { MoreHorizontal, Pencil, Pin, PinOff, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { listVersions, noteVersion, type ProjectRow, pinVersion, projectFileUrl, removeVersion, restoreVersion, type VersionRow } from '../../../platform/index.ts';
import { localeOf, t, type Lang } from '../../i18n.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { VersionListSkeleton } from '../LoadingSkeleton.tsx';
import { NameModal } from '../NameModal.tsx';

export type VersionListProject = Pick<ProjectRow, 'id' | 'name'> & { version?: number };

export interface VersionListFetchState {
  error: string;
  key: string;
  rows: VersionRow[];
}

export const versionListRequestKey = (projectId: string, lookId?: string): string => `${projectId}:${lookId ?? ''}`;

/** Resolves what `VersionList` should display for the active `(projectId, lookId)` key without flashing stale rows. */
export function resolveVersionListState(
  fetched: VersionListFetchState | null,
  requestKey: string,
  actionError = '',
): { error: string; loading: boolean; rows: VersionRow[] | null } {
  if (!fetched || fetched.key !== requestKey) {
    return { error: '', loading: true, rows: null };
  }
  return { error: actionError || fetched.error, loading: false, rows: fetched.rows };
}

const when = (iso: string, lang: Lang) => new Date(iso).toLocaleString(localeOf(lang));

/** The saved versions of one look: open any of them, make an old one the current again, pin the ones to keep, add a note. */
export function VersionsModal({ lookId, onClose, project }: { lookId?: string; onClose: () => void; project: ProjectRow | null }) {
  return (
    <Modal footer={null} onCancel={onClose} open={project !== null} title={project ? `${project.name} · ${t('ver.title')}` : ''} width={460}>
      {project && <VersionList lookId={lookId} onOpen={onClose} project={project} />}
    </Modal>
  );
}

/** The version timeline for a single look (`形象`): shown inline in the Settings panel and in the versions dialog. */
export function VersionList({ lookId, maxHeight, onOpen, project, rev }: { lookId?: string; maxHeight?: number; onOpen?: () => void; project: VersionListProject; rev?: number }) {
  const studio = useStudio();
  const { lang, loading } = useSnapshot();
  const [fetched, setFetched] = useState<VersionListFetchState | null>(null);
  const [actionError, setActionError] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);
  const [noting, setNoting] = useState<VersionRow | null>(null);
  const [busyVersion, setBusyVersion] = useState<number | null>(null);
  const id = project.id;
  const requestKey = versionListRequestKey(id, lookId);

  useEffect(() => {
    if (!id) return;
    let live = true;
    setActionError('');
    listVersions(id, lookId).then(
      (next) => { if (live) setFetched({ error: '', key: requestKey, rows: next }); },
      (e: Error) => { if (live) setFetched({ error: e.message, key: requestKey, rows: [] }); },
    );
    return () => { live = false; };
  }, [id, lookId, reloadSeq, requestKey, rev]);

  const { error, loading: loadingVersions, rows } = resolveVersionListState(fetched, requestKey, actionError);

  const run = async (version: number, job: () => Promise<unknown>) => {
    if (busyVersion !== null) return;
    setBusyVersion(version);
    setActionError('');
    try {
      await job();
      studio.touchProjects();
      // When `rev` is controlled by the parent (`s.projectsRev`), `touchProjects()` already re-triggers the effect via `rev`.
      if (rev === undefined) setReloadSeq((n) => n + 1);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusyVersion(null);
    }
  };

  return (
    <>
      <Flexbox data-testid="versions" gap={8} style={maxHeight ? { maxHeight, overflowY: 'auto' } : undefined}>
        {error && <Text type={'danger'}>{error}</Text>}
        {loadingVersions && <VersionListSkeleton />}
        {rows !== null && rows.length === 0 && !error && (
          <Text fontSize={12} type={'secondary'}>{t('ver.lookEmpty')}</Text>
        )}
        {rows?.map((v, idx) => {
          const effectiveLookId = v.lookId ?? lookId;
          const current = v.current ?? (lookId || project.version === undefined ? idx === 0 : v.version === project.version);
          const busy = busyVersion === v.version;
          const anyBusy = busyVersion !== null || loading;
          return (
            <Flexbox align={'center'} data-version={v.version} gap={10} horizontal key={`${effectiveLookId ?? 'main'}-${v.version}`} style={{ borderBottom: '1px solid rgba(128,128,128,.2)', paddingBottom: 8 }}>
              <div style={{ background: '#fff', borderRadius: 6, flex: 'none', height: 56, overflow: 'hidden', width: 42 }}>
                {v.thumb && <img alt="" loading="lazy" src={projectFileUrl(project.id, 'thumb.png', v.version, false, effectiveLookId)} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />}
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
              <Button
                data-testid={`open-version-${v.version}`}
                disabled={anyBusy && !busy}
                loading={busy}
                onClick={() => {
                  onOpen?.();
                  if (effectiveLookId && studio.getSnapshot().projectId === project.id) {
                    void studio.openLookVersion(project.id, effectiveLookId, v.version);
                  } else {
                    void studio.openProject(project.id, v.version, effectiveLookId);
                  }
                }}
                size={'small'}
              >
                {t('proj.open')}
              </Button>
              <DropdownMenu
                items={[
                  ...(current ? [] : [{
                    disabled: anyBusy,
                    icon: RotateCcw,
                    key: 'restore',
                    label: t('ver.restore'),
                    onClick: () => void run(v.version, async () => {
                      const restored = await restoreVersion(project.id, v.version, effectiveLookId);
                      if (studio.getSnapshot().projectId === project.id) {
                        onOpen?.();
                        if (effectiveLookId) {
                          void studio.openLookVersion(project.id, effectiveLookId, restored?.lookVersion ?? restored?.version ?? v.version, { skipGuard: true });
                        } else {
                          void studio.openProject(project.id, restored?.version);
                        }
                      }
                    }),
                  }]),
                  { disabled: anyBusy, icon: Pencil, key: 'note', label: t('ver.editNote'), onClick: () => setNoting(v) },
                  { disabled: anyBusy, icon: v.pinned ? PinOff : Pin, key: 'pin', label: v.pinned ? t('ver.unpin') : t('ver.pin'), onClick: () => void run(v.version, () => pinVersion(project.id, v.version, !v.pinned, effectiveLookId)) },
                  ...(current ? [] : [{ type: 'divider' as const }, { danger: true, disabled: anyBusy, icon: Trash2, key: 'delete', label: t('wb.delete'), onClick: () => void run(v.version, () => removeVersion(project.id, v.version, effectiveLookId)) }]),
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
        onOk={(_name, note) => { const v = noting; setNoting(null); if (v) void run(v.version, () => noteVersion(project.id, v.version, note, v.lookId ?? lookId)); }}
        open={noting !== null}
        title={t('ver.editNote')}
      />
    </>
  );
}

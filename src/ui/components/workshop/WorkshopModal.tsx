import { Button, Flexbox, Input, Modal, Tabs, Tag, Text, TextArea } from '@lobehub/ui';
import { useCallback, useEffect, useState } from 'react';

import { signInUrl } from '../../../platform/index.ts';
import { listProjects, listVersions, type ProjectRow, type VersionRow } from '../../../platform/index.ts';
import { getTerms, listMine, listWorkshop, reportItem, submitItem, UploadBannedError, withdrawItem, workshopFileUrl, type WorkshopItem, type WorkshopTerms } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { getLang, t } from '../../i18n.ts';
import { canWithdraw, parseTags, showsReason, statusLabelKey, statusTone, validateReport, validateSubmission } from '../../workshop.ts';

const fill = (key: string, vars: Record<string, string | number>): string => Object.entries(vars).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), t(key));
const shortId = (id: string): string => (id.length > 10 ? `…${id.slice(-6)}` : id);
const msg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const thumbBox = { aspectRatio: '3 / 4', background: '#fff', borderRadius: 8, overflow: 'hidden', width: '100%' } as const;
const thumbImg = { height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' } as const;
const check = { alignItems: 'flex-start', cursor: 'pointer', display: 'flex', fontSize: 13, gap: 8 } as const;
const selectStyle = { background: 'transparent', border: '1px solid var(--lobe-color-border, rgba(128,128,128,.35))', borderRadius: 6, color: 'inherit', font: 'inherit', padding: '5px 8px', width: '100%' } as const;

function Load<T>({ children, load }: { children: (data: T, reload: () => void) => React.ReactNode; load: () => Promise<T> }) {
  const [state, setState] = useState<{ data: T } | { error: string } | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setState(null);
    load().then((data) => live && setState({ data }), (e) => live && setState({ error: msg(e) }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n]);
  if (!state) return <Text fontSize={12} type={'secondary'}>{t('ws.loading')}</Text>;
  if ('error' in state) return (
    <Flexbox align={'flex-start'} gap={6}>
      <Text type={'danger'}>{fill('ws.loadFailed', { msg: state.error })}</Text>
      <Button onClick={() => setN((v) => v + 1)} size={'small'}>{t('ws.retry')}</Button>
    </Flexbox>
  );
  return <>{children(state.data, () => setN((v) => v + 1))}</>;
}

function ReportForm({ item, onDone }: { item: WorkshopItem; onDone: () => void }) {
  const { user } = useAccount();
  const [reason, setReason] = useState('');
  const [contact, setContact] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const bad = validateReport({ contact, reason, signedIn: !!user });
    if (bad) return setError(t(bad));
    setBusy(true);
    setError('');
    try {
      await reportItem({ contact: contact.trim() || undefined, itemId: item.id, reason: reason.trim() });
      onDone();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Flexbox data-testid="ws-report" gap={8}>
      <Text weight={600}>{t('ws.report.title')}</Text>
      <Text fontSize={12} type={'secondary'}>{t('ws.report.hint')}</Text>
      <TextArea maxLength={2000} onChange={(e) => setReason(e.target.value)} placeholder={t('ws.report.reason')} rows={3} value={reason} />
      <Input maxLength={200} onChange={(e) => setContact(e.target.value)} placeholder={`${user ? t('ws.report.contactOptional') : t('ws.report.contact')} · ${t('ws.report.contactPlaceholder')}`} value={contact} />
      {error && <Text type={'danger'}>{error}</Text>}
      <Button data-testid="ws-report-send" loading={busy} onClick={() => void send()} variant={'primary'}>{t('ws.report.send')}</Button>
    </Flexbox>
  );
}

function Detail({ item, onBack }: { item: WorkshopItem; onBack: () => void }) {
  const [reporting, setReporting] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <Flexbox data-testid="ws-detail" gap={12}>
      <Flexbox horizontal justify={'space-between'}>
        <Button onClick={onBack} size={'small'} variant={'text'}>← {t('ws.detail.back')}</Button>
        {!reporting && !done && <Button data-testid="ws-report-open" onClick={() => setReporting(true)} size={'small'} variant={'outline'}>{t('ws.detail.report')}</Button>}
      </Flexbox>
      <Flexbox gap={14} horizontal style={{ alignItems: 'flex-start' }}>
        <div style={{ ...thumbBox, flex: 'none', width: 200 }}><img alt={item.name} src={workshopFileUrl(item.id, { kind: 'thumb' })} style={thumbImg} /></div>
        <Flexbox flex={1} gap={6} style={{ minWidth: 0 }}>
          <Text fontSize={18} weight={600}>{item.name}</Text>
          <Text fontSize={12} type={'secondary'}>{fill('ws.by', { id: shortId(item.authorId) })} · {fill('ws.parts', { n: item.parts })}</Text>
          <Flexbox gap={4} horizontal wrap={'wrap'}>{item.tags.map((x) => <Tag key={x}>{x}</Tag>)}</Flexbox>
          <Text style={{ whiteSpace: 'pre-wrap' }}>{item.description || t('ws.detail.noDesc')}</Text>
        </Flexbox>
      </Flexbox>
      {done && <Text type={'success'}>{t('ws.report.done')}</Text>}
      {reporting && !done && <ReportForm item={item} onDone={() => { setDone(true); setReporting(false); }} />}
    </Flexbox>
  );
}

function Browse() {
  const [tag, setTag] = useState('');
  const [open, setOpen] = useState<WorkshopItem | null>(null);
  // the tags on offer come from the unfiltered list, so choosing one does not make the others disappear
  return (
    <Load load={() => listWorkshop()}>
      {(all) => {
        const tags = [...new Set(all.flatMap((i) => i.tags))].sort();
        const items = tag ? all.filter((i) => i.tags.includes(tag)) : all;
        if (open) return <Detail item={open} onBack={() => setOpen(null)} />;
        return (
          <Flexbox data-testid="ws-browse" gap={12}>
            {tags.length > 0 && (
              <Flexbox gap={6} horizontal wrap={'wrap'}>
                {['', ...tags].map((x) => <Button data-tag={x} key={x || 'all'} onClick={() => setTag(x)} shape={'round'} size={'small'} variant={x === tag ? 'primary' : 'outline'}>{x || t('ws.tagAll')}</Button>)}
              </Flexbox>
            )}
            {items.length === 0 ? <Text type={'secondary'}>{tag ? fill('ws.browse.emptyTag', { tag }) : t('ws.browse.empty')}</Text> : (
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }}>
                {items.map((i) => (
                  <button data-item={i.id} key={i.id} onClick={() => setOpen(i)} style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer', font: 'inherit', padding: 0, textAlign: 'left' }} type="button">
                    <Flexbox gap={4}>
                      <div style={thumbBox}><img alt="" loading="lazy" src={workshopFileUrl(i.id, { kind: 'thumb' })} style={thumbImg} /></div>
                      <Text ellipsis weight={600}>{i.name}</Text>
                      <Text ellipsis fontSize={12} type={'secondary'}>{fill('ws.by', { id: shortId(i.authorId) })}</Text>
                      <Flexbox gap={4} horizontal style={{ overflow: 'hidden' }}>{i.tags.slice(0, 3).map((x) => <Tag key={x}>{x}</Tag>)}</Flexbox>
                    </Flexbox>
                  </button>
                ))}
              </div>
            )}
          </Flexbox>
        );
      }}
    </Load>
  );
}

function UploadForm({ projects, terms }: { projects: ProjectRow[]; terms: WorkshopTerms | null }) {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [version, setVersion] = useState<number | null>(null);
  const [name, setName] = useState(projects[0]?.name ?? '');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [original, setOriginal] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [banned, setBanned] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    let live = true;
    setVersion(null);
    listVersions(projectId).then((v) => live && setVersions(v), () => live && setVersions([]));
    return () => { live = false; };
  }, [projectId]);

  const pick = (id: string) => { setProjectId(id); setName(projects.find((p) => p.id === id)?.name ?? ''); };
  const submit = async () => {
    const bad = validateSubmission({ agreed, description, name, original, projectId, tags, termsVersion: terms?.version ?? null, version });
    if (bad) return setError(t(bad));
    setBusy(true);
    setError('');
    try {
      await submitItem({ description: description.trim(), name: name.trim(), original: true, projectId, projectVersion: version ?? undefined, tags: parseTags(tags), termsVersion: terms!.version });
      setSent(true);
    } catch (e) {
      if (e instanceof UploadBannedError) setBanned(e.reason);
      else setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  if (banned !== null) return (
    <Flexbox data-testid="ws-banned" gap={4}>
      <Text type={'danger'} weight={600}>{t('ws.upload.banned')}</Text>
      {banned && <Text>{fill('ws.upload.bannedReason', { reason: banned })}</Text>}
    </Flexbox>
  );
  if (sent) return <Text data-testid="ws-sent" type={'success'}>{t('ws.upload.done')}</Text>;
  const body = terms ? (getLang() === 'zh' || getLang() === 'ja' ? terms.bodyZh : terms.bodyEn) : '';
  return (
    <Flexbox data-testid="ws-upload" gap={10}>
      <Text fontSize={12} type={'secondary'}>{t('ws.upload.hint')}</Text>
      <Flexbox gap={4}>
        <Text fontSize={12} type={'secondary'}>{t('ws.upload.project')}</Text>
        <select data-testid="ws-project" onChange={(e) => pick(e.target.value)} style={selectStyle} value={projectId}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Flexbox>
      <Flexbox gap={4}>
        <Text fontSize={12} type={'secondary'}>{t('ws.upload.version')}</Text>
        <select onChange={(e) => setVersion(e.target.value ? Number(e.target.value) : null)} style={selectStyle} value={version ?? ''}>
          <option value="">{fill('ws.upload.versionCurrent', { n: projects.find((p) => p.id === projectId)?.version ?? '' })}</option>
          {versions.filter((v) => v.version !== projects.find((p) => p.id === projectId)?.version).map((v) => <option key={v.version} value={v.version}>{fill('ws.upload.versionItem', { n: v.version })}{v.note ? ` · ${v.note}` : ''}</option>)}
        </select>
      </Flexbox>
      <Flexbox gap={4}>
        <Text fontSize={12} type={'secondary'}>{t('ws.upload.name')}</Text>
        <Input data-testid="ws-name" maxLength={60} onChange={(e) => setName(e.target.value)} value={name} />
      </Flexbox>
      <Flexbox gap={4}>
        <Text fontSize={12} type={'secondary'}>{t('ws.upload.description')}</Text>
        <TextArea maxLength={1000} onChange={(e) => setDescription(e.target.value)} rows={3} value={description} />
      </Flexbox>
      <Flexbox gap={4}>
        <Text fontSize={12} type={'secondary'}>{t('ws.upload.tags')}</Text>
        <Input data-testid="ws-tags" onChange={(e) => setTags(e.target.value)} placeholder={t('ws.upload.tagsPlaceholder')} value={tags} />
      </Flexbox>
      <label style={check}><input checked={original} data-testid="ws-original" onChange={(e) => setOriginal(e.target.checked)} type="checkbox" />{t('ws.upload.original')}</label>
      <label style={check}><input checked={agreed} data-testid="ws-agree" disabled={!terms} onChange={(e) => setAgreed(e.target.checked)} type="checkbox" />{terms ? fill('ws.upload.agree', { v: terms.version }) : t('ws.upload.termsFailed')}</label>
      {terms && <Button onClick={() => setShowTerms((v) => !v)} size={'small'} style={{ alignSelf: 'flex-start' }} variant={'text'}>{showTerms ? t('ws.upload.termsHide') : t('ws.upload.terms')}</Button>}
      {showTerms && <pre data-testid="ws-terms" style={{ background: 'rgba(128,128,128,.1)', borderRadius: 8, fontFamily: 'inherit', fontSize: 12, margin: 0, maxHeight: 220, overflow: 'auto', padding: 10, whiteSpace: 'pre-wrap' }}>{body}</pre>}
      {error && <Text type={'danger'}>{error}</Text>}
      <Button data-testid="ws-submit" loading={busy} onClick={() => void submit()} variant={'primary'}>{t('ws.upload.submit')}</Button>
    </Flexbox>
  );
}

function SignIn({ textKey }: { textKey: string }) {
  return (
    <Flexbox align={'flex-start'} gap={8}>
      <Text>{t(textKey)}</Text>
      <Button onClick={() => { location.href = signInUrl(location.pathname + location.search); }} variant={'primary'}>{t('ws.upload.signInBtn')}</Button>
    </Flexbox>
  );
}

function Upload() {
  const { user } = useAccount();
  if (!user) return <SignIn textKey="ws.upload.signIn" />;
  return (
    <Load load={async () => ({ projects: await listProjects(), terms: await getTerms().catch(() => null) })}>
      {({ projects, terms }) => (projects.length === 0 ? <Text type={'secondary'}>{t('ws.upload.noProjects')}</Text> : <UploadForm projects={projects} terms={terms} />)}
    </Load>
  );
}

function Mine() {
  const { user } = useAccount();
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const withdraw = useCallback(async (id: string, reload: () => void) => {
    try { await withdrawItem(id); setConfirming(null); setError(''); reload(); } catch (e) { setError(msg(e)); }
  }, []);
  if (!user) return <SignIn textKey="ws.mine.signIn" />;
  return (
    <Load load={listMine}>
      {(items, reload) => items.length === 0 ? <Text type={'secondary'}>{t('ws.mine.empty')}</Text> : (
        <Flexbox data-testid="ws-mine" gap={8}>
          {error && <Text type={'danger'}>{error}</Text>}
          {items.map((i) => (
            <Flexbox align={'center'} data-item={i.id} gap={10} horizontal key={i.id} style={{ border: '1px solid var(--lobe-color-border, rgba(128,128,128,.25))', borderRadius: 8, padding: 8 }}>
              <div style={{ ...thumbBox, flex: 'none', width: 48 }}><img alt="" loading="lazy" src={workshopFileUrl(i.id, { kind: 'thumb' })} style={thumbImg} /></div>
              <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
                <Flexbox align={'center'} gap={6} horizontal>
                  <Text ellipsis weight={600}>{i.name}</Text>
                  <Tag color={({ danger: 'red', default: undefined, success: 'green', warning: 'orange' } as const)[statusTone(i.status)]}>{t(statusLabelKey(i.status))}</Tag>
                </Flexbox>
                <Text fontSize={12} type={'secondary'}>{fill('ws.mine.submitted', { date: new Date(i.createdAt).toLocaleDateString() })}</Text>
                {showsReason(i.status, i.rejectReason) && <Text fontSize={12} type={'warning'}>{fill('ws.mine.reason', { reason: i.rejectReason })}</Text>}
                {confirming === i.id && <Text fontSize={12} type={'danger'}>{fill('ws.mine.withdrawConfirm', { name: i.name })}</Text>}
              </Flexbox>
              {canWithdraw(i.status) && (confirming === i.id
                ? <Button danger onClick={() => void withdraw(i.id, reload)} size={'small'}>{t('ws.mine.withdraw')}</Button>
                : <Button data-testid={`ws-withdraw-${i.id}`} onClick={() => setConfirming(i.id)} size={'small'} variant={'outline'}>{t('ws.mine.withdraw')}</Button>)}
            </Flexbox>
          ))}
        </Flexbox>
      )}
    </Load>
  );
}

/** The workshop: browse what others published, submit one of your own models for review, and follow your submissions. */
/** The workshop backend is not ready: show a plain under-construction note instead of tabs that fail. Flip to true when it ships. */
export const WORKSHOP_READY = false;

export function WorkshopModal({ onClose, open }: { onClose: () => void; open: boolean }) {
  const [tab, setTab] = useState('browse');
  return (
    <Modal destroyOnHidden footer={null} onCancel={onClose} open={open} title={t('ws.title')} width={720}>
      {!WORKSHOP_READY ? (
        <Flexbox align={'center'} data-testid="ws-wip" justify={'center'} style={{ minHeight: 240 }}>
          <Text type={'secondary'}>{t('ws.wip')}</Text>
        </Flexbox>
      ) : (
      <Flexbox gap={12} style={{ minHeight: 320 }}>
        <Tabs
          activeKey={tab}
          items={[{ key: 'browse', label: t('ws.tab.browse') }, { key: 'upload', label: t('ws.tab.upload') }, { key: 'mine', label: t('ws.tab.mine') }]}
          onChange={setTab}
          size={'small'}
          variant={'rounded'}
        />
        {tab === 'browse' ? <Browse /> : tab === 'upload' ? <Upload /> : <Mine />}
      </Flexbox>
      )}
    </Modal>
  );
}

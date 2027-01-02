import { ActionIcon, Block, Button, createStaticStyles, DropdownMenu, Flexbox, Input, Modal, Skeleton, Tag, Text, Tooltip } from '@lobehub/ui';
import { LobeHub } from '@lobehub/icons';
import { ArrowLeft, Check, MoreHorizontal, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

import { cachedSamples, fetchSamples, type SampleEntry } from '../../lib/samples.ts';
import { type DraftRow, getProject, type ProjectDetail, listDrafts, listProjects, type ProjectRow, projectFileUrl, REMIX_RECIPE_EVENT, type RemixRecipeDetail, REUSE_PROMPT_EVENT, type ReusePromptDetail } from '../../platform/index.ts';
import { t } from '../i18n.ts';
import { usePack } from '../packDraft.ts';
import { packIdentity } from './pack/PackExport.tsx';
import { useSnapshot, useStudio } from '../store.tsx';
import { readWorksCache, removeWorkFromCache, writeWorksCache } from '../worksCache.ts';
import { NameModal } from './NameModal.tsx';
import { PanelBlock } from './PanelBlock.tsx';
import { GeneratePane } from './workbench/GeneratePane.tsx';
import type { Workbench } from './workbench/useWorkbench.ts';

import girlBack from './girl-back.svg';

const switcherStyles = createStaticStyles(({ css, cssVar }) => ({
  cardsLayout: css`
    display: flex;
    gap: 16px;
    align-items: flex-start;

    @media (max-width: 768px) {
      flex-direction: column;
      gap: 12px;
    }
  `,
  cardsListPane: css`
    flex: 1;
    min-width: 0;
    width: 100%;

    @media (max-width: 768px) {
      [data-mobile-detail='true'] > & {
        display: none;
      }
    }
  `,
  detailPanel: css`
    flex: none;
    width: 280px;

    @media (max-width: 768px) {
      width: 100%;

      [data-mobile-detail='false'] > & {
        display: none;
      }
    }
  `,
  galleryGrid: css`
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 16px 12px;

    @media (max-width: 900px) {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    @media (max-width: 640px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px 8px;
    }
  `,
  mobileBackBar: css`
    display: none;

    @media (max-width: 768px) {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 8px;
      border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    }
  `,
}));

function useIsMobileViewport(breakpoint = 768): boolean {
  const [mobile, setMobile] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(`(max-width: ${breakpoint}px)`).matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const update = () => setMobile(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, [breakpoint]);
  return mobile;
}

function CharacterCover({ label, src }: { label: string; src?: string }) {
  const [state, setState] = useState<'pending' | 'ready' | 'failed'>('pending');
  if (!src || state === 'failed') {
    return <span aria-hidden style={{ background: 'currentColor', height: '80%', mask: `url("${girlBack}") center / contain no-repeat`, opacity: 0.22, width: '100%' }} />;
  }
  return (
    <span style={{ display: 'block', height: '100%', position: 'relative', width: '100%' }}>
      {state === 'pending' && <Skeleton height="100%" />}
      <img
        alt={label}
        draggable={false}
        onError={() => setState('failed')}
        onLoad={() => setState('ready')}
        src={src}
        style={{ background: '#fff', height: '100%', inset: 0, objectFit: 'contain', opacity: state === 'ready' ? 1 : 0, position: 'absolute', width: '100%' }}
      />
    </span>
  );
}

const BUILTIN = 'builtin:';

/** “AI Character Studio”: fullscreen two-column character workbench matching Creator Community shell geometry. */
function GenerateModal({ onAiSplit, onClose, open, wb }: { onAiSplit: (url: string) => void; onClose: () => void; open: boolean; wb: Workbench }) {
  const isMobile = useIsMobileViewport(768);
  return (
    <Modal
      closable={false}
      draggable={false}
      footer={null}
      height={isMobile ? '100dvh' : 'calc(100vh - 24px)'}
      keyboard
      maskClosable
      onCancel={onClose}
      open={open}
      style={
        isMobile
          ? { maxHeight: '100dvh', maxWidth: '100vw', width: '100vw' }
          : { maxHeight: 'calc(100vh - 24px)', width: 'calc(100vw - 24px)' }
      }
      styles={{
        body: { display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden', padding: 0 },
        ...(isMobile ? { content: { borderRadius: 0 } } : {}),
        wrapper: { padding: isMobile ? 0 : 12 },
      }}
      title={false}
      width={isMobile ? '100vw' : 'calc(100vw - 24px)'}
    >
      <div data-testid="new-work-generate" style={{ display: 'flex', flex: 1, flexDirection: 'column', minHeight: 0 }}>
        <GeneratePane onAiSplit={(url) => { onClose(); onAiSplit(url); }} onClose={onClose} wb={wb} />
      </div>
    </Modal>
  );
}

/** The brand header (logo, theme, GitHub) with the generate dialog, which other panels can open. */
export function ProjectSwitcher({ actions, onAiSplit, wb }: { actions?: ReactNode; onAiSplit: (url: string) => void; wb: Workbench }) {
  const [dialog, setDialog] = useState<'generate' | null>(null);
  const wbRef = useRef(wb);
  wbRef.current = wb;
  useEffect(() => {
    const on = () => setDialog('generate');
    const onRemix = (ev: Event) => {
      const detail = (ev as CustomEvent<RemixRecipeDetail>).detail;
      if (detail?.recipe) {
        wbRef.current.applyCommunityRecipe(detail.recipe, detail.mode ?? 'full');
      }
      setDialog('generate');
    };
    const onReuse = (ev: Event) => {
      const detail = (ev as CustomEvent<ReusePromptDetail>).detail;
      if (detail?.prompt) {
        wbRef.current.loadRawPrompt(detail.prompt);
      }
      setDialog('generate');
    };
    window.addEventListener('studio:newwork', on);
    window.addEventListener(REMIX_RECIPE_EVENT, onRemix);
    window.addEventListener(REUSE_PROMPT_EVENT, onReuse);
    return () => {
      window.removeEventListener('studio:newwork', on);
      window.removeEventListener(REMIX_RECIPE_EVENT, onRemix);
      window.removeEventListener(REUSE_PROMPT_EVENT, onReuse);
    };
  }, []);
  return (
    <>
      <PanelBlock align={'center'} gap={8} horizontal padding={12}>
        <LobeHub.Color size={22} />
        <Text fontSize={15} style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap' }} weight={600}>{t('title')}</Text>
        {actions}
      </PanelBlock>
      <GenerateModal onAiSplit={onAiSplit} onClose={() => setDialog(null)} open={dialog === 'generate'} wb={wb} />
    </>
  );
}

/** Resolves the cover thumbnail URL for a saved character (preferring its newer draft thumbnail) or a standalone draft. */
export function workThumbUrl(
  project: Pick<ProjectRow, 'id' | 'thumb' | 'version'> | null,
  draft: Pick<DraftRow, 'id' | 'thumb'> | null,
  fileUrl: typeof projectFileUrl = projectFileUrl,
): string | undefined {
  if (draft?.thumb) return fileUrl(draft.id, 'thumb.png', undefined, true);
  if (project?.thumb) return fileUrl(project.id, 'thumb.png', project.version);
  return undefined;
}

/**
 * The works tab: every work on the account (and the built-in ones) as a list. Picking
 * a row opens it on the stage; every other tab edits that work.
 */
export function WorksPane({ cards = false, onEdit, onNew, onPicked, wb }: { cards?: boolean; onEdit?: () => void; onNew?: () => void; onPicked?: () => void; wb: Workbench }) {
  const studio = useStudio();
  const { draftId, lang, model, projectId, projectsRev, unsaved } = useSnapshot();
  const userId = wb.user?.id ?? null;
  const initialCache = readWorksCache(userId);
  const [items, setItems] = useState<ProjectRow[]>(() => initialCache?.items ?? []);
  const [drafts, setDrafts] = useState<DraftRow[]>(() => initialCache?.drafts ?? []);
  const [samples, setSamples] = useState<SampleEntry[] | null>(() => cachedSamples());
  const [renaming, setRenaming] = useState<ProjectRow | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; label: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [loaded, setLoaded] = useState<boolean>(() => initialCache !== null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [details, setDetails] = useState<Record<string, ProjectDetail>>({});
  const loadSeqRef = useRef(0);
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const lastUserRef = useRef(userId);
  const live = usePack(studio.pack);
  const usable = !!userId;

  useEffect(() => {
    if (samples !== null) return;
    void fetchSamples().then(setSamples, () => setSamples([]));
  }, [samples]);
  const load = useCallback((uid: string) => {
    const seq = ++loadSeqRef.current;
    let nextItems: ProjectRow[] | null = null;
    let nextDrafts: DraftRow[] | null = null;
    const p = listProjects().then(
      (rows) => { nextItems = rows; if (loadSeqRef.current === seq) setItems(rows); },
      () => { if (loadSeqRef.current === seq && !loadedRef.current) setItems([]); },
    );
    const d = listDrafts().then(
      (rows) => { nextDrafts = rows; if (loadSeqRef.current === seq) setDrafts(rows); },
      () => { if (loadSeqRef.current === seq && !loadedRef.current) setDrafts([]); },
    );
    void Promise.all([p, d]).then(() => {
      if (loadSeqRef.current !== seq) return;
      if (nextItems !== null && nextDrafts !== null) writeWorksCache(uid, nextItems, nextDrafts);
      setLoaded(true);
    });
  }, []);
  useEffect(() => {
    if (lastUserRef.current !== userId) {
      lastUserRef.current = userId;
      const next = readWorksCache(userId);
      setItems(next?.items ?? []);
      setDrafts(next?.drafts ?? []);
      setLoaded(next !== null);
    }
    if (userId) load(userId);
  }, [userId, load, projectsRev]);

  const ids = new Set(items.map((p) => p.id));
  const pendingDrafts = new Map(drafts.filter((d) => ids.has(d.id)).map((d) => [d.id, d]));
  const loose = drafts.filter((d) => !ids.has(d.id));
  const currentId = projectId ?? draftId ?? undefined;
  // a sample on the stage is only a preview until it is edited: it is neither a work nor a draft
  const isSample = !projectId && !draftId && !unsaved && !!samples?.some((x) => x.id === model?.name);
  const mine = [
    ...items.map((p) => {
      const d = pendingDrafts.get(p.id) ?? null;
      return { at: d?.updatedAt ?? p.updatedAt, label: p.name, thumb: workThumbUrl(p, d), value: p.id };
    }),
    ...loose.map((d) => ({ at: d.updatedAt, label: d.name, thumb: workThumbUrl(null, d), value: d.id })),
  ].sort((x, y) => (x.at < y.at ? 1 : -1));
  const builtin = (samples ?? []).map((x) => ({ label: lang === 'zh' && x.nameZh ? x.nameZh : x.name, tag: t('sw.sample'), thumb: x.thumb, value: `${BUILTIN}${x.id}` }));
  const currentValue = currentId && mine.some((o) => o.value === currentId) ? currentId : isSample ? `${BUILTIN}${model?.name}` : undefined;

  const choose = (id: string) => {
    if (id.startsWith(BUILTIN)) { void studio.loadSample(id.slice(BUILTIN.length)); onPicked?.(); return; }
    if (id === currentId) return;
    const p = items.find((x) => x.id === id);
    void (p ? (pendingDrafts.has(id) ? studio.openDraft(id, true) : studio.openProject(id)) : studio.openDraft(id));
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
  // LobePet's character list: square tiles on the left, the picked one in a panel on the right; double click switches
  const all = [
    ...mine.map((o) => ({ ...o, own: true, sub: `${t('sw.mine')} · ${o.at.slice(0, 10)}` })),
    ...builtin.map((o) => ({ ...o, at: '', own: false, sub: t('sw.sample') })),
  ].filter(match);
  const sel = all.find((o) => o.value === picked) ?? all.find((o) => o.value === currentValue) ?? all[0];
  const tile = (o: (typeof all)[number]) => {
    const current = o.value === currentValue;
    const on = sel?.value === o.value;
    return (
      <button
        aria-pressed={on}
        data-testid="character-tile"
        data-tile-selected={on}
        key={o.value}
        onClick={() => { setPicked(o.value); setMobileDetailOpen(true); }}
        onDoubleClick={() => choose(o.value)}
        style={{ background: 'none', border: 0, color: 'inherit', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, padding: 0, textAlign: 'start', width: '100%' }}
        title={current ? o.label : `${o.label} · ${t('chars.dbl')}`}
        type="button"
      >
        <span style={{ alignItems: 'center', aspectRatio: '1 / 1', background: 'var(--lobe-color-fill-tertiary, #8882)', border: `3px solid ${current ? 'var(--lobe-color-info, #1677ff)' : on ? 'var(--lobe-color-primary-border, #888)' : 'transparent'}`, borderRadius: 12, boxShadow: 'inset 0 0 0 1px var(--lobe-color-border-secondary, #8883)', display: 'flex', justifyContent: 'center', overflow: 'hidden', position: 'relative', width: '100%' }}>
          <CharacterCover key={o.thumb} label={o.label} src={o.thumb} />
          {current && <span style={{ background: 'var(--lobe-color-info, #1677ff)', borderRadius: 999, color: '#fff', fontSize: 12, fontWeight: 600, left: 8, lineHeight: '20px', padding: '0 8px', position: 'absolute', top: 8 }}>{t('chars.currentTag')}</span>}
        </span>
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, paddingInline: 2 }}>
          <Text ellipsis fontSize={14} weight={600}>{o.label}</Text>
          <Text ellipsis fontSize={12} type={'secondary'}>{o.sub}</Text>
        </span>
      </button>
    );
  };
  // her details: the character on the stage from what is being edited, another work of the account from its saved manifest
  useEffect(() => {
    const id = sel?.value;
    if (!id || !sel.own || id === currentValue || details[id] || !items.some((x) => x.id === id)) return;
    void getProject(id).then((d) => setDetails((m) => ({ ...m, [id]: d })), () => {});
  }, [sel?.value, currentValue, items]); // eslint-disable-line react-hooks/exhaustive-deps
  const facts = (): [string, string][] => {
    if (!sel) return [];
    const out: [string, string][] = [];
    const isCur = sel.value === currentValue;
    type Cfg = { id?: string; profile?: { author?: string; description?: string; framing?: string; gender?: string; name?: string } };
    const d = details[sel.value];
    const cfg: Cfg = isCur ? { id: live.id, profile: live.profile } : ((d?.manifest as { character?: Cfg } | undefined)?.character ?? {});
    const voice = isCur ? live.lines.length : ((d?.manifest as { voice?: unknown[] } | undefined)?.voice?.length ?? 0);
    const partsN = isCur ? (model?.parts.length ?? 0) : (d?.parts ?? items.find((x) => x.id === sel.value)?.parts ?? 0);
    const canvas = isCur && model ? model.canvas : d?.manifest.canvas;
    const cid = isCur && model ? packIdentity(live, studio.characterName()).id : cfg.id;
    if (cid) out.push([t('chars.f.id'), cid]);
    if (cfg.profile?.gender) out.push([t('chars.f.gender'), t(`pack.gender.${cfg.profile.gender}`)]);
    if (cfg.profile?.author) out.push([t('chars.f.author'), cfg.profile.author]);
    if (partsN) out.push([t('chars.f.parts'), `${partsN}${canvas ? ` · ${canvas.width}×${canvas.height}` : ''}`]);
    if (sel.own || isCur) out.push([t('chars.f.voice'), t('chars.f.voiceN').replace('{n}', String(voice))]);
    return out;
  };
  const desc = sel ? (sel.value === currentValue ? live.profile.description : ((details[sel.value]?.manifest as { character?: { profile?: { description?: string } } } | undefined)?.character?.profile?.description ?? '')) : '';
  const panel = sel ? (
    <Flexbox className={switcherStyles.detailPanel} data-testid="character-panel-detail" gap={14}>
      <div className={switcherStyles.mobileBackBar}>
        <Button
          icon={ArrowLeft}
          onClick={() => setMobileDetailOpen(false)}
          size={'small'}
          variant={'text'}
        >
          {t('chars.title')}
        </Button>
      </div>
      <div style={{ alignItems: 'center', aspectRatio: '1 / 1', background: 'var(--lobe-color-fill-quaternary, #8881)', borderRadius: 12, display: 'flex', justifyContent: 'center', marginInline: 'auto', maxWidth: 280, overflow: 'hidden', width: '100%' }}>
        <CharacterCover key={sel.thumb} label={sel.label} src={sel.thumb} />
      </div>
      <Flexbox gap={6}>
        <Text fontSize={18} style={{ margin: 0 }} weight={600}>{sel.label}</Text>
        <Flexbox gap={4} horizontal wrap={'wrap'}>
          {sel.value === currentValue && <Tag color={'success'} size={'small'}>{t('chars.currentTag')}</Tag>}
          <Tag size={'small'}>{sel.own ? t('sw.mine') : t('sw.sample')}</Tag>
        </Flexbox>
        {sel.own && <Text fontSize={12} type={'secondary'}>{t('chars.updated').replace('{d}', sel.at.slice(0, 10))}</Text>}
      </Flexbox>
      {desc.trim() ? <Text fontSize={13} style={{ borderInlineStart: '3px solid var(--lobe-color-border, #8885)', lineHeight: 1.7, paddingInlineStart: 10 }}>{desc.trim()}</Text> : !sel.own && <Text fontSize={13} type={'secondary'}>{t('chars.sampleNote')}</Text>}
      {sel.value === currentValue ? (
        <>
          <Button block data-testid="character-switch" disabled icon={Check}>{t('chars.editing')}</Button>
          {onEdit && <Button block data-testid="character-edit" icon={Pencil} onClick={onEdit}>{t('pack.panelOpen')}</Button>}
        </>
      ) : (
        <Button block data-testid="character-switch" onClick={() => choose(sel.value)} variant={'primary'}>{t('chars.switchTo')}</Button>
      )}
      {sel.own && (
        <Flexbox gap={6} horizontal>
          {items.some((x) => x.id === sel.value) && <Button block icon={Pencil} onClick={() => setRenaming(items.find((x) => x.id === sel.value) ?? null)}>{t('proj.rename')}</Button>}
          <Button block danger icon={Trash2} onClick={() => setDeleting({ id: sel.value, label: sel.label })}>{t('wb.delete')}</Button>
        </Flexbox>
      )}
      <Flexbox data-testid="character-facts" gap={6}>
        {facts().map(([k, v]) => (
          <Flexbox gap={12} horizontal justify={'space-between'} key={k}>
            <Text fontSize={13} type={'secondary'}>{k}</Text>
            <Text ellipsis={{ tooltip: v }} fontSize={13} style={{ maxWidth: 170, textAlign: 'end' }}>{v}</Text>
          </Flexbox>
        ))}
      </Flexbox>
    </Flexbox>
  ) : null;
  const waiting = samples === null || (usable && !loaded);
  const cardsView = (
    <div className={switcherStyles.cardsLayout} data-mobile-detail={mobileDetailOpen ? 'true' : 'false'}>
      <Flexbox className={switcherStyles.cardsListPane} gap={12}>
        <Flexbox align={'center'} gap={8} horizontal>
          <Input allowClear onChange={(e) => setQuery(e.target.value)} placeholder={t('sw.search')} prefix={<Search size={14} />} style={{ flex: 1 }} value={query} />
          {onNew && <Button data-testid="character-new" icon={Plus} onClick={onNew}>{t('sw.new')}</Button>}
        </Flexbox>
        {waiting ? <Skeleton height={18} width="45%" /> : (
          <Text fontSize={12} type={'secondary'}>{t('chars.hint').replace('{n}', String(mine.length + builtin.length))}</Text>
        )}
        {waiting ? (
          <div aria-busy="true" className={switcherStyles.galleryGrid} data-testid="works-skeleton">
            {Array.from({ length: 8 }, (_, i) => (
              <Flexbox gap={6} key={i}>
                <div style={{ aspectRatio: '1' }}><Skeleton height="100%" radius={12} /></div>
                <Skeleton height={18} width="70%" />
                <Skeleton height={14} width="45%" />
              </Flexbox>
            ))}
          </div>
        ) : all.length ? (
          <div className={switcherStyles.galleryGrid}>{all.map(tile)}</div>
        ) : (
          <Text fontSize={12} type={'secondary'}>{t('sw.noMatch')}</Text>
        )}
      </Flexbox>
      {waiting ? (
        <Flexbox className={switcherStyles.detailPanel} gap={14}>
          <Skeleton height={280} radius={12} />
          <Skeleton height={24} width="50%" />
          <Skeleton.Text rows={3} />
          <Skeleton height={32} />
        </Flexbox>
      ) : panel}
    </div>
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
        cancelButtonProps={{ disabled: removing }}
        cancelText={t('art.cancel')}
        closable={!removing}
        confirmLoading={removing}
        maskClosable={!removing}
        okButtonProps={{ danger: true }}
        okText={t('wb.confirmDelete')}
        onCancel={() => { if (!removing) setDeleting(null); }}
        onOk={async () => {
          const d = deleting;
          if (!d || removing) return;
          setRemoving(true);
          try {
            await (ids.has(d.id) ? studio.removeProject(d.id) : studio.removeDraft(d.id));
            // Drop the deleted character immediately from local state so it never lingers while listProjects refetches.
            removeWorkFromCache(userId, d.id);
            setItems((prev) => prev.filter((p) => p.id !== d.id));
            setDrafts((prev) => prev.filter((dr) => dr.id !== d.id));
            setPicked((cur) => (cur === d.id ? null : cur));
            setDeleting(null);
          } catch (e) {
            studio.say((e as Error).message);
          } finally {
            setRemoving(false);
          }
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
        onOk={async (n) => { const p = renaming; setRenaming(null); if (p) { await studio.renameProject(p.id, n).catch((e: Error) => studio.say(e.message)); } }}
        open={renaming !== null}
        title={t('proj.rename')}
      />
    </>
  );
}

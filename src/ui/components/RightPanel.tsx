import { ActionIcon, Button, Flexbox, Input, Segmented, Slider, Switch, Tabs, Tag, Text, TextArea } from '@lobehub/ui';
import { PanelBlock } from './PanelBlock';
import { Camera, ChevronDown, Plus, Send, Square, Trash2, Eye, FileArchive, FileJson, EyeOff, RotateCcw, ScanSearch } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';

import type { Controller } from '../../core/controller.ts';
import { formatParam } from '../../core/format.ts';
import { LAYER_GROUPS, layerGroup, prettyId, type LayerGroup } from '../../core/layers.ts';
import { PARAMS } from '../../core/params.ts';
import { DEFAULT_SETTINGS, type PhysicsSettings } from '../../core/physics.ts';
import type { ParamDef, RigPart } from '../../core/types.ts';
import { listProjects, type ProjectRow, renameProject } from '../../lib/projects.ts';
import { VersionList } from './workbench/VersionsModal.tsx';
import { getLang, paramLabel, partLabel, t } from '../i18n.ts';
import { useLiveValues, useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { ask, runActions } from '../assistant.ts';
import { appendTurn, emptyStore, type KV, loadStore, newTopic, removeTopic, saveStore, selectTopic, type TopicStore, turnsToHistory } from '../../lib/assistantTopics.ts';

const GROUPS = ['head', 'eyes', 'brows', 'mouth', 'body', 'physics'] as const;

/** one parameter: label + value badge on a row, slider below; double-click resets */
const ParamRow = memo(function ParamRow({ def, value }: { def: ParamDef; lang: string; value: number }) {
  const studio = useStudio();
  const dragging = useRef(false);
  const [local, setLocal] = useState<number | null>(null);
  const shown = local ?? value;
  const set = (v: number) => {
    studio.controller.setBase(def.id, v);
    if (def.id === 'ParamBreath') studio.syncToggles();
  };
  return (
    <Flexbox data-prow={def.id} gap={4} onDoubleClick={() => { set(def.default); setLocal(null); }} title={t('dblReset')}>
      <Flexbox align={'center'} horizontal justify={'space-between'}>
        <Text>{paramLabel(def.id)}</Text>
        <Tag className={styles.mono}>{formatParam(def, shown)}</Tag>
      </Flexbox>
      <Slider
        data-param={def.id}
        max={def.max}
        min={def.min}
        onChange={(v) => { dragging.current = true; setLocal(v); set(v); }}
        onChangeComplete={() => { dragging.current = false; setLocal(null); }}
        step={def.step}
        value={shown}
      />
    </Flexbox>
  );
});

function ParamsTab() {
  const studio = useStudio();
  const { lang } = useSnapshot();
  const values = useLiveValues();
  const [closed, setClosed] = useState<Set<string>>(new Set());
  return (
    <Flexbox gap={8}>
      <PanelBlock align={'center'} horizontal justify={'space-between'} padding={'6px 8px 6px 12px'}>
        <Text fontSize={12} type={'secondary'}>{t('dblReset')}</Text>
        <Button icon={RotateCcw} id="btn-reset" onClick={studio.resetParams} size={'small'}>{t('reset')}</Button>
      </PanelBlock>
      {GROUPS.map((g) => {
        const defs = PARAMS.filter((p) => p.group === g);
        if (!defs.length) return null;
        const open = !closed.has(g);
        return (
          <PanelBlock data-group={g} key={g}>
            <Button
              block
              data-group-toggle={g}
              iconPosition={'end'}
              icon={<ChevronDown size={14} style={{ transform: open ? undefined : 'rotate(-90deg)', transition: 'transform .2s' }} />}
              onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
              style={{ height: 40, justifyContent: 'space-between', paddingInline: 12 }}
              variant={'text'}
            >
              <Text weight={600}>{t(`group.${g}`)}</Text>
            </Button>
            {open && (
              <Flexbox gap={12} padding={12} paddingBlock={'4px 12px'}>
                {defs.map((d) => <ParamRow def={d} key={d.id} lang={lang} value={values[d.id] ?? d.default} />)}
              </Flexbox>
            )}
          </PanelBlock>
        );
      })}
    </Flexbox>
  );
}

function Thumb({ part }: { part: { id: string } }) {
  const s = useSnapshot();
  const ref = useRef<HTMLCanvasElement>(null);
  const src = s.model?.parts.find((p) => p.id === part.id);
  const tex = s.model?.textures.get(part.id);
  useEffect(() => {
    const c = ref.current;
    if (!c || !src || !tex) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 36, 36);
    const k = Math.min(36 / src.image.width, 36 / src.image.height);
    ctx.drawImage(tex, (36 - src.image.width * k) / 2, (36 - src.image.height * k) / 2, src.image.width * k, src.image.height * k);
  }, [src, tex]);
  return <canvas className={styles.checker} height={36} ref={ref} width={36} />;
}

function layerName(rp: RigPart): string {
  if (partLabel(rp.id) !== rp.id) return partLabel(rp.id);
  if (getLang() === 'zh' && rp.nameZh) return rp.nameZh;
  return rp.name && rp.name !== rp.id ? rp.name : prettyId(rp.id);
}

function LayersTab() {
  const studio = useStudio();
  const s = useSnapshot();
  const [filter, setFilter] = useState<LayerGroup | 'all'>('all');
  const parts = s.model ? [...s.model.rig.parts].reverse() : [];
  const options = (['all', ...LAYER_GROUPS] as const).map((f) => ({ label: t(`filter.${f}`), value: f }));
  return (
    <Flexbox gap={8}>
      <Flexbox align={'center'} horizontal justify={'space-between'} style={{ paddingInline: 4 }}>
        <Text weight={600}>{t('layers')} ({parts.length})</Text>
      </Flexbox>
      <Segmented block data-filters onChange={(v) => setFilter(v as LayerGroup | 'all')} options={options} size={'small'} value={filter} />
      <Flexbox gap={8}>
        {parts.filter((rp) => filter === 'all' || layerGroup(rp.id, rp.group) === filter).map((rp) => {
          const op = s.opacity.get(rp.id) ?? 1;
          const visible = !s.hidden.has(rp.id);
          return (
            <PanelBlock data-part={rp.id} gap={8} key={rp.id} padding={'8px 12px'} variant={s.solo === rp.id ? 'filled' : 'outlined'}>
              <Flexbox align={'center'} gap={8} horizontal>
                <Thumb part={rp} />
                <Flexbox flex={1} style={{ minWidth: 0 }}>
                  <Text ellipsis weight={600}>{layerName(rp)}</Text>
                  <Text className={styles.mono} fontSize={12} type={'secondary'}>{rp.mesh.cols}×{rp.mesh.rows}</Text>
                </Flexbox>
                <Text className={styles.mono} fontSize={12} type={'secondary'}>Z{rp.z}</Text>
                <ActionIcon active={s.solo === rp.id} data-solo={rp.id} icon={ScanSearch} onClick={() => studio.setSolo(s.solo === rp.id ? null : rp.id)} size={'small'} title={t('solo')} />
                <ActionIcon active={visible} data-layer={rp.id} icon={visible ? Eye : EyeOff} onClick={() => studio.toggleHidden(rp.id)} size={'small'} title={t('visible')} />
              </Flexbox>
              <Slider data-opacity={rp.id} max={100} min={0} onChange={(v) => studio.setOpacity(rp.id, v / 100)} step={1} unit={'%'} value={Math.round(op * 100)} />
            </PanelBlock>
          );
        })}
      </Flexbox>
    </Flexbox>
  );
}

const SETTINGS: { key: keyof PhysicsSettings; max: number; min: number; step: number; unit?: string }[] = [
  { key: 'eyeJelly', max: 2, min: 0, step: 0.01 },
  { key: 'clothSway', max: 2, min: 0, step: 0.01 },
  { key: 'hairSpring', max: 2, min: 0.2, step: 0.01 },
  { key: 'damping', max: 2, min: 0.2, step: 0.01 },
  { key: 'accBounce', max: 2, min: 0, step: 0.01 },
  { key: 'breathRate', max: 2.5, min: 0.3, step: 0.01 },
  { key: 'blinkInterval', max: 8, min: 1, step: 0.1, unit: 's' },
];

function SettingRow({ def }: { def: (typeof SETTINGS)[number] }) {
  const studio = useStudio();
  const c = studio.controller;
  const [v, setV] = useState(c.settings[def.key]);
  const set = (n: number) => { c.settings[def.key] = n; setV(n); };
  return (
    <Flexbox data-setting={def.key} gap={4} onDoubleClick={() => set(DEFAULT_SETTINGS[def.key])} title={t('dblReset')}>
      <Flexbox align={'center'} horizontal justify={'space-between'}>
        <Text>{t(`set.${def.key}`)}</Text>
        <Tag className={styles.mono}>{def.unit ? `${v.toFixed(2)}${def.unit}` : v.toFixed(2)}</Tag>
      </Flexbox>
      <Slider max={def.max} min={def.min} onChange={set} step={def.step} value={v} />
    </Flexbox>
  );
}

function PhysicsTab() {
  const studio = useStudio();
  const s = useSnapshot();
  const rows: [keyof Controller['toggles'], string][] = [['follow', t('follow')], ['physics', t('physics')], ['breath', t('breath')], ['blink', t('blink')], ['glow', t('glow')]];
  return (
    <Flexbox gap={8}>
      <PanelBlock padding={'0 12px'}>
        {rows.map(([key, label], i) => (
          <Flexbox align={'center'} horizontal justify={'space-between'} key={key} paddingBlock={12} style={i ? { borderBlockStart: '1px solid var(--lobe-color-border-secondary, rgba(128,128,128,.2))' } : undefined}>
            <Text>{label}</Text>
            <Switch checked={s.toggles[key]} data-switch={key} onChange={(on) => studio.setToggle(key, on)} />
          </Flexbox>
        ))}
      </PanelBlock>
      <PanelBlock gap={12} padding={12}>
        {SETTINGS.map((d) => <SettingRow def={d} key={d.key} />)}
      </PanelBlock>
    </Flexbox>
  );
}

/** The work being edited: its saved versions (go back to any of them) and the ways to take the model out. */
function SettingsTab() {
  const studio = useStudio();
  const s = useSnapshot();
  const [project, setProject] = useState<ProjectRow | null>(null);
  useEffect(() => {
    if (!s.projectId) { setProject(null); return; }
    let live = true;
    listProjects().then((rows) => { if (live) setProject(rows.find((p) => p.id === s.projectId) ?? null); }, () => { if (live) setProject(null); });
    return () => { live = false; };
  }, [s.projectId, s.projectsRev]);
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState(false);
  useEffect(() => { setName(project?.name ?? ''); }, [project?.id, project?.name]);
  const trimmed = name.trim();
  const saveName = async () => {
    if (!project || !trimmed || trimmed === project.name || renaming) return;
    setRenaming(true);
    await renameProject(project.id, trimmed).catch((e: Error) => studio.say(e.message));
    setRenaming(false);
    studio.touchProjects();
  };
  const currentId = s.projectId ?? s.draftId ?? undefined;
  const rows = [
    { icon: Camera, id: 'btn-export-png', label: t('snapshot'), run: () => void studio.takeSnapshot() },
    { icon: FileArchive, id: 'btn-export-zip', label: t('exportZip'), run: () => void studio.exportZip() },
    { icon: FileJson, id: 'btn-export-json', label: t('exportJson'), run: () => studio.exportJson() },
  ];
  return (
    <Flexbox gap={8}>
      {project && (
        <PanelBlock data-testid="settings-name" gap={8} padding={12}>
          <Text weight={600}>{t('proj.nameLabel')}</Text>
          <Flexbox gap={6} horizontal>
            <Input data-testid="settings-name-input" maxLength={80} onChange={(e) => setName(e.target.value)} onPressEnter={() => void saveName()} placeholder={t('proj.namePlaceholder')} value={name} />
            <Button data-testid="settings-name-save" disabled={!trimmed || trimmed === project.name} loading={renaming} onClick={() => void saveName()} variant={'primary'}>{t('proj.ok')}</Button>
          </Flexbox>
        </PanelBlock>
      )}
      <PanelBlock data-testid="settings-versions" gap={8} padding={12}>
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text weight={600}>{t('ver.title')}</Text>
          {project && <Text fontSize={12} type={'secondary'}>{project.name}</Text>}
        </Flexbox>
        {project ? <VersionList project={project} rev={s.projectsRev} /> : <Text fontSize={12} type={'secondary'}>{t('ver.none')}</Text>}
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <Text weight={600}>{t('tab.export')}</Text>
        {rows.map((r) => (
          <Button block disabled={!s.model} icon={r.icon} id={r.id} key={r.id} onClick={r.run}>{r.label}</Button>
        ))}
      </PanelBlock>
      {currentId && (
        <PanelBlock data-testid="settings-advanced" gap={8} padding={12}>
          <Text weight={600}>{t('tab.advanced')}</Text>
          {confirming ? (
            <Flexbox align={'center'} data-testid="confirm-delete-project" gap={6} horizontal justify={'space-between'}>
              <Text fontSize={12}>{t('proj.deleteAsk')}</Text>
              <Flexbox gap={6} horizontal>
                <Button onClick={() => setConfirming(false)} size={'small'}>{t('art.cancel')}</Button>
                <Button danger onClick={async () => { await (s.projectId ? studio.removeProject(currentId) : studio.removeDraft(currentId)).catch((e: Error) => studio.say(e.message)); setConfirming(false); }} size={'small'} variant={'primary'}>{t('wb.confirmDelete')}</Button>
              </Flexbox>
            </Flexbox>
          ) : (
            <Button block danger data-testid="delete-project" icon={Trash2} onClick={() => setConfirming(true)}>{t('proj.delete')}</Button>
          )}
        </PanelBlock>
      )}
    </Flexbox>
  );
}


const topicKV = (): KV => ({ getItem: (k) => window.localStorage.getItem(k), setItem: (k, v) => window.localStorage.setItem(k, v) });
const newId = (): string => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Chat topics with an assistant that changes the open character through a fixed set of actions. Topics are saved per character, so the user can keep adjusting later. */
function AssistantTab() {
  const studio = useStudio();
  const s = useSnapshot();
  const character = s.model?.name ?? '';
  const [store, setStore] = useState<TopicStore>(emptyStore);
  const [list, setList] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const loaded = useRef('');
  // load the saved topics of this character; start a blank one when there is none
  useEffect(() => {
    if (!character) { setStore(emptyStore()); loaded.current = ''; return; }
    const st = loadStore(topicKV(), character);
    setStore(st.topics.length ? st : newTopic(st, newId(), Date.now()));
    loaded.current = character;
  }, [character]);
  const commit = (next: TopicStore) => {
    setStore(next);
    if (character && loaded.current === character) saveStore(topicKV(), character, next);
  };
  const topic = store.topics.find((x) => x.id === store.activeId);
  const turns = topic?.turns ?? [];
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [turns.length, busy, store.activeId]);
  const nameOf = (id: string): string => {
    const rp = studio.getSnapshot().model?.rig.parts.find((p) => p.id === id);
    return rp ? layerName(rp) : id;
  };
  const send = async () => {
    const msg = text.trim();
    if (!msg || busy || !s.model || !topic) return;
    setText('');
    const id = topic.id;
    const history = turnsToHistory([...topic.turns, { role: 'user', text: msg }]);
    let cur = appendTurn(store, id, { role: 'user', text: msg }, Date.now());
    commit(cur);
    setBusy(t('ai.thinking'));
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const res = await ask(studio, history, nameOf);
      const notes = await runActions(studio, res.actions, nameOf, ctl.signal, (name) => setBusy(`${t('ai.drawing')}${name}`));
      if (res.dropped) notes.push(t('ai.dropped').replace('{n}', String(res.dropped)));
      cur = appendTurn(cur, id, { notes, role: 'assistant', text: res.reply || (res.actions.length ? '✓' : '…') }, Date.now());
    } catch (e) {
      if ((e as Error).name !== 'AbortError') cur = appendTurn(cur, id, { role: 'assistant', text: `${t('failed')}: ${(e as Error).message}` }, Date.now());
    } finally {
      commit(cur);
      setBusy(null);
      abort.current = null;
    }
  };
  const ordered = [...store.topics].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <Flexbox data-testid="assistant" gap={8}>
      <PanelBlock gap={6} padding={8}>
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Button data-testid="assistant-topics" disabled={!!busy} icon={ChevronDown} onClick={() => setList((v) => !v)} size={'small'} type={'text'} style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0, overflow: 'hidden' }}>
            {topic?.title || t('ai.untitled')}
          </Button>
          <ActionIcon data-testid="assistant-new" disabled={!s.model || !!busy} icon={Plus} onClick={() => { commit(newTopic(store, newId(), Date.now())); setList(false); }} size={'small'} title={t('ai.newTopic')} />
        </Flexbox>
        {list && (
          <Flexbox data-testid="assistant-topic-list" gap={2} style={{ maxHeight: 240, overflowY: 'auto' }}>
            <Text fontSize={12} type={'secondary'}>{t('ai.topics')} · {ordered.length}</Text>
            {ordered.map((x) => (
              <Flexbox align={'center'} gap={4} horizontal justify={'space-between'} key={x.id}>
                <Button onClick={() => { commit(selectTopic(store, x.id)); setList(false); }} size={'small'} style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0, overflow: 'hidden' }} type={x.id === store.activeId ? 'default' : 'text'}>{x.title || t('ai.untitled')}</Button>
                <ActionIcon icon={Trash2} onClick={() => { const nx = removeTopic(store, x.id); commit(nx.topics.length ? nx : newTopic(nx, newId(), Date.now())); }} size={'small'} title={t('ai.deleteTopic')} />
              </Flexbox>
            ))}
          </Flexbox>
        )}
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        {turns.length === 0 && <Text fontSize={12} type={'secondary'}>{s.model ? t('ai.hint') : t('ai.noModel')}</Text>}
        {turns.length === 0 && s.model && <Text fontSize={12} type={'secondary'}>{t('ai.continueHint')}</Text>}
        {turns.map((b, i) => (
          <Flexbox align={b.role === 'user' ? 'flex-end' : 'flex-start'} gap={4} key={i}>
            <Text style={{ background: b.role === 'user' ? 'var(--lobe-color-fill-secondary, rgba(128,128,128,.15))' : undefined, borderRadius: 8, maxWidth: '92%', padding: b.role === 'user' ? '6px 10px' : 0, whiteSpace: 'pre-wrap' }}>{b.text}</Text>
            {b.notes?.map((n, j) => <Tag className={styles.mono} key={j}>{n}</Tag>)}
          </Flexbox>
        ))}
        {busy && <Text fontSize={12} type={'secondary'}>{busy}</Text>}
        <div ref={end} />
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <TextArea autoSize={{ maxRows: 6, minRows: 2 }} data-testid="assistant-input" disabled={!s.model} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} placeholder={t('ai.placeholder')} value={text} />
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'}>{t('ai.cost')}</Text>
          {busy ? <Button icon={Square} onClick={() => abort.current?.abort()} size={'small'}>{t('ai.stop')}</Button> : <Button data-testid="assistant-send" disabled={!text.trim() || !s.model} icon={Send} onClick={() => void send()} size={'small'} variant={'primary'}>{t('ai.send')}</Button>}
        </Flexbox>
      </PanelBlock>
    </Flexbox>
  );
}

export function RightPanel() {
  const [tab, setTab] = useState('params');
  return (
    <Flexbox className={styles.right} gap={8}>
      <PanelBlock className={styles.sticky} padding={4}>
        <Tabs
          activeKey={tab}
          items={[
            { key: 'params', label: t('tab.params') },
            { key: 'layers', label: t('tab.layers') },
            { key: 'physics', label: t('tab.physics') },
            { key: 'assistant', label: t('tab.assistant') },
            { key: 'settings', label: t('tab.settings') },
          ]}
          onChange={setTab}
          size={'small'}
          variant={'rounded'}
        />
      </PanelBlock>
      {/* the chat stays mounted so a conversation (and a redraw in flight) survives a visit to another tab */}
      <div hidden={tab !== 'assistant'}><AssistantTab /></div>
      {tab === 'params' ? <ParamsTab /> : tab === 'layers' ? <LayersTab /> : tab === 'settings' ? <SettingsTab /> : tab === 'physics' ? <PhysicsTab /> : null}
    </Flexbox>
  );
}

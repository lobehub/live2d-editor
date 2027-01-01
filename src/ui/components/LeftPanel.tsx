import { ActionIcon, Button, DropdownMenu, Flexbox, Modal, Switch, Tabs, Tag, Text, createStaticStyles } from '@lobehub/ui';
import { PanelBlock } from './PanelBlock';
import { Check, Languages, Layers, Moon, ScanFace, Sun } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { ToggleButton } from './ToggleButton.tsx';
import { consumeSignInIntent } from '../../lib/signInIntent.ts';
import { fetchGalleryBlob, fetchGeneratedBlob, type GalleryItem, galleryFileUrl, generatedImageUrl } from '../../platform/index.ts';
import { rawToCanvas } from '../imageio.ts';
import { CreationsPane } from './workbench/CreationsPane.tsx';
import { ProjectSwitcher, WorksPane } from './ProjectSwitcher.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { AgentSplitModal } from './workbench/AgentSplitModal.tsx';
import { CreateModal, type CreateTarget } from './workbench/CreateModal.tsx';
import { SplitPane } from './workbench/SplitPane.tsx';
import { SplitWizardModal, type WizardTarget } from './workbench/SplitWizardModal.tsx';
import { LeftSkeleton, useBooting } from './LoadingSkeleton.tsx';
import { LooksPane } from './LooksPane.tsx';
import { CharacterCard } from './pack/CharacterCard.tsx';
import { CharacterPane } from './pack/CharacterPane.tsx';
import { TouchPane } from './pack/TouchPane.tsx';
import { VoiceLibraryPane } from './pack/VoiceLibraryView.tsx';
import { VoicePane } from './pack/VoicePane.tsx';
import { useAccount } from '../account.tsx';
import { type SplitSession as SplitSessionType, SplitSession, type SplitSessionOptions, type SplitSourceInput } from '../splitSession.ts';
import type { TargetedRedrawPlan } from '../../core/qaAutoHeal.ts';
import type { SplitCustomPlan, Tier } from '../../lib/splitPlan.ts';
import { useWorkbench } from './workbench/useWorkbench.ts';

import { EXPRESSION_FX_KINDS } from '../../core/commercialSplit.ts';
import { EXPRESSIONS, MOTION_DURATION, type ExpressionId, type MotionId } from '../../core/controller.ts';
import type { FxKind } from '../../core/variants.ts';
import { type Lang, t } from '../i18n.ts';
import { usePerfStats, useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';
import { prefetchWorks } from '../worksCache.ts';

const REPO_URL = 'https://github.com/lobehub/lobehub-live2d-studio';
const LANG_SHORT: Record<Lang, string> = { en: 'EN', ja: '日本語', zh: '中文' };
const LANG_ITEMS: { label: string; value: Lang }[] = [
  { label: '中文', value: 'zh' },
  { label: 'English', value: 'en' },
  { label: '日本語', value: 'ja' },
];


const leftTabStyles = createStaticStyles(({ css }) => ({
  tabBar: css`
    flex: none;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }

    [role='tab'] {
      padding-inline: 8px;
      white-space: nowrap;
    }
  `,
}));

function Section({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <PanelBlock gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>
        {title}
      </Text>
      {children}
    </PanelBlock>
  );
}


/** Isolated leaf component for live FPS / triangle telemetry so 500ms ticks never re-render LeftPanel. */
function StageMeta({ height, name, width }: { height: number; name: string; width: number }) {
  const perf = usePerfStats();
  return (
    <Flexbox className={styles.mono} gap={'2px 8px'} horizontal id="meta" wrap={'wrap'}>
      <Text ellipsis fontSize={12} style={{ maxWidth: '100%' }} type={'secondary'}>{name}</Text>
      <Text fontSize={12} style={{ whiteSpace: 'nowrap' }} type={'secondary'}>{width}×{height}</Text>
      <Text fontSize={12} style={{ whiteSpace: 'nowrap' }} type={'secondary'}>{perf.triangles} {t('tris')}</Text>
      <Text fontSize={12} style={{ whiteSpace: 'nowrap' }} type={'secondary'}>{perf.fps ? perf.fps : '--'} FPS</Text>
    </Flexbox>
  );
}

export function LeftPanel() {
  const studio = useStudio();
  const s = useSnapshot();
  const fileRef = useRef<HTMLInputElement>(null);
  const layerRef = useRef<HTMLInputElement>(null);
  const resplitRef = useRef<() => void>(() => {});
  const repairRef = useRef<(plans: TargetedRedrawPlan[]) => void>(() => {});
  const [tab, setTab] = useState(s.model ? 'control' : 'looks');
  // what creating is for: a new character, or a new look of the one on the stage; set by every way in, so a later entry never inherits it
  const target = useRef<CreateTarget | 'replace'>('character');
  const [createOpen, setCreateOpen] = useState<CreateTarget | null>(null);
  const [agentSplitOpen, setAgentSplitOpen] = useState<CreateTarget | null>(null);
  // the gallery is a dialog opened from the top bar, next to the workshop
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [voicesModal, setVoicesModal] = useState<'clone' | 'list' | null>(null);
  // the character list is a dialog opened from the character card (switch to another character)
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => {
    const open = () => setTab('voice');
    window.addEventListener('studio:edit-voice', open);
    return () => window.removeEventListener('studio:edit-voice', open);
  }, []);
  // the new-work dialog picks where creating begins; uploading goes straight to the file picker
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<string>).detail);
    const mark = (e: Event) => { target.current = (e as CustomEvent<string>).detail === 'look' ? 'look' : 'character'; };
    const upload = (e: Event) => { mark(e); aiRef.current?.click(); };
    const gallery = (e: Event) => { mark(e); setGalleryOpen(true); };
    const voices = (e: Event) => {
      const mode = (e as CustomEvent<{ mode?: 'clone' | 'list' } | undefined>).detail?.mode;
      setVoicesModal(mode === 'clone' ? 'clone' : 'list');
    };
    const layered = (e: Event) => { mark(e); layerRef.current?.click(); };
    const agentSplit = (e: Event) => {
      const next: CreateTarget = (e as CustomEvent<string>).detail === 'look' ? 'look' : 'character';
      target.current = next;
      setAgentSplitOpen(next);
    };
    const local = () => fileRef.current?.click();
    const resplit = () => resplitRef.current();
    const repair = (e: Event) => {
      const plans = (e as CustomEvent<{ plans?: TargetedRedrawPlan[] }>).detail?.plans ?? [];
      repairRef.current(plans);
    };
    const create = (e: Event) => setCreateOpen(((e as CustomEvent<string>).detail as CreateTarget) === 'look' ? 'look' : 'character');
    window.addEventListener('studio:create', create);
    window.addEventListener('studio:newwork', mark);
    window.addEventListener('studio:tab', on);
    window.addEventListener('studio:upload', upload);
    window.addEventListener('studio:gallery', gallery);
    window.addEventListener('studio:voices', voices);
    window.addEventListener('studio:layered', layered);
    window.addEventListener('studio:agent-split', agentSplit);
    window.addEventListener('studio:local', local);
    window.addEventListener('studio:resplit', resplit);
    window.addEventListener('studio:repair-layers', repair);
    return () => { window.removeEventListener('studio:newwork', mark); window.removeEventListener('studio:create', create); window.removeEventListener('studio:local', local); window.removeEventListener('studio:resplit', resplit); window.removeEventListener('studio:repair-layers', repair); window.removeEventListener('studio:tab', on); window.removeEventListener('studio:upload', upload); window.removeEventListener('studio:gallery', gallery); window.removeEventListener('studio:voices', voices); window.removeEventListener('studio:layered', layered); window.removeEventListener('studio:agent-split', agentSplit); };
  }, []);
  const booting = useBooting();
  const account = useAccount();
  // autosave needs an account that may write in this space
  useEffect(() => { studio.setDraftsEnabled(!!account.user); }, [studio, account.user]);
  // restore the dialog or tab the user was on right before redirecting to LobeHub sign-in
  const intentRestored = useRef(false);
  useEffect(() => {
    if (!account.user || intentRestored.current) return;
    intentRestored.current = true;
    const intent = consumeSignInIntent();
    if (!intent) return;
    if (intent.modal === 'generate') window.dispatchEvent(new CustomEvent('studio:newwork', { detail: 'character' }));
    else if (intent.modal === 'gallery') setGalleryOpen(true);
    else if (intent.modal === 'voices') setVoicesModal('list');
    else if (intent.modal === 'create') setCreateOpen('character');
    else if (intent.tab === 'assistant') window.dispatchEvent(new CustomEvent('studio:right-tab', { detail: 'assistant' }));
    else if (intent.tab) setTab(intent.tab);
  }, [account.user]);
  const aiRef = useRef<HTMLInputElement>(null);
  // the split in progress: kept while the page is open, so it can be looked at and changed
  const [session, setSession] = useState<SplitSessionType | null>(null);
  // pre-editor split wizard: lets the user pick precision tier and customize parts before entering the editor
  const [wizard, setWizard] = useState<{ name: string; session: SplitSessionType; started: boolean; target: WizardTarget; tokenRef: { current: number | undefined } } | null>(null);
  const wb = useWorkbench(true);
  useEffect(() => () => session?.dispose(), [session]);
  // when the look owning the active split is deleted or stage clears, dispose and detach the split session immediately
  const splitCancelRev = useRef(s.splitCancelRev);
  useEffect(() => {
    if (s.splitCancelRev === splitCancelRev.current) return;
    splitCancelRev.current = s.splitCancelRev;
    setWizard((cur) => {
      if (cur && !cur.started) cur.session.dispose();
      return null;
    });
    setSession(null);
  }, [s.splitCancelRev]);
  const attachPendingSplit = () => {
    const pending = studio.pendingSplit;
    studio.pendingSplit = null;
    if (!pending) return false;
    const snap = studio.getSnapshot();
    const restoredName = snap.projectName || snap.model?.name || 'restored';
    const token = studio.bindSplitToLook('main');
    const next = new SplitSession(pending.source, restoredName, {
      onAssemble: (split, first, hasDrawn, changed) => studio.applySplit(split, first, hasDrawn, token, changed),
      onAuthError: wb.expire,
      onBillingError: () => { void account.refreshBilling(); },
      onSettle: () => { studio.settleSplit(token); void account.refreshBilling(); },
      onStart: () => studio.startSplit(token),
    });
    setSession(next);
    void next.init({
      assemble: false,
      layout: pending.layout,
      restore: { assemble: false, geoms: pending.geoms, layers: pending.layers, ...(pending.sourceFrame ? { sourceFrame: pending.sourceFrame } : {}), tierId: pending.tierId },
    });
    return true;
  };
  // a project, draft, sample or file opened on the stage replaces what the split was showing: drop the old session instead of listing its layers
  const loadRev = useRef(s.loadRev);
  useEffect(() => {
    if (s.loadRev === loadRev.current) return;
    loadRev.current = s.loadRev;
    setWizard((cur) => {
      if (cur && !cur.started) cur.session.dispose();
      return null;
    });
    setSession(null);
    // a work saved with its split goes back to the layer list; its fine-tuned model on the stage is left as it is
    const hadSyncSplit = attachPendingSplit();
    // opening a character lands on the control page; only a work that carries a synchronous split reopens on the split page
    setTab(hadSyncSplit ? 'split' : 'control');
  }, [s.loadRev]);
  // background split hydration: attach the restored split session silently once its layers finish downloading
  const splitReadyRev = useRef(s.splitReadyRev);
  useEffect(() => {
    if (s.splitReadyRev === splitReadyRev.current) return;
    splitReadyRev.current = s.splitReadyRev;
    if (session || wizard) return;
    attachPendingSplit();
  }, [s.splitReadyRev]);
  // what the split panel holds is stored with the work, so it can come back to it
  useEffect(() => {
    studio.splitProvider = () => session?.exportState() ?? null;
    return () => { studio.splitProvider = null; };
  }, [session, studio]);
  const resplit = () => {
    const m = s.model;
    if (!m) return;
    target.current = 'replace';
    // Prefer the true original artwork kept in the split session only when it belongs to the look currently on stage.
    const original = studio.isSplitForCurrentLook() ? session?.exportState().source : undefined;
    if (original) {
      void openAi(original, m.name);
      return;
    }
    rawToCanvas(m.source).toBlob((b) => { if (b) void openAi(b, m.name); }, 'image/png');
  };
  resplitRef.current = resplit;
  repairRef.current = (plans: TargetedRedrawPlan[]) => {
    if (studio.isSplitForCurrentLook() && session) {
      setTab('split');
      const queued = session.repairTargeted(plans);
      if (queued.length > 0) {
        studio.say(t('prodQa.redrawQueued').replace('{n}', String(queued.length)));
        return;
      }
    }
    resplit();
  };
  const openAi = (src: Blob | string | GalleryItem, name = 'generated') => {
    const nextTarget: WizardTarget = target.current;
    target.current = 'character';
    let sourceInput: SplitSourceInput;
    let workName: string;
    let sessionOpts: SplitSessionOptions | undefined;

    if (typeof src === 'string') {
      sourceInput = () => fetchGeneratedBlob(src);
      workName = name;
      sessionOpts = { previewUrl: generatedImageUrl(src) };
    } else if (src instanceof Blob) {
      sourceInput = src;
      workName = src instanceof File ? src.name.replace(/\.[^.]+$/, '') : name;
    } else {
      sourceInput = () => fetchGalleryBlob(src.id);
      workName = src.name;
      sessionOpts = {
        ...(src.width > 0 && src.height > 0 ? { initialDim: { height: src.height, width: src.width } } : {}),
        previewUrl: galleryFileUrl(src.id, 'thumb'),
      };
    }

    const tokenRef: { current: number | undefined } = { current: undefined };
    const next = new SplitSession(sourceInput, workName, {
      onAssemble: (split, first, hasDrawn, changed) => studio.applySplit(split, first, hasDrawn, tokenRef.current, changed),
      onAuthError: wb.expire,
      onBillingError: () => { void account.refreshBilling(); },
      onSettle: () => { studio.settleSplit(tokenRef.current); void account.refreshBilling(); },
      onStart: () => studio.startSplit(tokenRef.current),
    }, sessionOpts);
    setWizard((cur) => {
      if (cur && !cur.started) cur.session.dispose();
      return { name: workName, session: next, started: false, target: nextTarget, tokenRef };
    });
    // Open Step 1 immediately while full-res download and local preparation settle in the background
    void next.init({ assemble: false, eagerConfigure: true });
  };

  const handleWizardCancel = () => {
    setWizard((cur) => {
      if (cur && !cur.started) cur.session.dispose();
      return null;
    });
  };

  const handleWizardStart = (tierId: Tier['id'], plan?: SplitCustomPlan) => {
    if (!wizard) return;
    const active = wizard;
    if (active.started) {
      void active.session.start(tierId, { plan });
      return;
    }
    const asLook = active.target === 'look' && !!s.model;
    const asReplace = active.target === 'replace' && !!s.model;
    const begin = asLook || asReplace ? async (run: () => Promise<void>) => run() : studio.startNewWork;
    void begin(async () => {
      active.tokenRef.current = studio.expectLook(asLook ? active.name : null, asReplace);
      setSession(active.session);
      setWizard((cur) => (cur && cur.session === active.session ? { ...cur, started: true } : cur));
      void active.session.start(tierId, { plan, previewFirst: !asReplace });
    });
  };

  const handleWizardEnterEditor = (nextTab: 'control' | 'split') => {
    setWizard(null);
    setTab(nextTab);
  };

  return (
    <Flexbox className={styles.left} data-panel="left" gap={8}>
      <Flexbox gap={8} style={{ flex: 1, minHeight: 0, overflowY: 'auto', scrollbarWidth: 'none' }}>
      <ProjectSwitcher
        actions={(
          <>
        <DropdownMenu
          items={LANG_ITEMS.map((item) => ({
            icon: s.lang === item.value ? Check : undefined,
            key: item.value,
            label: item.label,
            onClick: () => studio.setLanguage(item.value),
          }))}
          placement={'bottomRight'}
        >
          <Button
            aria-label={t('settings.language')}
            data-testid="lang-toggle"
            icon={Languages}
            size={'small'}
            style={{ fontSize: 12, paddingInline: 6 }}
            title={t('settings.language')}
            variant={'text'}
          >
            {LANG_SHORT[s.lang]}
          </Button>
        </DropdownMenu>
        <ActionIcon aria-label={`${t('theme')}: ${t(`theme.${s.themeMode}`)}`} data-toggle="bg" icon={s.themeMode === 'dark' ? Moon : Sun} onClick={() => studio.setThemeMode(s.themeMode === 'dark' ? 'light' : 'dark')} size={'small'} title={`${t('theme')}: ${t(`theme.${s.themeMode}`)}`} />
        <a aria-label="GitHub" href={REPO_URL} rel="noreferrer" style={{ color: 'inherit', display: 'inline-flex', opacity: 0.7 }} target="_blank" title="GitHub">
          <svg fill="currentColor" height="18" viewBox="0 0 24 24" width="18">
            <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.02 1.76 2.68 1.25 3.34.96.1-.74.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.78 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.69 5.39-5.25 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
          </svg>
        </a>
          </>
        )}
        onAiSplit={(url) => void openAi(url)}
        wb={wb}
      />
      {!booting && <CharacterCard onPrefetch={() => prefetchWorks(wb.user?.id ?? null)} onSwitch={() => setListOpen(true)} />}


      {booting && <LeftSkeleton />}
      {!booting && (
        <>
      <PanelBlock className={[styles.sticky, leftTabStyles.tabBar].join(' ')} padding={4}>
        <Tabs
          activeKey={tab}
          items={[
            { key: 'character', label: t('tab.character') },
            { key: 'looks', label: t('looks.title') },
            { key: 'control', label: t('tab.control') },
            { key: 'split', label: t('tab.split') },
            { key: 'voice', label: t('tab.voice') },
            { key: 'touch', label: t('tab.touch') },
          ]}
          onChange={setTab}
          size={'small'}
          variant={'rounded'}
        />
      </PanelBlock>

      {tab === 'character' && <CharacterPane />}
      {tab === 'looks' && <LooksPane />}
      {tab === 'control' && (
        <>
      <Section title={t('expressions')}>
        <Flexbox gap={6} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
          {(Object.keys(EXPRESSIONS) as ExpressionId[]).map((id) => (
            <ToggleButton data-expr={id} key={id} onClick={() => studio.setExpression(id)} pressed={s.expression === id} size={'small'}>
              {t(`expr.${id}`)}
            </ToggleButton>
          ))}
        </Flexbox>
      </Section>

      <Section title={t('motions')}>
        <Flexbox gap={6} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
          {(Object.keys(MOTION_DURATION) as MotionId[]).map((id) => (
            <ToggleButton data-motion={id} key={id} onClick={() => studio.triggerMotion(id)} pressed={s.playing.includes(id)} size={'small'}>
              {t(`motion.${id}`)}
            </ToggleButton>
          ))}
        </Flexbox>
      </Section>

      {s.model && (
        <Section title={t('fxAddon.title')}>
          <Flexbox data-testid="fx-addon-panel" gap={8}>
            <Text fontSize={11} type={'secondary'}>{t('fxAddon.subtitle')}</Text>
            <div style={{ display: 'grid', gap: 6, gridTemplateColumns: '1fr 1fr' }}>
              {EXPRESSION_FX_KINDS.map((kind: FxKind) => {
                const mounted = studio.hasExpressionFx(kind);
                const label = t(`fxAddon.${kind}`);
                return (
                  <Flexbox
                    align={'center'}
                    data-fx-addon={kind}
                    horizontal
                    justify={'space-between'}
                    key={kind}
                    style={{
                      background: mounted ? 'var(--lobe-color-primary-bg)' : 'var(--lobe-color-fill-quaternary)',
                      border: `1px solid ${mounted ? 'var(--lobe-color-primary-border)' : 'var(--lobe-color-border-secondary)'}`,
                      borderRadius: 8,
                      padding: '5px 8px',
                    }}
                  >
                    <Text fontSize={12}>{label}</Text>
                    <Switch
                      checked={mounted}
                      data-fx-toggle={kind}
                      onChange={(on) => {
                        if (studio.toggleExpressionFx(kind, on)) {
                          studio.say(t(on ? 'fxAddon.added' : 'fxAddon.removed').replace('{name}', label));
                        }
                      }}
                      size={'small'}
                    />
                  </Flexbox>
                );
              })}
            </div>
          </Flexbox>
        </Section>
      )}

      <PanelBlock padding={'8px 12px'}>
        <Text fontSize={12} style={{ lineHeight: 1.67 }} type={'secondary'}>
          {t('hint')}
        </Text>
      </PanelBlock>


        </>
      )}
      {tab === 'split' && (
        <SplitPane
          loading={
            s.splitLoading ??
            (!session && !wizard && studio.pendingSplit
              ? { done: studio.pendingSplit.layers.size + 1, total: studio.pendingSplit.layers.size + 1 }
              : !session && !wizard && s.loading
                ? { done: 0, total: 0 }
                : null)
          }
          onClose={() => setSession(null)}
          onOpenWizard={resplit}
          onPick={() => aiRef.current?.click()}
          session={session}
          wb={wb}
        />
      )}
      {tab === 'split' && (
        <PanelBlock gap={8} horizontal padding={8}>
          <Button block data-testid="open-inspector" disabled={!s.model} icon={ScanFace} onClick={studio.openInspector} size={'small'}>{t('inspector')}</Button>
          <Button data-testid="split-export-psd" disabled={!s.model} icon={Layers} onClick={studio.exportPsd} size={'small'}>{t('exportPsdShort')}</Button>
        </PanelBlock>
      )}
      {tab === 'voice' && <VoicePane />}
      {tab === 'touch' && <TouchPane />}
        </>
      )}
      <Modal destroyOnHidden footer={null} onCancel={() => setListOpen(false)} open={listOpen} title={t('chars.title')} width={'min(1040px, 94vw)'}>
        <div data-testid="character-list" style={{ height: 'min(640px, 74vh)', overflowY: 'auto' }}>
          <WorksPane cards onEdit={() => { setListOpen(false); setTab('character'); }} onNew={() => { setListOpen(false); setCreateOpen('character'); }} onPicked={() => setListOpen(false)} wb={wb} />
        </div>
      </Modal>
      <CreateModal onClose={() => setCreateOpen(null)} open={createOpen !== null} target={createOpen ?? 'character'} wb={wb} />
      <AgentSplitModal onClose={() => setAgentSplitOpen(null)} open={agentSplitOpen !== null} target={agentSplitOpen ?? 'character'} />
      <SplitWizardModal
        onCancel={handleWizardCancel}
        onEnterEditor={handleWizardEnterEditor}
        onStart={handleWizardStart}
        open={wizard !== null}
        session={wizard?.session ?? null}
        started={wizard?.started ?? false}
        target={wizard?.target ?? 'character'}
        wb={wb}
      />
      <Modal destroyOnHidden footer={null} onCancel={() => setGalleryOpen(false)} open={galleryOpen} title={t('tab.works')} width={720}>
        <CreationsPane
          onAiSplit={(item) => { setGalleryOpen(false); openAi(item); }}
          onClose={() => setGalleryOpen(false)}
          onGenerate={() => {
            setGalleryOpen(false);
            window.dispatchEvent(new CustomEvent('studio:newwork', { detail: target.current === 'look' ? 'look' : 'character' }));
          }}
          wb={wb}
        />
      </Modal>
      <Modal destroyOnHidden footer={null} onCancel={() => setVoicesModal(null)} open={voicesModal !== null} styles={{ body: { padding: 0 } }} title={t('voices.studioTitle')} width={'min(920px, 94vw)'}>
        <VoiceLibraryPane initialMode={voicesModal ?? 'list'} onClose={() => setVoicesModal(null)} wb={wb} />
      </Modal>

      {(s.model || s.unsaved) && (
        <PanelBlock gap={6} padding={'6px 10px'}>
          {s.model && <StageMeta height={s.model.canvas.height} name={s.model.name} width={s.model.canvas.width} />}
          {s.unsaved && (
            <Flexbox align={'center'} data-testid="unsaved-note" gap={6} horizontal>
              <Tag color={'warning'}>{t('unsaved.tag')}</Tag>
              <Text data-testid="draft-status" fontSize={12} type={s.draftAt ? 'success' : 'secondary'}>{s.saving?.auto ? t('draft.saving') : s.draftAt ? t('draft.saved') : account.user ? t(s.projectId ? 'draft.pendingWork' : 'draft.pending') : t('unsaved.note')}</Text>
            </Flexbox>
          )}
        </PanelBlock>
      )}
      </Flexbox>
      <>
        <input
          accept="image/png,image/jpeg,image/webp"
          hidden
          id="file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void studio.loadImageFile(f);
            e.target.value = '';
          }}
          ref={fileRef}
          type="file"
        />
        <input
          accept=".zip,.psd,image/png,application/json"
          hidden
          id="layered-input"
          multiple
          onChange={(e) => {
            const f = [...(e.target.files ?? [])];
            if (f.length) void (target.current === 'look' && s.model ? studio.addLookFromLayers(f) : studio.loadLayered(f));
            target.current = 'character';
            e.target.value = '';
          }}
          ref={layerRef}
          type="file"
        />
      </>
      <input
        accept="image/png,image/jpeg,image/webp"
        hidden
        id="ai-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openAi(f);
          e.target.value = '';
        }}
        ref={aiRef}
        type="file"
      />
      <PanelBlock padding={0}>
        <AccountMenu />
      </PanelBlock>
    </Flexbox>
  );
}

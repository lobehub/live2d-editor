import { Button, ConfigProvider, ToastHost, toast } from '@lobehub/ui';
import { SlidersHorizontal, UserRound, X } from 'lucide-react';
import { LazyMotion, domAnimation } from 'motion/react';
import * as m from 'motion/react-m';
import { useEffect, useMemo, useRef, useState } from 'react';

import { parseImportParams, stripImportParams } from '../lib/importUrl.ts';
import { fetchSamples } from '../lib/samples.ts';
import { fetchImportFile } from '../platform/index.ts';
import { AccountProvider, useAccount } from './account.tsx';
import { ExplodeGizmo } from './components/ExplodeGizmo.tsx';
import { ExplodeOverlay } from './components/ExplodeOverlay.tsx';
import { ExplodePanel } from './components/ExplodePanel.tsx';
import { StageSkeleton } from './components/LoadingSkeleton.tsx';
import { LeftPanel } from './components/LeftPanel.tsx';
import { RightPanel } from './components/RightPanel.tsx';
import { SplitInspector } from './components/SplitInspector.tsx';
import { TopBar } from './components/TopBar.tsx';
import { UnsavedPrompt } from './components/UnsavedPrompt.tsx';
import { t } from './i18n.ts';
import { Studio } from './runtime.ts';
import { type EditorSlots, SlotsProvider } from './slots.tsx';
import { StudioProvider, useSnapshot } from './store.tsx';
import { styles } from './styles.ts';

function Shell({ studio }: { studio: Studio }) {
  const s = useSnapshot();
  const account = useAccount();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bootedRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  // phones: the stage is full screen and one panel at a time slides up from the bottom
  const [sheet, setSheet] = useState<'left' | 'right' | null>(null);
  const toggle = (k: 'left' | 'right') => setSheet((cur) => (cur === k ? null : k));

  // dismiss open mobile drawer with Escape and keep the character framed above the open bottom sheet
  useEffect(() => {
    const syncInset = () => {
      if (!sheet || window.innerWidth > 768) {
        studio.setStageBottomInset(0);
        return;
      }
      studio.setStageBottomInset(64 + Math.min(window.innerHeight * 0.48, 420));
    };
    syncInset();
    window.addEventListener('resize', syncInset);
    if (!sheet) return () => window.removeEventListener('resize', syncInset);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheet(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', syncInset);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sheet, studio]);

  // renderer + loop
  useEffect(() => {
    const canvas = canvasRef.current!;
    const detach = studio.attach(canvas);
    const wheel = (e: WheelEvent) => { e.preventDefault(); studio.onWheel(e); };
    canvas.addEventListener('wheel', wheel, { passive: false });
    if (!bootedRef.current) studio.setBootLoading(true);
    // Warm the sample index immediately in parallel with session bootstrap so signed-out boots and sample switches never serialize behind auth.
    void fetchSamples();
    return () => {
      canvas.removeEventListener('wheel', wheel);
      detach();
    };
  }, [studio]);

  // Wait for account session once, then handle `?import=<url>` if present or restore the user's last edited character & look.
  useEffect(() => {
    if (account.session === 'loading') return;
    const userId = account.user?.id ?? null;
    studio.setActiveUser(userId);
    if (bootedRef.current) return;
    bootedRef.current = true;
    const importReq = parseImportParams(window.location.search);
    if (!importReq) {
      void studio.restoreLastWork(userId);
      return;
    }
    try {
      window.history.replaceState(null, '', stripImportParams(window.location.href));
    } catch {
      // ignore history errors in restricted frames
    }
    void (async () => {
      try {
        if (importReq.target === 'look') {
          await studio.restoreLastWork(userId);
          const { blob, name } = await fetchImportFile(importReq.url);
          const file = new File([blob], name, { type: blob.type });
          if (studio.getSnapshot().model) await studio.addLookFromLayers([file]);
          else await studio.loadLayered([file]);
          return;
        }
        studio.say(t('agentSplit.importing'));
        const { blob, name } = await fetchImportFile(importReq.url);
        const file = new File([blob], name, { type: blob.type });
        await studio.loadLayered([file]);
      } catch (e) {
        studio.say(`${t('failed')}: ${(e as Error).message}`);
        if (!studio.getSnapshot().model) await studio.restoreLastWork(userId);
      }
    })();
  }, [studio, account.session, account.user?.id]);

  // theme follows the studio state (Lobe UI reads `data-theme` on any ancestor)
  useEffect(() => {
    document.documentElement.dataset.theme = s.theme;
    document.documentElement.style.colorScheme = s.theme;
  }, [s.theme]);

  useEffect(() => {
    document.documentElement.lang = s.lang === 'zh' ? 'zh-CN' : s.lang;
  }, [s.lang]);

  useEffect(() => {
    if (s.message) toast.info(s.message.text);
  }, [s.message]);

  // closing or reloading with a model that was never exported loses it: let the browser ask first
  useEffect(() => {
    if (!s.unsaved) return;
    const leave = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [s.unsaved]);

  // drag & drop
  useEffect(() => {
    let depth = 0;
    const over = (e: DragEvent) => e.preventDefault();
    const enter = (e: DragEvent) => { e.preventDefault(); depth++; setDragging(true); };
    const leave = () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void studio.loadFiles([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [studio]);

  return (
    <div className={styles.root} data-lang={s.lang} data-sheet={sheet ?? ''} data-stage={s.stageBg} data-theme={s.theme}>
      <canvas
        className={styles.stage}
        style={{ visibility: s.loading ? "hidden" : "visible", cursor: s.explode ? 'grab' : undefined }}
        id="stage"
        onContextMenu={(e) => e.preventDefault()}
        onDoubleClick={() => { if (s.explode) studio.resetOrbit(); }}
        onPointerDown={(e) => studio.onPointerDown(e.nativeEvent)}
        onPointerLeave={studio.onPointerLeave}
        onPointerCancel={(e) => studio.onPointerUp(e.nativeEvent)}
        onPointerMove={(e) => studio.onPointerMove(e.nativeEvent)}
        onPointerUp={(e) => studio.onPointerUp(e.nativeEvent)}
        ref={canvasRef}
      />
      <ExplodeOverlay />
      {s.loading && <StageSkeleton />}
      {s.bubble && (
        <div data-testid="touch-bubble" key={s.bubble.key} style={{ background: 'var(--lobe-color-bg-elevated, #fffe)', border: '1px solid var(--lobe-color-border-secondary, #8884)', borderRadius: 14, bottom: '12%', boxShadow: '0 4px 16px #0003', fontSize: 14, left: '50%', maxWidth: 'min(320px, 70vw)', padding: '8px 14px', pointerEvents: 'none', position: 'absolute', transform: 'translateX(-50%)', zIndex: 5 }}>
          {s.bubble.text}
        </div>
      )}
      <LeftPanel />
      <TopBar />
      <ExplodePanel />
      <ExplodeGizmo />
      <RightPanel />
      <div className={styles.dock} data-dock="">
        <Button icon={UserRound} onClick={() => toggle('left')} shape={'round'} variant={sheet === 'left' ? 'primary' : 'outline'}>{t('dock.control')}</Button>
        {sheet && <Button aria-label="close" icon={X} onClick={() => setSheet(null)} shape={'round'} />}
        <Button icon={SlidersHorizontal} onClick={() => toggle('right')} shape={'round'} variant={sheet === 'right' ? 'primary' : 'outline'}>{t('dock.params')}</Button>
      </div>
      <SplitInspector />
      <UnsavedPrompt />
      <ToastHost position={'bottom'} />
      {dragging && <div className={styles.drop}>{t('dropHint')}</div>}
    </div>
  );
}

export function App({ slots = {} }: { slots?: EditorSlots }) {
  const studio = useMemo(() => new Studio(), []);
  return (
    <LazyMotion features={domAnimation} strict={false}>
      <ConfigProvider motion={m}>
        <StudioProvider studio={studio}>
          <AccountProvider>
            <SlotsProvider value={slots}>
              <Shell studio={studio} />
            </SlotsProvider>
          </AccountProvider>
        </StudioProvider>
      </ConfigProvider>
    </LazyMotion>
  );
}

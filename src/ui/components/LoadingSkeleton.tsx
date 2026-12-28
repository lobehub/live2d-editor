import { Flexbox, Skeleton } from '@lobehub/ui';

import { useSnapshot } from '../store.tsx';
import { styles } from '../styles.ts';
import { PanelBlock } from './PanelBlock.tsx';

/** true only on initial cold boot before any model is on stage; switching characters or historical versions keeps panels mounted */
export function useBooting(): boolean {
  const s = useSnapshot();
  return s.loading && !s.model;
}

function Grid({ cells }: { cells: number }) {
  return (
    <Flexbox gap={6} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
      {Array.from({ length: cells }, (_, i) => <Skeleton height={28} key={i} radius={6} />)}
    </Flexbox>
  );
}

const TOPBAR_PILLS = [64, 78, 64, 68, 68, 72, 82];

/** the top toolbar while loading: pill placeholders matching the rounded action buttons */
export function TopBarSkeleton() {
  return (
    <Flexbox className={styles.top} data-testid="topbar-skeleton" data-top="" horizontal>
      {TOPBAR_PILLS.map((w, i) => (
        <PanelBlock key={i} padding={3} style={{ borderRadius: 999 }}>
          <Skeleton height={20} radius={999} width={w} />
        </PanelBlock>
      ))}
    </Flexbox>
  );
}

/** the left panel while loading: the character card, the tabs, two sections of buttons and the hint block */
export function LeftSkeleton() {
  return (
    <Flexbox data-testid="left-skeleton" gap={8}>
      <PanelBlock padding={8}>
        <Flexbox align={'center'} gap={8} horizontal>
          <Skeleton.Avatar size={40} />
          <Skeleton.Text rows={2} width={['60%', '30%']} />
        </Flexbox>
      </PanelBlock>
      <PanelBlock padding={4}><Skeleton height={32} radius={8} /></PanelBlock>
      <PanelBlock gap={8} padding={12}><Skeleton.Text rows={1} width={'30%'} /><Grid cells={6} /></PanelBlock>
      <PanelBlock gap={8} padding={12}><Skeleton.Text rows={1} width={'30%'} /><Grid cells={6} /></PanelBlock>
      <PanelBlock padding={'10px 12px'}><Skeleton.Text rows={2} width={['88%', '64%']} /></PanelBlock>
    </Flexbox>
  );
}

const RIGHT_GROUPS = [3, 2, 2];

/** the right panel while loading: tabs bar, reset bar and parameter slider groups */
export function RightSkeleton() {
  return (
    <Flexbox data-testid="right-skeleton" gap={8}>
      <PanelBlock className={styles.sticky} padding={4}><Skeleton height={32} radius={8} /></PanelBlock>
      <PanelBlock align={'center'} horizontal justify={'space-between'} padding={'8px 12px'}>
        <Skeleton.Text rows={1} width={'48%'} />
        <Skeleton height={24} radius={6} style={{ flex: 'none' }} width={52} />
      </PanelBlock>
      {RIGHT_GROUPS.map((rows, g) => (
        <PanelBlock gap={8} key={g} padding={12}>
          <Skeleton.Text rows={1} width={'35%'} />
          {Array.from({ length: rows }, (_, i) => (
            <Flexbox gap={6} key={i}>
              <Skeleton.Text rows={1} width={'50%'} />
              <Skeleton height={8} radius={4} />
            </Flexbox>
          ))}
        </PanelBlock>
      ))}
    </Flexbox>
  );
}

export function StageSkeleton() {
  return (
    <div data-testid="stage-skeleton" style={{ alignItems: 'center', display: 'flex', inset: 0, justifyContent: 'center', pointerEvents: 'none', position: 'absolute' }}>
      <img alt="" aria-hidden="true" className="stage-loading-silhouette" src={import.meta.env.BASE_URL + 'stage-loading-girl.png'} style={{ filter: 'grayscale(1)', height: 'min(68vh, 560px)', maxWidth: '70vw', objectFit: 'contain', opacity: .18, width: 'auto', maskImage: 'linear-gradient(transparent, black 12%, black 85%, transparent)' }} />
      <style>{`@keyframes stage-silhouette-breathe { 50% { opacity: .1; } } .stage-loading-silhouette { animation: stage-silhouette-breathe 2.8s ease-in-out infinite; } @media (prefers-reduced-motion: reduce) { .stage-loading-silhouette { animation: none; } }`}</style>
    </div>
  );
}

import { Flexbox, Skeleton, Text } from '@lobehub/ui';
import { Loader2 } from 'lucide-react';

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

const TOPBAR_ISLANDS = [
  [58, 58, 76, 24, 24, 24, 24],
  [54, 62, 82],
  [24, 24, 58],
];

/** the top toolbar while loading: three floating island placeholders matching the grouped top bar */
export function TopBarSkeleton() {
  return (
    <Flexbox className={styles.top} data-testid="topbar-skeleton" data-top="" horizontal>
      {TOPBAR_ISLANDS.map((widths, idx) => (
        <div className={styles.topIsland} key={idx}>
          {widths.map((w, i) => (
            <Skeleton height={22} key={i} radius={999} width={w} />
          ))}
        </div>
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

const SPLIT_SKELETON_ROWS = [
  ['52%', '32%'],
  ['68%', '36%'],
  ['46%', '30%'],
  ['60%', '34%'],
];

/** the split tab while saved split layers or session state are loading: progress hint + header, actions, tier bar and layer row placeholders */
export function SplitSkeleton({
  label,
  progress,
  showHeader = true,
  testId = 'split-skeleton',
}: {
  label?: string;
  progress?: { done: number; total: number } | null;
  showHeader?: boolean;
  testId?: string;
}) {
  const hasProgress = !!progress && progress.total > 0;
  const pct = hasProgress ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  return (
    <Flexbox data-testid={testId} gap={12}>
      {label && (
        <Flexbox gap={6}>
          <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
            <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
              <Loader2 className="spin" size={13} style={{ flex: 'none', opacity: 0.72 }} />
              <Text ellipsis fontSize={12} type={'secondary'}>{label}</Text>
            </Flexbox>
            {hasProgress && (
              <Text
                data-testid="split-loading-count"
                fontSize={12}
                style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }}
                type={'secondary'}
              >
                {progress.done}/{progress.total}
              </Text>
            )}
          </Flexbox>
          {hasProgress && (
            <div
              style={{
                background: 'var(--lobe-color-fill-tertiary, rgba(128,128,128,.2))',
                borderRadius: 999,
                height: 4,
                overflow: 'hidden',
                width: '100%',
              }}
            >
              <div
                style={{
                  background: 'var(--lobe-color-primary, #fff)',
                  borderRadius: 999,
                  height: '100%',
                  transition: 'width 200ms ease',
                  width: `${Math.max(6, pct)}%`,
                }}
              />
            </div>
          )}
        </Flexbox>
      )}
      {showHeader && (
        <Flexbox align={'center'} gap={10} horizontal>
          <Skeleton height={56} radius={6} style={{ flex: 'none' }} width={42} />
          <Skeleton.Text rows={2} width={['72%', '46%']} />
        </Flexbox>
      )}
      <Grid cells={2} />
      <Skeleton height={28} radius={6} />
      <Skeleton height={30} radius={6} />
      <Flexbox gap={8}>
        <Skeleton.Text rows={1} width={'24%'} />
        {SPLIT_SKELETON_ROWS.map((widths, i) => (
          <Flexbox align={'center'} gap={8} horizontal key={i}>
            <Skeleton height={40} radius={6} style={{ flex: 'none' }} width={40} />
            <Skeleton.Text rows={2} width={widths} />
          </Flexbox>
        ))}
      </Flexbox>
    </Flexbox>
  );
}

const VERSION_SKELETON_META_WIDTHS = ['92%', '76%'];

/** version history rows while loading: thumbnail, version/meta lines and open/more action placeholders */
export function VersionListSkeleton({ count = 2 }: { count?: number }) {
  const rows = VERSION_SKELETON_META_WIDTHS.slice(0, Math.max(1, count));
  return (
    <Flexbox aria-busy="true" data-testid="versions-skeleton" gap={8}>
      {rows.map((metaW, i) => (
        <Flexbox
          align={'center'}
          gap={10}
          horizontal
          key={i}
          style={{ borderBottom: '1px solid rgba(128,128,128,.2)', paddingBottom: 8 }}
        >
          <Skeleton height={56} radius={6} style={{ flex: 'none' }} width={42} />
          <Flexbox flex={1} gap={6} style={{ minWidth: 0 }}>
            <Flexbox align={'center'} gap={6} horizontal>
              <Skeleton height={16} radius={4} style={{ flex: 'none' }} width={28} />
              {i === 0 && <Skeleton height={18} radius={4} style={{ flex: 'none' }} width={36} />}
            </Flexbox>
            <Skeleton height={12} radius={4} width={metaW} />
          </Flexbox>
          <Skeleton height={24} radius={6} style={{ flex: 'none' }} width={48} />
          <Skeleton height={24} radius={6} style={{ flex: 'none' }} width={24} />
        </Flexbox>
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

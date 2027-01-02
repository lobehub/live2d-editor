import { Flexbox, Skeleton, Text } from '@lobehub/ui';
import { Loader2 } from 'lucide-react';

import stageSilhouette from '../assets/stage-loading-silhouette.webp?inline';
import { t } from '../i18n.ts';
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
  [24, 24, 24, 24, 24, 24, 24],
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

export function StageSkeleton() {
  const s = useSnapshot();
  const loading = s.stageLoading;
  const isDarkStage = s.stageBg === 'dark' || (s.stageBg === 'grid' && s.theme === 'dark');
  const isGreenStage = s.stageBg === 'green';
  const baseTone = isGreenStage
    ? 'rgba(255, 255, 255, 0.16)'
    : isDarkStage
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(15, 23, 42, 0.08)';
  const shimmerTone = isGreenStage
    ? 'rgba(255, 255, 255, 0.34)'
    : isDarkStage
      ? 'rgba(255, 255, 255, 0.22)'
      : 'rgba(15, 23, 42, 0.19)';
  const pillBg = isDarkStage ? 'rgba(14, 18, 28, 0.72)' : 'rgba(255, 255, 255, 0.84)';
  const pillBorder = isDarkStage ? 'rgba(255, 255, 255, 0.12)' : 'rgba(15, 23, 42, 0.12)';
  const pillColor = isDarkStage ? 'rgba(241, 245, 249, 0.9)' : 'rgba(15, 23, 42, 0.88)';
  const pillTrack = isDarkStage ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.12)';

  const hasProgress = !!loading && loading.total > 0;
  const pct = hasProgress ? Math.min(100, Math.round((loading.done / loading.total) * 100)) : 0;
  const label = loading?.phase === 'build'
    ? t('stage.building')
    : loading?.name
      ? t('stage.loadingNamed').replace('{name}', loading.name)
      : t('stage.loading');

  return (
    <div
      data-stage-tone={isDarkStage ? 'dark' : 'light'}
      data-testid="stage-skeleton"
      style={{
        alignItems: 'center',
        display: 'flex',
        flexDirection: 'column',
        gap: 14,
        inset: 0,
        justifyContent: 'center',
        pointerEvents: 'none',
        position: 'absolute',
      }}
    >
      <div
        style={{
          alignItems: 'center',
          display: 'flex',
          justifyContent: 'center',
          maskImage: 'linear-gradient(to bottom, #000 0%, #000 84%, transparent 100%)',
          WebkitMaskImage: 'linear-gradient(to bottom, #000 0%, #000 84%, transparent 100%)',
        }}
      >
        <div
          aria-hidden="true"
          className="stage-loading-silhouette"
          data-testid="stage-skeleton-silhouette"
          style={{
            aspectRatio: '852 / 1846',
            backgroundColor: baseTone,
            backgroundImage: `linear-gradient(110deg, transparent 22%, ${shimmerTone} 50%, transparent 78%)`,
            backgroundRepeat: 'no-repeat',
            backgroundSize: '220% 100%',
            height: 'min(62vh, 500px)',
            maskImage: `url("${stageSilhouette}")`,
            maskPosition: 'center',
            maskRepeat: 'no-repeat',
            maskSize: 'contain',
            maxWidth: '58vw',
            WebkitMaskImage: `url("${stageSilhouette}")`,
            WebkitMaskPosition: 'center',
            WebkitMaskRepeat: 'no-repeat',
            WebkitMaskSize: 'contain',
          }}
        />
      </div>
      <div
        data-testid="stage-skeleton-status"
        style={{
          backdropFilter: 'blur(12px)',
          background: pillBg,
          border: `1px solid ${pillBorder}`,
          borderRadius: 12,
          boxShadow: isDarkStage ? '0 8px 24px rgba(0, 0, 0, 0.32)' : '0 8px 24px rgba(15, 23, 42, 0.1)',
          color: pillColor,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          maxWidth: 'min(280px, 72vw)',
          minWidth: 180,
          padding: '8px 12px',
          WebkitBackdropFilter: 'blur(12px)',
        }}
      >
        <div style={{ alignItems: 'center', display: 'flex', gap: 8, justifyContent: 'space-between' }}>
          <div style={{ alignItems: 'center', display: 'flex', gap: 6, minWidth: 0 }}>
            <Loader2 className="spin" size={13} style={{ flex: 'none', opacity: 0.78 }} />
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                lineHeight: 1.3,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {label}
            </span>
          </div>
          {hasProgress && (
            <span
              data-testid="stage-loading-count"
              style={{ flex: 'none', fontSize: 11, fontVariantNumeric: 'tabular-nums', opacity: 0.7 }}
            >
              {loading.done}/{loading.total}
            </span>
          )}
        </div>
        {hasProgress && (
          <div style={{ background: pillTrack, borderRadius: 999, height: 3, overflow: 'hidden', width: '100%' }}>
            <div
              style={{
                background: 'var(--lobe-color-primary, currentColor)',
                borderRadius: 999,
                height: '100%',
                transition: 'width 150ms ease',
                width: `${Math.max(4, pct)}%`,
              }}
            />
          </div>
        )}
      </div>
      <style>{`
        @keyframes stage-silhouette-shimmer {
          0% { background-position: 140% 0; }
          100% { background-position: -80% 0; }
        }
        .stage-loading-silhouette {
          animation: stage-silhouette-shimmer 1.85s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .stage-loading-silhouette { animation: none; background-image: none; }
        }
      `}</style>
    </div>
  );
}

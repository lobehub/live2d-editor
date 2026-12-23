import { Flexbox, Skeleton } from '@lobehub/ui';

import { useSnapshot } from '../store.tsx';
import { PanelBlock } from './PanelBlock.tsx';

/** true while the first character is being put on the stage: panels and stage show placeholders instead of empty states */
export function useBooting(): boolean {
  const { loading, model } = useSnapshot();
  return loading && !model;
}

function Grid({ cells }: { cells: number }) {
  return (
    <Flexbox gap={6} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
      {Array.from({ length: cells }, (_, i) => <Skeleton height={28} key={i} radius={6} />)}
    </Flexbox>
  );
}

/** the left panel while loading: the character card, the tabs and two sections of buttons */
export function LeftSkeleton() {
  return (
    <Flexbox data-testid="left-skeleton" gap={8}>
      <PanelBlock padding={8}>
        <Flexbox align={'center'} gap={8} horizontal>
          <Skeleton.Avatar size={40} />
          <Skeleton.Text rows={2} width={['60%', '30%']} />
        </Flexbox>
      </PanelBlock>
      <PanelBlock padding={4}><Skeleton height={28} radius={8} /></PanelBlock>
      <PanelBlock gap={8} padding={12}><Skeleton.Text rows={1} width={'30%'} /><Grid cells={6} /></PanelBlock>
      <PanelBlock gap={8} padding={12}><Skeleton.Text rows={1} width={'30%'} /><Grid cells={6} /></PanelBlock>
    </Flexbox>
  );
}

/** the right panel while loading: parameter sliders */
export function RightSkeleton() {
  return (
    <Flexbox data-testid="right-skeleton" gap={8}>
      {Array.from({ length: 3 }, (_, g) => (
        <PanelBlock gap={10} key={g} padding={12}>
          <Skeleton.Text rows={1} width={'35%'} />
          {Array.from({ length: 3 }, (_, i) => (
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

/** the stage while loading: a character-shaped silhouette in the middle */
export function StageSkeleton() {
  return (
    <div data-testid="stage-skeleton" style={{ alignItems: 'center', display: 'flex', inset: 0, justifyContent: 'center', pointerEvents: 'none', position: 'absolute' }}>
      <Flexbox align={'center'} gap={10}>
        <img alt="" aria-hidden="true" className="stage-loading-silhouette" src={import.meta.env.BASE_URL + 'stage-loading-girl.jpg'} style={{ filter: 'grayscale(1)', height: 'min(68vh, 560px)', maxWidth: '70vw', objectFit: 'contain', opacity: .18, width: 'auto', maskImage: 'linear-gradient(transparent, black 12%, black 85%, transparent)' }} />
        <style>{`@keyframes stage-silhouette-breathe { 50% { opacity: .1; } } .stage-loading-silhouette { animation: stage-silhouette-breathe 2.8s ease-in-out infinite; } @media (prefers-reduced-motion: reduce) { .stage-loading-silhouette { animation: none; } }`}</style>
        <Skeleton.Text rows={1} width={120} />
      </Flexbox>
    </div>
  );
}

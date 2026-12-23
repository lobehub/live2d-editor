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
        <svg aria-hidden="true" className="stage-loading-silhouette" viewBox="0 0 280 430" style={{ color: 'var(--ant-color-fill-tertiary, rgba(128,128,128,.14))', height: 'min(56vh, 460px)', maxWidth: '70vw', width: 'auto' }}>
          <path fill="currentColor" d="M140 18 C92 18 73 53 73 100 C73 150 62 192 48 225 Q64 231 78 219 L76 241 Q94 240 104 224 L96 278 Q77 306 62 335 Q140 362 218 335 Q203 306 184 278 L176 224 Q186 240 204 241 L202 219 Q216 231 232 225 C218 192 207 150 207 100 C207 53 188 18 140 18 Z M117 348 L115 412 Q123 422 134 414 L138 352 Z M142 352 L146 414 Q157 422 165 412 L163 348 Z" />
        </svg>
        <style>{`@keyframes stage-silhouette-breathe { 50% { opacity: .55; } } .stage-loading-silhouette { animation: stage-silhouette-breathe 2.8s ease-in-out infinite; } @media (prefers-reduced-motion: reduce) { .stage-loading-silhouette { animation: none; } }`}</style>
        <Skeleton.Text rows={1} width={120} />
      </Flexbox>
    </div>
  );
}

import styles from './StageLoading.module.css';
import portrait from './kimi-loading.webp';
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

export function StageSkeleton() {
  return (
    <div aria-hidden className={styles.stage} data-testid="stage-skeleton">
      <div className={styles.scene}>
        <svg viewBox="0 0 400 500">
          <defs>
            <path id="stage-star" d="M0 -12 Q1 -1 9 0 Q1 1 0 12 Q-1 1 -9 0 Q-1 -1 0 -12" />
          </defs>
          <g fill="none" stroke="#cbc4ff" strokeOpacity=".35">
            <ellipse cx="200" cy="454" rx="162" ry="22" />
            <ellipse cx="200" cy="454" rx="145" ry="17" />
            <path d="M48 333V195a152 152 0 0 1 304 0v138" />
          </g>
          <g fill="#e5deff">
            {[[48,191],[322,106],[375,269],[78,366],[310,396],[94,82],[25,291],[344,171]].map(([x,y], i) => (
              <use href="#stage-star" key={x} transform={`translate(${x} ${y}) scale(${i % 2 ? 1 : .55})`} />
            ))}
          </g>
        </svg>
        <img alt="" src={portrait} />
      </div>
      <Skeleton height={5} radius={4} width={110} />
    </div>
  );
}

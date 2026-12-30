import { Flexbox, Progress } from '@lobehub/ui';
import { Loader2 } from 'lucide-react';

export interface VoiceProgressMetrics {
  complete: boolean;
  done: number;
  indeterminate: boolean;
  percent: number;
  total: number;
}

export function voiceProgressMetrics(done: number, total: number): VoiceProgressMetrics {
  if (total <= 0) {
    return { complete: false, done: 0, indeterminate: true, percent: 0, total: 0 };
  }
  const clampedDone = Math.max(0, Math.min(total, done));
  const percent = Math.round((clampedDone / total) * 100);
  return {
    complete: clampedDone >= total,
    done: clampedDone,
    indeterminate: false,
    percent,
    total,
  };
}

export interface VoiceProgressBarProps {
  done: number;
  label: string;
  testId?: string;
  total: number;
}

export function VoiceProgressBar({ done, label, testId, total }: VoiceProgressBarProps) {
  const m = voiceProgressMetrics(done, total);
  return (
    <div data-testid={testId} role="status">
      <Progress
        format={() => (m.indeterminate ? '…' : `${m.done} / ${m.total} · ${m.percent}%`)}
        label={
          <Flexbox align={'center'} gap={6} horizontal>
            {!m.complete && <Loader2 className="spin" size={13} style={{ flex: 'none' }} />}
            <span>{label}</span>
          </Flexbox>
        }
        percent={m.percent}
        showStatusIcon={false}
        size={'middle'}
        status={m.complete ? 'success' : 'active'}
      />
    </div>
  );
}

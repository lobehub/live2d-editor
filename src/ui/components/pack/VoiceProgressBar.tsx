import { Button, Flexbox, Progress, Text } from '@lobehub/ui';
import { Loader2, Square } from 'lucide-react';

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
  cancelLabel?: string;
  canceling?: boolean;
  detail?: string;
  done: number;
  label: string;
  onCancel?: () => void;
  testId?: string;
  total: number;
}

export function VoiceProgressBar({ cancelLabel, canceling, detail, done, label, onCancel, testId, total }: VoiceProgressBarProps) {
  const m = voiceProgressMetrics(done, total);
  return (
    <Flexbox data-testid={testId} gap={4} role="status">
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
      {(detail || (onCancel && !m.complete)) && (
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text
            data-testid={testId ? `${testId}-detail` : undefined}
            fontSize={11}
            style={{ fontVariantNumeric: 'tabular-nums', minWidth: 0 }}
            type={'secondary'}
          >
            {detail ?? ''}
          </Text>
          {onCancel && !m.complete && (
            <Button
              data-testid={testId ? `${testId}-cancel` : undefined}
              disabled={canceling}
              icon={Square}
              onClick={onCancel}
              size={'small'}
              variant={'text'}
            >
              {cancelLabel ?? 'Stop'}
            </Button>
          )}
        </Flexbox>
      )}
    </Flexbox>
  );
}

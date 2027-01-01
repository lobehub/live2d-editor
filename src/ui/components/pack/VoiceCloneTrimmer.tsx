import { ActionIcon, Button, Flexbox, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { AudioWaveform, Film, Play, Sparkles, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  CLONE_HARD_MIN_SEC,
  CLONE_MAX_CLIP_SEC,
  CLONE_MIN_RECOMMENDED_SEC,
  type ClipRange,
  type DecodedCloneAudio,
  clampClipRange,
  estimateCloneWavBytes,
  formatClipTime,
} from '../../../lib/voiceCloneAudio.ts';
import { t } from '../../i18n.ts';

const styles = createStaticStyles(({ css, cssVar }) => ({
  bar: css`
    flex: 1;
    min-width: 1px;
    border-radius: 1px;
    transition: background-color 0.1s ease;
  `,
  bars: css`
    pointer-events: none;

    display: flex;
    gap: 1px;
    align-items: center;

    width: 100%;
    height: 100%;
    padding: 6px 4px;
  `,
  box: css`
    display: flex;
    flex-direction: column;
    gap: 6px;

    padding: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
  `,
  handle: css`
    position: absolute;
    z-index: 3;
    top: 0;
    bottom: 0;
    transform: translateX(-50%);

    display: flex;
    align-items: center;
    justify-content: center;

    width: 14px;
    cursor: ew-resize;
  `,
  handleGrip: css`
    width: 4px;
    height: 24px;
    border-radius: 2px;
    background: ${cssVar.colorPrimary};
    box-shadow: 0 0 0 1px ${cssVar.colorBgContainer};
  `,
  playhead: css`
    pointer-events: none;

    position: absolute;
    z-index: 2;
    top: 0;
    bottom: 0;

    width: 2px;

    background: ${cssVar.colorPrimaryActive};
  `,
  selection: css`
    position: absolute;
    z-index: 1;
    top: 0;
    bottom: 0;

    border-inline: 1.5px solid ${cssVar.colorPrimary};

    background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, transparent);
    cursor: grab;

    &:active {
      cursor: grabbing;
    }
  `,
  waveform: css`
    position: relative;

    overflow: hidden;

    height: 56px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusSM};

    background: ${cssVar.colorBgContainer};

    user-select: none;
    touch-action: none;
  `,
}));

type DragMode = 'move' | 'start' | 'end';

export interface VoiceCloneTrimmerProps {
  audio: DecodedCloneAudio;
  disabled?: boolean;
  minRecommendedSec?: number;
  onChange: (next: ClipRange) => void;
  onClear: () => void;
  range: ClipRange;
}

const formatKb = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;

export function VoiceCloneTrimmer({
  audio,
  disabled,
  minRecommendedSec = CLONE_MIN_RECOMMENDED_SEC,
  onChange,
  onClear,
  range,
}: VoiceCloneTrimmerProps) {
  const waveRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    mode: DragMode;
    originClientX: number;
    originRange: ClipRange;
  } | null>(null);
  const playbackRef = useRef<{
    ctx: AudioContext;
    rafId: number;
    source: AudioBufferSourceNode;
  } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState<number | null>(null);

  const stopPlayback = () => {
    const active = playbackRef.current;
    if (!active) return;
    playbackRef.current = null;
    cancelAnimationFrame(active.rafId);
    try {
      active.source.stop();
    } catch {
      // already stopped
    }
    void active.ctx.close().catch(() => {});
    setPlaying(false);
    setPlayheadSec(null);
  };

  useEffect(() => stopPlayback, [audio]);

  const togglePlay = () => {
    if (playing) {
      stopPlayback();
      return;
    }
    const AudioCtx =
      (globalThis as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext })
        .AudioContext ??
      (globalThis as unknown as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const source = ctx.createBufferSource();
    source.buffer = audio.buffer;
    source.connect(ctx.destination);

    const startOffset = Math.max(0, Math.min(audio.durationSec, range.startSec));
    const clipDuration = Math.max(0.1, Math.min(audio.durationSec - startOffset, range.endSec - range.startSec));
    const startedAt = ctx.currentTime;

    source.onended = () => {
      if (playbackRef.current?.source === source) stopPlayback();
    };
    source.start(0, startOffset, clipDuration);
    setPlaying(true);
    setPlayheadSec(startOffset);

    const tick = () => {
      if (!playbackRef.current || playbackRef.current.source !== source) return;
      const elapsed = ctx.currentTime - startedAt;
      if (elapsed >= clipDuration) {
        stopPlayback();
        return;
      }
      setPlayheadSec(startOffset + elapsed);
      playbackRef.current.rafId = requestAnimationFrame(tick);
    };
    const rafId = requestAnimationFrame(tick);
    playbackRef.current = { ctx, rafId, source };
  };

  const beginDrag = (mode: DragMode, e: React.PointerEvent) => {
    if (disabled) return;
    e.stopPropagation();
    stopPlayback();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      originClientX: e.clientX,
      originRange: range,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    const el = waveRef.current;
    if (!drag || !el || audio.durationSec <= 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;

    const deltaSec = ((e.clientX - drag.originClientX) / rect.width) * audio.durationSec;
    const minSpan = Math.min(CLONE_HARD_MIN_SEC, audio.durationSec);
    const maxSpan = Math.min(CLONE_MAX_CLIP_SEC, audio.durationSec);

    if (drag.mode === 'move') {
      const span = drag.originRange.endSec - drag.originRange.startSec;
      const nextStart = Math.max(0, Math.min(audio.durationSec - span, drag.originRange.startSec + deltaSec));
      onChange({ endSec: nextStart + span, startSec: nextStart });
      return;
    }

    if (drag.mode === 'start') {
      const maxStart = drag.originRange.endSec - minSpan;
      const minStart = Math.max(0, drag.originRange.endSec - maxSpan);
      const nextStart = Math.max(minStart, Math.min(maxStart, drag.originRange.startSec + deltaSec));
      onChange(clampClipRange({ endSec: drag.originRange.endSec, startSec: nextStart }, audio.durationSec));
      return;
    }

    const minEnd = drag.originRange.startSec + minSpan;
    const maxEnd = Math.min(audio.durationSec, drag.originRange.startSec + maxSpan);
    const nextEnd = Math.max(minEnd, Math.min(maxEnd, drag.originRange.endSec + deltaSec));
    onChange(clampClipRange({ endSec: nextEnd, startSec: drag.originRange.startSec }, audio.durationSec));
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const duration = Math.max(0.01, audio.durationSec);
  const startPct = (range.startSec / duration) * 100;
  const endPct = (range.endSec / duration) * 100;
  const clipSec = Math.max(0, range.endSec - range.startSec);
  const estBytes = estimateCloneWavBytes(clipSec);
  const isAtRecommended =
    Math.abs(range.startSec - audio.recommendedRange.startSec) < 0.2 &&
    Math.abs(range.endSec - audio.recommendedRange.endSec) < 0.2;
  const isShort = clipSec + 0.05 < minRecommendedSec;

  return (
    <div className={styles.box} data-testid="voice-clone-trimmer">
      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
        <Flexbox align={'center'} gap={6} horizontal style={{ flex: 1, minWidth: 0 }}>
          {audio.isVideo ? (
            <Film size={13} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
          ) : (
            <AudioWaveform size={13} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
          )}
          <Text ellipsis={{ rows: 1 }} fontSize={12} style={{ flex: 1, minWidth: 0 }} weight={500}>
            {audio.fileName}
          </Text>
          <Text fontSize={11} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
            {formatClipTime(audio.durationSec)}
          </Text>
        </Flexbox>
        <ActionIcon
          disabled={disabled}
          icon={X}
          onClick={() => {
            stopPlayback();
            onClear();
          }}
          size={'small'}
          title={t('pack.remove')}
        />
      </Flexbox>

      <div
        className={styles.waveform}
        onPointerCancel={endDrag}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        ref={waveRef}
      >
        <div className={styles.bars}>
          {audio.peaks.map((peak, idx) => {
            const pct = ((idx + 0.5) / audio.peaks.length) * 100;
            const inRange = pct >= startPct && pct <= endPct;
            return (
              <div
                className={styles.bar}
                key={idx}
                style={{
                  background: inRange ? cssVar.colorPrimary : cssVar.colorTextQuaternary,
                  height: `${Math.max(10, Math.round(peak * 88))}%`,
                  opacity: inRange ? 0.9 : 0.45,
                }}
              />
            );
          })}
        </div>

        <div
          className={styles.selection}
          onPointerDown={(e) => beginDrag('move', e)}
          style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }}
        />

        <div
          aria-label="Clip start"
          aria-valuemax={Math.round(audio.durationSec * 10) / 10}
          aria-valuemin={0}
          aria-valuenow={Math.round(range.startSec * 10) / 10}
          className={styles.handle}
          onPointerDown={(e) => beginDrag('start', e)}
          role="slider"
          style={{ left: `${startPct}%` }}
        >
          <div className={styles.handleGrip} />
        </div>

        <div
          aria-label="Clip end"
          aria-valuemax={Math.round(audio.durationSec * 10) / 10}
          aria-valuemin={0}
          aria-valuenow={Math.round(range.endSec * 10) / 10}
          className={styles.handle}
          onPointerDown={(e) => beginDrag('end', e)}
          role="slider"
          style={{ left: `${endPct}%` }}
        >
          <div className={styles.handleGrip} />
        </div>

        {playheadSec !== null && (
          <div
            className={styles.playhead}
            style={{ left: `${Math.max(0, Math.min(100, (playheadSec / duration) * 100))}%` }}
          />
        )}
      </div>

      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} wrap={'wrap'}>
        <Flexbox align={'center'} gap={4} horizontal>
          <Button
            data-testid="clone-preview-play"
            disabled={disabled}
            icon={playing ? Square : Play}
            onClick={togglePlay}
            size={'small'}
          >
            {playing ? t('pack.cloneStop') : t('pack.clonePreview')}
          </Button>
          {!isAtRecommended && (
            <Button
              data-testid="clone-auto-clip"
              disabled={disabled}
              icon={Sparkles}
              onClick={() => {
                stopPlayback();
                onChange(audio.recommendedRange);
              }}
              size={'small'}
              type={'text'}
            >
              {t('pack.cloneAutoClip')}
            </Button>
          )}
        </Flexbox>
        <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
          {`${formatClipTime(range.startSec)}–${formatClipTime(range.endSec)} · ${clipSec.toFixed(1)}s · ${formatKb(estBytes)}`}
        </Text>
      </Flexbox>

      {isShort && (
        <Text fontSize={11} style={{ color: cssVar.colorWarning }}>
          {audio.durationSec + 0.05 < minRecommendedSec
            ? t('pack.cloneSourceShort')
            : t('pack.cloneRangeShort')}
        </Text>
      )}
    </div>
  );
}

import { ActionIcon, Button, Flexbox, Segmented, Tag, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { AudioWaveform, Film, Mic, Play, RotateCcw, Sparkles, Square, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  CLONE_HARD_MIN_SEC,
  CLONE_MAX_CLIP_SEC,
  CLONE_MIN_RECOMMENDED_SEC,
  type ClipRange,
  type DecodedCloneAudio,
  type SignalGrade,
  analyzeCloneClipQuality,
  clampClipRange,
  estimateCloneWavBytes,
  formatClipTime,
  normalizePeak,
} from '../../../lib/voiceCloneAudio.ts';
import { t } from '../../i18n.ts';
import { scanSweep, stageEnter } from './voiceStudioMotion.ts';

const QUICK_SPANS = [15, 20, 30] as const;

const styles = createStaticStyles(({ css, cssVar }) => ({
  bar: css`
    flex: 1;
    min-width: 1px;
    border-radius: 1.5px;
    transition: background-color 120ms ease, opacity 120ms ease;
  `,
  bars: css`
    pointer-events: none;

    display: flex;
    gap: 2px;
    align-items: center;

    width: 100%;
    height: 100%;
    padding: 12px 8px;
  `,
  box: css`
    display: flex;
    flex-direction: column;
    gap: 8px;

    padding: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
  `,
  ctrlBar: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding: 8px 12px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  daw: css`
    overflow: hidden;
    display: flex;
    flex-direction: column;

    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorBgContainer};
    animation: ${stageEnter} 200ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  dragTip: css`
    pointer-events: none;

    position: absolute;
    top: 6px;
    transform: translateX(-50%);

    padding: 2px 6px;
    border: 1px solid ${cssVar.colorPrimary};
    border-radius: 4px;

    background: ${cssVar.colorBgElevated};
    font-family: ${cssVar.fontFamilyCode};
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: ${cssVar.colorText};
    white-space: nowrap;
  `,
  fileBar: css`
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding: 8px 12px;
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
    height: 28px;
    border-radius: 2px;
    background: ${cssVar.colorPrimary};
    box-shadow: 0 0 0 1.5px ${cssVar.colorBgContainer};
    transition: transform 140ms ease;

    &:hover {
      transform: scaleY(1.12);
    }
  `,
  playhead: css`
    pointer-events: none;

    position: absolute;
    z-index: 2;
    top: 0;
    bottom: 0;

    width: 2px;

    background: ${cssVar.colorSuccess};
  `,
  ruler: css`
    display: flex;
    justify-content: space-between;

    padding: 4px 12px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorFillQuaternary};
    font-family: ${cssVar.fontFamilyCode};
    font-size: 10px;
    font-variant-numeric: tabular-nums;
    color: ${cssVar.colorTextTertiary};
  `,
  scanBeam: css`
    pointer-events: none;

    position: absolute;
    z-index: 4;
    inset-block: 0;
    left: 0;

    width: 24%;

    background: linear-gradient(
      90deg,
      transparent,
      color-mix(in srgb, ${cssVar.colorPrimary} 26%, transparent) 70%,
      color-mix(in srgb, ${cssVar.colorPrimary} 55%, transparent) 100%
    );

    animation: ${scanSweep} 280ms cubic-bezier(0.22, 1, 0.36, 1) forwards;

    @media (prefers-reduced-motion: reduce) {
      display: none;
    }
  `,
  selection: css`
    position: absolute;
    z-index: 1;
    top: 0;
    bottom: 0;

    border-inline: 2px solid ${cssVar.colorPrimary};

    background: color-mix(in srgb, ${cssVar.colorPrimary} 11%, transparent);
    cursor: grab;

    &:active {
      cursor: grabbing;
    }
  `,
  selTag: css`
    pointer-events: none;

    position: absolute;
    top: 6px;
    left: 6px;

    padding: 2px 6px;
    border: 1px solid ${cssVar.colorBorder};
    border-radius: 4px;

    background: ${cssVar.colorBgElevated};
    font-size: 10px;
    font-weight: 600;
    color: ${cssVar.colorText};
    white-space: nowrap;
  `,
  signalDot: css`
    display: inline-block;
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  `,
  spanBtn: css`
    cursor: pointer;

    padding: 2px 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 4px;

    background: ${cssVar.colorBgContainer};
    font-family: ${cssVar.fontFamilyCode};
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: ${cssVar.colorTextSecondary};
    transition: border-color 140ms ease, color 140ms ease, transform 120ms ease;

    &:hover:not(:disabled) {
      border-color: ${cssVar.colorPrimary};
      color: ${cssVar.colorText};
    }

    &:active:not(:disabled) {
      transform: scale(0.96);
    }
  `,
  spanBtnActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, ${cssVar.colorBgContainer});
    color: ${cssVar.colorText};
  `,
  telemCard: css`
    display: flex;
    flex-direction: column;
    gap: 2px;

    padding: 8px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
    transition: border-color 150ms ease;
  `,
  telemGrid: css`
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;

    @media (max-width: 640px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  `,
  waveform: css`
    position: relative;

    overflow: hidden;

    height: 58px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusSM};

    background: ${cssVar.colorBgContainer};

    user-select: none;
    touch-action: none;
  `,
  waveformStudio: css`
    position: relative;

    overflow: hidden;

    height: 120px;

    background: linear-gradient(
      to bottom,
      transparent 49.5%,
      ${cssVar.colorBorderSecondary} 50%,
      transparent 50.5%
    );

    cursor: pointer;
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
  /** Optional replace-file trigger shown in studio header bar. */
  onReplace?: () => void;
  range: ClipRange;
  /** Rich DAW-grade layout with time ruler, A/B preview switch, quick duration presets, and 4-card live WebAudio telemetry. */
  studio?: boolean;
}

const formatKb = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;

const gradeColor = (grade: SignalGrade): string =>
  grade === 'good' ? cssVar.colorSuccess : grade === 'warn' ? cssVar.colorWarning : cssVar.colorError;

const buildRulerTicks = (durationSec: number, count = 6): string[] => {
  const safe = Math.max(1, durationSec);
  return Array.from({ length: count }, (_, idx) => {
    const sec = (safe * idx) / (count - 1);
    const mins = Math.floor(sec / 60);
    const rem = Math.round(sec - mins * 60);
    return `${mins}:${String(rem).padStart(2, '0')}`;
  });
};

export function VoiceCloneTrimmer({
  audio,
  disabled,
  minRecommendedSec = CLONE_MIN_RECOMMENDED_SEC,
  onChange,
  onClear,
  onReplace,
  range,
  studio = false,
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
  const [previewMode, setPreviewMode] = useState<'processed' | 'raw'>('processed');
  const [activeDragMode, setActiveDragMode] = useState<DragMode | null>(null);

  const stopPlayback = useCallback(() => {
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
  }, []);

  useEffect(() => stopPlayback, [audio, stopPlayback]);

  const startPlaybackFrom = useCallback((fromSec: number) => {
    const AudioCtx =
      (globalThis as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext })
        .AudioContext ??
      (globalThis as unknown as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    stopPlayback();
    const ctx = new AudioCtx();
    const startOffset = Math.max(range.startSec, Math.min(range.endSec - 0.1, fromSec));
    const clipDuration = Math.max(0.1, Math.min(audio.durationSec - startOffset, range.endSec - startOffset));

    const source = ctx.createBufferSource();
    if (studio && previewMode === 'processed') {
      const startSample = Math.max(0, Math.floor(startOffset * audio.sampleRate));
      const endSample = Math.min(audio.monoSamples.length, Math.ceil((startOffset + clipDuration) * audio.sampleRate));
      const sliced = audio.monoSamples.slice(startSample, Math.max(startSample + 1, endSample));
      const normalized = normalizePeak(sliced);
      const previewBuf = ctx.createBuffer(1, normalized.length, audio.sampleRate);
      previewBuf.copyToChannel(new Float32Array(normalized), 0);
      source.buffer = previewBuf;
      source.connect(ctx.destination);
      source.start(0);
    } else {
      source.buffer = audio.buffer;
      source.connect(ctx.destination);
      source.start(0, startOffset, clipDuration);
    }

    const startedAt = ctx.currentTime;
    source.onended = () => {
      if (playbackRef.current?.source === source) stopPlayback();
    };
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
  }, [audio.buffer, audio.durationSec, audio.monoSamples, audio.sampleRate, previewMode, range.endSec, range.startSec, stopPlayback, studio]);

  const togglePlay = useCallback(() => {
    if (playing) {
      stopPlayback();
      return;
    }
    startPlaybackFrom(range.startSec);
  }, [playing, range.startSec, startPlaybackFrom, stopPlayback]);

  // Keyboard Space shortcut for effortless studio auditioning
  useEffect(() => {
    if (!studio || disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'BUTTON' || (e.target as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      togglePlay();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disabled, studio, togglePlay]);

  const beginDrag = (mode: DragMode, e: React.PointerEvent) => {
    if (disabled) return;
    e.stopPropagation();
    stopPlayback();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setActiveDragMode(mode);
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
    setActiveDragMode(null);
  };

  const handleWaveClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!studio || disabled || activeDragMode || audio.durationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const sec = ((e.clientX - rect.left) / rect.width) * audio.durationSec;
    if (sec >= range.startSec && sec <= range.endSec) {
      startPlaybackFrom(sec);
    } else {
      const span = range.endSec - range.startSec;
      const nextStart = Math.max(0, Math.min(audio.durationSec - span, sec - span / 2));
      stopPlayback();
      onChange({ endSec: nextStart + span, startSec: nextStart });
    }
  };

  const applyQuickSpan = (spanSec: number) => {
    stopPlayback();
    const targetSpan = Math.min(spanSec, audio.durationSec, CLONE_MAX_CLIP_SEC);
    const center = (range.startSec + range.endSec) / 2;
    const startSec = Math.max(0, Math.min(audio.durationSec - targetSpan, center - targetSpan / 2));
    onChange(clampClipRange({ endSec: startSec + targetSpan, startSec }, audio.durationSec));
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

  const quality = useMemo(
    () => analyzeCloneClipQuality(audio.monoSamples, audio.sampleRate, range, minRecommendedSec),
    [audio.monoSamples, audio.sampleRate, minRecommendedSec, range],
  );
  const rulerTicks = useMemo(() => buildRulerTicks(audio.durationSec), [audio.durationSec]);

  const sourceBadge =
    audio.sourceKind === 'video' ? 'VIDEO → WAV' : audio.sourceKind === 'mic' ? 'MIC → WAV' : 'AUDIO → WAV';
  const sampleRateKhz = Math.round(audio.sampleRate / 100) / 10;

  const waveformNode = (
    <div
      className={studio ? styles.waveformStudio : styles.waveform}
      onClick={handleWaveClick}
      onPointerCancel={endDrag}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      ref={waveRef}
    >
      {studio && <div className={styles.scanBeam} key={audio.fileName + String(audio.durationSec)} />}

      <div className={styles.bars}>
        {audio.peaks.map((peak, idx) => {
          const pct = ((idx + 0.5) / audio.peaks.length) * 100;
          const inRange = pct >= startPct && pct <= endPct;
          const passedPlayhead = playheadSec !== null && pct >= startPct && pct <= (playheadSec / duration) * 100;
          return (
            <div
              className={styles.bar}
              key={idx}
              style={{
                background: passedPlayhead
                  ? cssVar.colorSuccess
                  : inRange
                    ? cssVar.colorPrimary
                    : cssVar.colorTextQuaternary,
                height: `${Math.max(10, Math.round(peak * 86))}%`,
                opacity: inRange ? 0.92 : 0.32,
              }}
            />
          );
        })}
      </div>

      <div
        className={styles.selection}
        onClick={(e) => {
          if (studio) handleWaveClick(e);
        }}
        onPointerDown={(e) => beginDrag('move', e)}
        style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }}
      >
        {studio && isAtRecommended && !activeDragMode && (endPct - startPct) >= 22 && (
          <span className={styles.selTag}>★ {t('voices.trimBestBadge')}</span>
        )}
      </div>

      <div
        aria-label="Clip start"
        aria-valuemax={Math.round(audio.durationSec * 10) / 10}
        aria-valuemin={0}
        aria-valuenow={Math.round(range.startSec * 10) / 10}
        className={styles.handle}
        onClick={(e) => e.stopPropagation()}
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
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => beginDrag('end', e)}
        role="slider"
        style={{ left: `${endPct}%` }}
      >
        <div className={styles.handleGrip} />
      </div>

      {studio && activeDragMode === 'start' && (
        <span className={styles.dragTip} style={{ left: `${Math.max(8, Math.min(92, startPct))}%` }}>
          {formatClipTime(range.startSec)}
        </span>
      )}
      {studio && activeDragMode === 'end' && (
        <span className={styles.dragTip} style={{ left: `${Math.max(8, Math.min(92, endPct))}%` }}>
          {formatClipTime(range.endSec)}
        </span>
      )}

      {playheadSec !== null && (
        <div
          className={styles.playhead}
          style={{ left: `${Math.max(0, Math.min(100, (playheadSec / duration) * 100))}%` }}
        />
      )}
    </div>
  );

  if (!studio) {
    return (
      <div className={styles.box} data-testid="voice-clone-trimmer">
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Flexbox align={'center'} gap={6} horizontal style={{ flex: 1, minWidth: 0 }}>
            {audio.sourceKind === 'video' ? (
              <Film size={13} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
            ) : audio.sourceKind === 'mic' ? (
              <Mic size={13} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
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

        {waveformNode}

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

  const speechStatus =
    quality.activeGrade === 'good'
      ? t('voices.metricSpeechGood')
      : quality.activeGrade === 'warn'
        ? t('voices.metricSpeechWarn')
        : t('voices.metricSpeechPoor');
  const snrStatus =
    quality.snrGrade === 'good'
      ? t('voices.metricSnrGood')
      : quality.snrGrade === 'warn'
        ? t('voices.metricSnrWarn')
        : t('voices.metricSnrPoor');
  const peakStatus =
    quality.clippedFrames > 0
      ? t('voices.metricPeakClipped').replace('{n}', String(quality.clippedFrames))
      : quality.peakDbfs < -24
        ? t('voices.metricPeakQuiet')
        : t('voices.metricPeakGood');
  const durStatus =
    quality.durationGrade === 'good'
      ? t('voices.metricDurGood')
      : quality.durationGrade === 'warn'
        ? t('voices.metricDurWarn')
        : t('voices.metricDurPoor');
  const overallText =
    quality.overall === 'good'
      ? t('voices.telemetryGood')
      : quality.overall === 'warn'
        ? t('voices.telemetryWarn')
        : t('voices.telemetryPoor');

  const availableQuickSpans = QUICK_SPANS.filter((s) => audio.durationSec >= s);

  return (
    <Flexbox data-testid="voice-clone-trimmer" gap={12}>
      {/* File Info Bar */}
      <div className={styles.fileBar}>
        <Flexbox align={'center'} gap={8} horizontal style={{ flex: 1, minWidth: 0 }}>
          <Tag color={'blue'} size={'small'} style={{ flex: 'none', margin: 0 }}>{sourceBadge}</Tag>
          <Text ellipsis={{ rows: 1 }} fontSize={12} style={{ minWidth: 0 }} weight={600}>
            {audio.fileName}
          </Text>
          <Text fontSize={11} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
            {`${formatClipTime(audio.durationSec)} · ${sampleRateKhz} kHz → 24 kHz Mono`}
          </Text>
        </Flexbox>
        <Flexbox align={'center'} gap={4} horizontal style={{ flex: 'none' }}>
          {onReplace && (
            <Button disabled={disabled} icon={Upload} onClick={onReplace} size={'small'}>
              {t('pack.cloneReplace')}
            </Button>
          )}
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
      </div>

      {/* DAW Waveform Container */}
      <div className={styles.daw}>
        <div className={styles.ruler}>
          {rulerTicks.map((tick, i) => <span key={i}>{tick}</span>)}
        </div>
        {waveformNode}
        <div className={styles.ctrlBar}>
          <Flexbox align={'center'} gap={6} horizontal style={{ flex: 'none' }}>
            <Button
              data-testid="clone-preview-play"
              disabled={disabled}
              icon={playing ? Square : Play}
              onClick={togglePlay}
              size={'small'}
              variant={playing ? 'primary' : 'outline'}
            >
              {playing ? t('pack.cloneStop') : t('pack.clonePreview')}
            </Button>
            <Segmented
              onChange={(v) => {
                stopPlayback();
                setPreviewMode(v as 'processed' | 'raw');
              }}
              options={[
                { label: t('voices.trimRaw'), value: 'raw' },
                { label: t('voices.trimProcessed'), value: 'processed' },
              ]}
              size={'small'}
              value={previewMode}
            />
            {availableQuickSpans.length > 0 && (
              <Flexbox align={'center'} gap={4} horizontal>
                {availableQuickSpans.map((sec) => {
                  const active = Math.abs(clipSec - sec) < 0.3;
                  return (
                    <button
                      className={[styles.spanBtn, active ? styles.spanBtnActive : ''].filter(Boolean).join(' ')}
                      data-testid={`quick-span-${sec}`}
                      disabled={disabled}
                      key={sec}
                      onClick={() => applyQuickSpan(sec)}
                      title={t('voices.quickDuration')}
                      type="button"
                    >
                      {`${sec}s`}
                    </button>
                  );
                })}
              </Flexbox>
            )}
            {!isAtRecommended && (
              <ActionIcon
                data-testid="clone-auto-clip"
                disabled={disabled}
                icon={RotateCcw}
                onClick={() => {
                  stopPlayback();
                  onChange(audio.recommendedRange);
                }}
                size={'small'}
                title={t('voices.trimReset')}
              />
            )}
          </Flexbox>
          <Text
            fontSize={11}
            style={{
              fontFamily: cssVar.fontFamilyCode,
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap',
            }}
            type={'secondary'}
          >
            {`${formatClipTime(range.startSec)}–${formatClipTime(range.endSec)} · ${clipSec.toFixed(1)}s · ${formatKb(estBytes)}`}
          </Text>
        </div>
      </div>

      {/* Real WebAudio 4-Card Signal Quality Telemetry */}
      <Flexbox data-testid="voice-quality-telemetry" gap={8}>
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text fontSize={12} weight={600}>
            {t('voices.telemetryTitle').replace('{sec}', clipSec.toFixed(1))}
          </Text>
          <Flexbox align={'center'} gap={6} horizontal>
            <span className={styles.signalDot} style={{ background: gradeColor(quality.overall) }} />
            <Text fontSize={11} style={{ color: gradeColor(quality.overall) }} weight={600}>
              {overallText}
            </Text>
          </Flexbox>
        </Flexbox>

        <div className={styles.telemGrid}>
          <div className={styles.telemCard}>
            <Flexbox align={'center'} gap={6} horizontal>
              <span className={styles.signalDot} style={{ background: gradeColor(quality.activeGrade) }} />
              <Text fontSize={10} type={'secondary'}>{t('voices.metricSpeech')}</Text>
            </Flexbox>
            <Text fontSize={14} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
              {`${Math.round(quality.activeRatio * 100)}%`}
            </Text>
            <Text fontSize={10} style={{ color: gradeColor(quality.activeGrade) }}>{speechStatus}</Text>
          </div>

          <div className={styles.telemCard}>
            <Flexbox align={'center'} gap={6} horizontal>
              <span className={styles.signalDot} style={{ background: gradeColor(quality.snrGrade) }} />
              <Text fontSize={10} type={'secondary'}>{t('voices.metricSnr')}</Text>
            </Flexbox>
            <Text fontSize={14} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
              {`${quality.snrDb} dB`}
            </Text>
            <Text fontSize={10} style={{ color: gradeColor(quality.snrGrade) }}>{snrStatus}</Text>
          </div>

          <div className={styles.telemCard}>
            <Flexbox align={'center'} gap={6} horizontal>
              <span className={styles.signalDot} style={{ background: gradeColor(quality.peakGrade) }} />
              <Text fontSize={10} type={'secondary'}>{t('voices.metricPeak')}</Text>
            </Flexbox>
            <Text fontSize={14} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
              {`${quality.peakDbfs.toFixed(1)} dBFS`}
            </Text>
            <Text fontSize={10} style={{ color: gradeColor(quality.peakGrade) }}>{peakStatus}</Text>
          </div>

          <div className={styles.telemCard}>
            <Flexbox align={'center'} gap={6} horizontal>
              <span className={styles.signalDot} style={{ background: gradeColor(quality.durationGrade) }} />
              <Text fontSize={10} type={'secondary'}>{t('voices.metricDur')}</Text>
            </Flexbox>
            <Text fontSize={14} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
              {`${clipSec.toFixed(1)} s`}
            </Text>
            <Text fontSize={10} style={{ color: gradeColor(quality.durationGrade) }}>{durStatus}</Text>
          </div>
        </div>
      </Flexbox>
    </Flexbox>
  );
}

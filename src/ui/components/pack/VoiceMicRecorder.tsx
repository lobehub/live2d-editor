import { Button, Flexbox, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { Mic, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { formatClipTime } from '../../../lib/voiceCloneAudio.ts';
import { t } from '../../i18n.ts';
import { getMicTeleprompter } from './voiceStudioMeta.ts';
import { stageEnter } from './voiceStudioMotion.ts';

const MAX_RECORD_SEC = 45;
const VU_SEGMENTS = 18;

const styles = createStaticStyles(({ css, cssVar }) => ({
  box: css`
    display: flex;
    flex-direction: column;
    gap: 12px;

    padding: 16px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorFillQuaternary};
    animation: ${stageEnter} 180ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  meterBar: css`
    flex: 1;
    height: 12px;
    border-radius: 2px;
    transition: background-color 80ms ease;
  `,
  meterRow: css`
    display: flex;
    gap: 2px;
    align-items: center;

    padding: 8px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
  `,
  prompter: css`
    padding: 12px 16px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
    line-height: 1.7;
  `,
  recDot: css`
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: ${cssVar.colorError};
  `,
  scopeCanvas: css`
    display: block;
    width: 100%;
    height: 64px;
  `,
  scopeWrap: css`
    overflow: hidden;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};
    background: ${cssVar.colorBgContainer};
  `,
}));

export interface VoiceMicRecorderProps {
  disabled?: boolean;
  onRecorded: (file: File) => void;
}

const pickRecordingMime = (): { ext: string; mimeType: string } => {
  if (typeof MediaRecorder === 'undefined') return { ext: 'webm', mimeType: 'audio/webm' };
  const candidates: { ext: string; mimeType: string }[] = [
    { ext: 'webm', mimeType: 'audio/webm;codecs=opus' },
    { ext: 'webm', mimeType: 'audio/webm' },
    { ext: 'mp4', mimeType: 'audio/mp4' },
    { ext: 'ogg', mimeType: 'audio/ogg;codecs=opus' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { ext: 'webm', mimeType: '' };
};

export function VoiceMicRecorder({ disabled, onRecorded }: VoiceMicRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const mimeRef = useRef<{ ext: string; mimeType: string }>({ ext: 'webm', mimeType: 'audio/webm' });

  const drawIdleScope = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth || 420;
    const h = canvas.clientHeight || 64;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx2d.clearRect(0, 0, w, h);
    const stroke = getComputedStyle(canvas).color || 'currentColor';
    ctx2d.globalAlpha = 0.25;
    ctx2d.strokeStyle = stroke;
    ctx2d.lineWidth = 1;
    ctx2d.beginPath();
    ctx2d.moveTo(0, h / 2);
    ctx2d.lineTo(w, h / 2);
    ctx2d.stroke();
    ctx2d.globalAlpha = 1;
  }, []);

  useEffect(() => {
    if (!recording) drawIdleScope();
  }, [drawIdleScope, recording]);

  const cleanupResources = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = 0;
    }
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    mediaRecorderRef.current = null;
    setLevel(0);
  }, []);

  useEffect(() => cleanupResources, [cleanupResources]);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      cleanupResources();
      setRecording(false);
    }
  }, [cleanupResources]);

  const startRecording = async () => {
    if (disabled || recording) return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError(t('voices.micUnsupported'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          autoGainControl: true,
          echoCancellation: true,
          noiseSuppression: false,
        },
      });
      streamRef.current = stream;

      const mime = pickRecordingMime();
      mimeRef.current = mime;
      chunksRef.current = [];

      const recorder = mime.mimeType ? new MediaRecorder(stream, { mimeType: mime.mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const type = mimeRef.current.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        cleanupResources();
        setRecording(false);
        if (blob.size > 0) {
          const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
          const file = new File([blob], `mic-recording-${stamp}.${mimeRef.current.ext}`, { type });
          onRecorded(file);
        }
      };

      // Real-time 60fps oscilloscope + VU meter via WebAudio AnalyserNode
      const AudioCtx =
        (globalThis as unknown as { AudioContext?: new () => AudioContext; webkitAudioContext?: new () => AudioContext })
          .AudioContext ??
        (globalThis as unknown as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.78;
        src.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          if (!audioCtxRef.current) return;
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / data.length);
          setLevel(Math.min(1, rms * 3.4));

          const canvas = canvasRef.current;
          if (canvas) {
            const ctx2d = canvas.getContext('2d');
            if (ctx2d) {
              const dpr = Math.min(2, window.devicePixelRatio || 1);
              const w = canvas.clientWidth || 420;
              const h = canvas.clientHeight || 64;
              if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
                canvas.width = Math.round(w * dpr);
                canvas.height = Math.round(h * dpr);
              }
              ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
              ctx2d.clearRect(0, 0, w, h);

              const stroke = getComputedStyle(canvas).color || 'currentColor';
              // Subtle reference centerline
              ctx2d.globalAlpha = 0.16;
              ctx2d.strokeStyle = stroke;
              ctx2d.lineWidth = 1;
              ctx2d.beginPath();
              ctx2d.moveTo(0, h / 2);
              ctx2d.lineTo(w, h / 2);
              ctx2d.stroke();

              // Crisp live acoustic waveform path
              ctx2d.globalAlpha = 0.92;
              ctx2d.strokeStyle = stroke;
              ctx2d.lineWidth = 1.75;
              ctx2d.beginPath();
              const step = w / (data.length - 1);
              for (let i = 0; i < data.length; i++) {
                const v = (data[i] - 128) / 128;
                const y = h / 2 + v * (h * 0.42);
                if (i === 0) ctx2d.moveTo(0, y);
                else ctx2d.lineTo(i * step, y);
              }
              ctx2d.stroke();
              ctx2d.globalAlpha = 1;
            }
          }

          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }

      startedAtRef.current = Date.now();
      setElapsedSec(0);
      setRecording(true);
      recorder.start(200);

      timerRef.current = window.setInterval(() => {
        const sec = (Date.now() - startedAtRef.current) / 1000;
        setElapsedSec(sec);
        if (sec >= MAX_RECORD_SEC) {
          stopRecording();
        }
      }, 100);
    } catch {
      cleanupResources();
      setError(t('voices.micDenied'));
    }
  };

  const activeBars = Math.round(level * VU_SEGMENTS);

  return (
    <div className={styles.box} data-testid="voice-mic-recorder">
      <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
        <Flexbox align={'center'} gap={8} horizontal>
          {recording && <span className={styles.recDot} />}
          <Text fontSize={13} weight={600}>
            {recording ? t('voices.micRecording') : t('voices.micReadyTitle')}
          </Text>
        </Flexbox>
        <Text fontSize={12} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
          {`${formatClipTime(elapsedSec)} / ${formatClipTime(MAX_RECORD_SEC)}`}
        </Text>
      </Flexbox>

      <div className={styles.scopeWrap}>
        <canvas
          className={styles.scopeCanvas}
          ref={canvasRef}
          style={{ color: recording ? cssVar.colorSuccess : cssVar.colorTextTertiary }}
        />
      </div>

      <div className={styles.prompter}>
        <Text fontSize={11} style={{ display: 'block', marginBottom: 4 }} type={'secondary'} weight={600}>
          {t('voices.micScriptLabel')}
        </Text>
        <Text fontSize={13}>{getMicTeleprompter()}</Text>
      </div>

      <div className={styles.meterRow}>
        <Text fontSize={11} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums', width: 44 }} type={'secondary'}>
          INPUT
        </Text>
        {Array.from({ length: VU_SEGMENTS }, (_, idx) => {
          const lit = idx < activeBars;
          const color = !lit
            ? cssVar.colorFillTertiary
            : idx >= VU_SEGMENTS - 2
              ? cssVar.colorError
              : idx >= VU_SEGMENTS - 6
                ? cssVar.colorWarning
                : cssVar.colorSuccess;
          return <div className={styles.meterBar} key={idx} style={{ background: color }} />;
        })}
      </div>

      {error && <Text fontSize={12} type={'danger'}>{error}</Text>}

      <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
        <Text fontSize={11} type={'secondary'}>
          {t('voices.micHint')}
        </Text>
        {recording ? (
          <Button
            danger
            data-testid="mic-stop"
            icon={Square}
            onClick={stopRecording}
            variant={'primary'}
          >
            {t('voices.micStopAndEdit')}
          </Button>
        ) : (
          <Button
            data-testid="mic-start"
            disabled={disabled}
            icon={Mic}
            onClick={() => void startRecording()}
            variant={'primary'}
          >
            {t('voices.micStart')}
          </Button>
        )}
      </Flexbox>
    </div>
  );
}

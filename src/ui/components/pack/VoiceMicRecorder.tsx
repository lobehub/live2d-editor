import { Button, Flexbox, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { Mic, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { formatClipTime } from '../../../lib/voiceCloneAudio.ts';
import { t } from '../../i18n.ts';
import { getMicTeleprompter } from './voiceStudioMeta.ts';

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
  `,
  meterBar: css`
    flex: 1;
    height: 16px;
    border-radius: 2px;
    transition: background-color 0.08s ease;
  `,
  meterRow: css`
    display: flex;
    gap: 3px;
    align-items: center;

    padding: 8px 10px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
  `,
  prompter: css`
    padding: 12px 14px;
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

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<number>(0);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const mimeRef = useRef<{ ext: string; mimeType: string }>({ ext: 'webm', mimeType: 'audio/webm' });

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

      // Real-time VU meter via WebAudio AnalyserNode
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

      <div className={styles.prompter}>
        <Text fontSize={11} style={{ display: 'block', marginBottom: 4 }} type={'secondary'} weight={600}>
          {t('voices.micScriptLabel')}
        </Text>
        <Text fontSize={13}>{getMicTeleprompter()}</Text>
      </div>

      <div className={styles.meterRow}>
        <Text fontSize={11} style={{ flex: 'none', fontVariantNumeric: 'tabular-nums', width: 46 }} type={'secondary'}>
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

      <Flexbox align={'center'} gap={10} horizontal justify={'space-between'}>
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

import { ActionIcon, Button, DropdownMenu, Flexbox, Input, Segmented, Tag, Text, TextArea, createStaticStyles, cssVar } from '@lobehub/ui';
import { AudioLines, Check, Download, Loader2, Mic, MoreHorizontal, Pause, Pencil, Play, Plus, Search, Share2, Square, Store, Trash2, Volume2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isInsufficientCredits } from '../../../lib/billing.ts';
import { estimateSpeechCost, formatSpeechUsd } from '../../../lib/voiceCost.ts';
import { formatClipTime, generateVoiceSignatureBars } from '../../../lib/voiceCloneAudio.ts';
import {
  deleteVoice,
  hasVoiceClone,
  hasWorkshop,
  listVoices,
  NotSignedInError,
  renameVoice,
  synthesizeSpeech,
  updateVoice,
  type VoiceLibraryItem,
  type VoiceVendor,
  voiceSampleUrl,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { useTtsPricing } from '../../useTtsPricing.ts';
import { notifyVoiceBound, openVoiceEditor } from '../../voiceGuidance.ts';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { Gate } from '../workbench/Gate.tsx';
import type { Workbench } from '../workbench/useWorkbench.ts';
import { VoiceCloneForm } from './VoiceCloneForm.tsx';
import { getAuditionPresets, VENDOR_LABEL } from './voiceStudioMeta.ts';
import { acousticPulse, stageEnter } from './voiceStudioMotion.ts';

const VOICES_CHANGED_EVENT = 'studio:voices-changed';
export const OPEN_WORKSHOP_EVENT = 'studio:open-workshop';

export interface OpenWorkshopDetail {
  kind?: 'all' | 'character' | 'voice';
  tab?: 'browse' | 'mine' | 'purchased' | 'upload';
  uploadKind?: 'character' | 'voice';
  voiceRecordId?: string;
}

export const notifyVoicesChanged = (): void => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(VOICES_CHANGED_EVENT));
};

export const openWorkshopModal = (detail: OpenWorkshopDetail): void => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_WORKSHOP_EVENT, { detail }));
};

const styles = createStaticStyles(({ css, cssVar }) => ({
  auditionCard: css`
    display: flex;
    flex-direction: column;
    gap: 8px;

    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
  `,
  body: css`
    display: grid;
    grid-template-columns: 1.1fr 0.9fr;
    flex: 1;
    min-height: 0;
    animation: ${stageEnter} 180ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (max-width: 760px) {
      grid-template-columns: 1fr;
    }

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  empty: css`
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: center;
    justify-content: center;
    flex: 1;

    padding: 40px 20px;
    text-align: center;
  `,
  headBar: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding: 12px 16px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  inspector: css`
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;

    padding: 16px;
    background: ${cssVar.colorFillQuaternary};
    animation: ${stageEnter} 160ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  inspFoot: css`
    margin-top: auto;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding-top: 12px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
  `,
  listCol: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;

    padding: 12px;
    border-inline-end: 1px solid ${cssVar.colorBorderSecondary};

    @media (max-width: 760px) {
      max-height: 260px;
      border-inline-end: none;
      border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    }
  `,
  miniWave: css`
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;

    width: 60px;
    height: 22px;
  `,
  miniWaveBar: css`
    flex: 1;
    border-radius: 1px;
    transform-origin: center;
    transition: background-color 120ms ease;
  `,
  miniWaveLive: css`
    animation: ${acousticPulse} 560ms ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  playCircle: css`
    cursor: pointer;

    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;

    width: 30px;
    height: 30px;
    border: 1px solid ${cssVar.colorBorder};
    border-radius: 50%;

    background: ${cssVar.colorFillTertiary};
    color: ${cssVar.colorText};
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, transform 120ms ease;

    &:hover:not(:disabled) {
      border-color: ${cssVar.colorPrimary};
    }

    &:active:not(:disabled) {
      transform: scale(0.94);
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.4;
    }
  `,
  playCircleActive: css`
    border-color: ${cssVar.colorPrimary};
    background: ${cssVar.colorPrimary};
    color: ${cssVar.colorBgContainer};
  `,
  presetChip: css`
    cursor: pointer;

    padding: 2px 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 99px;

    background: ${cssVar.colorFillQuaternary};
    font-size: 11px;
    color: ${cssVar.colorTextSecondary};
    transition: border-color 140ms ease, color 140ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
    }
  `,
  presetChipActive: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, ${cssVar.colorFillQuaternary});
    color: ${cssVar.colorText};
  `,
  row: css`
    cursor: pointer;

    display: flex;
    gap: 8px;
    align-items: center;

    padding: 8px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
    transition: border-color 140ms ease, background-color 140ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }
  `,
  rowCompact: css`
    display: flex;
    gap: 6px;
    align-items: center;

    padding: 6px 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
  `,
  rowSelected: css`
    border-color: ${cssVar.colorPrimary};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 8%, ${cssVar.colorFillQuaternary});
  `,
  specCell: css`
    display: flex;
    flex-direction: column;
    gap: 2px;

    padding: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};
  `,
  specGrid: css`
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  `,
  stagePill: css`
    display: inline-flex;
    gap: 6px;
    align-items: center;

    padding: 4px 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 99px;

    background: ${cssVar.colorBgContainer};
    font-size: 11px;
    color: ${cssVar.colorTextSecondary};
  `,
  studioShell: css`
    display: flex;
    flex-direction: column;
    height: min(636px, 80vh);
    min-height: 460px;
  `,
  toolbar: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    padding: 8px 16px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorBgContainer};
  `,
  transport: css`
    display: flex;
    gap: 12px;
    align-items: center;

    padding: 8px 16px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorBgContainer};
    animation: ${stageEnter} 160ms cubic-bezier(0.22, 1, 0.36, 1) both;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }
  `,
  tpEq: css`
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
    height: 16px;
  `,
  tpEqBar: css`
    width: 3px;
    border-radius: 1.5px;
    background: ${cssVar.colorPrimary};
    transform-origin: center;
  `,
  tpTrack: css`
    cursor: pointer;
    position: relative;
    flex: 1;
    height: 6px;
    border-radius: 99px;
    background: ${cssVar.colorFillTertiary};
  `,
  tpFill: css`
    height: 100%;
    border-radius: 99px;
    background: ${cssVar.colorPrimary};
  `,
}));

function timeAgo(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return t('wb.justNow');
  if (minutes < 60) return t('wb.minutesAgo').replace('{n}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('wb.hoursAgo').replace('{n}', String(hours));
  return t('wb.daysAgo').replace('{n}', String(Math.floor(hours / 24)));
}

const formatBytes = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '—';
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
};

const formatDateShort = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

type Filter = 'all' | VoiceVendor;
type SortBy = 'duration' | 'name' | 'recent';

interface ActiveTrack {
  currentSec: number;
  durationSec: number;
  kind: 'cloned' | 'sample';
  objectUrl?: string;
  playing: boolean;
  voiceId: string;
  voiceName: string;
}

export interface VoiceLibraryViewProps {
  /** Compact mode renders inside VoicePane without studio chrome or inspector split. */
  compact?: boolean;
  initialMode?: 'clone' | 'list';
  onClose?: () => void;
  refreshKey?: number;
}

export function VoiceLibraryView({ compact = false, initialMode = 'list', onClose, refreshKey = 0 }: VoiceLibraryViewProps) {
  const studio = useStudio();
  const account = useAccount();
  const ttsPricing = useTtsPricing();
  const s = useSnapshot();
  const pack = studio.pack;
  const p = usePack(pack);

  const [mode, setMode] = useState<'clone' | 'list'>(initialMode);
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  const [items, setItems] = useState<VoiceLibraryItem[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [billingError, setBillingError] = useState<unknown>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sortBy, setSortBy] = useState<SortBy>('recent');

  // Compact inline rename / Studio inspector metadata edit
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [editingMeta, setEditingMeta] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Live TTS Audition state (right inspector)
  const presets = useMemo(() => getAuditionPresets().slice(0, 3), []);
  const [auditionPresetId, setAuditionPresetId] = useState<string>(() => presets[0]?.id ?? 'greet');
  const [auditionText, setAuditionText] = useState<string>(() => presets[0]?.text ?? '');
  const [synthesizingId, setSynthesizingId] = useState<string | null>(null);

  // Shared Audio Transport state
  const [track, setTrack] = useState<ActiveTrack | null>(null);
  const audioRef = useRef<{ el: HTMLAudioElement; objectUrl?: string } | null>(null);

  const stopAudio = useCallback(() => {
    const active = audioRef.current;
    if (active) {
      active.el.pause();
      active.el.src = '';
      if (active.objectUrl) URL.revokeObjectURL(active.objectUrl);
      audioRef.current = null;
    }
    setTrack(null);
  }, []);

  useEffect(() => stopAudio, [stopAudio]);

  const load = useCallback(() => {
    if (!account.user) {
      setItems([]);
      return;
    }
    setError('');
    listVoices().then(setItems, (e: Error) => {
      setError(e.message);
      setItems([]);
    });
  }, [account.user]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    const onChanged = () => load();
    window.addEventListener(VOICES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(VOICES_CHANGED_EVENT, onChanged);
  }, [load]);

  const startPlayback = useCallback((
    item: VoiceLibraryItem,
    kind: 'cloned' | 'sample',
    src: string,
    objectUrl?: string,
  ) => {
    stopAudio();
    const el = new Audio(src);
    audioRef.current = { el, objectUrl };
    setTrack({
      currentSec: 0,
      durationSec: kind === 'sample' ? item.sampleSec : 0,
      kind,
      objectUrl,
      playing: true,
      voiceId: item.id,
      voiceName: item.name,
    });
    el.onloadedmetadata = () => {
      if (audioRef.current?.el !== el) return;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : item.sampleSec;
      setTrack((cur) => (cur ? { ...cur, durationSec: dur } : null));
    };
    el.ontimeupdate = () => {
      if (audioRef.current?.el !== el) return;
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : item.sampleSec;
      setTrack((cur) => (cur ? { ...cur, currentSec: el.currentTime, durationSec: dur } : null));
    };
    el.onended = () => {
      if (audioRef.current?.el !== el) return;
      setTrack((cur) => (cur ? { ...cur, currentSec: cur.durationSec, playing: false } : null));
    };
    el.onerror = () => {
      if (audioRef.current?.el !== el) return;
      stopAudio();
      studio.say(t('voices.playFailed'));
    };
    void el.play().catch(() => {
      if (audioRef.current?.el === el) stopAudio();
    });
  }, [stopAudio, studio]);

  const togglePlaySample = useCallback((item: VoiceLibraryItem) => {
    if (track?.voiceId === item.id && track.kind === 'sample' && audioRef.current) {
      if (track.playing) {
        audioRef.current.el.pause();
        setTrack((cur) => (cur ? { ...cur, playing: false } : null));
      } else {
        if (audioRef.current.el.ended) audioRef.current.el.currentTime = 0;
        void audioRef.current.el.play().catch(() => {});
        setTrack((cur) => (cur ? { ...cur, playing: true } : null));
      }
      return;
    }
    const url = voiceSampleUrl(item.id);
    if (!url || !item.sampleHash) return;
    startPlayback(item, 'sample', url);
  }, [startPlayback, track]);

  const toggleTransportPlay = () => {
    const active = audioRef.current;
    if (!active || !track) return;
    if (track.playing) {
      active.el.pause();
      setTrack((cur) => (cur ? { ...cur, playing: false } : null));
    } else {
      if (active.el.ended) active.el.currentTime = 0;
      void active.el.play().catch(() => {});
      setTrack((cur) => (cur ? { ...cur, playing: true } : null));
    }
  };

  const scrubTransport = (e: React.MouseEvent<HTMLDivElement>) => {
    const active = audioRef.current;
    if (!active || !track || track.durationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    active.el.currentTime = ratio * track.durationSec;
    setTrack((cur) => (cur ? { ...cur, currentSec: active.el.currentTime } : null));
  };

  const runLiveTtsAudition = async (item: VoiceLibraryItem) => {
    const clean = auditionText.trim();
    if (!clean || !account.user) return;
    setSynthesizingId(item.id);
    setBillingError(null);
    try {
      const res = await synthesizeSpeech(clean, {
        model: item.model,
        provider: item.provider,
        voice: item.voiceId,
      });
      const objectUrl = URL.createObjectURL(res.blob);
      startPlayback(item, 'cloned', objectUrl, objectUrl);
      void account.refreshBilling();
    } catch (e) {
      if (e instanceof NotSignedInError) {
        account.expire();
      } else if (isInsufficientCredits(e)) {
        setBillingError(e);
        void account.refreshBilling();
      } else {
        studio.say(`${t('failed')}: ${(e as Error).message}`);
      }
    } finally {
      setSynthesizingId(null);
    }
  };

  const applyVoice = (item: VoiceLibraryItem) => {
    const vendorLabel = VENDOR_LABEL[item.sourceVendor] ?? item.sourceVendor;
    pack.setSpeech({
      credit: t('pack.cloneCredit').replace('{provider}', vendorLabel).replace('{name}', item.name),
      model: item.model,
      provider: item.provider,
      voice: item.voiceId,
    });
    notifyVoiceBound(item.name);
    studio.say(t('voices.applied').replace('{name}', item.name));
    if (!compact) {
      if (pack.get().lines.length === 0) openVoiceEditor('todo');
      onClose?.();
    }
  };

  const exportSample = (item: VoiceLibraryItem) => {
    const url = voiceSampleUrl(item.id);
    if (!url || !item.sampleHash) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = `${item.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'voice-sample'}.wav`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const commitRename = async (item: VoiceLibraryItem) => {
    const nextName = renameValue.trim();
    if (!nextName || nextName === item.name) {
      setRenamingId(null);
      return;
    }
    setBusyId(item.id);
    try {
      const updated = await renameVoice(item.id, nextName);
      setItems((prev) => prev?.map((v) => (v.id === item.id ? updated : v)) ?? null);
      setRenamingId(null);
      notifyVoicesChanged();
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const beginEditMeta = (item: VoiceLibraryItem) => {
    setEditName(item.name);
    setEditDesc(item.description ?? '');
    setEditTags([...(item.tags ?? [])]);
    setNewTagInput('');
    setEditingMeta(true);
  };

  const saveEditMeta = async (item: VoiceLibraryItem) => {
    const cleanName = editName.trim();
    if (!cleanName) return;
    setBusyId(item.id);
    try {
      const updated = await updateVoice(item.id, {
        description: editDesc.trim(),
        name: cleanName,
        tags: editTags,
      });
      setItems((prev) => prev?.map((v) => (v.id === item.id ? updated : v)) ?? null);
      setEditingMeta(false);
      notifyVoicesChanged();
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const quickAddTag = async (item: VoiceLibraryItem, rawTag: string) => {
    const clean = rawTag.trim().replace(/^#+/, '').slice(0, 20);
    if (!clean || item.tags.includes(clean)) return;
    const nextTags = [...item.tags, clean].slice(0, 10);
    setBusyId(item.id);
    try {
      const updated = await updateVoice(item.id, { tags: nextTags });
      setItems((prev) => prev?.map((v) => (v.id === item.id ? updated : v)) ?? null);
      notifyVoicesChanged();
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const confirmRemove = async (item: VoiceLibraryItem) => {
    setBusyId(item.id);
    try {
      if (track?.voiceId === item.id) stopAudio();
      await deleteVoice(item.id);
      setItems((prev) => prev?.filter((v) => v.id !== item.id) ?? null);
      setConfirmDeleteId(null);
      if (selectedId === item.id) setSelectedId(null);
      notifyVoicesChanged();
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const canClone = !compact && hasVoiceClone();
  const activeVoiceId = p.speech.voice?.trim() || '';
  const stageCharName = s.projectName || s.model?.name || '';

  const filtered = useMemo(() => {
    const list = items ?? [];
    if (compact) return list;
    const q = query.trim().toLowerCase();
    const matched = list.filter((v) => {
      if (filter !== 'all' && v.sourceVendor !== filter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        (v.description ?? '').toLowerCase().includes(q) ||
        (v.tags ?? []).some((tag) => tag.toLowerCase().includes(q))
      );
    });
    return [...matched].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'duration') return (b.sampleSec ?? 0) - (a.sampleSec ?? 0);
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [compact, filter, items, query, sortBy]);

  const selectedItem = useMemo(() => {
    if (compact || filtered.length === 0) return null;
    if (selectedId) {
      const hit = filtered.find((v) => v.id === selectedId);
      if (hit) return hit;
    }
    const activeHit = filtered.find((v) => v.voiceId === activeVoiceId);
    return activeHit ?? filtered[0];
  }, [activeVoiceId, compact, filtered, selectedId]);

  useEffect(() => {
    setEditingMeta(false);
    setConfirmDeleteId(null);
  }, [selectedItem?.id]);

  // Keyboard ergonomics in studio list: ↑ / ↓ switch voice, Space plays/pauses sample
  useEffect(() => {
    if (compact || mode !== 'list' || filtered.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const curIdx = selectedItem ? filtered.findIndex((v) => v.id === selectedItem.id) : 0;
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (curIdx + delta + filtered.length) % filtered.length;
        setSelectedId(filtered[nextIdx].id);
        return;
      }
      if (e.code === 'Space' && selectedItem) {
        e.preventDefault();
        togglePlaySample(selectedItem);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compact, filtered, mode, selectedItem, togglePlaySample]);

  // Full Studio Clone Mode
  if (!compact && mode === 'clone') {
    return (
      <div className={styles.studioShell} data-testid="voice-library-clone">
        <VoiceCloneForm
          allowOptionalApply
          onBack={() => setMode('list')}
          onSuccess={(result) => {
            if (result.saved?.id) setSelectedId(result.saved.id);
            if (result.applied && pack.get().lines.length === 0) {
              notifyVoiceBound(result.name);
              openVoiceEditor('todo');
              onClose?.();
              return;
            }
            setMode('list');
            load();
          }}
          studio
        />
      </div>
    );
  }

  // Compact Mode (LeftPanel voice tab -> VoicePane)
  if (compact) {
    if (items === null) {
      return (
        <Flexbox align={'center'} gap={6} horizontal style={{ padding: '6px 0' }}>
          <Loader2 className="spin" size={14} />
          <Text fontSize={12} type={'secondary'}>{t('voices.loading')}</Text>
        </Flexbox>
      );
    }

    return (
      <Flexbox data-testid="voice-library-compact" gap={6} style={items.length > 3 ? { maxHeight: 176, overflowY: 'auto' } : undefined}>
        {error && <Text fontSize={12} type={'danger'}>{error}</Text>}
        {!items.length && !error && <Text fontSize={12} type={'secondary'}>{t('voices.emptyCompact')}</Text>}
        {items.map((item) => {
          const isActive = activeVoiceId === item.voiceId;
          const isPlaying = track?.voiceId === item.id && track.playing;
          const isRenaming = renamingId === item.id;
          const isConfirmingDelete = confirmDeleteId === item.id;
          const isBusy = busyId === item.id;
          const vendorLabel = VENDOR_LABEL[item.sourceVendor] ?? item.sourceVendor;

          return (
            <div
              className={[styles.rowCompact, isActive ? styles.rowSelected : ''].filter(Boolean).join(' ')}
              data-testid={`voice-item-${item.id}`}
              key={item.id}
            >
              <ActionIcon
                disabled={!item.sampleHash || isBusy}
                icon={isPlaying ? Square : Play}
                onClick={() => togglePlaySample(item)}
                size={'small'}
                title={item.sampleHash ? (isPlaying ? t('pack.cloneStop') : t('voices.preview')) : t('voices.noSample')}
              />
              <Flexbox gap={2} style={{ flex: 1, minWidth: 0 }}>
                {isRenaming ? (
                  <Flexbox align={'center'} gap={4} horizontal>
                    <Input
                      autoFocus
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void commitRename(item);
                        if (e.key === 'Escape') setRenamingId(null);
                      }}
                      size={'small'}
                      value={renameValue}
                    />
                    <ActionIcon disabled={isBusy} icon={Check} onClick={() => void commitRename(item)} size={'small'} title={t('voices.saveInfo')} />
                    <ActionIcon disabled={isBusy} icon={X} onClick={() => setRenamingId(null)} size={'small'} title={t('art.cancel')} />
                  </Flexbox>
                ) : (
                  <>
                    <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
                      <Text ellipsis={{ rows: 1 }} fontSize={13} style={{ minWidth: 0 }} weight={500}>
                        {item.name}
                      </Text>
                      <Tag size={'small'}>{vendorLabel}</Tag>
                    </Flexbox>
                    <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                      {item.sampleSec > 0 ? `${item.sampleSec.toFixed(1)}s` : item.model}
                    </Text>
                  </>
                )}
              </Flexbox>

              {isConfirmingDelete ? (
                <Flexbox align={'center'} gap={4} horizontal>
                  <Button disabled={isBusy} onClick={() => setConfirmDeleteId(null)} size={'small'}>{t('art.cancel')}</Button>
                  <Button danger loading={isBusy} onClick={() => void confirmRemove(item)} size={'small'} variant={'primary'}>{t('wb.confirmDelete')}</Button>
                </Flexbox>
              ) : (
                <Flexbox align={'center'} gap={4} horizontal style={{ flex: 'none' }}>
                  {s.model && (
                    isActive ? (
                      <Tag color={'green'} size={'small'}>{t('voices.inUse')}</Tag>
                    ) : (
                      <Button data-testid={`voice-use-${item.id}`} disabled={isBusy} onClick={() => applyVoice(item)} size={'small'}>
                        {t('voices.useShort')}
                      </Button>
                    )
                  )}
                  <DropdownMenu
                    items={[
                      {
                        icon: Pencil,
                        key: 'rename',
                        label: t('looks.rename'),
                        onClick: () => {
                          setConfirmDeleteId(null);
                          setRenameValue(item.name);
                          setRenamingId(item.id);
                        },
                      },
                      { type: 'divider' },
                      {
                        danger: true,
                        icon: Trash2,
                        key: 'delete',
                        label: t('wb.delete'),
                        onClick: () => {
                          setRenamingId(null);
                          setConfirmDeleteId(item.id);
                        },
                      },
                    ]}
                    placement={'bottomRight'}
                  >
                    <ActionIcon disabled={isBusy} icon={MoreHorizontal} size={'small'} title={t('art.more')} />
                  </DropdownMenu>
                </Flexbox>
              )}
            </div>
          );
        })}
      </Flexbox>
    );
  }

  // Full Pro Two-Pane Voice Studio
  const boundVoiceItem = (items ?? []).find((v) => v.voiceId === activeVoiceId);
  const progressRatio = track && track.durationSec > 0 ? Math.min(1, track.currentSec / track.durationSec) : 0;

  return (
    <div className={styles.studioShell} data-testid="voice-library">
      {/* Studio Sub-Header */}
      <div className={styles.headBar}>
        <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
          <Tag size={'small'} style={{ fontVariantNumeric: 'tabular-nums', margin: 0 }}>
            {t('voices.countBadge').replace('{n}', String(items?.length ?? 0))}
          </Tag>
          {s.model && boundVoiceItem && (
            <span className={styles.stagePill}>
              <span style={{ background: cssVar.colorSuccess, borderRadius: '50%', height: 6, width: 6 }} />
              {t('voices.stageBound').replace('{char}', stageCharName || 'Character').replace('{voice}', boundVoiceItem.name)}
            </span>
          )}
          {(items?.length ?? 0) > 0 && (
            <Text fontSize={11} type={'secondary'}>{t('voices.shortcutHint')}</Text>
          )}
        </Flexbox>
        <Flexbox align={'center'} gap={6} horizontal>
          {hasWorkshop() && (
            <Button
              data-testid="voices-browse-community"
              icon={Store}
              onClick={() => openWorkshopModal({ kind: 'voice', tab: 'browse' })}
              size={'small'}
              variant={'outline'}
            >
              {t('voices.browseCommunity')}
            </Button>
          )}
          {canClone && (
            <Button
              data-testid="voices-new-clone"
              icon={Mic}
              onClick={() => {
                stopAudio();
                setMode('clone');
              }}
              size={'small'}
              variant={'primary'}
            >
              {t('voices.newClone')}
            </Button>
          )}
        </Flexbox>
      </div>

      {/* Search + Filter + Sort Toolbar */}
      <div className={styles.toolbar}>
        <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
          <Input
            data-testid="voices-search"
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('voices.searchPh')}
            prefix={<Search size={13} style={{ color: cssVar.colorTextTertiary }} />}
            size={'small'}
            style={{ width: 224 }}
            value={query}
          />
          <Segmented
            onChange={(v) => setFilter(v as Filter)}
            options={[
              { label: t('origin.all'), value: 'all' },
              { label: 'Qwen3-TTS', value: 'qwen3' },
              { label: 'MiniMax', value: 'minimax' },
              { label: 'Fish Audio', value: 'fishaudio' },
              { label: 'ElevenLabs', value: 'elevenlabs' },
            ]}
            size={'small'}
            value={filter}
          />
        </Flexbox>
        <Segmented
          onChange={(v) => setSortBy(v as SortBy)}
          options={[
            { label: t('voices.sortRecent'), value: 'recent' },
            { label: t('voices.sortName'), value: 'name' },
            { label: t('voices.sortDuration'), value: 'duration' },
          ]}
          size={'small'}
          value={sortBy}
        />
      </div>

      {error && (
        <div style={{ padding: '8px 16px' }}>
          <Text fontSize={12} type={'danger'}>{error}</Text>
        </div>
      )}

      {items === null ? (
        <Flexbox align={'center'} gap={8} horizontal justify={'center'} style={{ flex: 1 }}>
          <Loader2 className="spin" size={16} />
          <Text fontSize={13} type={'secondary'}>{t('voices.loading')}</Text>
        </Flexbox>
      ) : items.length === 0 ? (
        <div className={styles.empty}>
          <AudioLines size={28} style={{ color: cssVar.colorTextQuaternary }} />
          <Text fontSize={14} weight={600}>{t('voices.emptyTitle')}</Text>
          <Text fontSize={12} style={{ maxWidth: 380 }} type={'secondary'}>{t('voices.emptyHint')}</Text>
          {canClone && (
            <Button
              icon={Mic}
              onClick={() => {
                stopAudio();
                setMode('clone');
              }}
              variant={'primary'}
            >
              {t('voices.newClone')}
            </Button>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className={styles.empty}>
          <Search size={24} style={{ color: cssVar.colorTextQuaternary }} />
          <Text fontSize={13} type={'secondary'}>{t('voices.noMatch')}</Text>
          <Button onClick={() => { setQuery(''); setFilter('all'); }} size={'small'}>
            {t('origin.all')}
          </Button>
        </div>
      ) : (
        <div className={styles.body}>
          {/* Left Pane: Voice Asset List */}
          <div className={styles.listCol}>
            {filtered.map((item) => {
              const isSelected = selectedItem?.id === item.id;
              const isActive = activeVoiceId === item.voiceId;
              const isPlayingThis = track?.voiceId === item.id && track.playing;
              const isLoadedThis = track?.voiceId === item.id;
              const vendorLabel = VENDOR_LABEL[item.sourceVendor] ?? item.sourceVendor;
              const sigBars = generateVoiceSignatureBars(item.id, 14);

              return (
                <div
                  className={[styles.row, isSelected ? styles.rowSelected : ''].filter(Boolean).join(' ')}
                  data-testid={`voice-item-${item.id}`}
                  key={item.id}
                  onClick={() => setSelectedId(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(item.id);
                    }
                  }}
                  role="button"
                  tabIndex={0}
                >
                  <button
                    aria-label={isPlayingThis ? t('pack.cloneStop') : t('voices.preview')}
                    className={[styles.playCircle, isPlayingThis ? styles.playCircleActive : ''].filter(Boolean).join(' ')}
                    disabled={!item.sampleHash || busyId === item.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(item.id);
                      togglePlaySample(item);
                    }}
                    title={item.sampleHash ? (isPlayingThis ? t('pack.cloneStop') : t('voices.preview')) : t('voices.noSample')}
                    type="button"
                  >
                    {isPlayingThis ? <Pause size={12} /> : <Play size={12} style={{ marginLeft: 1 }} />}
                  </button>

                  <Flexbox gap={2} style={{ flex: 1, minWidth: 0 }}>
                    <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
                      <Text ellipsis={{ rows: 1 }} fontSize={13} style={{ minWidth: 0 }} weight={600}>
                        {item.name}
                      </Text>
                      <Tag size={'small'} style={{ flex: 'none', margin: 0 }}>{vendorLabel}</Tag>
                      {item.sourceWorkshopId && (
                        <Tag color={'purple'} size={'small'} style={{ flex: 'none', margin: 0 }}>
                          {t('voices.fromCommunity')}
                        </Tag>
                      )}
                      {item.visibility === 'workshop' && (
                        <Tag color={'cyan'} size={'small'} style={{ flex: 'none', margin: 0 }}>
                          {t('voices.publishedWorkshop')}
                        </Tag>
                      )}
                      {isActive && (
                        <Tag color={'green'} size={'small'} style={{ flex: 'none', margin: 0 }}>
                          {t('voices.inUse')}
                        </Tag>
                      )}
                    </Flexbox>
                    <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                      <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                        {[
                          item.sampleSec > 0 ? `${item.sampleSec.toFixed(1)}s` : null,
                          timeAgo(item.createdAt),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                      {(item.tags ?? []).slice(0, 3).map((tag) => (
                        <Text
                          fontSize={10}
                          key={tag}
                          style={{
                            background: cssVar.colorFillTertiary,
                            borderRadius: 4,
                            padding: '1px 6px',
                          }}
                          type={'secondary'}
                        >
                          {`#${tag}`}
                        </Text>
                      ))}
                    </Flexbox>
                  </Flexbox>

                  <div className={styles.miniWave}>
                    {sigBars.map((h, idx) => {
                      const lit = isLoadedThis && (idx + 1) / sigBars.length <= Math.max(0.08, progressRatio);
                      return (
                        <div
                          className={[styles.miniWaveBar, isPlayingThis ? styles.miniWaveLive : ''].filter(Boolean).join(' ')}
                          key={idx}
                          style={{
                            animationDelay: `${(idx % 7) * 70}ms`,
                            background: lit ? cssVar.colorPrimary : cssVar.colorTextQuaternary,
                            height: `${Math.round(h * 100)}%`,
                            opacity: lit ? 0.95 : 0.4,
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Pane: Voice Inspector & Live TTS Audition */}
          {selectedItem && (
            <div className={styles.inspector} data-testid="voice-inspector" key={selectedItem.id}>
              {editingMeta ? (
                <Flexbox gap={8}>
                  <Flexbox align={'center'} horizontal justify={'space-between'}>
                    <Text fontSize={12} weight={600}>{t('voices.editInfo')}</Text>
                    <Flexbox gap={4} horizontal>
                      <Button onClick={() => setEditingMeta(false)} size={'small'}>{t('art.cancel')}</Button>
                      <Button
                        data-testid="voice-meta-save"
                        disabled={!editName.trim()}
                        loading={busyId === selectedItem.id}
                        onClick={() => void saveEditMeta(selectedItem)}
                        size={'small'}
                        variant={'primary'}
                      >
                        {t('voices.saveInfo')}
                      </Button>
                    </Flexbox>
                  </Flexbox>
                  <Input
                    data-testid="voice-edit-name"
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder={t('pack.cloneNamePh')}
                    size={'small'}
                    value={editName}
                  />
                  <TextArea
                    autoSize={{ maxRows: 3, minRows: 2 }}
                    data-testid="voice-edit-desc"
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder={t('voices.notePh')}
                    value={editDesc}
                  />
                  <Flexbox gap={6} horizontal wrap={'wrap'}>
                    {editTags.map((tag) => (
                      <Tag
                        closable
                        key={tag}
                        onClose={() => setEditTags((prev) => prev.filter((item) => item !== tag))}
                        size={'small'}
                        style={{ margin: 0 }}
                      >
                        {`#${tag}`}
                      </Tag>
                    ))}
                  </Flexbox>
                  <Flexbox gap={4} horizontal>
                    <Input
                      onChange={(e) => setNewTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const clean = newTagInput.trim().replace(/^#+/, '').slice(0, 20);
                          if (clean && !editTags.includes(clean)) setEditTags((prev) => [...prev, clean].slice(0, 10));
                          setNewTagInput('');
                        }
                      }}
                      placeholder={t('voices.addTagPh')}
                      size={'small'}
                      value={newTagInput}
                    />
                    <Button
                      icon={Plus}
                      onClick={() => {
                        const clean = newTagInput.trim().replace(/^#+/, '').slice(0, 20);
                        if (clean && !editTags.includes(clean)) setEditTags((prev) => [...prev, clean].slice(0, 10));
                        setNewTagInput('');
                      }}
                      size={'small'}
                      title={t('voices.addTagPh')}
                    />
                  </Flexbox>
                </Flexbox>
              ) : (
                <>
                  <Flexbox align={'flex-start'} gap={8} horizontal justify={'space-between'}>
                    <Flexbox gap={2} style={{ minWidth: 0 }}>
                      <Text ellipsis={{ rows: 1 }} fontSize={15} weight={600}>{selectedItem.name}</Text>
                      <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                        {`${VENDOR_LABEL[selectedItem.sourceVendor] ?? selectedItem.sourceVendor} · ${selectedItem.model} · ${formatDateShort(selectedItem.createdAt)}`}
                      </Text>
                    </Flexbox>
                    <Button
                      data-testid="voice-edit-meta"
                      icon={Pencil}
                      onClick={() => beginEditMeta(selectedItem)}
                      size={'small'}
                    >
                      {t('voices.editInfo')}
                    </Button>
                  </Flexbox>

                  <div className={styles.specGrid}>
                    <div className={styles.specCell}>
                      <Text fontSize={10} type={'secondary'}>{t('voices.specDuration')}</Text>
                      <Text fontSize={12.5} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
                        {selectedItem.sampleSec > 0 ? `${selectedItem.sampleSec.toFixed(1)} s` : '—'}
                      </Text>
                    </div>
                    <div className={styles.specCell}>
                      <Text fontSize={10} type={'secondary'}>{t('voices.specFormat')}</Text>
                      <Text fontSize={12.5} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
                        24 kHz Mono
                      </Text>
                    </div>
                    <div className={styles.specCell}>
                      <Text fontSize={10} type={'secondary'}>{t('voices.specSize')}</Text>
                      <Text fontSize={12.5} style={{ fontVariantNumeric: 'tabular-nums' }} weight={600}>
                        {formatBytes(selectedItem.sampleBytes)}
                      </Text>
                    </div>
                  </div>

                  <Flexbox gap={6}>
                    <Text fontSize={11} type={'secondary'} weight={600}>{t('voices.tagsAndNote')}</Text>
                    <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                      {(selectedItem.tags ?? []).map((tag) => (
                        <Tag key={tag} size={'small'} style={{ margin: 0 }}>{`#${tag}`}</Tag>
                      ))}
                      <Input
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const inputEl = e.currentTarget;
                            void quickAddTag(selectedItem, inputEl.value).then(() => { inputEl.value = ''; });
                          }
                        }}
                        placeholder={`+ ${t('voices.addTagPh')}`}
                        size={'small'}
                        style={{ fontSize: 11, width: 112 }}
                      />
                    </Flexbox>
                    <Text fontSize={11.5} style={{ lineHeight: 1.5 }} type={'secondary'}>
                      {selectedItem.description?.trim() || t('voices.noNote')}
                    </Text>
                  </Flexbox>
                </>
              )}

              {/* Live TTS Audition Panel */}
              <div className={styles.auditionCard} data-testid="voice-live-audition">
                <Flexbox align={'center'} horizontal justify={'space-between'}>
                  <Flexbox align={'center'} gap={6} horizontal>
                    <Volume2 size={13} />
                    <Text fontSize={12} weight={600}>{t('voices.auditionTitle')}</Text>
                  </Flexbox>
                  <Text fontSize={10.5} type={'secondary'}>{t('voices.auditionSub')}</Text>
                </Flexbox>

                {!!billingError && <CreditNotice error={billingError} onRetry={() => void runLiveTtsAudition(selectedItem)} />}

                <Flexbox gap={6} horizontal wrap={'wrap'}>
                  {presets.map((pr) => (
                    <button
                      className={[styles.presetChip, auditionPresetId === pr.id ? styles.presetChipActive : ''].filter(Boolean).join(' ')}
                      key={pr.id}
                      onClick={() => {
                        setAuditionPresetId(pr.id);
                        setAuditionText(pr.text);
                      }}
                      type="button"
                    >
                      {pr.label}
                    </button>
                  ))}
                </Flexbox>

                <TextArea
                  autoSize={{ maxRows: 3, minRows: 2 }}
                  data-testid="inspector-audition-text"
                  onChange={(e) => {
                    setAuditionPresetId('');
                    setAuditionText(e.target.value);
                  }}
                  value={auditionText}
                />

                <Flexbox gap={6} horizontal>
                  <Button
                    data-testid="inspector-audition-run"
                    disabled={!auditionText.trim() || synthesizingId !== null || !account.user}
                    icon={synthesizingId === selectedItem.id ? Loader2 : Play}
                    loading={synthesizingId === selectedItem.id}
                    onClick={() => void runLiveTtsAudition(selectedItem)}
                    size={'small'}
                    style={{ flex: 1 }}
                    variant={'primary'}
                  >
                    {synthesizingId === selectedItem.id ? t('voices.auditionSynthesizing') : t('voices.auditionRun')}
                  </Button>
                  <Button
                    disabled={!selectedItem.sampleHash}
                    onClick={() => togglePlaySample(selectedItem)}
                    size={'small'}
                  >
                    {t('voices.auditionRef')}
                  </Button>
                </Flexbox>
                {(() => {
                  const est = auditionText.trim()
                    ? estimateSpeechCost(auditionText, { model: selectedItem.model, provider: selectedItem.provider }, ttsPricing)
                    : undefined;
                  return est ? (
                    <Text data-testid="inspector-audition-cost" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                      {t('voices.auditionCostEst')
                        .replace('{usd}', formatSpeechUsd(est.usd))
                        .replace('{chars}', String(est.chars))}
                    </Text>
                  ) : null;
                })()}
              </div>

              {/* Inspector Footer */}
              <div className={styles.inspFoot}>
                {confirmDeleteId === selectedItem.id ? (
                  <Flexbox align={'center'} gap={6} horizontal style={{ width: '100%' }}>
                    <Text fontSize={12} style={{ flex: 1 }} type={'danger'}>{t('wb.confirmDelete')}?</Text>
                    <Button disabled={busyId === selectedItem.id} onClick={() => setConfirmDeleteId(null)} size={'small'}>
                      {t('art.cancel')}
                    </Button>
                    <Button
                      danger
                      loading={busyId === selectedItem.id}
                      onClick={() => void confirmRemove(selectedItem)}
                      size={'small'}
                      variant={'primary'}
                    >
                      {t('wb.confirmDelete')}
                    </Button>
                  </Flexbox>
                ) : (
                  <>
                    {s.model ? (
                      activeVoiceId === selectedItem.voiceId ? (
                        <Tag color={'green'} style={{ margin: 0, padding: '4px 12px' }}>
                          {`✓ ${t('voices.inUseLong')}`}
                        </Tag>
                      ) : (
                        <Button
                          data-testid={`voice-use-${selectedItem.id}`}
                          disabled={busyId === selectedItem.id}
                          onClick={() => applyVoice(selectedItem)}
                          size={'small'}
                          variant={'primary'}
                        >
                          {t('voices.use')}
                        </Button>
                      )
                    ) : <span />}

                    <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                      {hasWorkshop() && !selectedItem.sourceWorkshopId && (
                        selectedItem.visibility === 'workshop' ? (
                          <Button
                            data-testid={`voice-in-workshop-${selectedItem.id}`}
                            icon={Store}
                            onClick={() => openWorkshopModal({ tab: 'mine' })}
                            size={'small'}
                            variant={'outline'}
                          >
                            {t('voices.publishedWorkshop')}
                          </Button>
                        ) : (
                          <Button
                            data-testid={`voice-publish-workshop-${selectedItem.id}`}
                            disabled={!selectedItem.sampleHash}
                            icon={Share2}
                            onClick={() => openWorkshopModal({ tab: 'upload', uploadKind: 'voice', voiceRecordId: selectedItem.id })}
                            size={'small'}
                            variant={'outline'}
                          >
                            {t('voices.publishWorkshop')}
                          </Button>
                        )
                      )}
                      <Button
                        disabled={!selectedItem.sampleHash}
                        icon={Download}
                        onClick={() => exportSample(selectedItem)}
                        size={'small'}
                      >
                        {t('voices.exportSample')}
                      </Button>
                      <Button
                        danger
                        icon={Trash2}
                        onClick={() => setConfirmDeleteId(selectedItem.id)}
                        size={'small'}
                      >
                        {t('wb.delete')}
                      </Button>
                    </Flexbox>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Persistent Transport Player Bar */}
      {track && (
        <div className={styles.transport} data-testid="voice-transport-bar">
          <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none', maxWidth: 220 }}>
            <button
              aria-label={track.playing ? t('pack.cloneStop') : t('voices.preview')}
              className={[styles.playCircle, track.playing ? styles.playCircleActive : ''].filter(Boolean).join(' ')}
              onClick={toggleTransportPlay}
              style={{ height: 26, width: 26 }}
              type="button"
            >
              {track.playing ? <Pause size={11} /> : <Play size={11} style={{ marginLeft: 1 }} />}
            </button>
            <div className={styles.tpEq}>
              {[50, 90, 65, 80].map((h, idx) => (
                <div
                  className={[styles.tpEqBar, track.playing ? styles.miniWaveLive : ''].filter(Boolean).join(' ')}
                  key={idx}
                  style={{
                    animationDelay: `${idx * 90}ms`,
                    height: `${h}%`,
                    opacity: track.playing ? 0.95 : 0.3,
                  }}
                />
              ))}
            </div>
            <Flexbox gap={2} style={{ minWidth: 0 }}>
              <Text ellipsis={{ rows: 1 }} fontSize={12} weight={600}>{track.voiceName}</Text>
              <Tag color={track.kind === 'cloned' ? 'blue' : undefined} size={'small'} style={{ alignSelf: 'flex-start', margin: 0 }}>
                {track.kind === 'cloned' ? t('voices.tpCloned') : t('voices.tpSample')}
              </Tag>
            </Flexbox>
          </Flexbox>

          <Flexbox align={'center'} gap={8} horizontal style={{ flex: 1 }}>
            <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums', width: 38 }} type={'secondary'}>
              {formatClipTime(track.currentSec)}
            </Text>
            <div className={styles.tpTrack} onClick={scrubTransport}>
              <div className={styles.tpFill} style={{ width: `${Math.round(progressRatio * 100)}%` }} />
            </div>
            <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums', textAlign: 'right', width: 38 }} type={'secondary'}>
              {formatClipTime(track.durationSec)}
            </Text>
          </Flexbox>

          <ActionIcon icon={X} onClick={stopAudio} size={'small'} title={t('pack.cloneStop')} />
        </div>
      )}
    </div>
  );
}

export function VoiceLibraryPane({
  initialMode = 'list',
  onClose,
  wb,
}: {
  initialMode?: 'clone' | 'list';
  onClose?: () => void;
  wb: Workbench;
}) {
  return (
    <Gate intent={{ modal: 'voices' }} wb={wb}>
      <VoiceLibraryView initialMode={initialMode} onClose={onClose} refreshKey={wb.refreshKey} />
    </Gate>
  );
}

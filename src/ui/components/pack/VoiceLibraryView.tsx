import { ActionIcon, Button, DropdownMenu, Flexbox, Input, Segmented, Tag, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { ArrowLeft, AudioLines, Check, Loader2, Mic, MoreHorizontal, Pencil, Play, Square, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  deleteVoice,
  hasVoiceClone,
  listVoices,
  renameVoice,
  type VoiceLibraryItem,
  type VoiceVendor,
  voiceSampleUrl,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { Gate } from '../workbench/Gate.tsx';
import type { Workbench } from '../workbench/useWorkbench.ts';
import { VoiceCloneForm } from './VoiceCloneForm.tsx';

const VENDOR_LABEL: Record<VoiceVendor, string> = {
  elevenlabs: 'ElevenLabs',
  fishaudio: 'Fish Audio',
  minimax: 'MiniMax',
};

const VOICES_CHANGED_EVENT = 'studio:voices-changed';

export const notifyVoicesChanged = (): void => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(VOICES_CHANGED_EVENT));
};

const styles = createStaticStyles(({ css, cssVar }) => ({
  empty: css`
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    justify-content: center;

    padding: 28px 16px;
    border: 1px dashed ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    text-align: center;
  `,
  list: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
    max-height: min(62vh, 520px);
    padding-right: 2px;
  `,
  row: css`
    display: flex;
    gap: 8px;
    align-items: center;

    padding: 8px 10px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};
    transition: border-color 0.15s ease, background-color 0.15s ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }
  `,
  rowActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: color-mix(in srgb, ${cssVar.colorPrimary} 8%, ${cssVar.colorFillQuaternary});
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

type Filter = 'all' | VoiceVendor;

export interface VoiceLibraryViewProps {
  /** Compact mode renders inside VoicePane without modal chrome or vendor filter tabs. */
  compact?: boolean;
  onClose?: () => void;
  refreshKey?: number;
}

export function VoiceLibraryView({ compact = false, onClose, refreshKey = 0 }: VoiceLibraryViewProps) {
  const studio = useStudio();
  const account = useAccount();
  const s = useSnapshot();
  const pack = studio.pack;
  const p = usePack(pack);

  const [mode, setMode] = useState<'list' | 'clone'>('list');
  const [items, setItems] = useState<VoiceLibraryItem[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const stopAudio = useCallback(() => {
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.src = '';
      audioRef.current = null;
    }
    setPlayingId(null);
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

  const togglePlay = (item: VoiceLibraryItem) => {
    if (playingId === item.id) {
      stopAudio();
      return;
    }
    stopAudio();
    const url = voiceSampleUrl(item.id);
    if (!url || !item.sampleHash) return;
    const el = new Audio(url);
    audioRef.current = el;
    setPlayingId(item.id);
    el.onended = () => {
      if (audioRef.current === el) stopAudio();
    };
    el.onerror = () => {
      if (audioRef.current === el) {
        stopAudio();
        studio.say(t('voices.playFailed'));
      }
    };
    void el.play().catch(() => {
      if (audioRef.current === el) stopAudio();
    });
  };

  const applyVoice = (item: VoiceLibraryItem) => {
    const vendorLabel = VENDOR_LABEL[item.sourceVendor] ?? item.sourceVendor;
    pack.setSpeech({
      credit: t('pack.cloneCredit').replace('{provider}', vendorLabel).replace('{name}', item.name),
      model: item.model,
      provider: item.provider,
      voice: item.voiceId,
    });
    studio.say(t('voices.applied').replace('{name}', item.name));
    if (!compact) onClose?.();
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

  const confirmRemove = async (item: VoiceLibraryItem) => {
    setBusyId(item.id);
    try {
      if (playingId === item.id) stopAudio();
      await deleteVoice(item.id);
      setItems((prev) => prev?.filter((v) => v.id !== item.id) ?? null);
      setConfirmDeleteId(null);
      notifyVoicesChanged();
    } catch (e) {
      studio.say(`${t('failed')}: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  };

  const canClone = !compact && hasVoiceClone();

  if (!compact && mode === 'clone') {
    return (
      <Flexbox data-testid="voice-library-clone" gap={10}>
        <Flexbox align={'center'} gap={6} horizontal>
          <Button
            data-testid="voices-back"
            icon={ArrowLeft}
            onClick={() => setMode('list')}
            size={'small'}
            type={'text'}
          >
            {t('voices.backToList')}
          </Button>
          <Text fontSize={13} weight={600}>{t('voices.newClone')}</Text>
        </Flexbox>
        <VoiceCloneForm
          allowOptionalApply
          onSuccess={() => {
            setMode('list');
            load();
          }}
        />
      </Flexbox>
    );
  }

  if (items === null) {
    return (
      <Flexbox align={'center'} gap={6} horizontal style={{ padding: compact ? '6px 0' : '24px 0' }}>
        <Loader2 className="spin" size={14} />
        <Text fontSize={12} type={'secondary'}>{t('voices.loading')}</Text>
      </Flexbox>
    );
  }

  const shown = compact ? items : items.filter((v) => filter === 'all' || v.sourceVendor === filter);
  const activeVoiceId = p.speech.voice?.trim() || '';

  return (
    <Flexbox data-testid={compact ? 'voice-library-compact' : 'voice-library'} gap={8}>
      {!compact && (
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
          <Segmented
            onChange={(v) => setFilter(v as Filter)}
            options={[
              { label: t('origin.all'), value: 'all' },
              { label: 'MiniMax', value: 'minimax' },
              { label: 'Fish Audio', value: 'fishaudio' },
              { label: 'ElevenLabs', value: 'elevenlabs' },
            ]}
            size={'small'}
            value={filter}
          />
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
      )}

      {error && <Text fontSize={12} type={'danger'}>{error}</Text>}

      {!shown.length && !error && (
        compact ? (
          <Text fontSize={12} type={'secondary'}>{t('voices.emptyCompact')}</Text>
        ) : (
          <div className={styles.empty}>
            <AudioLines size={24} style={{ color: cssVar.colorTextQuaternary }} />
            <Text fontSize={13} weight={500}>{t('voices.emptyTitle')}</Text>
            <Text fontSize={12} style={{ maxWidth: 360 }} type={'secondary'}>{t('voices.emptyHint')}</Text>
            {canClone && (
              <Button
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
          </div>
        )
      )}

      {shown.length > 0 && (
        <div className={compact ? undefined : styles.list} style={compact ? { display: 'flex', flexDirection: 'column', gap: 6 } : undefined}>
          {shown.map((item) => {
            const isActive = activeVoiceId === item.voiceId;
            const isPlaying = playingId === item.id;
            const isRenaming = renamingId === item.id;
            const isConfirmingDelete = confirmDeleteId === item.id;
            const isBusy = busyId === item.id;
            const vendorLabel = VENDOR_LABEL[item.sourceVendor] ?? item.sourceVendor;

            return (
              <div
                className={[styles.row, isActive ? styles.rowActive : ''].filter(Boolean).join(' ')}
                data-testid={`voice-item-${item.id}`}
                key={item.id}
              >
                <ActionIcon
                  disabled={!item.sampleHash || isBusy}
                  icon={isPlaying ? Square : Play}
                  onClick={() => togglePlay(item)}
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
                      <ActionIcon disabled={isBusy} icon={Check} onClick={() => void commitRename(item)} size={'small'} />
                      <ActionIcon disabled={isBusy} icon={X} onClick={() => setRenamingId(null)} size={'small'} />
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
                        {[
                          item.sampleSec > 0 ? `${item.sampleSec.toFixed(1)}s` : null,
                          !compact ? timeAgo(item.createdAt) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || item.model}
                      </Text>
                    </>
                  )}
                </Flexbox>

                {isConfirmingDelete ? (
                  <Flexbox align={'center'} gap={4} horizontal>
                    <Button disabled={isBusy} onClick={() => setConfirmDeleteId(null)} size={'small'}>
                      {t('art.cancel')}
                    </Button>
                    <Button danger loading={isBusy} onClick={() => void confirmRemove(item)} size={'small'} variant={'primary'}>
                      {t('wb.confirmDelete')}
                    </Button>
                  </Flexbox>
                ) : (
                  <Flexbox align={'center'} gap={4} horizontal style={{ flex: 'none' }}>
                    {s.model && (
                      isActive ? (
                        <Tag color={'green'} size={'small'}>{t('voices.inUse')}</Tag>
                      ) : (
                        <Button
                          data-testid={`voice-use-${item.id}`}
                          disabled={isBusy}
                          onClick={() => applyVoice(item)}
                          size={'small'}
                        >
                          {compact ? t('voices.useShort') : t('voices.use')}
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
        </div>
      )}
    </Flexbox>
  );
}

export function VoiceLibraryPane({
  onClose,
  wb,
}: {
  onClose?: () => void;
  wb: Workbench;
}) {
  return (
    <Gate intent={{ modal: 'voices' }} wb={wb}>
      <VoiceLibraryView onClose={onClose} refreshKey={wb.refreshKey} />
    </Gate>
  );
}

import { Button, Flexbox, Input, Modal, Text } from '@lobehub/ui';
import { ExternalLink, Link2, RotateCcw, SlidersHorizontal, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { configuredAgentSplitUrl, customAgentSplitUrl, setCustomAgentSplitUrl } from '../../../config.ts';
import { normalizeAgentSplitUrl, normalizeImportUrl } from '../../../lib/importUrl.ts';
import { fetchImportFile } from '../../../platform/index.ts';
import { t } from '../../i18n.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import type { CreateTarget } from './CreateModal.tsx';

export interface AgentSplitModalProps {
  onClose: () => void;
  open: boolean;
  target: CreateTarget;
}

/**
 * Embedded shared LobeHub Agent (e.g. `https://lobehub.com/a/live2d`, or a user-configured private heterogeneous Agent
 * URL stored locally) as a conversational character/look creation path.
 * Users chat with the splitter agent directly inside the modal (or open it in a new tab) and load the resulting ZIP/PSD
 * onto the stage by pasting the download URL, picking the file, or dropping it onto the window.
 */
export function AgentSplitModal({ onClose, open, target }: AgentSplitModalProps) {
  const studio = useStudio();
  const s = useSnapshot();
  const defaultAgentUrl = configuredAgentSplitUrl();
  const fileRef = useRef<HTMLInputElement>(null);
  const [customUrl, setCustomUrl] = useState<string | undefined>(() => customAgentSplitUrl());
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState(() => customAgentSplitUrl() ?? '');
  const [customError, setCustomError] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    if (!open) return;
    const saved = customAgentSplitUrl();
    setCustomUrl(saved);
    setCustomDraft(saved ?? '');
    setCustomError(null);
  }, [open]);

  const agentUrl = customUrl ?? defaultAgentUrl;
  if (!agentUrl) return null;

  const saveCustomAgent = () => {
    const trimmed = customDraft.trim();
    if (!trimmed) {
      setCustomAgentSplitUrl(null);
      setCustomUrl(undefined);
      setCustomDraft('');
      setCustomError(null);
      setCustomOpen(false);
      return;
    }
    const normalized = normalizeAgentSplitUrl(trimmed);
    if (!normalized) {
      setCustomError(t('agentSplit.invalidAgentUrl'));
      return;
    }
    setCustomAgentSplitUrl(normalized);
    setCustomUrl(normalized);
    setCustomDraft(normalized);
    setCustomError(null);
    setCustomOpen(false);
  };

  const resetCustomAgent = () => {
    setCustomAgentSplitUrl(null);
    setCustomUrl(undefined);
    setCustomDraft('');
    setCustomError(null);
    setCustomOpen(false);
  };

  const loadFiles = async (files: File[]) => {
    if (!files.length || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (target === 'look' && s.model) {
        await studio.addLookFromLayers(files);
      } else {
        await studio.loadLayered(files);
      }
      setUrlInput('');
      onClose();
    } catch (e) {
      setError((e as Error).message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const importFromUrl = async () => {
    const normalized = normalizeImportUrl(urlInput);
    if (!normalized) {
      setError(t('agentSplit.invalidUrl'));
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const { blob, name } = await fetchImportFile(normalized);
      const file = new File([blob], name, { type: blob.type });
      if (target === 'look' && s.model) {
        await studio.addLookFromLayers([file]);
      } else {
        await studio.loadLayered([file]);
      }
      setUrlInput('');
      onClose();
    } catch (e) {
      setError((e as Error).message || String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      destroyOnHidden
      footer={null}
      onCancel={onClose}
      open={open}
      title={t(target === 'look' ? 'agentSplit.lookTitle' : 'agentSplit.title')}
      width={'min(1120px, 95vw)'}
    >
      <div
        data-target={target}
        data-testid="agent-split-modal"
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDropping(false);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!dropping) setDropping(true);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDropping(false);
          const files = [...(e.dataTransfer?.files ?? [])];
          if (files.length) void loadFiles(files);
        }}
        style={{ position: 'relative' }}
      >
        <Flexbox gap={8} style={{ marginBottom: 10 }}>
          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
            <Text fontSize={12} type={'secondary'}>{t('agentSplit.hint')}</Text>
            <Flexbox align={'center'} gap={6} horizontal>
              <Button
                data-testid="agent-split-switch-agent"
                icon={SlidersHorizontal}
                onClick={() => {
                  setCustomOpen((v) => !v);
                  setCustomError(null);
                }}
                size={'small'}
                variant={customUrl ? 'outline' : undefined}
              >
                {customUrl ? t('agentSplit.customAgentActive') : t('agentSplit.switchAgent')}
              </Button>
              <Button
                data-testid="agent-split-open-tab"
                icon={ExternalLink}
                onClick={() => window.open(agentUrl, '_blank', 'noopener,noreferrer')}
                size={'small'}
              >
                {t('agentSplit.openTab')}
              </Button>
            </Flexbox>
          </Flexbox>

          {customOpen && (
            <Flexbox gap={4}>
              <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
                <Input
                  data-testid="agent-split-custom-agent-input"
                  onChange={(e) => {
                    setCustomDraft(e.target.value);
                    if (customError) setCustomError(null);
                  }}
                  onPressEnter={saveCustomAgent}
                  placeholder={t('agentSplit.customAgentPlaceholder')}
                  size={'small'}
                  style={{ flex: 1, minWidth: 240 }}
                  value={customDraft}
                />
                <Button
                  data-testid="agent-split-custom-agent-apply"
                  onClick={saveCustomAgent}
                  size={'small'}
                  variant={'primary'}
                >
                  {t('agentSplit.applyAgent')}
                </Button>
                {customUrl && (
                  <Button
                    data-testid="agent-split-custom-agent-reset"
                    icon={RotateCcw}
                    onClick={resetCustomAgent}
                    size={'small'}
                  >
                    {t('agentSplit.resetAgent')}
                  </Button>
                )}
              </Flexbox>
              {customError && <Text fontSize={12} type={'danger'}>{customError}</Text>}
            </Flexbox>
          )}

          <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
            <Input
              data-testid="agent-split-url-input"
              disabled={busy}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (error) setError(null);
              }}
              onPressEnter={() => { void importFromUrl(); }}
              placeholder={t('agentSplit.importUrlPlaceholder')}
              size={'small'}
              style={{ flex: 1, minWidth: 220 }}
              value={urlInput}
            />
            <Button
              data-testid="agent-split-url-submit"
              disabled={!urlInput.trim() || busy}
              icon={Link2}
              loading={busy}
              onClick={() => { void importFromUrl(); }}
              size={'small'}
              variant={'primary'}
            >
              {busy ? t('agentSplit.importing') : t('agentSplit.importUrl')}
            </Button>
            <Button
              data-testid="agent-split-file-pick"
              disabled={busy}
              icon={Upload}
              onClick={() => fileRef.current?.click()}
              size={'small'}
            >
              {t('agentSplit.importFile')}
            </Button>
          </Flexbox>

          {error && <Text fontSize={12} type={'danger'}>{error}</Text>}
        </Flexbox>

        <iframe
          allow="clipboard-read; clipboard-write"
          data-testid="agent-split-iframe"
          src={agentUrl}
          style={{
            background: 'var(--lobe-color-bg-container)',
            border: '1px solid var(--lobe-color-border-secondary)',
            borderRadius: 8,
            display: 'block',
            height: 'min(72vh, 700px)',
            width: '100%',
          }}
          title={t('agentSplit.title')}
        />

        <input
          accept=".zip,.psd,image/png,application/json"
          hidden
          multiple
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            if (files.length) void loadFiles(files);
            e.target.value = '';
          }}
          ref={fileRef}
          type="file"
        />

        {dropping && (
          <Flexbox
            align={'center'}
            justify={'center'}
            style={{
              background: 'var(--lobe-color-bg-mask, rgba(0,0,0,0.45))',
              border: '2px dashed var(--lobe-color-primary)',
              borderRadius: 8,
              color: '#fff',
              fontSize: 15,
              fontWeight: 600,
              inset: 0,
              pointerEvents: 'none',
              position: 'absolute',
              zIndex: 10,
            }}
          >
            {t('agentSplit.dropHint')}
          </Flexbox>
        )}
      </div>
    </Modal>
  );
}

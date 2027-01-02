import { ActionIcon, DropdownMenu, Flexbox, Text, createStaticStyles, cssVar } from '@lobehub/ui';
import { Check, ChevronDown, Plus, Repeat2 } from 'lucide-react';
import { useEffect, useState } from 'react';

import { t } from '../../i18n.ts';
import { projectAvatar } from '../../model.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { packIdentity } from './PackExport.tsx';

const cardStyles = createStaticStyles(({ css, cssVar }) => ({
  lookBtn: css`
    cursor: pointer;

    display: inline-flex;
    gap: 4px;
    align-items: center;

    max-width: 100%;
    padding: 1px 6px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusSM};

    font-size: 11px;
    line-height: 1.5;
    color: ${cssVar.colorTextSecondary};

    background: ${cssVar.colorFillTertiary};

    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
      background: ${cssVar.colorFillSecondary};
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  lookLabel: css`
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
}));

/** the character on the stage, as a small card under the title: her picture, her name, quick look switcher, switch trigger, and quick-create button */
export function CharacterCard({ onPrefetch, onSwitch }: { onPrefetch?: () => void; onSwitch: () => void }) {
  const studio = useStudio();
  const { model, modelId, looks, lookId, lookName, loading, projectName } = useSnapshot();
  const p = usePack(studio.pack);
  const [thumb, setThumb] = useState('');
  const primaryLookId = looks[0]?.id ?? '';
  useEffect(() => {
    if (!model) { setThumb(''); return; }
    let url = '';
    let gone = false;
    // her own picture, not the look on the stage — cropped from full-res source so 40px Retina avatars stay crisp
    void projectAvatar(studio.characterModel() ?? model, 160).then((b) => { if (gone) return; url = URL.createObjectURL(b); setThumb(url); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [modelId, looks.length, primaryLookId]); // eslint-disable-line react-hooks/exhaustive-deps
  void lookName;
  void projectName;
  if (!model) return null;
  const who = packIdentity(p, studio.characterName());
  const allLooks = studio.looksWithModels();
  const currentLabel = studio.currentLookName() || t('looks.main');
  const lookMenuItems = [
    ...allLooks.map((l, idx) => ({
      icon: l.id === lookId ? Check : undefined,
      key: l.id,
      label: idx === 0 && allLooks.length > 1 && l.name !== t('looks.main') ? `${l.name} (${t('looks.defaultTag')})` : l.name,
      onClick: () => { if (l.id !== lookId) studio.switchLook(l.id); },
    })),
    { type: 'divider' as const },
    {
      disabled: loading,
      icon: Plus,
      key: '__create_look__',
      label: t('create.look'),
      onClick: () => window.dispatchEvent(new CustomEvent('studio:create', { detail: 'look' })),
    },
  ];
  return (
    <PanelBlock clickable data-testid="character-card" gap={8} onClick={onSwitch} onFocus={onPrefetch} onMouseEnter={onPrefetch} padding={8} style={{ cursor: 'pointer' }} title={t('chars.switch')}>
      <Flexbox align={'center'} gap={8} horizontal>
        <Repeat2 aria-hidden data-testid="open-character-list" size={16} style={{ flex: 'none', opacity: 0.6 }} />
        <div style={{ background: cssVar.colorFillSecondary, borderRadius: '50%', flex: 'none', height: 40, overflow: 'hidden', width: 40 }}>
          {thumb && <img alt="" draggable={false} src={thumb} style={{ display: 'block', height: '100%', objectFit: 'cover', width: '100%' }} />}
        </div>
        <Flexbox flex={1} gap={2} style={{ minWidth: 0 }}>
          <Text ellipsis fontSize={13} weight={600}>{who.name}</Text>
          {/* quick look switcher: switch between this character's looks or add a new look from any tab */}
          <Flexbox horizontal>
            <span
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
              style={{ display: 'inline-flex', maxWidth: '100%' }}
            >
              <DropdownMenu items={lookMenuItems} placement={'bottomLeft'}>
                <button
                  aria-label={t('looks.switch')}
                  className={cardStyles.lookBtn}
                  data-testid="current-look-tag"
                  title={t('looks.switch')}
                  type="button"
                >
                  <span className={cardStyles.lookLabel}>{currentLabel}</span>
                  <ChevronDown aria-hidden size={11} style={{ flex: 'none', opacity: 0.7 }} />
                </button>
              </DropdownMenu>
            </span>
          </Flexbox>
        </Flexbox>
        <ActionIcon aria-label={t('create.character')} data-testid="new-character" icon={Plus} onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('studio:create', { detail: 'character' })); }} size={'small'} style={{ flex: 'none' }} title={t('create.character')} />
      </Flexbox>
    </PanelBlock>
  );
}

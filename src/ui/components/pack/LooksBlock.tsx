import { ActionIcon, DropdownMenu, Flexbox, Input, Text, createStaticStyles } from '@lobehub/ui';
import { MoreHorizontal, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { t } from '../../i18n.ts';
import { projectThumbnail } from '../../model.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';

const looksStyles = createStaticStyles(({ css, cssVar }) => ({
  addBar: css`
    grid-column: 1 / -1;
    min-height: 34px;
    flex-direction: row;
    gap: 6px;
  `,
  addTile: css`
    cursor: pointer;

    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: center;
    justify-content: center;

    min-height: 102px;
    padding: 8px;
    border: 1px dashed ${cssVar.colorBorder};
    border-radius: ${cssVar.borderRadius};

    color: ${cssVar.colorTextSecondary};
    background: transparent;

    transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

    &:hover:not(:disabled) {
      border-color: ${cssVar.colorPrimary};
      color: ${cssVar.colorText};
      background: ${cssVar.colorFillQuaternary};
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }
  `,
  badge: css`
    pointer-events: none;

    position: absolute;
    inset-block-start: 4px;
    inset-inline-start: 4px;

    display: inline-flex;
    gap: 2px;
    align-items: center;

    padding: 1px 6px;
    border-radius: ${cssVar.borderRadiusXS};

    font-size: 10px;
    font-weight: 600;
    line-height: 1.4;
    color: ${cssVar.colorText};

    background: ${cssVar.colorBgElevated};
    border: 1px solid ${cssVar.colorBorderSecondary};
  `,
  badgeActive: css`
    color: ${cssVar.colorPrimary};
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorBgElevated};
  `,
  grid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  `,
  moreWrap: css`
    position: absolute;
    inset-block-start: 4px;
    inset-inline-end: 4px;

    display: inline-flex;

    border-radius: ${cssVar.borderRadiusSM};
    background: ${cssVar.colorBgElevated};
    border: 1px solid ${cssVar.colorBorderSecondary};
    opacity: 0;

    transition: opacity 120ms ease;

    @media (hover: none) {
      opacity: 1;
    }
  `,
  thumbBox: css`
    position: relative;

    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;

    height: 70px;
    border-radius: ${cssVar.borderRadiusSM};

    background: ${cssVar.colorFillQuaternary};
  `,
  tile: css`
    cursor: pointer;

    position: relative;

    display: flex;
    flex-direction: column;
    gap: 6px;

    min-width: 0;
    padding: 6px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorFillQuaternary};

    transition: border-color 150ms ease, background-color 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }

    &:hover [data-look-more='true'],
    &:focus-within [data-look-more='true'] {
      opacity: 1;
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  tileActive: css`
    cursor: default;
    border-color: ${cssVar.colorPrimary};
    box-shadow: inset 0 0 0 1px ${cssVar.colorPrimaryBorder};

    &:hover {
      border-color: ${cssVar.colorPrimary};
    }
  `,
}));

/** Compact horizontal wardrobe strip at the top of the Character tab. */
export function LooksBlock() {
  const studio = useStudio();
  const { model, modelId, lookId, lookName, looks, loading } = useSnapshot();
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const cancelEditRef = useRef(false);
  void lookName;

  const lookOrderKey = looks.map((l) => l.id).join(',');

  useEffect(() => {
    if (!model) { setThumbs({}); return; }
    let gone = false;
    const urls: string[] = [];
    void (async () => {
      const next: Record<string, string> = {};
      for (const l of studio.looksWithModels()) {
        const u = URL.createObjectURL(await projectThumbnail(l.model, 200));
        urls.push(u);
        next[l.id] = u;
      }
      if (!gone) setThumbs(next);
    })();
    return () => { gone = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [modelId, lookOrderKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!model) return null;

  const items = studio.looksWithModels();
  const commitRename = (id: string) => {
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditing(null);
      return;
    }
    if (editing !== id) return;
    studio.renameLook(id, draftName);
    setEditing(null);
  };

  const addSpansRow = items.length % 2 === 0;

  return (
    <PanelBlock data-testid="character-looks-card" gap={8} padding={12}>
      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('looks.title')}</Text>
        {items.length > 1 && (
          <Text fontSize={11} type={'secondary'}>{items.length}</Text>
        )}
      </Flexbox>

      <div className={looksStyles.grid}>
        {items.map((it, idx) => {
          const current = it.id === lookId;
          const isDefault = idx === 0;
          const menuItems = [
            {
              icon: Pencil,
              key: 'rename',
              label: t('looks.rename'),
              onClick: () => {
                cancelEditRef.current = false;
                setDraftName(it.name);
                setEditing(it.id);
              },
            },
            ...(items.length > 1 && !isDefault
              ? [{
                  icon: Star,
                  key: 'set-default',
                  label: t('looks.setDefault'),
                  onClick: () => studio.setDefaultLook(it.id),
                }]
              : []),
            ...(items.length > 1
              ? [
                  { type: 'divider' as const },
                  {
                    danger: true,
                    icon: Trash2,
                    key: 'remove',
                    label: t('looks.remove'),
                    onClick: () => {
                      if (window.confirm(t('looks.removeAsk'))) studio.removeLook(it.id);
                    },
                  },
                ]
              : []),
          ];

          return (
            <div
              aria-current={current ? 'true' : undefined}
              className={[looksStyles.tile, current ? looksStyles.tileActive : ''].filter(Boolean).join(' ')}
              data-testid="look-item"
              key={it.id}
              onClick={() => { if (!current && editing !== it.id) studio.switchLook(it.id); }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !current && editing !== it.id) {
                  e.preventDefault();
                  studio.switchLook(it.id);
                }
              }}
              role="button"
              tabIndex={0}
            >
              <div className={looksStyles.thumbBox}>
                {thumbs[it.id] && (
                  <img
                    alt={it.name}
                    draggable={false}
                    src={thumbs[it.id]}
                    style={{ height: '100%', objectFit: 'contain', width: '100%' }}
                  />
                )}
                {current ? (
                  <span className={[looksStyles.badge, looksStyles.badgeActive].join(' ')}>
                    {items.length > 1 && isDefault && <Star size={9} />}
                    {t('chars.current')}
                  </span>
                ) : items.length > 1 && isDefault ? (
                  <span className={looksStyles.badge}>{t('looks.defaultTag')}</span>
                ) : null}

                {editing !== it.id && (
                  <span
                    className={looksStyles.moreWrap}
                    data-look-more="true"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <DropdownMenu items={menuItems} placement={'bottomRight'}>
                      <ActionIcon
                        aria-label={t('art.more')}
                        data-testid="look-more"
                        icon={MoreHorizontal}
                        size={{ blockSize: 22, size: 13 }}
                      />
                    </DropdownMenu>
                  </span>
                )}
              </div>

              <Flexbox
                align={'center'}
                gap={4}
                horizontal
                onClick={(e) => { if (editing === it.id) e.stopPropagation(); }}
                style={{ minHeight: 20, paddingInline: 2 }}
              >
                {editing === it.id ? (
                  <Input
                    autoFocus
                    data-testid="look-rename-input"
                    maxLength={60}
                    onBlur={() => commitRename(it.id)}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Escape') {
                        cancelEditRef.current = true;
                        setEditing(null);
                      }
                    }}
                    onPressEnter={() => commitRename(it.id)}
                    size={'small'}
                    style={{ flex: 1 }}
                    value={draftName}
                  />
                ) : (
                  <Text ellipsis fontSize={12} style={{ flex: 1, minWidth: 0 }} weight={current ? 600 : 500}>
                    {it.name}
                  </Text>
                )}
              </Flexbox>
            </div>
          );
        })}

        <button
          className={[looksStyles.addTile, addSpansRow ? looksStyles.addBar : ''].filter(Boolean).join(' ')}
          data-testid="create-look"
          disabled={loading}
          onClick={() => window.dispatchEvent(new CustomEvent('studio:create', { detail: 'look' }))}
          title={t('looks.addHint')}
          type="button"
        >
          <Plus size={14} />
          <Text fontSize={12} style={{ color: 'inherit' }}>{t('create.look')}</Text>
        </button>
      </div>

      <Text fontSize={11} type={'secondary'}>{t('looks.hint')}</Text>
    </PanelBlock>
  );
}

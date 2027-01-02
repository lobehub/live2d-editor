import { Button, CopyButton, Flexbox, Input, Segmented, Tag, Text, TextArea, Tooltip, createStaticStyles } from '@lobehub/ui';
import { ChevronRight, FileArchive, FileJson, Layers, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { t } from '../../i18n.ts';
import { usePack } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';
import { LooksBlock } from './LooksBlock.tsx';
import { PackExport, packIdentity } from './PackExport.tsx';

const charStyles = createStaticStyles(({ css, cssVar }) => ({
  advChevron: css`
    transition: transform 150ms ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  advChevronOpen: css`
    transform: rotate(90deg);
  `,
  advToggle: css`
    cursor: pointer;

    display: flex;
    gap: 4px;
    align-items: center;

    width: fit-content;
    padding: 2px 4px;
    border: none;
    border-radius: ${cssVar.borderRadiusSM};

    background: transparent;
    font-size: 12px;
    color: ${cssVar.colorTextSecondary};
    transition: color 150ms ease, background-color 150ms ease;

    &:hover {
      background: ${cssVar.colorFillTertiary};
      color: ${cssVar.colorText};
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  divider: css`
    height: 1px;
    background: ${cssVar.colorBorderSecondary};
  `,
  mono: css`
    font-family: ${cssVar.fontFamilyCode};
  `,
  num: css`
    font-variant-numeric: tabular-nums;
  `,
}));

/** a labelled field, with an optional right-side meta or bottom note */
function Field({
  children,
  hint,
  label,
  labelExtra,
}: {
  children: React.ReactNode;
  hint?: string;
  label: string;
  labelExtra?: React.ReactNode;
}) {
  return (
    <Flexbox gap={4}>
      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        {labelExtra}
      </Flexbox>
      {children}
      {hint && <Text fontSize={11} type={'secondary'}>{hint}</Text>}
    </Flexbox>
  );
}

/** 角色名称：独立置顶卡片，放在形象上方 */
export function NameBlock() {
  const studio = useStudio();
  const pack = studio.pack;
  const p = usePack(pack);
  const { modelId, projectId, projectName } = useSnapshot();
  void projectName;
  const fallbackName = studio.characterName();
  const syncedName = p.profile.name || fallbackName;
  const targetKey = `${modelId}:${projectId ?? ''}`;
  const [nameDraft, setNameDraft] = useState(() => syncedName);
  const prevTargetKeyRef = useRef(targetKey);
  const editingNameRef = useRef(false);
  const dirtyNameRef = useRef(false);
  const latestNameRef = useRef(nameDraft);
  latestNameRef.current = nameDraft;

  useEffect(() => {
    const switched = prevTargetKeyRef.current !== targetKey;
    prevTargetKeyRef.current = targetKey;
    if (switched) {
      editingNameRef.current = false;
      dirtyNameRef.current = false;
      setNameDraft(syncedName);
      return;
    }
    if (!editingNameRef.current) {
      setNameDraft(syncedName);
      dirtyNameRef.current = false;
    }
  }, [syncedName, targetKey]);

  const commitName = (endEditing: boolean) => {
    if (endEditing) editingNameRef.current = false;
    if (!dirtyNameRef.current) return;
    dirtyNameRef.current = false;
    const trimmed = latestNameRef.current.trim();
    if (!trimmed) {
      if (endEditing) {
        setNameDraft(syncedName);
        if (projectId) pack.syncProfileName(syncedName);
      }
      return;
    }
    void studio.renameCharacter(trimmed).catch((e: Error) => studio.say(e.message));
  };
  const commitNameRef = useRef(commitName);
  commitNameRef.current = commitName;
  useEffect(() => () => { commitNameRef.current(true); }, []);

  return (
    <PanelBlock data-testid="character-name-card" gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>{t('char.nameTitle')}</Text>
      <Input
        aria-label={t('char.nameTitle')}
        data-testid="char-name"
        maxLength={40}
        onBlur={() => commitName(true)}
        onChange={(e) => {
          const next = e.target.value;
          editingNameRef.current = true;
          dirtyNameRef.current = true;
          setNameDraft(next);
          if (projectId) pack.syncProfileName(next);
          else pack.setProfile({ name: next });
        }}
        onFocus={() => { editingNameRef.current = true; }}
        onPressEnter={() => commitName(false)}
        placeholder={fallbackName || t('proj.namePlaceholder')}
        size={'small'}
        value={nameDraft}
      />
    </PanelBlock>
  );
}

/** 角色信息: gender, description, author, and collapsible read-only pack ID */
export function InfoBlock() {
  const studio = useStudio();
  const pack = studio.pack;
  const p = usePack(pack);
  const { modelId, projectName } = useSnapshot();
  void modelId;
  void projectName;
  const [showIdEdit, setShowIdEdit] = useState(false);
  const who = packIdentity(p, studio.characterName());

  return (
    <PanelBlock data-testid="character-info-card" gap={8} padding={12}>
      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.infoTitle')}</Text>
        <Tooltip title={t('char.idTooltip')}>
          <Tag
            className={charStyles.mono}
            data-testid="char-id-badge"
            size={'small'}
            style={{ margin: 0, maxWidth: 164, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {who.id}
          </Tag>
        </Tooltip>
      </Flexbox>

      <Field label={t('pack.gender')}>
        <Segmented
          block
          onChange={(v) => pack.setProfile({ gender: v as '' | 'female' | 'male' })}
          options={[
            { label: t('pack.gender.none'), value: '' },
            { label: t('pack.gender.female'), value: 'female' },
            { label: t('pack.gender.male'), value: 'male' },
          ]}
          size={'small'}
          value={p.profile.gender}
        />
      </Field>

      <Field
        label={t('pack.description')}
        labelExtra={
          <Text className={charStyles.num} fontSize={11} type={'secondary'}>
            {`${p.profile.description.length} / 200`}
          </Text>
        }
      >
        <TextArea
          aria-label={t('pack.description')}
          autoSize={{ maxRows: 4, minRows: 2 }}
          maxLength={200}
          onChange={(e) => pack.setProfile({ description: e.target.value })}
          placeholder={t('pack.descriptionPh')}
          value={p.profile.description}
        />
      </Field>

      <Field label={t('pack.author')}>
        <Input
          aria-label={t('pack.author')}
          onChange={(e) => pack.setProfile({ author: e.target.value })}
          placeholder={t('pack.authorPh')}
          size={'small'}
          value={p.profile.author}
        />
      </Field>

      <div className={charStyles.divider} />

      <button
        aria-expanded={showIdEdit}
        className={charStyles.advToggle}
        data-testid="char-id-toggle"
        onClick={() => setShowIdEdit((v) => !v)}
        type="button"
      >
        <ChevronRight
          className={[charStyles.advChevron, showIdEdit ? charStyles.advChevronOpen : ''].filter(Boolean).join(' ')}
          size={13}
        />
        <span>{t('char.advancedId')}</span>
      </button>

      {showIdEdit && (
        <Field hint={t('pack.idHint')} label={t('pack.id')}>
          <Input
            aria-label={t('pack.id')}
            aria-readonly="true"
            className={charStyles.mono}
            data-testid="char-id"
            readOnly
            size={'small'}
            style={{ color: 'var(--lobe-color-text-secondary)', cursor: 'default' }}
            suffix={<CopyButton content={who.id} size={'small'} />}
            value={who.id}
          />
        </Field>
      )}
    </PanelBlock>
  );
}

/** 统一导出卡片：LobePet 角色包发布/导出 + 模型资源导出（分层 PSD / PNG 部件包 / JSON） */
function ExportBlock() {
  const studio = useStudio();
  const s = useSnapshot();
  const rows = [
    { icon: Layers, id: 'btn-export-psd', label: t('exportPsd'), run: () => studio.exportPsd() },
    { icon: FileArchive, id: 'btn-export-zip', label: t('exportZip'), run: () => void studio.exportZip() },
    { icon: FileJson, id: 'btn-export-json', label: t('exportJson'), run: () => studio.exportJson() },
  ];
  return (
    <PanelBlock data-testid="character-export" gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>{t('tab.export')}</Text>
      <PackExport embedded />
      <div className={charStyles.divider} />
      {rows.map((r) => (
        <Button block disabled={!s.model} icon={r.icon} id={r.id} key={r.id} onClick={r.run} size={'small'}>{r.label}</Button>
      ))}
    </PanelBlock>
  );
}

/** 高级操作：删除当前角色或草稿 */
function AdvancedBlock() {
  const studio = useStudio();
  const s = useSnapshot();
  const currentId = s.projectId ?? s.draftId ?? undefined;
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  useEffect(() => { setConfirming(false); }, [currentId]);
  if (!currentId) return null;
  return (
    <PanelBlock data-testid="settings-advanced" gap={8} padding={12}>
      <Text fontSize={12} type={'secondary'} weight={600}>{t('tab.advanced')}</Text>
      {confirming ? (
        <Flexbox align={'center'} data-testid="confirm-delete-project" gap={6} horizontal justify={'space-between'}>
          <Text fontSize={12}>{t('proj.deleteAsk')}</Text>
          <Flexbox gap={6} horizontal>
            <Button disabled={removing} onClick={() => setConfirming(false)} size={'small'}>{t('art.cancel')}</Button>
            <Button danger loading={removing} onClick={async () => {
              if (removing) return;
              setRemoving(true);
              try {
                await (s.projectId ? studio.removeProject(currentId) : studio.removeDraft(currentId));
                setConfirming(false);
              } catch (e) {
                studio.say((e as Error).message);
              } finally {
                setRemoving(false);
              }
            }} size={'small'} variant={'primary'}>{t('wb.confirmDelete')}</Button>
          </Flexbox>
        </Flexbox>
      ) : (
        <Button block danger data-testid="delete-project" icon={Trash2} onClick={() => setConfirming(true)} size={'small'}>{t('proj.delete')}</Button>
      )}
    </PanelBlock>
  );
}

/** 左侧边栏「角色」Tab：名称卡片 + 形象衣柜 + 角色基础信息 + 统一导出（角色包 / 模型资源）+ 高级管理 */
export function CharacterPane() {
  const { model } = useSnapshot();
  if (!model) {
    return (
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'}>{t('stage.empty')}</Text>
        <Button data-testid="create-character" icon={Plus} onClick={() => window.dispatchEvent(new CustomEvent('studio:create', { detail: 'character' }))} variant={'primary'}>
          {t('create.character')}
        </Button>
      </PanelBlock>
    );
  }
  return (
    <>
      <NameBlock />
      <LooksBlock />
      <InfoBlock />
      <ExportBlock />
      <AdvancedBlock />
    </>
  );
}

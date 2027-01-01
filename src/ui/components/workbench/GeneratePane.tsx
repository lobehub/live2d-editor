import { Button, createStaticStyles, cssVar, Flexbox, Input, Segmented, Select, Slider, Switch, Tag, Text, TextArea } from '@lobehub/ui';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Dices,
  Download,
  ImagePlus,
  LayoutGrid,
  Lightbulb,
  Paintbrush,
  RotateCcw,
  ScanFace,
  Sparkles,
  Upload,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import {
  CHARACTER_ART_STYLES,
  CHARACTER_FRAMINGS,
  CHARACTER_TRAIT_IDS,
} from '../../../lib/characterPrompt.ts';
import { CREDITS_PER_DOLLAR, describeImageModelPrice, formatCredits, formatUsd } from '../../../lib/imageCost.ts';
import {
  estimatePreviewAspectRatio,
  formatParamChoice,
  humanizeParamKey,
  imageModelKey,
  LOBEHUB_IMAGE_PROVIDER,
  referenceCapability,
  type VisibleImageParam,
  visibleImageParams,
} from '../../../lib/imageModels.ts';
import {
  type CharacterFraming,
  fetchGalleryBlob,
  generatedImageUrl,
  type ImageModelOption,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { ArtworkPickerModal } from './ArtworkPicker.tsx';
import { CreditNotice } from './CreditNotice.tsx';
import { Gate } from './Gate.tsx';
import { IdeaChips } from './IdeasPane.tsx';
import type { Workbench } from './useWorkbench.ts';

type StageBackdrop = 'white' | 'grid' | 'dark';

const styles = createStaticStyles(({ css }) => ({
  actionBar: css`
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
    padding: 10px 14px;
  `,
  canvasArea: css`
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
  `,
  checkerBg: css`
    background-color: #d4d4d8;
    background-image:
      linear-gradient(45deg, #e4e4e7 25%, transparent 25%),
      linear-gradient(-45deg, #e4e4e7 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #e4e4e7 75%),
      linear-gradient(-45deg, transparent 75%, #e4e4e7 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  `,
  compareCard: css`
    position: relative;
    aspect-ratio: 3 / 4;
    border-radius: 10px;
    overflow: hidden;
    border: 2px solid ${cssVar.colorBorderSecondary};
    background: #fff;
    cursor: pointer;
    padding: 0;
    transition: border-color 140ms ease, transform 140ms ease;

    &:hover {
      border-color: ${cssVar.colorTextSecondary};
    }
  `,
  compareCardActive: css`
    border-color: ${cssVar.colorPrimary};
  `,
  compareGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    width: 100%;
    max-width: 560px;
    max-height: 100%;
    overflow-y: auto;
    padding: 2px;
  `,
  console: css`
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  consoleFoot: css`
    padding: 10px 14px 12px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  consoleScroll: css`
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 14px;
    scrollbar-width: thin;
  `,
  filmstrip: css`
    padding: 8px 14px 10px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgLayout};
    overflow-x: auto;
  `,
  filmThumb: css`
    position: relative;
    width: 46px;
    height: 58px;
    flex: none;
    border-radius: 7px;
    overflow: hidden;
    border: 2px solid transparent;
    background: #fff;
    cursor: pointer;
    padding: 0;
  `,
  filmThumbActive: css`
    border-color: ${cssVar.colorPrimary};
  `,
  refCard: css`
    position: relative;
    width: 56px;
    height: 56px;
    flex: none;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid ${cssVar.colorBorder};
    background: ${cssVar.colorFillTertiary};
  `,
  refRoleBtn: css`
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    border: 0;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 10px;
    line-height: 16px;
    padding: 0 2px;
    cursor: pointer;
    text-align: center;
  `,
  refRemoveBtn: css`
    position: absolute;
    top: 2px;
    right: 2px;
    width: 16px;
    height: 16px;
    border: 0;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
  `,
  rigCard: css`
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
    border-radius: 9px;
    padding: 7px 10px;
    cursor: pointer;
    transition: border-color 140ms ease, background 140ms ease;
  `,
  rigCardOn: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
  `,
  stage: css`
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: ${cssVar.colorBgLayout};
  `,
  stageBar: css`
    padding: 9px 14px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  styleCard: css`
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
    border-radius: 8px;
    padding: 5px 4px;
    cursor: pointer;
    text-align: center;
    transition: border-color 140ms ease, background 140ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }
  `,
  styleCardActive: css`
    border-color: ${cssVar.colorPrimary};
    background: ${cssVar.colorPrimaryBg};
  `,
  styleGrid: css`
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 5px;
  `,
  traitBtn: css`
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
    color: ${cssVar.colorTextSecondary};
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 11px;
    line-height: 1.45;
    cursor: pointer;
    transition: border-color 140ms ease, color 140ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
    }
  `,
  workbench: css`
    display: grid;
    grid-template-columns: 396px minmax(0, 1fr);
    height: min(760px, 82vh);
    min-height: 540px;

    @media (max-width: 860px) {
      grid-template-columns: 1fr;
      height: auto;
      max-height: 82vh;
      overflow-y: auto;
    }
  `,
}));

const shouldUseSegmented = (labels: string[], compact = false): boolean => {
  const maxCount = compact ? 3 : 4;
  const maxTotalChars = compact ? 10 : 20;
  const maxSingleChars = compact ? 4 : 8;
  if (labels.length === 0 || labels.length > maxCount) return false;
  const total = labels.reduce((sum, s) => sum + s.length, 0);
  return total <= maxTotalChars && labels.every((s) => s.length <= maxSingleChars);
};

function ParamField({
  compact = false,
  onChange,
  param,
  value,
}: {
  compact?: boolean;
  onChange: (value: unknown) => void;
  param: VisibleImageParam;
  value: unknown;
}) {
  const label = param.labelKey ? t(param.labelKey) : humanizeParamKey(param.key);
  const { constraint, control, key, unit } = param;
  const autoLabel = t('wb.param.auto');

  if (control === 'chips' && constraint.enum?.length) {
    const rawValues = constraint.enum;
    const options = rawValues.map((v) => ({
      label: formatParamChoice(key, v, autoLabel),
      value: String(v),
    }));
    const current = String(value ?? constraint.default ?? rawValues[0]);
    const pick = (str: string) => {
      const matched = rawValues.find((v) => String(v) === str);
      onChange(matched !== undefined ? matched : str);
    };
    if (shouldUseSegmented(options.map((o) => o.label), compact)) {
      return (
        <Flexbox data-gen-param={key} gap={4} style={{ flex: 1, minWidth: 0 }}>
          <Text fontSize={12} type={'secondary'}>{label}</Text>
          <Segmented
            block
            onChange={(v) => pick(String(v))}
            options={options}
            size={'small'}
            value={current}
          />
        </Flexbox>
      );
    }
    return (
      <Flexbox data-gen-param={key} gap={4} style={{ flex: 1, minWidth: 0 }}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Select
          onChange={(v) => { if (typeof v === 'string') pick(v); }}
          options={options}
          size={'small'}
          style={{ width: '100%' }}
          value={current}
        />
      </Flexbox>
    );
  }

  if (control === 'slider' && typeof constraint.min === 'number' && typeof constraint.max === 'number') {
    const num = typeof value === 'number' ? value : typeof constraint.default === 'number' ? constraint.default : constraint.min;
    const step = typeof constraint.step === 'number' && constraint.step > 0 ? constraint.step : (constraint.max - constraint.min <= 20 ? 0.5 : 1);
    return (
      <Flexbox data-gen-param={key} gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Flexbox align={'center'} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'}>{label}</Text>
          <Text className="mono" fontSize={12} type={'secondary'}>{`${num}${unit ?? ''}`}</Text>
        </Flexbox>
        <Slider
          max={constraint.max}
          min={constraint.min}
          onChange={(v) => { if (typeof v === 'number') onChange(v); }}
          step={step}
          value={num}
        />
      </Flexbox>
    );
  }

  if (control === 'toggle') {
    return (
      <Flexbox align={'center'} data-gen-param={key} gap={8} horizontal justify={'space-between'}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Switch
          checked={Boolean(value ?? constraint.default ?? false)}
          onChange={(checked) => onChange(checked)}
          size={'small'}
        />
      </Flexbox>
    );
  }

  if (control === 'seed') {
    return (
      <Flexbox data-gen-param={key} gap={4}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Flexbox align={'center'} gap={6} horizontal>
          <Input
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (!raw) onChange(undefined);
              else {
                const parsed = Number(raw);
                if (Number.isFinite(parsed)) onChange(Math.trunc(parsed));
              }
            }}
            placeholder={t('wb.param.seedPlaceholder')}
            size={'small'}
            style={{ flex: 1 }}
            type="number"
            value={value === undefined || value === null ? '' : String(value)}
          />
          <Button
            icon={Dices}
            onClick={() => onChange(Math.floor(Math.random() * 2_147_483_647))}
            size={'small'}
            title={t('wb.param.seedRandom')}
          />
        </Flexbox>
      </Flexbox>
    );
  }

  if (control === 'number') {
    return (
      <Flexbox data-gen-param={key} gap={4}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Input
          max={constraint.max}
          min={constraint.min}
          onChange={(e) => {
            const raw = e.target.value.trim();
            if (!raw) onChange(undefined);
            else {
              const parsed = Number(raw);
              if (Number.isFinite(parsed)) onChange(parsed);
            }
          }}
          size={'small'}
          step={constraint.step}
          type="number"
          value={value === undefined || value === null ? '' : String(value)}
        />
      </Flexbox>
    );
  }

  return (
    <Flexbox data-gen-param={key} gap={4}>
      <Text fontSize={12} type={'secondary'}>{label}</Text>
      <Input
        maxLength={constraint.maxLength}
        onChange={(e) => onChange(e.target.value)}
        size={'small'}
        value={typeof value === 'string' ? value : ''}
      />
    </Flexbox>
  );
}

function ModelOptionRow({ model }: { model: ImageModelOption }) {
  const price = describeImageModelPrice(model.pricing);
  const supportsRef = referenceCapability(model.parameters) !== null;
  return (
    <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} style={{ minWidth: 0, width: '100%' }}>
      <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0, overflow: 'hidden' }}>
        <Text ellipsis fontSize={12} weight={500}>{model.displayName}</Text>
        {supportsRef && (
          <Tag size={'small'} style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 4 }}>
            {t('wb.model.i2i')}
          </Tag>
        )}
      </Flexbox>
      {price && (
        <Text className="mono" fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
          {price}
        </Text>
      )}
    </Flexbox>
  );
}

/**
 * Professional Live2D Character Creation Workbench:
 * - Left console: multi-model selector + 1/2/4 batch count, framing/art-style/rig-ready direction,
 *   prompt with trait chips + AI polish, multi-reference slots (local upload + gallery), schema params.
 * - Right stage: white/checker/dark backdrop inspector, 200% face zoom, grid compare, session filmstrip,
 *   and one-click refine / AI split.
 */
export function GeneratePane({ onAiSplit, wb }: { onAiSplit: (url: string) => void; wb: Workbench }) {
  const [picking, setPicking] = useState(false);
  const [showMoreParams, setShowMoreParams] = useState(false);
  const [showIdeas, setShowIdeas] = useState(false);
  const [backdrop, setBackdrop] = useState<StageBackdrop>('white');
  const [zoomFace, setZoomFace] = useState(false);
  const [compareGrid, setCompareGrid] = useState(false);
  const localFileRef = useRef<HTMLInputElement>(null);
  const account = useAccount();

  const {
    artStyle,
    busy,
    candidates,
    description,
    error,
    errorObj,
    framing,
    image,
    imageCount,
    maxReferences,
    modelKey,
    modelParams,
    models,
    modelsLoading,
    phase,
    polishError,
    polishUndo,
    polishing,
    referenceCap,
    references,
    refining,
    rigFriendly,
    selectedCandidate,
    selectedModel,
    status,
    totalCredits,
  } = wb;

  const allParams = useMemo(() => visibleImageParams(selectedModel.parameters), [selectedModel.parameters]);
  const primaryParams = useMemo(() => allParams.filter((p) => !p.advanced), [allParams]);
  const advancedParams = useMemo(() => allParams.filter((p) => p.advanced), [allParams]);

  const modelByKey = useMemo(() => new Map(models.map((m) => [imageModelKey(m), m])), [models]);
  const selectOptions = useMemo(() => {
    const hasCustomProviders = models.some((m) => m.providerId !== LOBEHUB_IMAGE_PROVIDER);
    const toOpt = (m: ImageModelOption) => ({
      label: m.displayName,
      title: `${m.displayName} ${m.id} ${m.providerName ?? m.providerId}`,
      value: imageModelKey(m),
    });
    if (!hasCustomProviders) return models.map(toOpt);

    const groups = new Map<string, { label: string; options: ReturnType<typeof toOpt>[] }>();
    for (const m of models) {
      const gid = m.providerId;
      const g = groups.get(gid) ?? { label: m.providerName || m.providerId, options: [] };
      g.options.push(toOpt(m));
      groups.set(gid, g);
    }
    return [...groups.values()];
  }, [models]);

  const frame = estimatePreviewAspectRatio(modelParams);
  const requiredUsd = totalCredits !== undefined ? totalCredits / CREDITS_PER_DOLLAR : undefined;
  const billing = account.billing;
  const availableUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const showLowBalanceHint =
    !!billing &&
    requiredUsd !== undefined &&
    !billing.rolling &&
    !(billing.freePercentLeft && billing.freePercentLeft > 0) &&
    availableUsd !== null &&
    availableUsd < requiredUsd;
  const activeRefs = referenceCap ? references.slice(0, maxReferences) : [];
  const missingRequiredRef = Boolean(referenceCap?.required && activeRefs.length === 0);
  const selectedPriceSummary = describeImageModelPrice(wb.activePricing);
  const canPairPrimary = primaryParams.length === 2 && primaryParams.every((p) => p.control === 'chips');
  const selectedIndex = selectedCandidate ? candidates.findIndex((c) => c.id === selectedCandidate.id) : -1;
  const showCompareView = compareGrid && candidates.length >= 2 && phase !== 'generating';

  return (
    <Gate flush intent={{ modal: 'generate' }} wb={wb}>
      <div className={styles.workbench}>
        {/* Left Creation Console */}
        <div className={styles.console}>
          <Flexbox className={styles.consoleScroll} gap={11}>
            {/* Model & Batch Count */}
            <Flexbox data-testid="wb-model-picker" gap={4}>
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                <Text fontSize={12} type={'secondary'}>{t('wb.model')}</Text>
                {selectedPriceSummary && (
                  <Text className="mono" fontSize={11} type={'secondary'}>{selectedPriceSummary}</Text>
                )}
              </Flexbox>
              <div style={{ display: 'grid', gap: 6, gridTemplateColumns: 'minmax(0, 1fr) 144px' }}>
                <Select
                  data-model={selectedModel.id}
                  filterOption={(input, option) => {
                    const q = input.trim().toLowerCase();
                    if (!q) return true;
                    const hay = (option.title || String(option.label ?? '') || String(option.value ?? '')).toLowerCase();
                    return hay.includes(q);
                  }}
                  id="wb-model"
                  loading={modelsLoading}
                  onChange={(v) => { if (typeof v === 'string') wb.setModel(v); }}
                  optionRender={(option) => {
                    const m = modelByKey.get(String(option.value));
                    return m ? <ModelOptionRow model={m} /> : option.label;
                  }}
                  options={selectOptions}
                  popupMatchSelectWidth={340}
                  showSearch={models.length > 5}
                  size={'small'}
                  style={{ width: '100%' }}
                  value={modelKey}
                />
                <div data-testid="wb-batch-count">
                  <Segmented
                    block
                    onChange={(v) => wb.setImageCount(Number(v) as 1 | 2 | 4)}
                    options={[
                      { label: t('wb.batchUnit').replace('{n}', '1'), value: '1' },
                      { label: t('wb.batchUnit').replace('{n}', '2'), value: '2' },
                      { label: t('wb.batchUnit').replace('{n}', '4'), value: '4' },
                    ]}
                    size={'small'}
                    value={String(imageCount)}
                  />
                </div>
              </div>
            </Flexbox>

            {/* Framing */}
            <Flexbox data-testid="wb-framing" gap={4}>
              <Text fontSize={12} type={'secondary'}>{t('wb.framing')}</Text>
              <Segmented
                block
                onChange={(v) => wb.setFraming(v as CharacterFraming)}
                options={CHARACTER_FRAMINGS.map((f) => ({ label: t(`wb.framing.${f}`), value: f }))}
                size={'small'}
                value={framing}
              />
            </Flexbox>

            {/* Art Style Presets */}
            <Flexbox data-testid="wb-art-style" gap={4}>
              <Text fontSize={12} type={'secondary'}>{t('wb.artStyle')}</Text>
              <div className={styles.styleGrid}>
                {CHARACTER_ART_STYLES.map((preset) => {
                  const active = artStyle === preset.id;
                  return (
                    <button
                      aria-pressed={active}
                      className={[styles.styleCard, active ? styles.styleCardActive : ''].filter(Boolean).join(' ')}
                      data-style-preset={preset.id}
                      key={preset.id}
                      onClick={() => wb.setArtStyle(preset.id)}
                      type="button"
                    >
                      <div style={{ background: preset.gradient, borderRadius: 5, height: 18, marginBottom: 4 }} />
                      <Text ellipsis fontSize={11} weight={active ? 600 : 400}>
                        {t(preset.labelKey)}
                      </Text>
                    </button>
                  );
                })}
              </div>
            </Flexbox>

            {/* Live2D Rig-Ready Pose Toggle */}
            <Flexbox
              align={'center'}
              className={[styles.rigCard, rigFriendly ? styles.rigCardOn : ''].filter(Boolean).join(' ')}
              data-testid="wb-rig-friendly"
              gap={8}
              horizontal
              justify={'space-between'}
              onClick={() => wb.setRigFriendly(!rigFriendly)}
            >
              <Flexbox gap={1} style={{ minWidth: 0 }}>
                <Text fontSize={12} weight={600}>{t('wb.rigFriendly.title')}</Text>
                <Text fontSize={11} type={'secondary'}>{t('wb.rigFriendly.desc')}</Text>
              </Flexbox>
              <div onClick={(e) => e.stopPropagation()}>
                <Switch
                  checked={rigFriendly}
                  onChange={(checked) => wb.setRigFriendly(checked)}
                  size={'small'}
                />
              </div>
            </Flexbox>

            {/* Prompt + AI Polish + Quick Traits + Starter Ideas */}
            <Flexbox gap={6}>
              <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                <Text fontSize={12} weight={600}>{t('wb.prompt')}</Text>
                <Flexbox align={'center'} gap={4} horizontal>
                  {polishUndo !== null && (
                    <Button
                      icon={RotateCcw}
                      onClick={wb.undoPolish}
                      size={'small'}
                      style={{ fontSize: 11, paddingInline: 6 }}
                      variant={'text'}
                    >
                      {t('wb.polishUndo')}
                    </Button>
                  )}
                  <Button
                    disabled={!description.trim() || polishing || busy}
                    icon={Sparkles}
                    id="wb-ai-polish"
                    loading={polishing}
                    onClick={() => void wb.polishPrompt()}
                    size={'small'}
                    style={{ fontSize: 11 }}
                  >
                    {polishing ? t('wb.polishing') : t('wb.polish')}
                  </Button>
                </Flexbox>
              </Flexbox>

              <TextArea
                autoSize={{ maxRows: 6, minRows: 3 }}
                id="wb-prompt"
                onChange={(e) => wb.setDescription(e.target.value)}
                value={description}
              />

              {polishError && <Text fontSize={11} type={'danger'}>{polishError}</Text>}

              <Flexbox data-testid="wb-traits" gap={4} horizontal wrap={'wrap'}>
                {CHARACTER_TRAIT_IDS.map((id) => {
                  const label = t(`wb.trait.${id}`);
                  return (
                    <button
                      className={styles.traitBtn}
                      key={id}
                      onClick={() => wb.appendTrait(label)}
                      type="button"
                    >
                      {`+ ${label}`}
                    </button>
                  );
                })}
              </Flexbox>

              <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                <Text fontSize={11} style={{ flex: 1 }} type={'secondary'}>{t('wb.promptCnHint')}</Text>
                <Button
                  icon={Lightbulb}
                  onClick={() => setShowIdeas((v) => !v)}
                  size={'small'}
                  style={{ flex: 'none', fontSize: 11, paddingInline: 6 }}
                  variant={'text'}
                >
                  {t('wb.ideasToggle')}
                </Button>
              </Flexbox>

              {showIdeas && <IdeaChips onPick={(prompt) => wb.setDescription(prompt)} />}
            </Flexbox>

            {/* Multi-Reference Images (Local upload + Gallery) */}
            {referenceCap && (
              <Flexbox data-testid="wb-reference" gap={6}>
                <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                  <Text fontSize={12} type={'secondary'}>
                    {referenceCap.required
                      ? t('wb.reference.required')
                      : maxReferences > 1
                        ? t('wb.reference.multi').replace('{max}', String(maxReferences))
                        : t('wb.reference')}
                  </Text>
                  <Text className="mono" fontSize={11} type={'secondary'}>
                    {`${activeRefs.length}/${maxReferences}`}
                  </Text>
                </Flexbox>

                <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                  {activeRefs.map((ref) => (
                    <div className={styles.refCard} data-testid="wb-reference-preview" key={ref.id}>
                      <img alt="" src={ref.preview} style={{ height: '100%', objectFit: 'cover', width: '100%' }} />
                      <button
                        className={styles.refRoleBtn}
                        onClick={() => wb.setReferenceItemMode(ref.id, ref.mode === 'character' ? 'style' : 'character')}
                        title={t(`wb.reference.${ref.mode}.hint`)}
                        type="button"
                      >
                        {ref.mode === 'character' ? t('wb.reference.roleChar') : t('wb.reference.roleStyle')}
                      </button>
                      <button
                        aria-label={t('wb.reference.remove')}
                        className={styles.refRemoveBtn}
                        onClick={() => wb.removeReference(ref.id)}
                        type="button"
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                  {activeRefs.length < maxReferences && (
                    <Flexbox gap={6} horizontal style={{ flex: 1, minWidth: 160 }}>
                      <Button
                        block
                        icon={Upload}
                        id="wb-reference-upload"
                        onClick={() => localFileRef.current?.click()}
                        size={'small'}
                      >
                        {t('wb.reference.uploadLocal')}
                      </Button>
                      <Button
                        block
                        icon={ImagePlus}
                        id="wb-reference-pick"
                        onClick={() => setPicking(true)}
                        size={'small'}
                      >
                        {t('wb.reference.fromGallery')}
                      </Button>
                    </Flexbox>
                  )}
                </Flexbox>

                <input
                  accept="image/png,image/jpeg,image/webp"
                  hidden
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void wb.addReference(f, 'style');
                    e.target.value = '';
                  }}
                  ref={localFileRef}
                  type="file"
                />
                {wb.referenceError && <Text fontSize={12} type={'danger'}>{wb.referenceError}</Text>}
                <ArtworkPickerModal
                  onClose={() => setPicking(false)}
                  onPick={(c) => void fetchGalleryBlob(c.id).then((b) => wb.addReference(b, 'style'))}
                  open={picking}
                />
              </Flexbox>
            )}

            {/* Schema-driven Model Parameters */}
            {primaryParams.length > 0 && (
              canPairPrimary ? (
                <Flexbox data-testid="wb-params" gap={10} horizontal>
                  {primaryParams.map((p) => (
                    <ParamField
                      compact
                      key={p.key}
                      onChange={(v) => wb.setModelParam(p.key, v)}
                      param={p}
                      value={modelParams[p.key]}
                    />
                  ))}
                </Flexbox>
              ) : (
                <Flexbox data-testid="wb-params" gap={8}>
                  {primaryParams.map((p) => (
                    <ParamField
                      key={p.key}
                      onChange={(v) => wb.setModelParam(p.key, v)}
                      param={p}
                      value={modelParams[p.key]}
                    />
                  ))}
                </Flexbox>
              )
            )}

            {advancedParams.length > 0 && (
              <Flexbox data-testid="wb-advanced-params" gap={8}>
                <Button
                  icon={showMoreParams ? ChevronUp : ChevronDown}
                  onClick={() => setShowMoreParams((v) => !v)}
                  size={'small'}
                  style={{ alignSelf: 'flex-start', paddingInline: 4 }}
                  variant={'text'}
                >
                  {t('wb.param.more').replace('{n}', String(advancedParams.length))}
                </Button>
                {showMoreParams && (
                  <Flexbox gap={8} style={{ paddingLeft: 2 }}>
                    {advancedParams.map((p) => (
                      <ParamField
                        key={p.key}
                        onChange={(v) => wb.setModelParam(p.key, v)}
                        param={p}
                        value={modelParams[p.key]}
                      />
                    ))}
                  </Flexbox>
                )}
              </Flexbox>
            )}
          </Flexbox>

          {/* Pinned Bottom Action Footer */}
          <Flexbox className={styles.consoleFoot} gap={6}>
            <Button
              block
              disabled={!description.trim() || busy || missingRequiredRef}
              icon={Sparkles}
              id="wb-generate"
              loading={phase === 'generating'}
              onClick={() => void wb.run()}
              size={'large'}
              variant={'primary'}
            >
              {phase === 'generating'
                ? (imageCount > 1 ? t('wb.generatingBatch').replace('{n}', String(imageCount)) : t('wb.generating'))
                : (imageCount > 1 ? t('wb.generateBatch').replace('{n}', String(imageCount)) : t('wb.generate'))}
            </Button>
            {missingRequiredRef && (
              <Text fontSize={12} style={{ textAlign: 'center' }} type={'warning'}>
                {t('wb.reference.needOne')}
              </Text>
            )}
            <Text data-testid="wb-credit" fontSize={11} style={{ textAlign: 'center' }} type={'secondary'}>
              {totalCredits === undefined
                ? t('wb.credit')
                : imageCount > 1
                  ? t('wb.creditEstimateBatch')
                      .replace('{usd}', formatUsd(totalCredits))
                      .replace('{n}', formatCredits(totalCredits))
                      .replace('{count}', String(imageCount))
                  : t('wb.creditEstimate')
                      .replace('{usd}', formatUsd(totalCredits))
                      .replace('{n}', formatCredits(totalCredits))}
            </Text>
            {showLowBalanceHint && account.lobehubUrl && (
              <Flexbox align={'center'} gap={6} horizontal justify={'center'} wrap={'wrap'}>
                <Text fontSize={11} type={'warning'}>
                  {t('billing.lowBalanceWarn').replace('{balance}', formatBalanceUsd(availableUsd!))}
                </Text>
                <a
                  href={billing.plan.toLowerCase() === 'free' ? plansUrl(account.lobehubUrl) : creditsUrl(account.lobehubUrl)}
                  rel="noreferrer"
                  style={{ fontSize: 11 }}
                  target="_blank"
                >
                  {billing.plan.toLowerCase() === 'free' ? t('billing.goPlansShort') : t('wb.topUp')}
                </a>
              </Flexbox>
            )}
          </Flexbox>
        </div>

        {/* Right Inspection Stage */}
        <div className={styles.stage}>
          {/* Top Inspection Bar */}
          <Flexbox align={'center'} className={styles.stageBar} gap={8} horizontal justify={'space-between'}>
            <Flexbox align={'center'} gap={8} horizontal style={{ minWidth: 0 }}>
              <Text ellipsis fontSize={12} weight={600}>
                {selectedCandidate
                  ? `${t('wb.stage.candidate').replace('{n}', String(candidates.length - selectedIndex))} · ${selectedCandidate.modelName} · ${t(`wb.framing.${selectedCandidate.framing}`)}`
                  : t('wb.result')}
              </Text>
              {selectedCandidate && (
                <Text fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
                  {t('wb.stage.savedHint')}
                </Text>
              )}
            </Flexbox>

            <Flexbox align={'center'} gap={6} horizontal style={{ flex: 'none' }}>
              <div data-testid="wb-stage-bg">
                <Segmented
                  onChange={(v) => setBackdrop(v as StageBackdrop)}
                  options={[
                    { label: t('wb.stage.bgWhite'), value: 'white' },
                    { label: t('wb.stage.bgGrid'), value: 'grid' },
                    { label: t('wb.stage.bgDark'), value: 'dark' },
                  ]}
                  size={'small'}
                  value={backdrop}
                />
              </div>
              <Button
                data-testid="wb-stage-zoom"
                disabled={!selectedCandidate || showCompareView}
                icon={ZoomIn}
                onClick={() => setZoomFace((v) => !v)}
                size={'small'}
                type={zoomFace ? 'primary' : 'default'}
              >
                {t('wb.stage.zoom')}
              </Button>
              {candidates.length >= 2 && (
                <Button
                  data-testid="wb-stage-grid"
                  icon={LayoutGrid}
                  onClick={() => { setCompareGrid((v) => !v); setZoomFace(false); }}
                  size={'small'}
                  type={compareGrid ? 'primary' : 'default'}
                >
                  {t('wb.stage.grid')}
                </Button>
              )}
            </Flexbox>
          </Flexbox>

          {/* Main Canvas */}
          <div className={styles.canvasArea}>
            {phase === 'generating' ? (
              <Flexbox align={'center'} gap={10} style={{ padding: 20, textAlign: 'center' }}>
                <style>{'@keyframes l2d-pulse{0%,100%{opacity:.45}50%{opacity:1}}'}</style>
                <Wand2 size={30} style={{ animation: 'l2d-pulse 1.4s ease-in-out infinite' }} />
                <Text weight={600}>
                  {imageCount > 1 ? t('wb.generatingBatch').replace('{n}', String(imageCount)) : t('wb.generating')}
                </Text>
                {status && <Text className="mono" fontSize={12} type={'secondary'}>{status}</Text>}
              </Flexbox>
            ) : showCompareView ? (
              <div className={styles.compareGrid} data-testid="wb-compare-grid">
                {candidates.map((c, idx) => (
                  <button
                    className={[styles.compareCard, c.id === selectedCandidate?.id ? styles.compareCardActive : ''].filter(Boolean).join(' ')}
                    key={c.id}
                    onClick={() => { wb.selectCandidate(c.id); setCompareGrid(false); }}
                    type="button"
                  >
                    <img alt="" src={generatedImageUrl(c.url)} style={{ height: '100%', objectFit: 'contain', width: '100%' }} />
                    <span style={{ background: 'rgba(0,0,0,0.68)', borderRadius: 4, color: '#fff', fontSize: 10, fontWeight: 600, left: 6, padding: '1px 6px', position: 'absolute', top: 6 }}>
                      {`#${candidates.length - idx}`}
                    </span>
                  </button>
                ))}
              </div>
            ) : image ? (
              <div
                className={backdrop === 'grid' ? styles.checkerBg : undefined}
                data-state="image"
                style={{
                  alignItems: 'center',
                  aspectRatio: frame,
                  background: backdrop === 'white' ? '#ffffff' : backdrop === 'dark' ? '#141418' : undefined,
                  border: `1px solid ${cssVar.colorBorder}`,
                  borderRadius: 14,
                  display: 'flex',
                  height: '100%',
                  justifyContent: 'center',
                  maxWidth: '100%',
                  overflow: 'hidden',
                  position: 'relative',
                }}
              >
                {selectedCandidate?.rigFriendly && (
                  <span
                    style={{
                      alignItems: 'center',
                      backdropFilter: 'blur(8px)',
                      background: 'rgba(15, 23, 42, 0.78)',
                      border: '1px solid rgba(34, 197, 94, 0.38)',
                      borderRadius: 999,
                      color: '#bbf7d0',
                      display: 'inline-flex',
                      fontSize: 11,
                      gap: 4,
                      left: 10,
                      padding: '2px 9px',
                      position: 'absolute',
                      top: 10,
                      zIndex: 2,
                    }}
                  >
                    <Check size={12} />
                    {t('wb.stage.rigReady')}
                  </span>
                )}
                <img
                  alt=""
                  data-testid="wb-image"
                  src={generatedImageUrl(image.url)}
                  style={{
                    height: '100%',
                    objectFit: 'contain',
                    transform: zoomFace ? 'scale(2.05) translateY(20%)' : 'none',
                    transformOrigin: 'center center',
                    transition: 'transform 220ms ease',
                    width: '100%',
                  }}
                />
              </div>
            ) : phase === 'error' ? (
              <Flexbox align={'center'} gap={6} style={{ maxWidth: 420, padding: 20, textAlign: 'center', width: '100%' }}>
                <CreditNotice error={errorObj ?? error} onRetry={() => void wb.run()} requiredUsd={requiredUsd} wb={wb} />
                {!isInsufficientCredits(errorObj ?? error) && <Text fontSize={12} type={'secondary'}>{t('wb.errorHint')}</Text>}
              </Flexbox>
            ) : (
              <div
                data-state="empty"
                style={{
                  alignItems: 'center',
                  aspectRatio: frame,
                  background: cssVar.colorFillQuaternary,
                  border: `1px dashed ${cssVar.colorBorder}`,
                  borderRadius: 14,
                  display: 'flex',
                  height: '100%',
                  justifyContent: 'center',
                  maxHeight: '100%',
                  maxWidth: '100%',
                  padding: 24,
                  textAlign: 'center',
                }}
              >
                <Flexbox align={'center'} gap={8} style={{ maxWidth: 280 }}>
                  <ImagePlus size={30} style={{ opacity: 0.45 }} />
                  <Text fontSize={13} weight={500}>{t('wb.stage.emptyTitle')}</Text>
                  <Text fontSize={12} type={'secondary'}>{t('wb.stage.emptySub')}</Text>
                </Flexbox>
              </div>
            )}
          </div>

          {/* Candidate Action Bar */}
          {image && (
            <Flexbox align={'center'} className={styles.actionBar} gap={8} horizontal>
              <Button disabled={busy} icon={Wand2} id="wb-ai-split" onClick={() => onAiSplit(image.url)} size={'small'} variant={'primary'}>
                {t('split.open')}
              </Button>
              {referenceCap && (
                <Button
                  disabled={busy || refining}
                  icon={Paintbrush}
                  id="wb-refine"
                  loading={refining}
                  onClick={() => void wb.refineCandidate(selectedCandidate)}
                  size={'small'}
                >
                  {t('wb.refineThis')}
                </Button>
              )}
              <Button disabled={busy} icon={ScanFace} id="wb-use" loading={phase === 'loading'} onClick={() => void wb.rig(image)} size={'small'}>
                {t('wb.useThis')}
              </Button>
              <Button href={generatedImageUrl(image.url)} icon={Download} size={'small'} style={{ marginLeft: 'auto' }} target="_blank">
                {t('wb.download')}
              </Button>
            </Flexbox>
          )}

          {/* Session Candidate Filmstrip */}
          {candidates.length > 0 && (
            <Flexbox align={'center'} className={styles.filmstrip} data-testid="wb-filmstrip" gap={8} horizontal>
              <Text fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
                {t('wb.stage.session').replace('{n}', String(candidates.length))}
              </Text>
              {candidates.map((c, idx) => (
                <button
                  className={[styles.filmThumb, c.id === selectedCandidate?.id ? styles.filmThumbActive : ''].filter(Boolean).join(' ')}
                  key={c.id}
                  onClick={() => { wb.selectCandidate(c.id); setCompareGrid(false); }}
                  title={`${c.modelName} · ${t(`wb.framing.${c.framing}`)}`}
                  type="button"
                >
                  <img alt="" src={generatedImageUrl(c.url)} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />
                  <span style={{ background: 'rgba(0,0,0,0.68)', borderRadius: 3, color: '#fff', fontSize: 9, fontWeight: 700, left: 2, lineHeight: '13px', padding: '0 3px', position: 'absolute', top: 2 }}>
                    {candidates.length - idx}
                  </span>
                </button>
              ))}
            </Flexbox>
          )}
        </div>
      </div>
    </Gate>
  );
}

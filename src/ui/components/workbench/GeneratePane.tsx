import { Button, createStaticStyles, cssVar, Flexbox, Input, Modal, Segmented, Select, Slider, Switch, Tag, Text, TextArea, Tooltip } from '@lobehub/ui';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Dices,
  Download,
  Heart,
  HelpCircle,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Paintbrush,
  RotateCcw,
  ScanFace,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import {
  CHARACTER_ART_STYLES,
  CHARACTER_FRAMINGS,
  CHARACTER_TRAIT_IDS,
} from '../../../lib/characterPrompt.ts';
import { CREDITS_PER_DOLLAR, describeImageModelPrice, formatCredits, formatUsd } from '../../../lib/imageCost.ts';
import {
  describeCharacterEngine,
  estimatePreviewAspectRatio,
  formatParamChoice,
  humanizeParamKey,
  imageModelKey,
  isAnimeComfyModel,
  LOBEHUB_IMAGE_PROVIDER,
  referenceCapability,
  type VisibleImageParam,
  visibleImageParams,
} from '../../../lib/imageModels.ts';
import {
  type CharacterArtStyle,
  type CharacterFraming,
  type CharacterGender,
  type CommunityRecipe,
  type CommunityRecipeSort,
  deleteCommunityRecipe,
  fetchGalleryBlob,
  generatedImageUrl,
  hasCommunityRecipes,
  type ImageModelOption,
  listCommunityRecipes,
  toggleLikeCommunityRecipe,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { ArtworkPickerModal } from './ArtworkPicker.tsx';
import {
  PRESET_GENDER_FILTERS,
  type PresetGenderFilter,
  VISUAL_CHARACTER_PRESETS,
} from './characterPresets.ts';
import { CreditNotice } from './CreditNotice.tsx';
import { Gate } from './Gate.tsx';
import type { Workbench } from './useWorkbench.ts';

type StageBackdrop = 'white' | 'grid' | 'dark';
type StageMode = 'presets' | 'community' | 'preview';

const styles = createStaticStyles(({ css }) => ({
  activeRecipe: css`
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
  `,
  activeRecipeThumb: css`
    width: 24px;
    height: 32px;
    flex: none;
    border-radius: 4px;
    object-fit: cover;
    object-position: top center;
    /* lobe-design-ignore LOBE-RAW-COLOR: studio paper backing for character thumbnail */
    background: #eceef2;
  `,
  canvasArea: css`
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px 28px;
  `,
  checkerBg: css`
    /* lobe-design-ignore LOBE-RAW-COLOR: transparency checkerboard canvas surface for inspecting character edge cutouts */
    background-color: #d4d4d8;
    background-image:
      /* lobe-design-ignore LOBE-RAW-COLOR: transparency checkerboard canvas surface */
      linear-gradient(45deg, #e4e4e7 25%, transparent 25%),
      /* lobe-design-ignore LOBE-RAW-COLOR: transparency checkerboard canvas surface */
      linear-gradient(-45deg, #e4e4e7 25%, transparent 25%),
      /* lobe-design-ignore LOBE-RAW-COLOR: transparency checkerboard canvas surface */
      linear-gradient(45deg, transparent 75%, #e4e4e7 75%),
      /* lobe-design-ignore LOBE-RAW-COLOR: transparency checkerboard canvas surface */
      linear-gradient(-45deg, transparent 75%, #e4e4e7 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  `,
  compareBadge: css`
    position: absolute;
    top: 8px;
    left: 8px;
    max-width: calc(100% - 16px);
    padding: 2px 8px;
    border-radius: 6px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `,
  compareCard: css`
    position: relative;
    aspect-ratio: 3 / 4;
    border-radius: 12px;
    overflow: hidden;
    border: 2px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgElevated};
    cursor: pointer;
    padding: 0;
    transition: border-color 150ms ease, box-shadow 150ms ease;

    &:hover {
      border-color: ${cssVar.colorTextSecondary};
    }
  `,
  compareCardActive: css`
    border-color: ${cssVar.colorPrimary};
    box-shadow: 0 0 0 2px ${cssVar.colorPrimaryBg};
  `,
  compareFoot: css`
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 16px 12px 8px;
    background: linear-gradient(transparent, ${cssVar.colorBgMask} 60%);
    color: ${cssVar.colorTextLightSolid};
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
  `,
  compareGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
    width: 100%;
    max-width: 620px;
    max-height: 100%;
    overflow-y: auto;
    padding: 4px;
  `,
  dualBar: css`
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
  `,
  dualBarActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
  `,
  engineCard: css`
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgElevated};
    color: inherit;
    text-align: left;
    cursor: pointer;
    transition: border-color 150ms ease, background 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }
  `,
  engineCardActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
  `,
  engineGuideCard: css`
    padding: 12px 16px;
    border-radius: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgElevated};
  `,
  engineGuideCardActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
  `,
  engineTraitPill: css`
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
    color: ${cssVar.colorTextSecondary};
    font-size: 10px;
    line-height: 18px;
  `,
  progressBarFill: css`
    width: 100%;
    height: 100%;
    border-radius: 999px;
    background: ${cssVar.colorPrimary};
    transform-origin: left center;
    transition: transform 250ms ease;
  `,
  progressBarTrack: css`
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: ${cssVar.colorFillSecondary};
    overflow: hidden;
  `,
  progressCard: css`
    width: 100%;
    max-width: 440px;
    padding: 20px 24px;
    border-radius: 16px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  progressHint: css`
    padding: 8px 12px;
    border-radius: 10px;
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid ${cssVar.colorBorderSecondary};
  `,
  progressStep: css`
    padding: 8px 12px;
    border-radius: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgElevated};
  `,
  progressStepActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
  `,
  console: css`
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  consoleFoot: css`
    padding: 16px 20px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  consoleScroll: css`
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 20px;
    scrollbar-width: thin;
  `,
  darkCanvas: css`
    /* lobe-design-ignore LOBE-RAW-COLOR: dark photographic studio backdrop for inspecting white-fringe artifacts */
    background: #141418;
  `,
  dock: css`
    padding: 12px 20px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  filmBadge: css`
    position: absolute;
    top: 2px;
    left: 2px;
    padding: 0 4px;
    border-radius: 4px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 10px;
    font-weight: 600;
    line-height: 14px;
  `,
  filmThumb: css`
    position: relative;
    width: 44px;
    height: 56px;
    flex: none;
    border-radius: 8px;
    overflow: hidden;
    border: 2px solid transparent;
    background: ${cssVar.colorBgElevated};
    cursor: pointer;
    padding: 0;
    transition: border-color 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }
  `,
  filmThumbActive: css`
    border-color: ${cssVar.colorPrimary};
  `,
  filmTrack: css`
    flex: 1;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  `,
  likeBtn: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 0;
    padding: 2px 6px;
    border-radius: 999px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 11px;
    cursor: pointer;
  `,
  likeBtnActive: css`
    background: ${cssVar.colorError};
    color: ${cssVar.colorTextLightSolid};
  `,
  presetActions: css`
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    padding: 20px 8px 8px;
    background: linear-gradient(transparent, ${cssVar.colorBgMask} 55%);
    display: flex;
    gap: 6px;
    opacity: 0;
    transition: opacity 150ms ease;
  `,
  presetActionsVisible: css`
    opacity: 1;
  `,
  presetCard: css`
    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    transition: border-color 150ms ease, transform 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      transform: translateY(-2px);
    }

    &:hover [data-preset-actions],
    &:focus-within [data-preset-actions] {
      opacity: 1;
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;

      &:hover {
        transform: none;
      }
    }
  `,
  presetCardActive: css`
    border-color: ${cssVar.colorPrimary};
  `,
  presetCatBtn: css`
    flex: none;
    padding: 4px 12px;
    border-radius: 999px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
    color: ${cssVar.colorTextSecondary};
    font-size: 12px;
    line-height: 1.4;
    cursor: pointer;
    transition: border-color 150ms ease, background 150ms ease, color 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
    }
  `,
  presetCatBtnActive: css`
    border-color: ${cssVar.colorText};
    background: ${cssVar.colorText};
    color: ${cssVar.colorBgContainer};
    font-weight: 600;

    &:hover {
      border-color: ${cssVar.colorText};
      color: ${cssVar.colorBgContainer};
    }
  `,
  presetFramingBadge: css`
    padding: 2px 6px;
    border-radius: 4px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 10px;
    font-weight: 500;
    line-height: 14px;
  `,
  presetGallery: css`
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 20px 20px;
    scrollbar-width: thin;
  `,
  presetGrid: css`
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;

    @media (max-width: 1020px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  `,
  presetMeta: css`
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  `,
  presetThumbWrap: css`
    position: relative;
    aspect-ratio: 3 / 4;
    /* lobe-design-ignore LOBE-RAW-COLOR: soft neutral studio backdrop for Live2D preset character cards */
    background: #eceef2;
    overflow: hidden;
  `,
  presetTopOverlay: css`
    position: absolute;
    top: 8px;
    left: 8px;
    right: 8px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  `,
  refCard: css`
    position: relative;
    width: 52px;
    height: 52px;
    flex: none;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid ${cssVar.colorBorder};
    background: ${cssVar.colorFillTertiary};
  `,
  refRemoveBtn: css`
    position: absolute;
    top: 2px;
    right: 2px;
    width: 16px;
    height: 16px;
    border: 0;
    border-radius: 999px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    padding: 0;
  `,
  refRoleBtn: css`
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    border: 0;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 10px;
    line-height: 16px;
    padding: 0 2px;
    cursor: pointer;
    text-align: center;
  `,
  stage: css`
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: ${cssVar.colorBgLayout};
  `,
  stageBar: css`
    padding: 12px 20px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  stageImg: css`
    width: 100%;
    height: 100%;
    object-fit: contain;
    transform-origin: center center;
    transition: transform 200ms ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  stageImgZoom: css`
    transform: scale(2.05) translateY(20%);
  `,
  traitBtn: css`
    flex: none;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: transparent;
    color: ${cssVar.colorTextSecondary};
    border-radius: 999px;
    padding: 2px 8px;
    font-size: 12px;
    line-height: 1.5;
    cursor: pointer;
    transition: border-color 150ms ease, color 150ms ease, background 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      background: ${cssVar.colorFillQuaternary};
      color: ${cssVar.colorText};
    }
  `,
  traitRow: css`
    overflow-x: auto;
    scrollbar-width: none;
    padding-bottom: 2px;
    padding-right: 20px;
    mask-image: linear-gradient(to right, black 86%, transparent);

    &::-webkit-scrollbar {
      display: none;
    }
  `,
  whiteCanvas: css`
    /* lobe-design-ignore LOBE-RAW-COLOR: pure white photographic studio backdrop for Live2D character inspection */
    background: #ffffff;
  `,
  workbench: css`
    display: grid;
    grid-template-columns: 420px minmax(0, 1fr);
    height: min(740px, 84vh);
    min-height: 560px;

    @media (max-width: 880px) {
      grid-template-columns: 1fr;
      height: auto;
      max-height: 84vh;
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
        <Flexbox data-gen-param={key} gap={6} style={{ flex: 1, minWidth: 0 }}>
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
      <Flexbox data-gen-param={key} gap={6} style={{ flex: 1, minWidth: 0 }}>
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
      <Flexbox data-gen-param={key} gap={4} style={{ flex: 1, minWidth: 0 }}>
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
      <Flexbox data-gen-param={key} gap={6}>
        <Text fontSize={12} type={'secondary'}>{label}</Text>
        <Flexbox align={'center'} gap={8} horizontal>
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
      <Flexbox data-gen-param={key} gap={6}>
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
    <Flexbox data-gen-param={key} gap={6}>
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
    <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} style={{ minWidth: 0, width: '100%' }}>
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

function ColdStartProgressCard({
  dual,
  onCancel,
  startedAt,
  status,
}: {
  dual: boolean;
  onCancel: () => void;
  startedAt: number | null;
  status: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const elapsedSec = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const stageIdx =
    status === 'upload' || elapsedSec < 2
      ? 0
      : elapsedSec < 14
        ? 1
        : 2;
  const progressPct = Math.min(92, Math.max(12, Math.round((elapsedSec / 34) * 100)));

  const stages = [
    { key: 's1', label: t('wb.cold.step1') },
    { key: 's2', label: t('wb.cold.step2') },
    { key: 's3', label: t('wb.cold.step3') },
  ];

  return (
    <Flexbox className={styles.progressCard} data-testid="wb-coldstart-progress" gap={14}>
      <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
        <Flexbox align={'center'} gap={8} horizontal>
          <Loader2 size={16} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
          <Text fontSize={13} weight={600}>
            {dual ? t('wb.dual.generating') : t('wb.cold.title')}
          </Text>
        </Flexbox>
        <Tag className="mono" color={'blue'} size={'small'} style={{ margin: 0 }}>
          {t('wb.cold.elapsed').replace('{s}', String(elapsedSec))}
        </Tag>
      </Flexbox>

      <div className={styles.progressBarTrack}>
        <div className={styles.progressBarFill} style={{ transform: `scaleX(${progressPct / 100})` }} />
      </div>

      <Flexbox gap={8}>
        {stages.map((st, idx) => {
          const done = idx < stageIdx;
          const active = idx === stageIdx;
          return (
            <Flexbox
              align={'center'}
              className={[styles.progressStep, active ? styles.progressStepActive : ''].filter(Boolean).join(' ')}
              gap={8}
              horizontal
              justify={'space-between'}
              key={st.key}
            >
              <Flexbox align={'center'} gap={8} horizontal style={{ minWidth: 0 }}>
                {done ? (
                  <Check size={13} style={{ color: cssVar.colorSuccess, flex: 'none' }} />
                ) : active ? (
                  <Loader2 size={13} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
                ) : (
                  <span
                    style={{
                      background: cssVar.colorFillSecondary,
                      borderRadius: '50%',
                      flex: 'none',
                      height: 8,
                      marginInline: 2.5,
                      width: 8,
                    }}
                  />
                )}
                <Text ellipsis fontSize={12} weight={active ? 600 : 400}>{st.label}</Text>
              </Flexbox>
              <Text className="mono" fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
                {done ? t('wb.cold.done') : active ? t('wb.cold.running') : t('wb.cold.waiting')}
              </Text>
            </Flexbox>
          );
        })}
      </Flexbox>

      <div className={styles.progressHint}>
        <Text fontSize={11} type={'secondary'}>{t('wb.cold.hint')}</Text>
      </div>

      <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
        <Text fontSize={11} type={'secondary'}>{t('wb.cold.refundNote')}</Text>
        <Button onClick={onCancel} size={'small'}>{t('wb.cold.cancel')}</Button>
      </Flexbox>
    </Flexbox>
  );
}

function ShareRecipeModal({
  defaultFraming,
  onClose,
  onPublish,
  open,
  publishing,
}: {
  defaultFraming: CharacterFraming;
  onClose: () => void;
  onPublish: (input: { gender: CharacterGender; tags: string[]; title: string }) => Promise<void>;
  open: boolean;
  publishing: boolean;
}) {
  const [title, setTitle] = useState('');
  const [gender, setGender] = useState<CharacterGender>(defaultFraming === 'chibi' ? 'chibi' : 'girl');
  const [tagsText, setTagsText] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (open) {
      setGender(defaultFraming === 'chibi' ? 'chibi' : 'girl');
      setErr('');
    }
  }, [defaultFraming, open]);

  const submit = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    setErr('');
    const tags = tagsText
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4);
    try {
      await onPublish({ gender, tags, title: cleanTitle });
      setTitle('');
      setTagsText('');
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <Modal footer={null} onCancel={onClose} open={open} title={t('wb.community.shareTitle')} width={420}>
      <Flexbox gap={12}>
        <Text fontSize={12} type={'secondary'}>{t('wb.community.shareHint')}</Text>
        <Flexbox gap={6}>
          <Text fontSize={12} weight={500}>{t('wb.community.nameLabel')}</Text>
          <Input
            id="wb-share-title"
            maxLength={40}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('wb.community.namePh')}
            value={title}
          />
        </Flexbox>
        <Flexbox gap={6}>
          <Text fontSize={12} weight={500}>{t('wb.community.genderLabel')}</Text>
          <Segmented
            block
            onChange={(v) => setGender(v as CharacterGender)}
            options={[
              { label: t('wb.preset.gender.girl'), value: 'girl' },
              { label: t('wb.preset.gender.boy'), value: 'boy' },
              { label: t('wb.preset.gender.chibi'), value: 'chibi' },
            ]}
            value={gender}
          />
        </Flexbox>
        <Flexbox gap={6}>
          <Text fontSize={12} weight={500}>{t('wb.community.tagsLabel')}</Text>
          <Input
            id="wb-share-tags"
            maxLength={80}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder={t('wb.community.tagsPh')}
            value={tagsText}
          />
        </Flexbox>
        {err && <Text fontSize={12} type={'danger'}>{err}</Text>}
        <Button
          block
          disabled={!title.trim() || publishing}
          id="wb-share-submit"
          loading={publishing}
          onClick={() => void submit()}
          variant={'primary'}
        >
          {publishing ? t('wb.community.publishing') : t('wb.community.submit')}
        </Button>
      </Flexbox>
    </Modal>
  );
}

/**
 * Professional Live2D Character Creation Workbench:
 * - Left console (4 airy zones): character prompt + active recipe badge + AI polish, framing & art style + rig toggle,
 *   lightweight multi-reference bar (supports auto-attached preset/community cover as style reference), and model/batch/schema settings.
 * - Right stage (multi-mode): 9 commercial-grade Official Live2D Presets + Community Remix Hub + calm Inspection Stage & unified dock.
 */
export function GeneratePane({ onAiSplit, wb }: { onAiSplit: (url: string) => void; wb: Workbench }) {
  const [picking, setPicking] = useState(false);
  const [sharingModal, setSharingModal] = useState(false);
  const [engineGuideOpen, setEngineGuideOpen] = useState(false);
  const [showMoreParams, setShowMoreParams] = useState(false);
  const [backdrop, setBackdrop] = useState<StageBackdrop>('white');
  const [zoomFace, setZoomFace] = useState(false);
  const [compareGrid, setCompareGrid] = useState(false);
  const [stageMode, setStageMode] = useState<StageMode>(() => (wb.candidates.length > 0 ? 'preview' : 'presets'));
  const [genderFilter, setGenderFilter] = useState<PresetGenderFilter>('all');
  const [communitySort, setCommunitySort] = useState<CommunityRecipeSort>('hot');
  const [communityItems, setCommunityItems] = useState<CommunityRecipe[]>([]);
  const [communityLoading, setCommunityLoading] = useState(false);
  const [communityError, setCommunityError] = useState('');
  const localFileRef = useRef<HTMLInputElement>(null);
  const account = useAccount();
  const communityEnabled = hasCommunityRecipes();

  const {
    activePresetId,
    activeRecipe,
    artStyle,
    busy,
    cancelRun,
    candidates,
    description,
    dualCompare,
    dualComparePair,
    error,
    errorObj,
    framing,
    generationStartedAt,
    image,
    imageCount,
    lastRunWasDual,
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
    sharing,
    status,
    totalCredits,
    user,
  } = wb;

  // Auto-switch right stage to Preview when generation starts or errors; open Compare Grid after dual-engine runs
  useEffect(() => {
    if (phase === 'generating' || phase === 'error') {
      setStageMode('preview');
    } else if (phase === 'idle' && lastRunWasDual && candidates.length >= 2) {
      setStageMode('preview');
      setCompareGrid(true);
    }
  }, [candidates.length, lastRunWasDual, phase]);

  const loadCommunity = useCallback(async () => {
    if (!communityEnabled) return;
    setCommunityLoading(true);
    setCommunityError('');
    try {
      const items = await listCommunityRecipes({
        gender: genderFilter === 'all' ? undefined : genderFilter,
        sort: communitySort,
      });
      setCommunityItems(items);
    } catch (e) {
      setCommunityError((e as Error).message);
    } finally {
      setCommunityLoading(false);
    }
  }, [communityEnabled, communitySort, genderFilter]);

  useEffect(() => {
    if (stageMode === 'community' && communityEnabled) {
      void loadCommunity();
    }
  }, [communityEnabled, loadCommunity, stageMode]);

  const handleToggleLike = async (id: string) => {
    try {
      const next = await toggleLikeCommunityRecipe(id);
      setCommunityItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, liked: next.liked, likesCount: next.likesCount } : item)),
      );
    } catch {
      // ignore unauthenticated or transient like error
    }
  };

  const handleDeleteRecipe = async (id: string) => {
    try {
      await deleteCommunityRecipe(id);
      setCommunityItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      // ignore
    }
  };

  const allParams = useMemo(() => visibleImageParams(selectedModel.parameters), [selectedModel.parameters]);
  const primaryParams = useMemo(() => allParams.filter((p) => !p.advanced), [allParams]);
  const advancedParams = useMemo(() => allParams.filter((p) => p.advanced), [allParams]);

  const modelByKey = useMemo(() => new Map(models.map((m) => [imageModelKey(m), m])), [models]);
  const featuredModels = useMemo(
    () => models.filter((m) => m.providerId === LOBEHUB_IMAGE_PROVIDER && describeCharacterEngine(m) !== null),
    [models],
  );
  const extraModels = useMemo(
    () => models.filter((m) => !(m.providerId === LOBEHUB_IMAGE_PROVIDER && describeCharacterEngine(m) !== null)),
    [models],
  );
  const useEngineCards = featuredModels.length > 0;
  const animeComfyActive = dualCompare || isAnimeComfyModel(selectedModel.id);

  const selectOptions = useMemo(() => {
    const source = useEngineCards ? extraModels : models;
    const hasCustomProviders = source.some((m) => m.providerId !== LOBEHUB_IMAGE_PROVIDER);
    const toOpt = (m: ImageModelOption) => ({
      label: m.displayName,
      title: `${m.displayName} ${m.id} ${m.providerName ?? m.providerId}`,
      value: imageModelKey(m),
    });
    if (!hasCustomProviders) return source.map(toOpt);

    const groups = new Map<string, { label: string; options: ReturnType<typeof toOpt>[] }>();
    for (const m of source) {
      const gid = m.providerId;
      const g = groups.get(gid) ?? { label: m.providerName || m.providerId, options: [] };
      g.options.push(toOpt(m));
      groups.set(gid, g);
    }
    return [...groups.values()];
  }, [extraModels, models, useEngineCards]);

  const styleByKey = useMemo(() => new Map(CHARACTER_ART_STYLES.map((s) => [s.id, s])), []);
  const styleOptions = CHARACTER_ART_STYLES.map((preset) => ({ label: t(preset.labelKey), value: preset.id }));
  const framingOptions = CHARACTER_FRAMINGS.map((f) => ({ label: t(`wb.framing.${f}`), value: f }));
  const filteredPresets = genderFilter === 'all'
    ? VISUAL_CHARACTER_PRESETS
    : VISUAL_CHARACTER_PRESETS.filter((p) => p.gender === genderFilter);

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

  const canvasBackdropClass =
    backdrop === 'white' ? styles.whiteCanvas : backdrop === 'grid' ? styles.checkerBg : styles.darkCanvas;

  const modeOptions = [
    { label: `${t('wb.stage.modePresets')} (${VISUAL_CHARACTER_PRESETS.length})`, value: 'presets' },
    ...(communityEnabled ? [{ label: t('wb.stage.modeCommunity'), value: 'community' }] : []),
    {
      label: candidates.length > 0
        ? `${t('wb.stage.modePreview')} (${candidates.length})`
        : t('wb.stage.modePreview'),
      value: 'preview',
    },
  ];

  return (
    <Gate flush intent={{ modal: 'generate' }} wb={wb}>
      <div className={styles.workbench}>
        {/* Left Creation Console — 4 airy zones */}
        <div className={styles.console}>
          <Flexbox className={styles.consoleScroll} gap={20}>
            {/* Zone 1: Character Description (Hero) */}
            <Flexbox gap={8}>
              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
                  <Text fontSize={13} weight={600}>{t('wb.prompt')}</Text>
                  {animeComfyActive && (
                    <Tag color={'blue'} size={'small'} style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0 }}>
                      {t('wb.prompt.cnAutoTag')}
                    </Tag>
                  )}
                </Flexbox>
                <Flexbox align={'center'} gap={4} horizontal>
                  {polishUndo !== null && (
                    <Button
                      icon={RotateCcw}
                      onClick={wb.undoPolish}
                      size={'small'}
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
                  >
                    {polishing ? t('wb.polishing') : t('wb.polish')}
                  </Button>
                </Flexbox>
              </Flexbox>

              {activeRecipe && (
                <Flexbox
                  align={'center'}
                  className={styles.activeRecipe}
                  data-testid="wb-active-preset"
                  gap={8}
                  horizontal
                >
                  <img alt="" className={styles.activeRecipeThumb} src={activeRecipe.cover} />
                  <Flexbox gap={2} style={{ flex: 1, minWidth: 0 }}>
                    <Text ellipsis fontSize={12} weight={600}>{activeRecipe.name}</Text>
                    <Text ellipsis fontSize={11} type={'secondary'}>
                      {activeRecipe.mode === 'style' ? t('wb.preset.modeStyleBadge') : t('wb.preset.modeFullBadge')}
                    </Text>
                  </Flexbox>
                  <Button
                    aria-label={t('wb.reference.remove')}
                    icon={X}
                    onClick={wb.clearActivePreset}
                    size={'small'}
                    variant={'text'}
                  />
                </Flexbox>
              )}

              <TextArea
                autoSize={{ maxRows: 5, minRows: 3 }}
                id="wb-prompt"
                onChange={(e) => wb.setDescription(e.target.value)}
                placeholder={t('wb.promptCnHint')}
                value={description}
              />

              {polishError && <Text fontSize={12} type={'danger'}>{polishError}</Text>}

              <Flexbox className={styles.traitRow} data-testid="wb-traits" gap={6} horizontal>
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
            </Flexbox>

            {/* Zone 2: Framing, Art Style & Live2D Rig-Ready Pose */}
            <Flexbox gap={12}>
              <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
                <Flexbox data-testid="wb-framing" gap={6}>
                  <Text fontSize={12} type={'secondary'}>{t('wb.framing')}</Text>
                  <Select
                    onChange={(v) => { if (typeof v === 'string') wb.setFraming(v as CharacterFraming); }}
                    options={framingOptions}
                    size={'small'}
                    style={{ width: '100%' }}
                    value={framing}
                  />
                </Flexbox>

                <Flexbox data-testid="wb-art-style" gap={6}>
                  <Text fontSize={12} type={'secondary'}>{t('wb.artStyle')}</Text>
                  <Select
                    onChange={(v) => { if (typeof v === 'string') wb.setArtStyle(v as CharacterArtStyle); }}
                    optionRender={(option) => {
                      const preset = styleByKey.get(option.value as CharacterArtStyle);
                      return (
                        <Flexbox align={'center'} gap={8} horizontal>
                          {preset && (
                            <span
                              style={{
                                background: preset.gradient,
                                borderRadius: 999,
                                flex: 'none',
                                height: 10,
                                width: 10,
                              }}
                            />
                          )}
                          <Text fontSize={12}>{option.label}</Text>
                        </Flexbox>
                      );
                    }}
                    options={styleOptions}
                    size={'small'}
                    style={{ width: '100%' }}
                    value={artStyle}
                  />
                </Flexbox>
              </div>

              <Flexbox
                align={'center'}
                data-testid="wb-rig-friendly"
                gap={12}
                horizontal
                justify={'space-between'}
              >
                <Flexbox align={'baseline'} gap={8} horizontal style={{ minWidth: 0 }}>
                  <Text fontSize={12} weight={500}>{t('wb.rigFriendly.title')}</Text>
                  <Text ellipsis fontSize={12} type={'secondary'}>{t('wb.rigFriendly.desc')}</Text>
                </Flexbox>
                <Switch
                  checked={rigFriendly}
                  onChange={(checked) => wb.setRigFriendly(checked)}
                  size={'small'}
                />
              </Flexbox>
            </Flexbox>

            {/* Zone 3: Multi-Reference Images (1-line when empty, expands when populated) */}
            {referenceCap && (
              <Flexbox data-testid="wb-reference" gap={8}>
                <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                  <Flexbox align={'baseline'} gap={6} horizontal>
                    <Text fontSize={12} type={'secondary'}>
                      {referenceCap.required ? t('wb.reference.required') : t('wb.reference.multi')}
                    </Text>
                    <Text className="mono" fontSize={11} type={'secondary'}>
                      {`${activeRefs.length}/${maxReferences}`}
                    </Text>
                  </Flexbox>
                  {activeRefs.length < maxReferences && (
                    <Flexbox align={'center'} gap={4} horizontal>
                      <Button
                        icon={Upload}
                        id="wb-reference-upload"
                        onClick={() => localFileRef.current?.click()}
                        size={'small'}
                      >
                        {t('wb.reference.uploadLocal')}
                      </Button>
                      <Button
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

                {activeRefs.length > 0 && (
                  <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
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
                  </Flexbox>
                )}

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

            {/* Zone 4: Curated Character Engines, Dual-Engine Compare, Batch Count & Output Parameters */}
            <Flexbox gap={12}>
              <Flexbox data-model={selectedModel.id} data-testid="wb-model-picker" gap={8}>
                <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                  <Flexbox align={'center'} gap={6} horizontal>
                    <Text fontSize={12} weight={600}>
                      {useEngineCards ? t('wb.engine.title') : t('wb.model')}
                    </Text>
                    {useEngineCards && (
                      <Button
                        icon={HelpCircle}
                        id="wb-engine-guide-open"
                        onClick={() => setEngineGuideOpen(true)}
                        size={'small'}
                        style={{ paddingInline: 4 }}
                        variant={'text'}
                      >
                        {t('wb.engine.guideBtn')}
                      </Button>
                    )}
                  </Flexbox>
                  {!dualCompare && (
                    <div data-testid="wb-batch-count" style={{ width: 126 }}>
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
                  )}
                </Flexbox>

                {useEngineCards ? (
                  <Flexbox data-testid="wb-engine-cards" gap={6}>
                    {featuredModels.map((m) => {
                      const k = imageModelKey(m);
                      const meta = describeCharacterEngine(m);
                      const price = describeImageModelPrice(m.pricing);
                      const active = !dualCompare && k === modelKey;
                      const dualHighlight = dualCompare && Boolean(dualComparePair?.some((p) => imageModelKey(p) === k));
                      const expanded = active || dualHighlight;
                      return (
                        <button
                          aria-pressed={expanded}
                          className={[styles.engineCard, expanded ? styles.engineCardActive : ''].filter(Boolean).join(' ')}
                          data-engine-id={m.id}
                          key={k}
                          onClick={() => {
                            if (dualCompare) wb.setDualCompare(false);
                            wb.setModel(k);
                          }}
                          type="button"
                        >
                          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} style={{ width: '100%' }}>
                            <Flexbox align={'center'} gap={6} horizontal style={{ flex: 1, minWidth: 0 }}>
                              <Text ellipsis fontSize={12} weight={600}>{m.displayName}</Text>
                              {meta && (
                                <Tag
                                  color={meta.isPrimaryRecommended ? 'blue' : undefined}
                                  size={'small'}
                                  style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}
                                >
                                  {t(meta.badgeKey)}
                                </Tag>
                              )}
                            </Flexbox>
                            {price && (
                              <Text className="mono" fontSize={11} style={{ flex: 'none' }} type={expanded ? undefined : 'secondary'}>
                                {price}
                              </Text>
                            )}
                          </Flexbox>
                          {meta && (
                            <Text ellipsis={!expanded} fontSize={11} type={'secondary'}>
                              {t(meta.descKey)}
                            </Text>
                          )}
                          {expanded && meta && (
                            <Flexbox gap={6} style={{ width: '100%' }}>
                              <Flexbox gap={4} horizontal wrap={'wrap'}>
                                {meta.traitKeys.map((tk) => (
                                  <span className={styles.engineTraitPill} key={tk}>
                                    {t(tk)}
                                  </span>
                                ))}
                              </Flexbox>
                              <Text fontSize={11} type={'secondary'}>
                                {t(meta.bestForKey)}
                              </Text>
                            </Flexbox>
                          )}
                        </button>
                      );
                    })}

                    {dualComparePair && (
                      <Flexbox
                        align={'center'}
                        className={[styles.dualBar, dualCompare ? styles.dualBarActive : ''].filter(Boolean).join(' ')}
                        data-testid="wb-dual-compare"
                        gap={10}
                        horizontal
                        justify={'space-between'}
                      >
                        <Flexbox gap={1} style={{ flex: 1, minWidth: 0 }}>
                          <Text fontSize={12} weight={600}>{t('wb.dual.title')}</Text>
                          <Text ellipsis fontSize={11} type={'secondary'}>{t('wb.dual.desc')}</Text>
                        </Flexbox>
                        <Switch
                          checked={dualCompare}
                          onChange={(checked) => wb.setDualCompare(checked)}
                          size={'small'}
                        />
                      </Flexbox>
                    )}

                    {extraModels.length > 0 && (
                      <Flexbox gap={4} style={{ marginTop: 2 }}>
                        <Text fontSize={11} type={'secondary'}>{t('wb.model.customMore')}</Text>
                        <Select
                          allowClear
                          data-model={selectedModel.id}
                          filterOption={(input, option) => {
                            const q = input.trim().toLowerCase();
                            if (!q) return true;
                            const hay = (option.title || String(option.label ?? '') || String(option.value ?? '')).toLowerCase();
                            return hay.includes(q);
                          }}
                          id="wb-model"
                          loading={modelsLoading}
                          onChange={(v) => {
                            if (typeof v === 'string') {
                              if (dualCompare) wb.setDualCompare(false);
                              wb.setModel(v);
                            }
                          }}
                          optionRender={(option) => {
                            const m = modelByKey.get(String(option.value));
                            return m ? <ModelOptionRow model={m} /> : option.label;
                          }}
                          options={selectOptions}
                          placeholder={t('wb.model.customMore')}
                          popupMatchSelectWidth={340}
                          showSearch={extraModels.length > 5}
                          size={'small'}
                          style={{ width: '100%' }}
                          value={extraModels.some((m) => imageModelKey(m) === modelKey) ? modelKey : undefined}
                        />
                      </Flexbox>
                    )}
                  </Flexbox>
                ) : (
                  <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'minmax(0, 1fr)' }}>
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
                  </div>
                )}
                {!useEngineCards && selectedPriceSummary && (
                  <Text className="mono" fontSize={11} type={'secondary'}>{selectedPriceSummary}</Text>
                )}
              </Flexbox>

              {primaryParams.length > 0 && (
                canPairPrimary ? (
                  <Flexbox data-testid="wb-params" gap={12} horizontal>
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
                    <Flexbox gap={8}>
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
          </Flexbox>

          {/* Pinned Bottom Action Footer */}
          <Flexbox className={styles.consoleFoot} gap={8}>
            <Button
              block
              disabled={!description.trim() || busy || (!dualCompare && missingRequiredRef)}
              icon={Sparkles}
              id="wb-generate"
              loading={phase === 'generating'}
              onClick={() => { setStageMode('preview'); void wb.run(); }}
              size={'large'}
              variant={'primary'}
            >
              {phase === 'generating'
                ? (dualCompare
                    ? t('wb.dual.generating')
                    : imageCount > 1
                      ? t('wb.generatingBatch').replace('{n}', String(imageCount))
                      : t('wb.generating'))
                : (dualCompare
                    ? t('wb.dual.generate')
                    : imageCount > 1
                      ? t('wb.generateBatch').replace('{n}', String(imageCount))
                      : t('wb.generate'))}
            </Button>
            {!dualCompare && missingRequiredRef && (
              <Text fontSize={12} style={{ textAlign: 'center' }} type={'warning'}>
                {t('wb.reference.needOne')}
              </Text>
            )}
            <Text data-testid="wb-credit" fontSize={11} style={{ textAlign: 'center' }} type={'secondary'}>
              {totalCredits === undefined
                ? t('wb.credit')
                : (dualCompare ? 2 : imageCount) > 1
                  ? t('wb.creditEstimateBatch')
                      .replace('{usd}', formatUsd(totalCredits))
                      .replace('{n}', formatCredits(totalCredits))
                      .replace('{count}', String(dualCompare ? 2 : imageCount))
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

        {/* Right Stage: Multi-mode (Official Presets | Community Hub | Inspection Stage) */}
        <div className={styles.stage}>
          {/* Top Stage Bar */}
          <Flexbox align={'center'} className={styles.stageBar} gap={12} horizontal justify={'space-between'}>
            <Flexbox align={'center'} gap={12} horizontal style={{ minWidth: 0 }}>
              <div data-testid="wb-stage-mode" style={{ flex: 'none' }}>
                <Segmented
                  onChange={(v) => setStageMode(v as StageMode)}
                  options={modeOptions}
                  size={'small'}
                  value={stageMode}
                />
              </div>
              {stageMode === 'preview' && selectedCandidate && (
                <Text ellipsis fontSize={12} type={'secondary'}>
                  {`${t('wb.stage.candidate').replace('{n}', String(candidates.length - selectedIndex))} · ${selectedCandidate.modelName}`}
                </Text>
              )}
            </Flexbox>

            {stageMode === 'presets' ? (
              <Text ellipsis fontSize={12} type={'secondary'}>
                {t('wb.stage.presetHint')}
              </Text>
            ) : stageMode === 'community' ? (
              <Segmented
                onChange={(v) => setCommunitySort(v as CommunityRecipeSort)}
                options={[
                  { label: t('wb.community.sortHot'), value: 'hot' },
                  { label: t('wb.community.sortNew'), value: 'new' },
                ]}
                size={'small'}
                value={communitySort}
              />
            ) : (
              <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none' }}>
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
                <Tooltip title={t('wb.stage.zoomTip')}>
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
                </Tooltip>
                {candidates.length >= 2 && (
                  <Tooltip title={t('wb.stage.gridTip')}>
                    <Button
                      data-testid="wb-stage-grid"
                      icon={LayoutGrid}
                      onClick={() => { setCompareGrid((v) => !v); setZoomFace(false); }}
                      size={'small'}
                      type={compareGrid ? 'primary' : 'default'}
                    >
                      {t('wb.stage.grid')}
                    </Button>
                  </Tooltip>
                )}
              </Flexbox>
            )}
          </Flexbox>

          {/* Main Stage Body */}
          {stageMode === 'presets' ? (
            <Flexbox className={styles.presetGallery} data-testid="wb-preset-gallery" gap={16}>
              <Flexbox data-testid="wb-preset-filters" gap={6} horizontal wrap={'wrap'}>
                {PRESET_GENDER_FILTERS.map((cat) => {
                  const on = genderFilter === cat.id;
                  return (
                    <button
                      aria-pressed={on}
                      className={[styles.presetCatBtn, on ? styles.presetCatBtnActive : ''].filter(Boolean).join(' ')}
                      data-preset-cat={cat.id}
                      key={cat.id}
                      onClick={() => setGenderFilter(cat.id)}
                      type="button"
                    >
                      {t(cat.labelKey)}
                    </button>
                  );
                })}
              </Flexbox>

              <div className={styles.presetGrid}>
                {filteredPresets.map((preset) => {
                  const selected = activePresetId === preset.id;
                  return (
                    <div
                      className={[styles.presetCard, selected ? styles.presetCardActive : ''].filter(Boolean).join(' ')}
                      data-preset-id={preset.id}
                      key={preset.id}
                    >
                      <div className={styles.presetThumbWrap}>
                        <img
                          alt={t(preset.nameKey)}
                          src={preset.cover}
                          style={{ display: 'block', height: '100%', objectFit: 'cover', objectPosition: 'top center', width: '100%' }}
                        />
                        <div className={styles.presetTopOverlay}>
                          <span className={styles.presetFramingBadge}>
                            {t(`wb.framing.${preset.framing}`)}
                          </span>
                        </div>
                        <div
                          className={[styles.presetActions, selected ? styles.presetActionsVisible : ''].filter(Boolean).join(' ')}
                          data-preset-actions=""
                        >
                          <Button
                            block
                            data-preset-apply="full"
                            onClick={() => wb.applyPreset(preset, 'full')}
                            size={'small'}
                            variant={'primary'}
                          >
                            {t('wb.preset.applyFull')}
                          </Button>
                          <Button
                            data-preset-apply="style"
                            onClick={() => wb.applyPreset(preset, 'style')}
                            size={'small'}
                          >
                            {t('wb.preset.applyStyle')}
                          </Button>
                        </div>
                      </div>
                      <div className={styles.presetMeta}>
                        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                          <Text ellipsis fontSize={13} weight={600}>{t(preset.nameKey)}</Text>
                          <Text fontSize={11} style={{ color: cssVar.colorPrimary, flex: 'none' }} weight={500}>
                            {t(`wb.style.${preset.artStyle}`)}
                          </Text>
                        </Flexbox>
                        <Text ellipsis fontSize={11} type={'secondary'}>
                          {t(preset.tagsKey)}
                        </Text>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Flexbox>
          ) : stageMode === 'community' ? (
            <Flexbox className={styles.presetGallery} data-testid="wb-community-gallery" gap={16}>
              <Flexbox gap={6} horizontal wrap={'wrap'}>
                {PRESET_GENDER_FILTERS.map((cat) => {
                  const on = genderFilter === cat.id;
                  return (
                    <button
                      aria-pressed={on}
                      className={[styles.presetCatBtn, on ? styles.presetCatBtnActive : ''].filter(Boolean).join(' ')}
                      key={cat.id}
                      onClick={() => setGenderFilter(cat.id)}
                      type="button"
                    >
                      {t(cat.labelKey)}
                    </button>
                  );
                })}
              </Flexbox>

              {communityLoading ? (
                <Flexbox align={'center'} gap={8} justify={'center'} style={{ flex: 1, minHeight: 240 }}>
                  <Loader2 size={24} style={{ color: cssVar.colorTextSecondary }} />
                </Flexbox>
              ) : communityError ? (
                <Flexbox align={'center'} gap={8} justify={'center'} style={{ flex: 1, minHeight: 240 }}>
                  <Text fontSize={12} type={'danger'}>{communityError}</Text>
                  <Button onClick={() => void loadCommunity()} size={'small'}>{t('account.retry')}</Button>
                </Flexbox>
              ) : communityItems.length === 0 ? (
                <Flexbox align={'center'} gap={8} justify={'center'} style={{ flex: 1, minHeight: 280, textAlign: 'center' }}>
                  <ImagePlus size={28} style={{ opacity: 0.45 }} />
                  <Text fontSize={13} weight={500}>{t('wb.community.emptyTitle')}</Text>
                  <Text fontSize={12} style={{ maxWidth: 320 }} type={'secondary'}>{t('wb.community.emptySub')}</Text>
                  <Button onClick={() => setStageMode('presets')} size={'small'}>
                    {t('wb.stage.modePresets')}
                  </Button>
                </Flexbox>
              ) : (
                <div className={styles.presetGrid}>
                  {communityItems.map((item) => {
                    const selected = activePresetId === item.id;
                    const isMine = Boolean(user && item.authorId === user.id);
                    return (
                      <div
                        className={[styles.presetCard, selected ? styles.presetCardActive : ''].filter(Boolean).join(' ')}
                        data-community-id={item.id}
                        key={item.id}
                      >
                        <div className={styles.presetThumbWrap}>
                          <img
                            alt={item.title}
                            loading="lazy"
                            src={item.coverUrl}
                            style={{ display: 'block', height: '100%', objectFit: 'cover', objectPosition: 'top center', width: '100%' }}
                          />
                          <div className={styles.presetTopOverlay}>
                            <span className={styles.presetFramingBadge}>
                              {t(`wb.framing.${item.framing}`)}
                            </span>
                            <Flexbox align={'center'} gap={4} horizontal>
                              <button
                                className={[styles.likeBtn, item.liked ? styles.likeBtnActive : ''].filter(Boolean).join(' ')}
                                onClick={() => void handleToggleLike(item.id)}
                                type="button"
                              >
                                <Heart fill={item.liked ? 'currentColor' : 'none'} size={11} />
                                <span>{item.likesCount}</span>
                              </button>
                              {isMine && (
                                <button
                                  aria-label={t('wb.community.delete')}
                                  className={styles.likeBtn}
                                  onClick={() => void handleDeleteRecipe(item.id)}
                                  title={t('wb.community.delete')}
                                  type="button"
                                >
                                  <Trash2 size={11} />
                                </button>
                              )}
                            </Flexbox>
                          </div>
                          <div
                            className={[styles.presetActions, selected ? styles.presetActionsVisible : ''].filter(Boolean).join(' ')}
                            data-preset-actions=""
                          >
                            <Button
                              block
                              onClick={() => wb.applyCommunityRecipe(item, 'full')}
                              size={'small'}
                              variant={'primary'}
                            >
                              {t('wb.preset.applyFull')}
                            </Button>
                            <Button
                              onClick={() => wb.applyCommunityRecipe(item, 'style')}
                              size={'small'}
                            >
                              {t('wb.preset.applyStyle')}
                            </Button>
                          </div>
                        </div>
                        <div className={styles.presetMeta}>
                          <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                            <Text ellipsis fontSize={13} weight={600}>{item.title}</Text>
                            <Text fontSize={11} style={{ color: cssVar.colorPrimary, flex: 'none' }} weight={500}>
                              {t(`wb.style.${item.artStyle}`)}
                            </Text>
                          </Flexbox>
                          <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                            <Text ellipsis fontSize={11} type={'secondary'}>{item.authorName}</Text>
                            <Text fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
                              {t('wb.community.remixCount').replace('{n}', String(item.remixCount))}
                            </Text>
                          </Flexbox>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Flexbox>
          ) : (
            <>
              <div className={styles.canvasArea}>
                {phase === 'generating' ? (
                  animeComfyActive ? (
                    <ColdStartProgressCard
                      dual={dualCompare}
                      onCancel={cancelRun}
                      startedAt={generationStartedAt}
                      status={status}
                    />
                  ) : (
                    <Flexbox align={'center'} gap={12} style={{ padding: 24, textAlign: 'center' }}>
                      <Loader2 size={28} style={{ color: cssVar.colorTextSecondary }} />
                      <Text weight={500}>
                        {imageCount > 1 ? t('wb.generatingBatch').replace('{n}', String(imageCount)) : t('wb.generating')}
                      </Text>
                      {status && <Text className="mono" fontSize={12} type={'secondary'}>{status}</Text>}
                      <Button onClick={cancelRun} size={'small'}>{t('wb.cold.cancel')}</Button>
                    </Flexbox>
                  )
                ) : showCompareView ? (
                  <div className={styles.compareGrid} data-testid="wb-compare-grid">
                    {candidates.map((c, idx) => {
                      const isSel = c.id === selectedCandidate?.id;
                      const sec = typeof c.elapsedMs === 'number' ? `${(c.elapsedMs / 1000).toFixed(1)}s` : null;
                      const cMeta = c.modelId ? describeCharacterEngine({ id: c.modelId }) : null;
                      return (
                        <button
                          className={[styles.compareCard, canvasBackdropClass, isSel ? styles.compareCardActive : ''].filter(Boolean).join(' ')}
                          key={c.id}
                          onClick={() => { wb.selectCandidate(c.id); setCompareGrid(false); }}
                          type="button"
                        >
                          <img alt="" src={generatedImageUrl(c.url)} style={{ height: '100%', objectFit: 'contain', width: '100%' }} />
                          <span className={styles.compareBadge}>
                            {c.modelName ? `${c.modelName}${sec ? ` · ${sec}` : ''}` : `#${candidates.length - idx}`}
                          </span>
                          <div className={styles.compareFoot}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {cMeta ? t(cMeta.badgeKey) : `#${candidates.length - idx}`}
                            </span>
                            <span style={{ flex: 'none', fontWeight: isSel ? 600 : 400 }}>
                              {isSel ? t('wb.compare.selected') : t('wb.compare.clickSelect')}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : image ? (
                  <div
                    className={canvasBackdropClass}
                    data-state="image"
                    style={{
                      alignItems: 'center',
                      aspectRatio: frame,
                      border: `1px solid ${cssVar.colorBorderSecondary}`,
                      borderRadius: 16,
                      display: 'flex',
                      height: '100%',
                      justifyContent: 'center',
                      maxWidth: '100%',
                      overflow: 'hidden',
                      position: 'relative',
                    }}
                  >
                    <img
                      alt=""
                      className={[styles.stageImg, zoomFace ? styles.stageImgZoom : ''].filter(Boolean).join(' ')}
                      data-testid="wb-image"
                      src={generatedImageUrl(image.url)}
                    />
                  </div>
                ) : phase === 'error' ? (
                  <Flexbox align={'center'} gap={8} style={{ maxWidth: 420, padding: 24, textAlign: 'center', width: '100%' }}>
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
                      borderRadius: 16,
                      display: 'flex',
                      height: '100%',
                      justifyContent: 'center',
                      maxHeight: '100%',
                      maxWidth: '100%',
                      padding: 24,
                      textAlign: 'center',
                    }}
                  >
                    <Flexbox align={'center'} gap={12} style={{ maxWidth: 280 }}>
                      <ImagePlus size={28} style={{ opacity: 0.45 }} />
                      <Text fontSize={13} weight={500}>{t('wb.stage.emptyTitle')}</Text>
                      <Text fontSize={12} type={'secondary'}>{t('wb.stage.emptySub')}</Text>
                      <Button onClick={() => setStageMode('presets')} size={'small'}>
                        {t('wb.stage.modePresets')}
                      </Button>
                    </Flexbox>
                  </div>
                )}
              </div>

              {/* Unified Bottom Dock: Session Filmstrip (left) + Candidate Actions (right) */}
              {(image || candidates.length > 0) && (
                <Flexbox align={'center'} className={styles.dock} gap={12} horizontal justify={'space-between'}>
                  {candidates.length > 0 ? (
                    <Flexbox align={'center'} className={styles.filmTrack} data-testid="wb-filmstrip" gap={8} horizontal>
                      {candidates.map((c, idx) => (
                        <button
                          className={[styles.filmThumb, c.id === selectedCandidate?.id ? styles.filmThumbActive : ''].filter(Boolean).join(' ')}
                          key={c.id}
                          onClick={() => { wb.selectCandidate(c.id); setCompareGrid(false); }}
                          title={`${c.modelName} · ${t(`wb.framing.${c.framing}`)}`}
                          type="button"
                        >
                          <img alt="" src={generatedImageUrl(c.url)} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />
                          <span className={styles.filmBadge}>{candidates.length - idx}</span>
                        </button>
                      ))}
                    </Flexbox>
                  ) : (
                    <div />
                  )}

                  {image && (
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none' }}>
                      <Button disabled={busy} icon={Wand2} id="wb-ai-split" onClick={() => onAiSplit(image.url)} variant={'primary'}>
                        {t('split.open')}
                      </Button>
                      {referenceCap && (
                        <Button
                          disabled={busy || refining}
                          icon={Paintbrush}
                          id="wb-refine"
                          loading={refining}
                          onClick={() => void wb.refineCandidate(selectedCandidate)}
                        >
                          {t('wb.refineThis')}
                        </Button>
                      )}
                      {communityEnabled && (
                        <Tooltip title={t('wb.community.shareTitle')}>
                          <Button
                            disabled={busy || sharing}
                            icon={Share2}
                            id="wb-share-community"
                            onClick={() => setSharingModal(true)}
                          >
                            {t('wb.community.shareBtn')}
                          </Button>
                        </Tooltip>
                      )}
                      <Tooltip title={t('wb.useThis')}>
                        <Button disabled={busy} icon={ScanFace} id="wb-use" loading={phase === 'loading'} onClick={() => void wb.rig(image)}>
                          {t('wb.useThisShort')}
                        </Button>
                      </Tooltip>
                      <Tooltip title={t('wb.download')}>
                        <Button aria-label={t('wb.download')} href={generatedImageUrl(image.url)} icon={Download} target="_blank" />
                      </Tooltip>
                    </Flexbox>
                  )}
                </Flexbox>
              )}
            </>
          )}
        </div>
      </div>

      <Modal
        destroyOnHidden
        footer={null}
        onCancel={() => setEngineGuideOpen(false)}
        open={engineGuideOpen}
        title={t('wb.engine.guideTitle')}
        width={620}
      >
        <Flexbox data-testid="wb-engine-guide-modal" gap={12}>
          <Text fontSize={12} type={'secondary'}>{t('wb.engine.guideSub')}</Text>
          <Flexbox gap={8}>
            {featuredModels.map((m) => {
              const k = imageModelKey(m);
              const meta = describeCharacterEngine(m);
              if (!meta) return null;
              const price = describeImageModelPrice(m.pricing);
              const isCurrent = !dualCompare && k === modelKey;
              return (
                <Flexbox
                  className={[styles.engineGuideCard, isCurrent ? styles.engineGuideCardActive : ''].filter(Boolean).join(' ')}
                  gap={8}
                  key={k}
                >
                  <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                    <Flexbox align={'center'} gap={8} horizontal style={{ minWidth: 0 }}>
                      <Text ellipsis fontSize={13} weight={600}>{m.displayName}</Text>
                      <Tag
                        color={meta.isPrimaryRecommended ? 'blue' : undefined}
                        size={'small'}
                        style={{ flex: 'none', margin: 0 }}
                      >
                        {t(meta.badgeKey)}
                      </Tag>
                    </Flexbox>
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none' }}>
                      {price && <Text className="mono" fontSize={12} type={'secondary'}>{price}</Text>}
                      <Button
                        disabled={isCurrent}
                        onClick={() => {
                          if (dualCompare) wb.setDualCompare(false);
                          wb.setModel(k);
                          setEngineGuideOpen(false);
                        }}
                        size={'small'}
                        variant={isCurrent ? undefined : 'primary'}
                      >
                        {isCurrent ? t('wb.engine.using') : t('wb.engine.useThis')}
                      </Button>
                    </Flexbox>
                  </Flexbox>
                  <Text fontSize={12}>{t(meta.descKey)}</Text>
                  <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                    <Flexbox gap={4} horizontal wrap={'wrap'}>
                      {meta.traitKeys.map((tk) => (
                        <span className={styles.engineTraitPill} key={tk}>
                          {t(tk)}
                        </span>
                      ))}
                    </Flexbox>
                    <Text fontSize={11} type={'secondary'}>{t(meta.bestForKey)}</Text>
                  </Flexbox>
                </Flexbox>
              );
            })}
          </Flexbox>
        </Flexbox>
      </Modal>

      {communityEnabled && (
        <ShareRecipeModal
          defaultFraming={selectedCandidate?.framing ?? framing}
          onClose={() => setSharingModal(false)}
          onPublish={async (input) => {
            const published = await wb.shareCandidateToCommunity(input, selectedCandidate);
            setCommunityItems((prev) => [published, ...prev]);
          }}
          open={sharingModal}
          publishing={sharing}
        />
      )}
    </Gate>
  );
}

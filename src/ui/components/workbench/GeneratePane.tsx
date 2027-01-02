import { Button, createStaticStyles, cssVar, Flexbox, Input, Modal, Popover, Segmented, Select, Slider, Switch, Tag, Text, TextArea, Tooltip } from '@lobehub/ui';
import {
  AlertTriangle,
  Brush,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Dices,
  Download,
  Expand,
  Heart,
  ImagePlus,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  Paintbrush,
  RotateCcw,
  ScanFace,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Unlock,
  Upload,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import {
  CHARACTER_ART_STYLES,
  CHARACTER_FRAMINGS,
  CHARACTER_TRAIT_IDS,
  NEGATIVE_TRAIT_IDS,
} from '../../../lib/characterPrompt.ts';
import { CREDITS_PER_DOLLAR, describeImageModelPrice, formatCredits, formatUsd } from '../../../lib/imageCost.ts';
import {
  COMMERCIAL_STYLE_LORAS,
  describeCharacterEngine,
  estimatePreviewAspectRatio,
  findCommercialLora,
  formatModelShortName,
  formatParamChoice,
  humanizeParamKey,
  imageModelKey,
  isAnimeComfyModel,
  LIVE2D_POSE_TEMPLATES,
  LOBEHUB_IMAGE_PROVIDER,
  referenceCapability,
  styleLoraHintKey,
  type VisibleImageParam,
  visibleImageParams,
  WAI_ILLUSTRIOUS_V17_ID,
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
  type Live2dPoseTemplate,
  toggleLikeCommunityRecipe,
} from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import { ArtworkPickerModal } from './ArtworkPicker.tsx';
import {
  COMMUNITY_GENDER_FILTERS,
  PRESET_GENDER_FILTERS,
  type PresetGenderFilter,
  VISUAL_CHARACTER_PRESETS,
} from './characterPresets.ts';
import { CreditNotice } from './CreditNotice.tsx';
import { Gate } from './Gate.tsx';
import { InpaintMaskStage } from './InpaintMaskStage.tsx';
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
    padding: 24px 32px;

    @media (max-width: 768px) {
      padding: 12px;
      min-height: 300px;
    }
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
    grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
    gap: 20px;
    width: 100%;
    max-width: 1080px;
    max-height: 100%;
    overflow-y: auto;
    padding: 4px;

    @media (max-width: 640px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
    }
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
  engineDetailPanel: css`
    position: fixed;
    z-index: 1500;
    width: 288px;
    padding: 12px;
    border-radius: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgElevated};
    box-shadow: ${cssVar.boxShadowSecondary};
    pointer-events: none;

    @media (max-width: 720px) {
      display: none;
    }
  `,
  engineDetailSpecs: css`
    padding-top: 8px;
    border-top: 1px solid ${cssVar.colorSplit};
  `,
  engineOptionRow: css`
    width: 100%;
    min-width: 0;
    padding: 4px 0;
  `,
  engineTraitPill: css`
    padding: 0 8px;
    border-radius: 4px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
    color: ${cssVar.colorTextSecondary};
    font-size: 11px;
    line-height: 20px;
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

    @media (max-width: 960px) {
      flex: none;
      border-right: none;
      border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    }
  `,
  consoleFoot: css`
    flex: none;
    padding: 16px 20px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};

    @media (max-width: 768px) {
      padding: 12px;
    }
  `,
  consoleScroll: css`
    scrollbar-gutter: stable;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 20px;
    scrollbar-width: thin;

    @media (max-width: 960px) {
      overflow: visible;
      padding: 12px;
    }
  `,
  consoleSection: css`
    padding-top: 16px;
    border-top: 1px solid ${cssVar.colorSplit};
  `,
  darkCanvas: css`
    /* lobe-design-ignore LOBE-RAW-COLOR: dark photographic studio backdrop for inspecting white-fringe artifacts */
    background: #141418;
  `,
  dock: css`
    padding: 12px 20px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};

    @media (max-width: 768px) {
      flex-wrap: wrap;
      padding: 8px 12px calc(12px + env(safe-area-inset-bottom));
    }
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
  filmItem: css`
    position: relative;
    flex: none;

    &:hover [data-film-remove] {
      opacity: 1;
    }
  `,
  filmRemoveBtn: css`
    position: absolute;
    top: -4px;
    right: -4px;
    z-index: 2;
    width: 16px;
    height: 16px;
    border: 0;
    border-radius: 999px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    cursor: pointer;
    opacity: 0;
    transition: opacity 150ms ease;

    &:focus-visible {
      opacity: 1;
    }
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
  infoBar: css`
    flex: none;
    padding: 8px 20px;
    border-top: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgElevated};

    @media (max-width: 768px) {
      padding: 8px 12px;
    }
  `,
  infoChip: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
    color: ${cssVar.colorTextSecondary};
    font-size: 11px;
    line-height: 1.4;
    white-space: nowrap;
  `,
  infoSeedBtn: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
    color: ${cssVar.colorText};
    font-size: 11px;
    line-height: 1.4;
    cursor: pointer;
    transition: border-color 150ms ease, background 150ms ease, color 150ms ease;

    &:hover {
      border-color: ${cssVar.colorPrimary};
      color: ${cssVar.colorPrimary};
    }
  `,
  infoSeedBtnActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
    color: ${cssVar.colorPrimary};
    font-weight: 600;
  `,
  loraRack: css`
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
  `,
  loraRow: css`
    padding: 6px 8px;
    border-radius: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  likeBtn: css`
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    border: 0;
    padding: 2px 6px;
    border-radius: 999px;
    background: ${cssVar.colorBgMask};
    color: ${cssVar.colorTextLightSolid};
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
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

    @media (hover: none) {
      opacity: 1;
    }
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
    transition: border-color 150ms ease, box-shadow 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
    }

    &:hover [data-preset-actions],
    &:focus-within [data-preset-actions] {
      opacity: 1;
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  presetCardActive: css`
    border-color: ${cssVar.colorPrimary};
    box-shadow: 0 0 0 1px ${cssVar.colorPrimary};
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
    scrollbar-gutter: stable;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 20px 24px 28px;
    scrollbar-width: thin;

    @media (max-width: 960px) {
      overflow: visible;
      padding: 12px 12px calc(24px + env(safe-area-inset-bottom));
    }
  `,
  presetGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    gap: 16px;

    @media (max-width: 640px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 8px;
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
  poseBtn: css`
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 6px 4px;
    border-radius: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
    color: ${cssVar.colorTextSecondary};
    font-size: 11px;
    line-height: 1.25;
    white-space: nowrap;
    cursor: pointer;
    transition: border-color 150ms ease, background 150ms ease, color 150ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
    }
  `,
  poseBtnActive: css`
    border-color: ${cssVar.colorPrimary};
    background: ${cssVar.colorPrimaryBg};
    color: ${cssVar.colorPrimary};
    font-weight: 600;
  `,
  poseGrid: css`
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 6px;
  `,
  poseRack: css`
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
  `,
  qaCard: css`
    width: 320px;
  `,
  qaPillReady: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid ${cssVar.colorSuccessBorder};
    background: ${cssVar.colorSuccessBg};
    color: ${cssVar.colorSuccessText};
    font-size: 12px;
    font-weight: 500;
    line-height: 1.4;
    white-space: nowrap;
    cursor: pointer;
  `,
  qaPillWarn: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid ${cssVar.colorWarningBorder};
    background: ${cssVar.colorWarningBg};
    color: ${cssVar.colorWarningText};
    font-size: 12px;
    font-weight: 500;
    line-height: 1.4;
    white-space: nowrap;
    cursor: pointer;
  `,
  qaRow: css`
    padding: 8px 12px;
    border-radius: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorFillQuaternary};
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
    overflow: hidden;
    background: ${cssVar.colorBgLayout};

    @media (max-width: 960px) {
      flex: none;
      overflow: visible;
      min-height: 440px;
    }
  `,
  stageSubBar: css`
    flex: none;
    padding: 12px 24px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};

    @media (max-width: 768px) {
      padding: 8px 12px;
      gap: 8px;
    }
  `,
  studioHeader: css`
    display: flex;
    flex: none;
    gap: 16px;
    align-items: center;
    justify-content: space-between;
    min-height: 52px;
    padding: 6px 16px 6px 20px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};

    @media (max-width: 960px) {
      flex-wrap: wrap;
      gap: 8px;
      padding: calc(8px + env(safe-area-inset-top)) 12px 8px;
    }
  `,
  studioHeaderDivider: css`
    background: ${cssVar.colorBorderSecondary};
    flex: none;
    height: 16px;
    width: 1px;

    @media (max-width: 768px) {
      display: none;
    }
  `,
  studioHeaderHint: css`
    max-width: 360px;

    @media (max-width: 960px) {
      display: none;
    }
  `,
  studioHeaderLeft: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: center;
    min-width: 0;
    flex: 1;
  `,
  studioHeaderRight: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: flex-end;
    min-width: 0;

    @media (max-width: 768px) {
      max-width: 100%;
    }
  `,
  studioShell: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: ${cssVar.colorBgLayout};
    color: ${cssVar.colorText};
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
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 400px minmax(0, 1fr);
    overflow: hidden;

    @media (max-width: 960px) {
      display: flex;
      flex-direction: column;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
    }
  `,
}));

function PoseSkeletonGlyph({ pose }: { pose: Live2dPoseTemplate }) {
  if (pose === 'none') {
    return (
      <svg aria-hidden="true" fill="none" height={24} viewBox="0 0 24 24" width={24}>
        <circle cx="12" cy="12" r="7" stroke="currentColor" strokeDasharray="3 2.5" strokeWidth="1.5" />
        <circle cx="12" cy="12" fill="currentColor" r="1.5" />
      </svg>
    );
  }
  if (pose === 'a_pose') {
    return (
      <svg aria-hidden="true" fill="none" height={24} viewBox="0 0 24 24" width={24}>
        <circle cx="12" cy="4.2" r="2.2" stroke="currentColor" strokeWidth="1.5" />
        <path d="M12 6.6V13.4M8.2 8.4H15.8M8.2 8.4L5.6 14.2M15.8 8.4L18.4 14.2M10.2 13.4L9.5 21.2M13.8 13.4L14.5 21.2M10.2 13.4H13.8" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
      </svg>
    );
  }
  if (pose === 'half_live') {
    return (
      <svg aria-hidden="true" fill="none" height={24} viewBox="0 0 24 24" width={24}>
        <circle cx="12" cy="6.2" r="3" stroke="currentColor" strokeWidth="1.5" />
        <path d="M12 9.5V20M7 12.2H17M7 12.2L4.8 20.5M17 12.2L19.2 20.5" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
        <path d="M4 21.2H20" stroke="currentColor" strokeDasharray="2 2" strokeWidth="1.2" />
      </svg>
    );
  }
  // chibi_stand: cute 2.8-head proportions
  return (
    <svg aria-hidden="true" fill="none" height={24} viewBox="0 0 24 24" width={24}>
      <circle cx="12" cy="7.2" r="4.2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 11.6V16.6M8.6 13H15.4M8.6 13L5.6 16.2M15.4 13L18.4 16.2M10.3 16.6L9.8 21.2M13.7 16.6L14.2 21.2M10.3 16.6H13.7" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" />
    </svg>
  );
}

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

interface HoveredEnginePreview {
  left: number;
  model: ImageModelOption;
  top: number;
}

function ModelDetailPanel({ preview }: { preview: HoveredEnginePreview }) {
  const { left, model, top } = preview;
  const price = describeImageModelPrice(model.pricing);
  const meta = describeCharacterEngine(model);
  const refCap = referenceCapability(model.parameters);

  return (
    <Flexbox
      className={styles.engineDetailPanel}
      data-engine-detail={model.id}
      data-testid="wb-engine-detail-panel"
      gap={12}
      style={{ left, top }}
    >
      <Flexbox gap={4}>
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text fontSize={13} weight={600}>{model.displayName}</Text>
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
        {meta && (
          <Text fontSize={12} style={{ lineHeight: 1.5 }} type={'secondary'}>
            {t(meta.descKey)}
          </Text>
        )}
      </Flexbox>

      {meta && (
        <Flexbox align={'center'} gap={4} horizontal wrap={'wrap'}>
          {meta.traitKeys.map((tk) => (
            <span className={styles.engineTraitPill} key={tk}>
              {t(tk)}
            </span>
          ))}
        </Flexbox>
      )}

      {meta && (
        <Text fontSize={11} type={'secondary'}>
          {t(meta.bestForKey)}
        </Text>
      )}

      <Flexbox className={styles.engineDetailSpecs} gap={4}>
        {price && (
          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
            <Text fontSize={11} type={'secondary'}>{t('wb.engine.detail.price')}</Text>
            <Text className="mono" fontSize={11} weight={500}>
              {t('wb.engine.detail.perImage').replace('{price}', price)}
            </Text>
          </Flexbox>
        )}
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text fontSize={11} type={'secondary'}>{t('wb.engine.detail.reference')}</Text>
          <Text fontSize={11} weight={500}>
            {refCap
              ? t('wb.engine.detail.refUpTo').replace('{n}', String(refCap.max))
              : t('wb.engine.detail.textOnly')}
          </Text>
        </Flexbox>
        {meta?.isAnimeComfy && (
          <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
            <Text fontSize={11} type={'secondary'}>{t('wb.engine.detail.prompt')}</Text>
            <Text fontSize={11} weight={500}>{t('wb.engine.detail.cnAutoTag')}</Text>
          </Flexbox>
        )}
      </Flexbox>
    </Flexbox>
  );
}

function ModelOptionRow({
  model,
  onHoverEnter,
  onHoverLeave,
}: {
  model: ImageModelOption;
  onHoverEnter: (model: ImageModelOption, el: HTMLElement) => void;
  onHoverLeave: () => void;
}) {
  const price = describeImageModelPrice(model.pricing);
  const meta = describeCharacterEngine(model);
  const refCap = referenceCapability(model.parameters);
  const hasDetail = Boolean(meta || price || refCap);

  return (
    <Flexbox
      align={'center'}
      className={styles.engineOptionRow}
      data-engine-id={model.id}
      gap={8}
      horizontal
      justify={'space-between'}
      onMouseEnter={hasDetail ? (e) => onHoverEnter(model, e.currentTarget) : undefined}
      onMouseLeave={hasDetail ? onHoverLeave : undefined}
    >
      <Flexbox align={'center'} gap={6} horizontal style={{ flex: 1, minWidth: 0 }}>
        <Text ellipsis fontSize={12} weight={500}>{model.displayName}</Text>
        {meta?.isPrimaryRecommended ? (
          <Tag
            color={'blue'}
            size={'small'}
            style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}
          >
            {t('wb.engine.recommended')}
          </Tag>
        ) : !meta && refCap ? (
          <Tag size={'small'} style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 4 }}>
            {t('wb.model.i2i')}
          </Tag>
        ) : null}
      </Flexbox>
      {price && (
        <Text className="mono" fontSize={11} style={{ flex: 'none' }} type={'secondary'}>
          {price}
        </Text>
      )}
    </Flexbox>
  );
}

function ModelTriggerLabel({ model }: { model: ImageModelOption }) {
  const price = describeImageModelPrice(model.pricing);
  const meta = describeCharacterEngine(model);
  return (
    <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} style={{ minWidth: 0, width: '100%' }}>
      <Flexbox align={'center'} gap={6} horizontal style={{ flex: 1, minWidth: 0 }}>
        <Text ellipsis fontSize={12} weight={600}>{model.displayName}</Text>
        {meta?.isPrimaryRecommended && (
          <Tag
            color={'blue'}
            size={'small'}
            style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}
          >
            {t('wb.engine.recommended')}
          </Tag>
        )}
      </Flexbox>
      {price && (
        <Text className="mono" fontSize={11} style={{ flex: 'none', marginRight: 4 }} type={'secondary'}>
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
    <Flexbox className={styles.progressCard} data-testid="wb-coldstart-progress" gap={12}>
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
  candidate,
  defaultFraming,
  onClose,
  onPublish,
  open,
  parentRecipeName,
  publishing,
}: {
  candidate: Workbench['selectedCandidate'];
  defaultFraming: CharacterFraming;
  onClose: () => void;
  onPublish: (input: { gender: CharacterGender; tags: string[]; title: string }) => Promise<void>;
  open: boolean;
  parentRecipeName?: string | null;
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
    <Modal footer={null} onCancel={onClose} open={open} title={t('wb.community.shareTitle')} width={440}>
      <Flexbox gap={12}>
        <Text fontSize={12} type={'secondary'}>{t('wb.community.shareHint')}</Text>
        {parentRecipeName && (
          <Tag color={'blue'} style={{ alignSelf: 'flex-start', margin: 0 }}>
            {t('wb.community.remixBadge').replace('{name}', parentRecipeName)}
          </Tag>
        )}
        {candidate && (
          <Flexbox
            gap={6}
            style={{
              background: cssVar.colorFillQuaternary,
              border: `1px solid ${cssVar.colorBorderSecondary}`,
              borderRadius: 8,
              padding: '8px 12px',
            }}
          >
            <Text fontSize={11} type={'secondary'}>{t('wb.community.shareMetaHint')}</Text>
            <Flexbox gap={4} horizontal wrap={'wrap'}>
              <span className={styles.infoChip}>{formatModelShortName(candidate.modelId)}</span>
              <span className={styles.infoChip}>{t(`wb.style.${candidate.artStyle}`)}</span>
              {candidate.loras?.map((l) => (
                <span className={styles.infoChip} key={l.id}>
                  {`${findCommercialLora(l.id)?.shortName ?? l.id} ${l.weight.toFixed(2)}`}
                </span>
              ))}
              {typeof candidate.seed === 'number' && (
                <span className={`${styles.infoChip} mono`}>{`Seed ${candidate.seed}`}</span>
              )}
              {candidate.hiresFix && (
                <span className={styles.infoChip}>{t('wb.info.hiresBadge')}</span>
              )}
            </Flexbox>
          </Flexbox>
        )}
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

function CommunityRecipeDetailModal({
  onApply,
  onClose,
  recipe,
}: {
  onApply: (recipe: CommunityRecipe, mode: 'full' | 'style') => void;
  onClose: () => void;
  recipe: CommunityRecipe | null;
}) {
  const [copied, setCopied] = useState(false);
  if (!recipe) return null;
  const gp = recipe.genParams;

  const copyPrompt = async () => {
    await navigator.clipboard?.writeText(recipe.prompt).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Modal footer={null} onCancel={onClose} open={Boolean(recipe)} title={recipe.title} width={560}>
      <Flexbox gap={16}>
        <Flexbox gap={16} horizontal style={{ alignItems: 'flex-start' }}>
          <img
            alt={recipe.title}
            src={recipe.coverUrl}
            style={{
              aspectRatio: '3 / 4',
              background: cssVar.colorFillTertiary,
              borderRadius: 10,
              flex: 'none',
              objectFit: 'cover',
              objectPosition: 'top center',
              width: 148,
            }}
          />
          <Flexbox flex={1} gap={12} style={{ minWidth: 0 }}>
            <Flexbox gap={4} horizontal wrap={'wrap'}>
              <Tag color={'blue'} size={'small'} style={{ margin: 0 }}>{formatModelShortName(recipe.modelId)}</Tag>
              <Tag color={'purple'} size={'small'} style={{ margin: 0 }}>{t(`wb.style.${recipe.artStyle}`)}</Tag>
              <Tag size={'small'} style={{ margin: 0 }}>{t(`wb.framing.${recipe.framing}`)}</Tag>
              {gp?.hiresFix && <Tag color={'green'} size={'small'} style={{ margin: 0 }}>{t('wb.info.hiresBadge')}</Tag>}
            </Flexbox>
            <Text fontSize={12} type={'secondary'}>
              {`${recipe.authorName || 'Creator'} · ${t('wb.community.remixCount').replace('{n}', String(recipe.remixCount))}`}
            </Text>
            {(gp?.loras?.length || typeof gp?.seed === 'number' || typeof gp?.steps === 'number' || typeof gp?.cfg === 'number') && (
              <Flexbox gap={4} horizontal wrap={'wrap'}>
                {gp?.loras?.map((l) => (
                  <span className={styles.infoChip} key={l.id}>
                    {`${findCommercialLora(l.id)?.shortName ?? l.id} ${l.weight.toFixed(2)}`}
                  </span>
                ))}
                {typeof gp?.steps === 'number' && <span className={`${styles.infoChip} mono`}>{`Steps ${gp.steps}`}</span>}
                {typeof gp?.cfg === 'number' && <span className={`${styles.infoChip} mono`}>{`CFG ${gp.cfg}`}</span>}
                {typeof gp?.seed === 'number' && <span className={`${styles.infoChip} mono`}>{`Seed ${gp.seed}`}</span>}
              </Flexbox>
            )}
            <Flexbox gap={4}>
              <Flexbox align={'center'} horizontal justify={'space-between'}>
                <Text fontSize={11} type={'secondary'} weight={500}>{t('wb.prompt')}</Text>
                <Button icon={copied ? Check : Copy} onClick={() => void copyPrompt()} size={'small'} variant={'text'}>
                  {copied ? t('wb.info.copied') : t('wb.info.copyPrompt')}
                </Button>
              </Flexbox>
              <div
                style={{
                  background: cssVar.colorFillQuaternary,
                  border: `1px solid ${cssVar.colorBorderSecondary}`,
                  borderRadius: 8,
                  color: cssVar.colorTextSecondary,
                  fontSize: 12,
                  lineHeight: 1.5,
                  maxHeight: 112,
                  overflowY: 'auto',
                  padding: '8px 12px',
                }}
              >
                {recipe.prompt}
              </div>
            </Flexbox>
            {recipe.negativePrompt && (
              <Flexbox gap={4}>
                <Text fontSize={11} type={'secondary'} weight={500}>{t('wb.neg.title')}</Text>
                <div
                  style={{
                    background: cssVar.colorFillQuaternary,
                    border: `1px solid ${cssVar.colorBorderSecondary}`,
                    borderRadius: 8,
                    color: cssVar.colorTextSecondary,
                    fontSize: 11,
                    lineHeight: 1.45,
                    padding: '6px 12px',
                  }}
                >
                  {recipe.negativePrompt}
                </div>
              </Flexbox>
            )}
          </Flexbox>
        </Flexbox>
        <Flexbox gap={8} horizontal justify={'flex-end'}>
          <Button
            onClick={() => {
              onApply(recipe, 'style');
              onClose();
            }}
          >
            {t('wb.preset.applyStyle')}
          </Button>
          <Button
            icon={Wand2}
            onClick={() => {
              onApply(recipe, 'full');
              onClose();
            }}
            variant={'primary'}
          >
            {t('wb.preset.applyFull')}
          </Button>
        </Flexbox>
      </Flexbox>
    </Modal>
  );
}

/**
 * Full-screen Live2D Character Creation Workbench:
 * - Unified 52px Studio Header: title + mode switcher (Presets / Community / Preview) + contextual stage tools + Close.
 * - Left Console (400px, 3 Gestalt sections separated by hairline dividers):
 *   1) Character description (Cmd/Ctrl+Enter shortcut) + active recipe pill + AI polish + collapsible negative prompt
 *   2) Framing, Art Style, Live2D rig-friendly pose, compact LoRA stack rack & multi-reference bar
 *   3) Curated character engine select, batch count, dual-engine compare, 1.5x Hires.fix / denoise & model params
 * - Right Full-screen Stage: responsive 4-column Presets/Community gallery or distraction-free Inspection Stage + PNG Info + Dock.
 */
export function GeneratePane({
  onAiSplit,
  onClose,
  wb,
}: {
  onAiSplit: (url: string) => void;
  onClose?: () => void;
  wb: Workbench;
}) {
  const [picking, setPicking] = useState(false);
  const [sharingModal, setSharingModal] = useState(false);
  const [showMoreParams, setShowMoreParams] = useState(false);
  const [showNegPrompt, setShowNegPrompt] = useState(false);
  const [showLoraRack, setShowLoraRack] = useState(false);
  const [backdrop, setBackdrop] = useState<StageBackdrop>('white');
  const [zoomFace, setZoomFace] = useState(false);
  const [compareGrid, setCompareGrid] = useState(false);
  const [inpaintMode, setInpaintMode] = useState(false);
  const [qaOpen, setQaOpen] = useState(false);
  const [stageMode, setStageMode] = useState<StageMode>(() => (wb.candidates.length > 0 ? 'preview' : 'presets'));
  const [genderFilter, setGenderFilter] = useState<PresetGenderFilter>('all');
  const [communitySort, setCommunitySort] = useState<CommunityRecipeSort>('hot');
  const [communityQuery, setCommunityQuery] = useState('');
  const [communityStyle, setCommunityStyle] = useState<CharacterArtStyle | 'all'>('all');
  const [inspectRecipe, setInspectRecipe] = useState<CommunityRecipe | null>(null);
  const [copiedCandPrompt, setCopiedCandPrompt] = useState(false);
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
    customLoras,
    denoise,
    description,
    dualCompare,
    dualComparePair,
    error,
    errorObj,
    framing,
    generationStartedAt,
    hiresFix,
    image,
    imageCount,
    inpainting,
    lastRunWasDual,
    maxReferences,
    modelKey,
    modelParams,
    models,
    modelsLoading,
    negativePrompt,
    outpainting,
    phase,
    polishError,
    polishUndo,
    polishing,
    poseStrength,
    poseTemplate,
    readiness,
    readinessLoading,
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

  // Auto-open negative prompt drawer if populated via remix
  useEffect(() => {
    if (negativePrompt.trim()) setShowNegPrompt(true);
  }, [negativePrompt]);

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
      const communityGender =
        genderFilter === 'all' || genderFilter === 'ai_models' ? undefined : genderFilter;
      const items = await listCommunityRecipes({
        gender: communityGender,
        query: communityQuery.trim() || undefined,
        sort: communitySort,
        style: communityStyle === 'all' ? undefined : communityStyle,
      });
      setCommunityItems(items);
    } catch (e) {
      setCommunityError((e as Error).message);
    } finally {
      setCommunityLoading(false);
    }
  }, [communityEnabled, communityQuery, communitySort, communityStyle, genderFilter]);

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

  const [hoveredEngine, setHoveredEngine] = useState<HoveredEnginePreview | null>(null);
  const hoverClearTimerRef = useRef<number | null>(null);

  const clearHoveredEngine = useCallback(() => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    setHoveredEngine(null);
  }, []);

  const handleEngineHoverEnter = useCallback((model: ImageModelOption, el: HTMLElement) => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    const rowRect = el.getBoundingClientRect();
    const popupEl = el.closest('[data-side]') ?? el.closest('[role="listbox"]');
    const popupRect = popupEl ? popupEl.getBoundingClientRect() : rowRect;
    const panelWidth = 288;
    const gap = 8;
    const preferredLeft = popupRect.right + gap;
    const left =
      preferredLeft + panelWidth <= window.innerWidth - 12
        ? preferredLeft
        : Math.max(12, popupRect.left - panelWidth - gap);
    const estimatedHeight = 236;
    const top = Math.max(12, Math.min(rowRect.top - 8, window.innerHeight - estimatedHeight - 12));
    setHoveredEngine({ left, model, top });
  }, []);

  const handleEngineHoverLeave = useCallback(() => {
    if (hoverClearTimerRef.current !== null) window.clearTimeout(hoverClearTimerRef.current);
    hoverClearTimerRef.current = window.setTimeout(() => {
      hoverClearTimerRef.current = null;
      setHoveredEngine(null);
    }, 60);
  }, []);

  useEffect(() => () => {
    if (hoverClearTimerRef.current !== null) window.clearTimeout(hoverClearTimerRef.current);
  }, []);

  const modelByKey = useMemo(() => new Map(models.map((m) => [imageModelKey(m), m])), [models]);
  const animeComfyActive = dualCompare || isAnimeComfyModel(selectedModel.id);
  const waiLoraActive = dualCompare || selectedModel.id === WAI_ILLUSTRIOUS_V17_ID;
  const activeStyleLoraKey = styleLoraHintKey(selectedModel.id, artStyle, dualCompare);
  const availableAddLoras = useMemo(
    () => COMMERCIAL_STYLE_LORAS.filter((l) => !customLoras.some((active) => active.id === l.id)),
    [customLoras],
  );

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

  const styleByKey = useMemo(() => new Map(CHARACTER_ART_STYLES.map((s) => [s.id, s])), []);
  const styleOptions = CHARACTER_ART_STYLES.map((preset) => ({ label: t(preset.labelKey), value: preset.id }));
  const framingOptions = CHARACTER_FRAMINGS.map((f) => ({ label: t(`wb.framing.${f}`), value: f }));
  const filteredPresets = genderFilter === 'all'
    ? VISUAL_CHARACTER_PRESETS
    : genderFilter === 'ai_models'
      ? VISUAL_CHARACTER_PRESETS.filter((p) => p.collection === 'ai_models')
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

  // Exit inpaint mode cleanly when leaving preview or switching candidates
  useEffect(() => {
    if (stageMode !== 'preview' || phase === 'generating') {
      setInpaintMode(false);
      setQaOpen(false);
    }
  }, [phase, stageMode]);

  const canGenerate = Boolean(description.trim()) && !busy && (dualCompare || !missingRequiredRef);
  const triggerGenerate = () => {
    if (!canGenerate) return;
    setInpaintMode(false);
    setStageMode('preview');
    void wb.run();
  };

  const formatQaDetail = (item: NonNullable<typeof readiness>['checks'][number]): string => {
    let text = t(item.detailKey);
    if (item.detailVars) {
      for (const [k, v] of Object.entries(item.detailVars)) {
        const rendered =
          k === 'edges' && typeof v === 'string'
            ? v
                .split(',')
                .filter(Boolean)
                .map((e) => t(`wb.qa.edge.${e}`))
                .join('、')
            : String(v);
        text = text.replace(`{${k}}`, rendered);
      }
    }
    return text;
  };

  const qaPopoverContent = readiness ? (
    <Flexbox className={styles.qaCard} data-testid="wb-qa-popover" gap={12}>
      <Flexbox gap={2}>
        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
          <Text fontSize={13} weight={600}>{t('wb.qa.title')}</Text>
          <Tag
            color={readiness.status === 'ready' ? 'green' : 'orange'}
            size={'small'}
            style={{ margin: 0 }}
          >
            {readiness.status === 'ready'
              ? t('wb.qa.ready')
              : t('wb.qa.warnCount').replace('{n}', String(readiness.warnCount))}
          </Tag>
        </Flexbox>
        <Text fontSize={11} type={'secondary'}>{t('wb.qa.sub')}</Text>
      </Flexbox>

      <Flexbox gap={8}>
        {readiness.checks.map((item) => (
          <Flexbox align={'flex-start'} className={styles.qaRow} gap={8} horizontal key={item.id}>
            {item.status === 'pass' ? (
              <CheckCircle2 size={14} style={{ color: cssVar.colorSuccess, flex: 'none', marginTop: 2 }} />
            ) : (
              <AlertTriangle size={14} style={{ color: cssVar.colorWarning, flex: 'none', marginTop: 2 }} />
            )}
            <Flexbox gap={2} style={{ flex: 1, minWidth: 0 }}>
              <Text fontSize={12} weight={500}>{t(item.labelKey)}</Text>
              <Text fontSize={11} type={'secondary'}>{formatQaDetail(item)}</Text>
            </Flexbox>
          </Flexbox>
        ))}
      </Flexbox>

      {(readiness.clippedEdges.length > 0 || readiness.needsBackdropClean || readiness.status === 'warn') && (
        <Flexbox align={'center'} gap={8} horizontal>
          {(readiness.clippedEdges.length > 0 || readiness.needsBackdropClean) && (
            <Button
              block
              data-testid="wb-qa-outpaint"
              disabled={busy}
              icon={Expand}
              loading={outpainting}
              onClick={() => {
                setQaOpen(false);
                void wb.outpaintCandidate(readiness.clippedEdges, selectedCandidate);
              }}
              size={'small'}
              variant={'primary'}
            >
              {readiness.clippedEdges.length > 0 ? t('wb.outpaint.btn') : t('wb.outpaint.cleanBgBtn')}
            </Button>
          )}
          <Button
            block
            disabled={busy}
            icon={Brush}
            onClick={() => {
              setQaOpen(false);
              setCompareGrid(false);
              setZoomFace(false);
              setInpaintMode(true);
            }}
            size={'small'}
          >
            {t('wb.qa.fixInpaint')}
          </Button>
        </Flexbox>
      )}
    </Flexbox>
  ) : null;

  return (
    <div className={styles.studioShell}>
      {/* Unified 52px Full-Screen Studio Header (mirrors Creator Community shell) */}
      <header className={styles.studioHeader}>
        <div className={styles.studioHeaderLeft}>
          <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none' }}>
            <Sparkles size={16} style={{ color: cssVar.colorPrimary, flex: 'none' }} />
            <Text fontSize={14} style={{ whiteSpace: 'nowrap' }} weight={600}>
              {t('wb.workbenchTitle')}
            </Text>
          </Flexbox>
          <span aria-hidden="true" className={styles.studioHeaderDivider} />
          <div data-testid="wb-stage-mode" style={{ flex: 'none', maxWidth: '100%', overflowX: 'auto' }}>
            <Segmented
              onChange={(v) => setStageMode(v as StageMode)}
              options={modeOptions}
              size={'small'}
              value={stageMode}
            />
          </div>
          {stageMode === 'preview' && selectedCandidate && (
            <Flexbox align={'center'} gap={8} horizontal style={{ minWidth: 0 }}>
              <Text className={styles.studioHeaderHint} ellipsis fontSize={12} type={'secondary'}>
                {`${t('wb.stage.candidate').replace('{n}', String(candidates.length - selectedIndex))} · ${selectedCandidate.modelName}`}
              </Text>
              {readinessLoading ? (
                <Text fontSize={11} style={{ flex: 'none', whiteSpace: 'nowrap' }} type={'secondary'}>
                  {t('wb.qa.checking')}
                </Text>
              ) : readiness ? (
                <Popover
                  content={qaPopoverContent}
                  onOpenChange={setQaOpen}
                  open={qaOpen}
                  placement={'bottomLeft'}
                  trigger={'click'}
                >
                  <button
                    className={readiness.status === 'ready' ? styles.qaPillReady : styles.qaPillWarn}
                    data-testid="wb-rig-readiness"
                    type="button"
                  >
                    {readiness.status === 'ready' ? <ShieldCheck size={12} /> : <AlertTriangle size={12} />}
                    <span>
                      {readiness.status === 'ready'
                        ? t('wb.qa.ready')
                        : t('wb.qa.warnCount').replace('{n}', String(readiness.warnCount))}
                    </span>
                  </button>
                </Popover>
              ) : null}
            </Flexbox>
          )}
        </div>

        <div className={styles.studioHeaderRight}>
          {stageMode === 'presets' ? (
            <Text className={styles.studioHeaderHint} ellipsis fontSize={12} type={'secondary'}>
              {t('wb.stage.presetHint')}
            </Text>
          ) : stageMode === 'community' ? (
            <Flexbox align={'center'} gap={8} horizontal wrap={'wrap'}>
              <Segmented
                onChange={(v) => setCommunitySort(v as CommunityRecipeSort)}
                options={[
                  { label: t('wb.community.sortHot'), value: 'hot' },
                  { label: t('wb.community.sortNew'), value: 'new' },
                ]}
                size={'small'}
                value={communitySort}
              />
              <Button
                icon={Store}
                onClick={() => {
                  onClose?.();
                  requestAnimationFrame(() => {
                    window.dispatchEvent(new CustomEvent('studio:open-community'));
                  });
                }}
                size={'small'}
                variant={'text'}
              >
                {t('wb.community.openFull')}
              </Button>
            </Flexbox>
          ) : (
            <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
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
              <Tooltip title={t('wb.inpaint.openTip')}>
                <Button
                  data-testid="wb-inpaint-toggle"
                  disabled={!selectedCandidate || showCompareView || busy}
                  icon={Brush}
                  onClick={() => {
                    setZoomFace(false);
                    setCompareGrid(false);
                    setInpaintMode((v) => !v);
                  }}
                  size={'small'}
                  type={inpaintMode ? 'primary' : 'default'}
                >
                  {t('wb.inpaint.open')}
                </Button>
              </Tooltip>
              <Tooltip title={t('wb.stage.zoomTip')}>
                <Button
                  data-testid="wb-stage-zoom"
                  disabled={!selectedCandidate || showCompareView || inpaintMode}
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
                    onClick={() => {
                      setInpaintMode(false);
                      setCompareGrid((v) => !v);
                      setZoomFace(false);
                    }}
                    size={'small'}
                    type={compareGrid ? 'primary' : 'default'}
                  >
                    {t('wb.stage.grid')}
                  </Button>
                </Tooltip>
              )}
            </Flexbox>
          )}

          {onClose && (
            <>
              <span aria-hidden="true" className={styles.studioHeaderDivider} />
              <Tooltip title={`${t('wb.close')} (Esc)`}>
                <Button
                  aria-label={t('wb.close')}
                  data-testid="wb-close"
                  icon={X}
                  onClick={onClose}
                  size={'small'}
                  variant={'text'}
                />
              </Tooltip>
            </>
          )}
        </div>
      </header>

      <Gate flush intent={{ modal: 'generate' }} wb={wb}>
        <div className={styles.workbench}>
          {/* Left Creation Console — 3 Gestalt sections separated by hairline dividers */}
          <div className={styles.console}>
            <Flexbox className={styles.consoleScroll} gap={16}>
              {/* Section 1: Character Description (Hero) */}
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
                    {typeof activeRecipe.seed === 'number' && (
                      <Tooltip title={`Seed #${activeRecipe.seed}`}>
                        <Button
                          icon={modelParams.seed === activeRecipe.seed ? Lock : Unlock}
                          onClick={() =>
                            wb.setModelParam(
                              'seed',
                              modelParams.seed === activeRecipe.seed ? undefined : activeRecipe.seed,
                            )
                          }
                          size={'small'}
                          variant={modelParams.seed === activeRecipe.seed ? 'secondary' : 'text'}
                        >
                          {t('wb.seed.lockOrigin')}
                        </Button>
                      </Tooltip>
                    )}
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
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      triggerGenerate();
                    }
                  }}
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

                {/* Liblib-style Collapsible Negative Prompt */}
                <Flexbox data-testid="wb-negative-prompt" gap={6}>
                  <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                    <Button
                      icon={showNegPrompt ? ChevronUp : ChevronDown}
                      onClick={() => setShowNegPrompt((v) => !v)}
                      size={'small'}
                      style={{ paddingInline: 4 }}
                      variant={'text'}
                    >
                      {t('wb.neg.title')}
                    </Button>
                    {negativePrompt.trim() && (
                      <Button
                        onClick={() => wb.setNegativePrompt('')}
                        size={'small'}
                        variant={'text'}
                      >
                        {t('wb.neg.clear')}
                      </Button>
                    )}
                  </Flexbox>
                  {showNegPrompt && (
                    <Flexbox gap={6}>
                      <TextArea
                        autoSize={{ maxRows: 3, minRows: 2 }}
                        id="wb-negative-prompt"
                        onChange={(e) => wb.setNegativePrompt(e.target.value)}
                        placeholder={t('wb.neg.placeholder')}
                        value={negativePrompt}
                      />
                      <Flexbox className={styles.traitRow} gap={6} horizontal>
                        {NEGATIVE_TRAIT_IDS.map((id) => {
                          const val = t(`wb.neg.trait.${id}`);
                          return (
                            <button
                              className={styles.traitBtn}
                              key={id}
                              onClick={() => wb.appendNegativeTrait(val)}
                              type="button"
                            >
                              {`− ${val}`}
                            </button>
                          );
                        })}
                      </Flexbox>
                    </Flexbox>
                  )}
                </Flexbox>
              </Flexbox>

              {/* Section 2: Framing, Art Style, LoRA Stack & Reference */}
              <Flexbox className={styles.consoleSection} gap={12}>
              <div style={{ alignItems: 'end', display: 'grid', gap: 12, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)' }}>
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
                  <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                    <Text fontSize={12} type={'secondary'}>{t('wb.artStyle')}</Text>
                    {activeStyleLoraKey && (
                      <Tooltip title={t(activeStyleLoraKey)}>
                        <Tag
                          color={'purple'}
                          data-testid="wb-style-lora-tag"
                          size={'small'}
                          style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}
                        >
                          {t('wb.style.loraTag')}
                        </Tag>
                      </Tooltip>
                    )}
                  </Flexbox>
                  <Select
                    onChange={(v) => { if (typeof v === 'string') wb.setArtStyle(v as CharacterArtStyle); }}
                    optionRender={(option) => {
                      const preset = styleByKey.get(option.value as CharacterArtStyle);
                      const optionLoraKey = preset ? styleLoraHintKey(selectedModel.id, preset.id, dualCompare) : null;
                      return (
                        <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} style={{ width: '100%' }}>
                          <Flexbox align={'center'} gap={8} horizontal style={{ minWidth: 0 }}>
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
                          {optionLoraKey && (
                            <Tag
                              color={'purple'}
                              size={'small'}
                              style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}
                            >
                              {t('wb.style.loraTag')}
                            </Tag>
                          )}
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

              {/* Live2D OpenPose Skeleton Lock (WAI v17 / Dual Compare) */}
              {waiLoraActive && (
                <Flexbox className={styles.poseRack} data-testid="wb-pose-lock" gap={8}>
                  <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                    <Text fontSize={12} weight={500}>{t('wb.pose.title')}</Text>
                    <Tag
                      color={poseTemplate !== 'none' ? 'blue' : undefined}
                      size={'small'}
                      style={{ flex: 'none', fontSize: 10, lineHeight: '16px', margin: 0, paddingInline: 6 }}
                    >
                      {t('wb.pose.badge')}
                    </Tag>
                  </Flexbox>

                  <div className={styles.poseGrid}>
                    {LIVE2D_POSE_TEMPLATES.map((item) => {
                      const activePose = poseTemplate === item.id;
                      return (
                        <Tooltip key={item.id} title={t(item.tipKey)}>
                          <button
                            aria-pressed={activePose}
                            className={[styles.poseBtn, activePose ? styles.poseBtnActive : ''].filter(Boolean).join(' ')}
                            data-pose-id={item.id}
                            onClick={() => wb.setPoseTemplate(item.id)}
                            type="button"
                          >
                            <PoseSkeletonGlyph pose={item.id} />
                            <span>{t(item.shortKey)}</span>
                          </button>
                        </Tooltip>
                      );
                    })}
                  </div>

                  {poseTemplate !== 'none' && (
                    <Flexbox data-testid="wb-pose-strength" gap={4}>
                      <Flexbox align={'center'} horizontal justify={'space-between'}>
                        <Tooltip title={t('wb.pose.strengthTip')}>
                          <Text fontSize={11} type={'secondary'}>{t('wb.pose.strength')}</Text>
                        </Tooltip>
                        <Text className="mono" fontSize={11} type={'secondary'}>
                          {poseStrength.toFixed(2)}
                        </Text>
                      </Flexbox>
                      <Slider
                        max={0.95}
                        min={0.35}
                        onChange={(val) => { if (typeof val === 'number') wb.setPoseStrength(val); }}
                        step={0.05}
                        value={poseStrength}
                      />
                    </Flexbox>
                  )}
                </Flexbox>
              )}

              {/* Liblib-style Commercial-Safe LoRA Stack Rack (WAI v17 / Dual Compare) */}
              {waiLoraActive && (
                <Flexbox className={styles.loraRack} data-testid="wb-lora-rack" gap={8}>
                  <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                    <Button
                      icon={showLoraRack ? ChevronUp : ChevronDown}
                      onClick={() => setShowLoraRack((v) => !v)}
                      size={'small'}
                      style={{ paddingInline: 2 }}
                      variant={'text'}
                    >
                      <Flexbox align={'center'} gap={6} horizontal>
                        <Layers size={12} />
                        <span>{`${t('wb.lora.title')} (${customLoras.length}/3)`}</span>
                      </Flexbox>
                    </Button>
                    <Flexbox align={'center'} gap={4} horizontal>
                      {showLoraRack && (
                        <Button onClick={wb.resetLorasToStyle} size={'small'} variant={'text'}>
                          {t('wb.lora.reset')}
                        </Button>
                      )}
                    </Flexbox>
                  </Flexbox>

                  {!showLoraRack ? (
                    customLoras.length > 0 ? (
                      <Flexbox gap={4} horizontal wrap={'wrap'}>
                        {customLoras.map((l) => {
                          const meta = findCommercialLora(l.id);
                          return (
                            <span className={styles.infoChip} key={l.id}>
                              {`${meta?.shortName ?? l.id} ${l.weight.toFixed(2)}`}
                            </span>
                          );
                        })}
                      </Flexbox>
                    ) : (
                      <Text fontSize={11} type={'secondary'}>{t('wb.lora.empty')}</Text>
                    )
                  ) : (
                    <Flexbox gap={8}>
                      {customLoras.length === 0 ? (
                        <Text fontSize={11} type={'secondary'}>{t('wb.lora.empty')}</Text>
                      ) : (
                        customLoras.map((l) => {
                          const meta = findCommercialLora(l.id);
                          return (
                            <Flexbox className={styles.loraRow} gap={4} key={l.id}>
                              <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
                                <Tooltip title={meta ? t(meta.descKey) : l.id}>
                                  <Text ellipsis fontSize={12} weight={500}>
                                    {meta ? t(meta.labelKey) : l.id}
                                  </Text>
                                </Tooltip>
                                <Flexbox align={'center'} gap={4} horizontal style={{ flex: 'none' }}>
                                  <Text className="mono" fontSize={11} type={'secondary'}>
                                    {l.weight.toFixed(2)}
                                  </Text>
                                  <Button
                                    aria-label={t('wb.reference.remove')}
                                    icon={X}
                                    onClick={() => wb.removeLora(l.id)}
                                    size={'small'}
                                    variant={'text'}
                                  />
                                </Flexbox>
                              </Flexbox>
                              <Slider
                                max={1.0}
                                min={0.1}
                                onChange={(val) => { if (typeof val === 'number') wb.setLoraWeight(l.id, val); }}
                                step={0.05}
                                value={l.weight}
                              />
                            </Flexbox>
                          );
                        })
                      )}

                      {customLoras.length < 3 && availableAddLoras.length > 0 && (
                        <Select
                          onChange={(val) => {
                            if (typeof val === 'string') wb.addLora(val);
                          }}
                          options={availableAddLoras.map((l) => ({
                            label: `${t(l.labelKey)} — ${t(l.descKey)}`,
                            value: l.id,
                          }))}
                          placeholder={`+ ${t('wb.lora.add')}`}
                          size={'small'}
                          style={{ width: '100%' }}
                          value={null}
                        />
                      )}
                    </Flexbox>
                  )}
                </Flexbox>
              )}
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

            {/* Section 3: Curated Character Engine Select, Dual-Engine Compare, Batch Count & Output Parameters */}
            <Flexbox className={styles.consoleSection} gap={12}>
              <Flexbox data-model={selectedModel.id} data-testid="wb-model-picker" gap={8}>
                <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                  <Text fontSize={13} weight={600}>{t('wb.engine.title')}</Text>
                  {!dualCompare && (
                    <div data-testid="wb-batch-count" style={{ flex: 'none' }}>
                      <Segmented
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

                <Select
                  data-model={selectedModel.id}
                  disabled={dualCompare}
                  filterOption={(input, option) => {
                    const q = input.trim().toLowerCase();
                    if (!q) return true;
                    const hay = (option.title || String(option.label ?? '') || String(option.value ?? '')).toLowerCase();
                    return hay.includes(q);
                  }}
                  id="wb-model"
                  labelRender={(option) => {
                    const m = modelByKey.get(String(option.value));
                    return m ? <ModelTriggerLabel model={m} /> : option.label;
                  }}
                  loading={modelsLoading}
                  onChange={(v) => {
                    clearHoveredEngine();
                    if (typeof v === 'string') {
                      if (dualCompare) wb.setDualCompare(false);
                      wb.setModel(v);
                    }
                  }}
                  onOpenChange={(open) => {
                    if (!open) clearHoveredEngine();
                  }}
                  optionRender={(option) => {
                    const m = modelByKey.get(String(option.value));
                    return m ? (
                      <ModelOptionRow
                        model={m}
                        onHoverEnter={handleEngineHoverEnter}
                        onHoverLeave={handleEngineHoverLeave}
                      />
                    ) : option.label;
                  }}
                  options={selectOptions}
                  popupMatchSelectWidth={true}
                  showSearch={models.length > 5}
                  style={{ width: '100%' }}
                  value={modelKey}
                />
                {hoveredEngine && typeof document !== 'undefined' && createPortal(
                  <ModelDetailPanel preview={hoveredEngine} />,
                  document.body,
                )}

                {dualComparePair && (
                  <Flexbox
                    align={'center'}
                    className={[styles.dualBar, dualCompare ? styles.dualBarActive : ''].filter(Boolean).join(' ')}
                    data-testid="wb-dual-compare"
                    gap={12}
                    horizontal
                    justify={'space-between'}
                  >
                    <Flexbox gap={2} style={{ flex: 1, minWidth: 0 }}>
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

              {waiLoraActive && activeRefs.length === 0 && (
                <Flexbox
                  align={'center'}
                  data-testid="wb-hires-fix"
                  gap={12}
                  horizontal
                  justify={'space-between'}
                >
                  <Flexbox gap={2} style={{ flex: 1, minWidth: 0 }}>
                    <Text fontSize={12} weight={500}>{t('wb.hires.title')}</Text>
                    <Text ellipsis fontSize={11} type={'secondary'}>{t('wb.hires.desc')}</Text>
                  </Flexbox>
                  <Switch
                    checked={hiresFix}
                    onChange={(checked) => wb.setHiresFix(checked)}
                    size={'small'}
                  />
                </Flexbox>
              )}

              {animeComfyActive && activeRefs.length > 0 && (
                <Flexbox data-testid="wb-denoise-strength" gap={4}>
                  <Flexbox align={'center'} horizontal justify={'space-between'}>
                    <Tooltip title={t('wb.denoise.desc')}>
                      <Text fontSize={12} type={'secondary'}>{t('wb.denoise.title')}</Text>
                    </Tooltip>
                    <Text className="mono" fontSize={12} type={'secondary'}>{denoise.toFixed(2)}</Text>
                  </Flexbox>
                  <Slider
                    max={0.95}
                    min={0.25}
                    onChange={(v) => { if (typeof v === 'number') wb.setDenoise(v); }}
                    step={0.05}
                    value={denoise}
                  />
                </Flexbox>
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
            <Tooltip title={t('wb.shortcut.generate')}>
              <span style={{ display: 'block', width: '100%' }}>
                <Button
                  block
                  disabled={!canGenerate}
                  icon={Sparkles}
                  id="wb-generate"
                  loading={phase === 'generating'}
                  onClick={triggerGenerate}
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
              </span>
            </Tooltip>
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

        {/* Right Full-Screen Stage: Multi-mode (Official Presets | Community Hub | Inspection Stage) */}
        <div className={styles.stage}>
          {/* Main Stage Body — Presets & Community get a clean filter sub-bar; Preview maximizes hero canvas */}
          {stageMode === 'presets' ? (
            <>
              <Flexbox align={'center'} className={styles.stageSubBar} gap={12} horizontal justify={'space-between'} wrap={'wrap'}>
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
                <Text className="mono" fontSize={12} type={'secondary'}>
                  {`${filteredPresets.length} / ${VISUAL_CHARACTER_PRESETS.length}`}
                </Text>
              </Flexbox>

              <Flexbox className={styles.presetGallery} data-testid="wb-preset-gallery" gap={16}>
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
            </>
          ) : stageMode === 'community' ? (
            <>
              <Flexbox align={'center'} className={styles.stageSubBar} gap={12} horizontal justify={'space-between'} wrap={'wrap'}>
                <Flexbox gap={6} horizontal wrap={'wrap'}>
                  {COMMUNITY_GENDER_FILTERS.map((cat) => {
                    const effectiveCommunityGender = genderFilter === 'ai_models' ? 'all' : genderFilter;
                    const on = effectiveCommunityGender === cat.id;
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
                <Flexbox align={'center'} gap={8} horizontal style={{ flex: '0 1 auto', minWidth: 0 }}>
                  <Input
                    data-testid="wb-community-search"
                    onChange={(e) => setCommunityQuery(e.target.value)}
                    placeholder={t('wb.community.searchPh')}
                    prefix={<Search size={13} />}
                    size={'small'}
                    style={{ width: 200 }}
                    value={communityQuery}
                  />
                  <Select
                    onChange={(v) => setCommunityStyle(v as CharacterArtStyle | 'all')}
                    options={[
                      { label: t('wb.community.allStyles'), value: 'all' },
                      ...CHARACTER_ART_STYLES.map((s) => ({ label: t(s.labelKey), value: s.id })),
                    ]}
                    size={'small'}
                    style={{ width: 132 }}
                    value={communityStyle}
                  />
                </Flexbox>
              </Flexbox>

              <Flexbox className={styles.presetGallery} data-testid="wb-community-gallery" gap={16}>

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
                            onClick={() => setInspectRecipe(item)}
                            src={item.coverUrl}
                            style={{ cursor: 'pointer', display: 'block', height: '100%', objectFit: 'cover', objectPosition: 'top center', width: '100%' }}
                          />
                          <div className={styles.presetTopOverlay}>
                            <span className={styles.presetFramingBadge}>
                              {formatModelShortName(item.modelId)}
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
                            <Text
                              ellipsis
                              fontSize={13}
                              onClick={() => setInspectRecipe(item)}
                              style={{ cursor: 'pointer' }}
                              weight={600}
                            >
                              {item.title}
                            </Text>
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
            </>
          ) : inpaintMode && selectedCandidate && phase !== 'generating' && !outpainting ? (
            <InpaintMaskStage
              backdropClass={canvasBackdropClass}
              busy={inpainting}
              imageUrl={generatedImageUrl(selectedCandidate.url)}
              onCancel={() => setInpaintMode(false)}
              onSubmit={async (payload) => {
                const ok = await wb.inpaintCandidate(payload, selectedCandidate);
                if (ok) setInpaintMode(false);
              }}
            />
          ) : (
            <>
              <div className={styles.canvasArea}>
                {outpainting ? (
                  <Flexbox align={'center'} gap={12} style={{ padding: 24, textAlign: 'center' }}>
                    <Loader2 size={28} style={{ color: cssVar.colorPrimary }} />
                    <Text weight={500}>{t('wb.outpaint.running')}</Text>
                    <Button onClick={cancelRun} size={'small'}>{t('wb.cold.cancel')}</Button>
                  </Flexbox>
                ) : phase === 'generating' ? (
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

              {/* Liblib-style Generation Metadata / PNG Info Bar */}
              {selectedCandidate && phase !== 'generating' && (
                <Flexbox
                  align={'center'}
                  className={styles.infoBar}
                  data-testid="wb-candidate-info"
                  gap={6}
                  horizontal
                  justify={'space-between'}
                  wrap={'wrap'}
                >
                  <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'} style={{ minWidth: 0 }}>
                    <span className={styles.infoChip}>{formatModelShortName(selectedCandidate.modelId)}</span>
                    <span className={styles.infoChip}>{t(`wb.style.${selectedCandidate.artStyle}`)}</span>
                    {selectedCandidate.loras?.map((l) => (
                      <span className={styles.infoChip} key={l.id}>
                        {`${findCommercialLora(l.id)?.shortName ?? l.id} ${l.weight.toFixed(2)}`}
                      </span>
                    ))}
                    {selectedCandidate.poseTemplate && selectedCandidate.poseTemplate !== 'none' && (
                      <span className={styles.infoChip}>
                        {`${t(`wb.pose.${selectedCandidate.poseTemplate}.short`)} ${(selectedCandidate.poseStrength ?? 0.72).toFixed(2)}`}
                      </span>
                    )}
                    {selectedCandidate.hiresFix && (
                      <span className={styles.infoChip}>{t('wb.info.hiresBadge')}</span>
                    )}
                    {typeof selectedCandidate.steps === 'number' && (
                      <span className={`${styles.infoChip} mono`}>{`Steps ${selectedCandidate.steps}`}</span>
                    )}
                    {typeof selectedCandidate.cfg === 'number' && (
                      <span className={`${styles.infoChip} mono`}>{`CFG ${selectedCandidate.cfg}`}</span>
                    )}
                    {typeof selectedCandidate.seed === 'number' && (() => {
                      const locked = modelParams.seed === selectedCandidate.seed;
                      return (
                        <Tooltip title={locked ? t('wb.seed.unlock') : t('wb.seed.lock')}>
                          <button
                            className={[styles.infoSeedBtn, locked ? styles.infoSeedBtnActive : ''].filter(Boolean).join(' ')}
                            data-testid="wb-lock-seed"
                            onClick={() => {
                              if (locked) wb.setModelParam('seed', undefined);
                              else wb.lockCandidateSeed(selectedCandidate);
                            }}
                            type="button"
                          >
                            {locked ? <Lock size={11} /> : <Unlock size={11} />}
                            <span className="mono">{`Seed ${selectedCandidate.seed}`}</span>
                          </button>
                        </Tooltip>
                      );
                    })()}
                  </Flexbox>
                  <Flexbox align={'center'} gap={4} horizontal style={{ flex: 'none' }}>
                    <Button
                      icon={copiedCandPrompt ? Check : Copy}
                      onClick={() => {
                        void navigator.clipboard?.writeText(selectedCandidate.prompt).catch(() => undefined);
                        setCopiedCandPrompt(true);
                        window.setTimeout(() => setCopiedCandPrompt(false), 1500);
                      }}
                      size={'small'}
                      variant={'text'}
                    >
                      {copiedCandPrompt ? t('wb.info.copied') : t('wb.info.copyPrompt')}
                    </Button>
                    <Button
                      icon={RotateCcw}
                      onClick={() => wb.reuseCandidateParams(selectedCandidate)}
                      size={'small'}
                      variant={'text'}
                    >
                      {t('wb.info.reuseBtn')}
                    </Button>
                  </Flexbox>
                </Flexbox>
              )}

              {/* Unified Bottom Dock: Persistent History Filmstrip (left) + Candidate Actions (right) */}
              {(image || candidates.length > 0) && (
                <Flexbox align={'center'} className={styles.dock} gap={12} horizontal justify={'space-between'}>
                  {candidates.length > 0 ? (
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 1, minWidth: 0 }}>
                      <Flexbox align={'center'} gap={4} style={{ flex: 'none' }}>
                        <Text className="mono" fontSize={11} type={'secondary'}>
                          {t('wb.history.label').replace('{n}', String(candidates.length))}
                        </Text>
                        {candidates.length > 1 && (
                          <Button
                            onClick={wb.clearCandidates}
                            size={'small'}
                            style={{ fontSize: 11, height: 20, paddingInline: 4 }}
                            variant={'text'}
                          >
                            {t('wb.history.clear')}
                          </Button>
                        )}
                      </Flexbox>
                      <Flexbox align={'center'} className={styles.filmTrack} data-testid="wb-filmstrip" gap={8} horizontal>
                        {candidates.map((c, idx) => (
                          <div className={styles.filmItem} key={c.id}>
                            <button
                              className={[styles.filmThumb, c.id === selectedCandidate?.id ? styles.filmThumbActive : ''].filter(Boolean).join(' ')}
                              onClick={() => { wb.selectCandidate(c.id); setCompareGrid(false); }}
                              title={`${c.modelName} · ${t(`wb.framing.${c.framing}`)}`}
                              type="button"
                            >
                              <img alt="" src={generatedImageUrl(c.url)} style={{ height: '100%', objectFit: 'cover', objectPosition: 'top', width: '100%' }} />
                              <span className={styles.filmBadge}>{candidates.length - idx}</span>
                            </button>
                            <button
                              aria-label={t('wb.history.remove')}
                              className={styles.filmRemoveBtn}
                              data-film-remove=""
                              onClick={(e) => {
                                e.stopPropagation();
                                wb.removeCandidate(c.id);
                              }}
                              title={t('wb.history.remove')}
                              type="button"
                            >
                              <X size={10} />
                            </button>
                          </div>
                        ))}
                      </Flexbox>
                    </Flexbox>
                  ) : (
                    <div />
                  )}

                  {image && (
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none', maxWidth: '100%' }} wrap={'wrap'}>
                      <Button disabled={busy} icon={Wand2} id="wb-ai-split" onClick={() => onAiSplit(image.url)} variant={'primary'}>
                        {t('split.open')}
                      </Button>
                      <Tooltip title={t('wb.inpaint.openTip')}>
                        <Button
                          data-testid="wb-inpaint-dock"
                          disabled={busy}
                          icon={Brush}
                          onClick={() => {
                            setZoomFace(false);
                            setCompareGrid(false);
                            setInpaintMode(true);
                          }}
                        >
                          {t('wb.inpaint.open')}
                        </Button>
                      </Tooltip>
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

      {communityEnabled && (
        <ShareRecipeModal
          candidate={selectedCandidate}
          defaultFraming={selectedCandidate?.framing ?? framing}
          onClose={() => setSharingModal(false)}
          onPublish={async (input) => {
            const published = await wb.shareCandidateToCommunity(input, selectedCandidate);
            setCommunityItems((prev) => [published, ...prev]);
          }}
          open={sharingModal}
          parentRecipeName={activeRecipe?.source === 'community' ? activeRecipe.name : null}
          publishing={sharing}
        />
      )}

      <CommunityRecipeDetailModal
        onApply={(recipe, mode) => wb.applyCommunityRecipe(recipe, mode)}
        onClose={() => setInspectRecipe(null)}
        recipe={inspectRecipe}
      />
    </Gate>
    </div>
  );
}

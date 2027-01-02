import { Alert, Button, createStaticStyles, Flexbox, Modal, Tag, Text, Tooltip, useMotionComponent } from '@lobehub/ui';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Expand,
  Layers,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Square,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { creditsUrl, formatBalanceUsd, isInsufficientCredits, plansUrl } from '../../../lib/billing.ts';
import type { CroppedEdge } from '../../../core/edgeOutpaint.ts';
import { CREDITS_PER_DOLLAR, formatCredits, formatUsd, imageCredits } from '../../../lib/imageCost.ts';
import {
  ALL_EXPRESSION_IDS,
  ANALYZABLE_PART_GROUPS,
  type AnalyzablePartKey,
  type CloseupId,
  defaultSubdivisionForTier,
  estimateLayerListCredits,
  isUltraTier,
  type Rect,
  type SplitArtworkAnalysis,
  type SplitCustomPlan,
  type SplitSubdivisionOptions,
  type SuitabilityIssue,
  TIERS,
  tierCredits,
  tierImages,
  type Tier,
} from '../../../lib/splitPlan.ts';
import previewExprImg from '../../assets/wizard-preview/preview-expr.webp?inline';
import previewEyesImg from '../../assets/wizard-preview/preview-eyes.webp?inline';
import previewHairImg from '../../assets/wizard-preview/preview-hair.webp?inline';
import previewPropsImg from '../../assets/wizard-preview/preview-props.webp?inline';
import { useAccount } from '../../account.tsx';
import { t } from '../../i18n.ts';
import type { OutpaintStage, SplitLayerState, SplitSession } from '../../splitSession.ts';
import { useSnapshot } from '../../store.tsx';
import { styles } from '../../styles.ts';
import { LayerPreviewModal, type PreviewLayerItem, PreviewThumbButton } from '../LayerPreviewModal.tsx';
import { CreditNotice } from './CreditNotice.tsx';
import {
  ArtworkScanOverlay,
  ShimmerProgressBar,
  SplitDissectionStage,
  TierCalibrationOverlay,
} from './SplitMotionStage.tsx';
import type { Workbench } from './useWorkbench.ts';

export type WizardTarget = 'character' | 'look' | 'replace';

const PREF_TIER_KEY = 'l2d.split.tier';
const WIZARD_TIERS = TIERS.filter((tier) => tier.id !== 'standard');
const TIER_RANK: Record<Tier['id'], number> = { standard: 0, fine: 1, ultra: 2, ultra_plus: 3 };
const EXPRESSION_SET = new Set<string>(ALL_EXPRESSION_IDS);
const HEAD_HAIR_GROUP_KEYS = new Set<AnalyzablePartKey>([
  'hair_side',
  'hair_tip',
  'back_hair_low',
  'headwear',
  'hair_ornament',
  'ahoge',
  'cat_ears',
]);
const MOUTH_EXPR_KEYS = new Set<CloseupId>(['mouth_open', 'mouth_smile', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_pout']);

const wizardStyles = createStaticStyles(({ css, cssVar }) => ({
  artworkStage: css`
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    width: 100%;
    min-height: 0;
    overflow: hidden;
    background:
      radial-gradient(
        circle at 50% 42%,
        color-mix(in srgb, ${cssVar.colorPrimary} 6%, transparent) 0%,
        transparent 66%
      ),
      radial-gradient(${cssVar.colorFillSecondary} 1px, transparent 1px),
      ${cssVar.colorFillQuaternary};
    background-size: 100% 100%, 16px 16px, 100% 100%;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;

    @media (max-width: 720px) {
      flex: none;
      height: 240px;
    }
  `,
  artworkViewport: css`
    container-type: size;
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 0;
    padding: 12px;
    overflow: hidden;
  `,
  stageCorner: css`
    pointer-events: none;
    position: absolute;
    width: 10px;
    height: 10px;
    border-color: color-mix(in srgb, ${cssVar.colorPrimary} 42%, ${cssVar.colorBorder});
    border-style: solid;
    border-width: 0;
  `,
  stageCornerTL: css`
    inset-block-start: 8px;
    inset-inline-start: 8px;
    border-block-start-width: 1.5px;
    border-inline-start-width: 1.5px;
    border-start-start-radius: 2px;
  `,
  stageCornerTR: css`
    inset-block-start: 8px;
    inset-inline-end: 8px;
    border-block-start-width: 1.5px;
    border-inline-end-width: 1.5px;
    border-start-end-radius: 2px;
  `,
  stageCornerBL: css`
    inset-block-end: 8px;
    inset-inline-start: 8px;
    border-block-end-width: 1.5px;
    border-inline-start-width: 1.5px;
    border-end-start-radius: 2px;
  `,
  stageCornerBR: css`
    inset-block-end: 8px;
    inset-inline-end: 8px;
    border-block-end-width: 1.5px;
    border-inline-end-width: 1.5px;
    border-end-end-radius: 2px;
  `,
  stageTick: css`
    pointer-events: none;
    position: absolute;
    top: 50%;
    width: 6px;
    height: 1px;
    background: color-mix(in srgb, ${cssVar.colorPrimary} 36%, ${cssVar.colorBorder});
    transform: translateY(-50%);
  `,
  stageTickL: css`
    inset-inline-start: 8px;
  `,
  stageTickR: css`
    inset-inline-end: 8px;
  `,
  stageHud: css`
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: color-mix(in srgb, ${cssVar.colorBgContainer} 88%, transparent);
    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  stepTrack: css`
    position: relative;
    flex: 0 0 20px;
    height: 1px;
    overflow: hidden;
    background: ${cssVar.colorBorder};
  `,
  stepTrackFill: css`
    position: absolute;
    inset: 0;
    background: ${cssVar.colorPrimary};
    transform-origin: left center;
    transform: scaleX(0);
    transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);

    &[data-done='true'] {
      transform: scaleX(1);
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  layerGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(80px, 1fr));
    gap: 8px;
    align-content: start;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding-inline-end: 2px;

    @media (max-width: 720px) {
      flex: none;
      max-height: 44vh;
    }
  `,
  leftCol: css`
    display: flex;
    flex: 0 0 236px;
    flex-direction: column;
    gap: 8px;
    width: 236px;
    min-width: 0;
    max-width: 100%;
    min-height: 0;
    overflow: hidden;

    @media (max-width: 720px) {
      flex: none;
      width: 100%;
      overflow: visible;
    }
  `,
  tierSection: css`
    display: flex;
    flex-direction: column;
    gap: 8px;
  `,
  tierRail: css`
    padding: 4px;
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;
  `,
  tierTrack: css`
    position: relative;
  `,
  tierSlider: css`
    pointer-events: none;
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    z-index: 0;
    width: calc((100% - 8px) / 3);
    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorPrimary};
    border-radius: 8px;
    box-shadow: ${cssVar.boxShadowTertiary};
    transform: translateX(calc(var(--tier-idx, 0) * (100% + 4px)));
    transition: transform 240ms cubic-bezier(0.22, 1, 0.36, 1);

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }

    @media (max-width: 520px) {
      display: none;
    }
  `,
  tierGrid: css`
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;

    @media (max-width: 520px) {
      grid-template-columns: 1fr;
    }
  `,
  tierTile: css`
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    min-width: 0;
    padding: 8px 12px;
    text-align: start;
    cursor: pointer;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 8px;
    transition: background-color 150ms ease, border-color 150ms ease, transform 120ms ease-out;

    &:hover:not(:disabled):not([data-selected='true']) {
      background: color-mix(in srgb, ${cssVar.colorBgContainer} 56%, transparent);
    }

    &:active:not(:disabled) {
      transform: scale(0.985);
    }

    @media (max-width: 520px) {
      &[data-selected='true'] {
        background: ${cssVar.colorBgContainer};
        border-color: ${cssVar.colorPrimary};
      }
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;
      &:active:not(:disabled) {
        transform: none;
      }
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.5;
    }
  `,
  tierMeter: css`
    display: flex;
    gap: 2px;
    width: 100%;
  `,
  tierMeterBar: css`
    flex: 1;
    height: 2px;
    border-radius: 999px;
    background: ${cssVar.colorFillSecondary};
    transition: background-color 180ms ease, opacity 180ms ease;

    &[data-lit='true'] {
      background: ${cssVar.colorTextQuaternary};
    }

    &[data-lit='true'][data-selected='true'] {
      background: ${cssVar.colorPrimary};
    }
  `,
  tierBadge: css`
    display: inline-flex;
    flex: none;
    align-items: center;
    padding: 0 4px;
    font-size: 10px;
    font-weight: 500;
    line-height: 16px;
    white-space: nowrap;
    border-radius: 4px;
    background: ${cssVar.colorFillTertiary};
    color: ${cssVar.colorTextSecondary};

    &[data-tone='primary'] {
      background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, transparent);
      color: ${cssVar.colorPrimary};
    }

    &[data-tone='pro'] {
      background: ${cssVar.purple2};
      color: ${cssVar.purple9};
    }
  `,
  blueprintCard: css`
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    overflow: hidden;
    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;
  `,
  blueprintHeader: css`
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: ${cssVar.colorFillQuaternary};
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
  moduleDots: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
  `,
  moduleDot: css`
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: ${cssVar.colorFillSecondary};
    transition: background-color 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);

    &[data-on='true'] {
      background: ${cssVar.colorSuccess};
      transform: scale(1.1);
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  blueprintViewport: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    justify-content: space-between;
    padding: 12px;
    background:
      radial-gradient(
        circle at 18% 24%,
        color-mix(in srgb, ${cssVar.colorPrimary} 6%, transparent) 0%,
        transparent 58%
      ),
      radial-gradient(${cssVar.colorFillSecondary} 1px, transparent 1px),
      ${cssVar.colorFillQuaternary};
    background-size: 100% 100%, 16px 16px, 100% 100%;
  `,
  blueprintSpec: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: color-mix(in srgb, ${cssVar.colorBgContainer} 90%, transparent);
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 8px;
  `,
  blueprintSpecRow: css`
    display: flex;
    gap: 8px;
    align-items: flex-start;
  `,
  blueprintSpecDot: css`
    flex: none;
    width: 5px;
    height: 5px;
    margin-block-start: 6px;
    border-radius: 999px;
    background: ${cssVar.colorPrimary};
  `,
  sectionCard: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid ${cssVar.colorBorder};
    border-radius: 10px;
  `,
  subCard: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 8px;
  `,
  subCardGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;

    @media (max-width: 560px) {
      grid-template-columns: 1fr;
    }
  `,
  subCardGridExpr: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.32fr);
    gap: 8px;

    @media (max-width: 560px) {
      grid-template-columns: 1fr;
    }
  `,
  subGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;

    @media (max-width: 560px) {
      grid-template-columns: 1fr;
    }
  `,
  visualSampleCard: css`
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 84px;
    padding: 12px;
    text-align: start;
    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 8px;
    transition: border-color 180ms ease, opacity 180ms ease, background-color 180ms ease, transform 120ms ease-out;

    &[data-enabled='true'] {
      border-color: color-mix(in srgb, ${cssVar.colorPrimary} 34%, ${cssVar.colorBorderSecondary});
    }

    &[data-enabled='false'] {
      cursor: pointer;
      opacity: 0.6;

      &:hover {
        opacity: 0.94;
        border-color: ${cssVar.colorPrimary};
      }

      &:active {
        transform: scale(0.988);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  visualSampleGrid: css`
    display: grid;
    flex: 1;
    align-content: center;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;

    @media (max-width: 560px) {
      grid-template-columns: 1fr;
    }
  `,
  visualSampleThumb: css`
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 92px;
    height: 60px;
    overflow: hidden;
    background: color-mix(in srgb, ${cssVar.colorFillTertiary} 72%, ${cssVar.colorBgLayout});
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 6px;
  `,
  sampleStatusBadge: css`
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 999px;

    &[data-enabled='true'] {
      background: ${cssVar.colorSuccess};
      color: ${cssVar.colorBgLayout};
    }

    &[data-enabled='false'] {
      background: ${cssVar.colorFillTertiary};
      border: 1px solid ${cssVar.colorBorderSecondary};
      color: ${cssVar.colorTextTertiary};
    }
  `,
  main: css`
    display: flex;
    flex: 1;
    gap: 16px;
    align-items: stretch;
    min-height: 0;

    @media (max-width: 720px) {
      flex: none;
      flex-direction: column;
    }
  `,
  rightCol: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
    min-height: 0;

    @media (max-width: 720px) {
      flex: none;
      min-height: auto;
    }
  `,
  root: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 16px;
    min-height: 0;

    @media (max-width: 720px) {
      flex: none;
      min-height: auto;
    }
  `,
  stageFooter: css`
    flex: none;
    margin-block-start: auto;
    padding-block-start: 12px;
    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  stageScroll: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    overflow-y: auto;
    padding-inline-end: 2px;

    > * {
      flex-shrink: 0;
    }

    @media (max-width: 720px) {
      flex: none;
      overflow-y: visible;
      padding-inline-end: 0;
    }
  `,
  stageShell: css`
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 12px;
    min-height: 0;

    @media (max-width: 720px) {
      flex: none;
      min-height: auto;
    }
  `,
  outpaintCard: css`
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
    padding: 10px 12px;
    text-align: start;
    border-radius: 8px;
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid ${cssVar.colorBorderSecondary};
    transition: border-color 140ms ease, background-color 140ms ease;

    &[data-enabled='true'] {
      background: ${cssVar.colorPrimaryBg};
      border-color: ${cssVar.colorPrimaryBorder};
    }
  `,
  outpaintEdgePill: css`
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    color: ${cssVar.colorTextSecondary};
    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;

    &:hover {
      border-color: ${cssVar.colorPrimary};
      color: ${cssVar.colorText};
    }

    &[data-checked='true'] {
      background: ${cssVar.colorPrimary};
      border-color: ${cssVar.colorPrimary};
      color: ${cssVar.colorBgLayout};
    }
  `,
  outpaintCheck: css`
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    margin-block-start: 1px;
    border-radius: 5px;
    border: 1.5px solid ${cssVar.colorBorder};
    background: ${cssVar.colorBgContainer};
    color: ${cssVar.colorBgLayout};
    transition: border-color 120ms ease, background-color 120ms ease;

    &[data-checked='true'] {
      border-color: ${cssVar.colorPrimary};
      background: ${cssVar.colorPrimary};
    }
  `,
  suitabilityGood: css`
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 8px;
    background: ${cssVar.colorSuccessBg};
    border: 1px solid ${cssVar.colorSuccessBorder};
  `,
  suitabilityHint: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    border-radius: 8px;
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid ${cssVar.colorBorderSecondary};
  `,
  issuePill: css`
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 6px;
    font-size: 11px;
    line-height: 1.4;
    cursor: default;
    transition: border-color 120ms ease, background-color 120ms ease;

    &[data-severity='high'] {
      background: ${cssVar.colorWarningBg};
      border: 1px solid ${cssVar.colorWarningBorder};
      color: ${cssVar.colorWarningText};
    }

    &[data-severity='medium'] {
      background: ${cssVar.colorBgContainer};
      border: 1px solid ${cssVar.colorBorderSecondary};
      color: ${cssVar.colorTextSecondary};
    }
  `,
}));

const OUTPAINT_STAGE_PROGRESS: Record<OutpaintStage, number> = {
  compositing: 92,
  done: 100,
  downloading: 78,
  error: 0,
  idle: 8,
  preparing: 14,
  running: 54,
  uploading: 26,
};

const OUTPAINT_EDGE_ORDER: readonly CroppedEdge[] = ['top', 'left', 'right', 'bottom'];

const DEFAULT_EDGE_OVERLAY_BOX: Record<CroppedEdge, Rect> = {
  bottom: { h: 76, w: 760, x: 120, y: 924 },
  left: { h: 720, w: 76, x: 0, y: 140 },
  right: { h: 720, w: 76, x: 924, y: 140 },
  top: { h: 76, w: 760, x: 120, y: 0 },
};

function formatCroppedEdges(edges: readonly CroppedEdge[]): string {
  return edges.map((e) => t(`wiz.outpaint.edge.${e}`)).join(t('wiz.outpaint.edgeSep'));
}

function readPrefTier(): Tier['id'] {
  try {
    const v = window.localStorage.getItem(PREF_TIER_KEY);
    if (v === 'fine' || v === 'ultra' || v === 'ultra_plus') return v;
  } catch {
    // ignore storage errors
  }
  return 'fine';
}

function savePrefTier(tier: Tier['id']): void {
  try {
    window.localStorage.setItem(PREF_TIER_KEY, tier);
  } catch {
    // ignore storage errors
  }
}

function layerDisplayLabel(layer: SplitLayerState, lang: string): string {
  if (layer.label || layer.labelZh) return lang === 'zh' ? (layer.labelZh || layer.label!) : (layer.label || layer.labelZh!);
  return t(`layer.${layer.id}`);
}

function tierShortLabel(id: Tier['id']): string {
  return t(`split.tier.${id}`).replace(/\s*[（(].*[）)]/, '');
}

function defaultGroupsFor(
  analysis: SplitArtworkAnalysis | null,
  tierId: Tier['id'],
): Set<AnalyzablePartKey> {
  const out = new Set<AnalyzablePartKey>();
  const rank = TIER_RANK[tierId];
  for (const g of ANALYZABLE_PART_GROUPS) {
    const present = analysis ? analysis.groups[g.key]?.present !== false : true;
    if (!present) continue;
    if (TIER_RANK[g.minTier] <= rank) {
      out.add(g.key);
    }
  }
  return out;
}

function defaultExpressionsFor(tierId: Tier['id']): Set<CloseupId> {
  const tierObj = TIERS.find((x) => x.id === tierId);
  if (!tierObj) return new Set<CloseupId>();
  return new Set<CloseupId>(tierObj.closeups.filter((id) => EXPRESSION_SET.has(id)));
}

function availableExpressionsFor(tierId: Tier['id']): CloseupId[] {
  const tierObj = TIERS.find((x) => x.id === tierId);
  if (!tierObj) return [];
  return tierObj.closeups.filter((id) => EXPRESSION_SET.has(id));
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

function StepPill({ active, done, index, label }: { active: boolean; done: boolean; index: number; label: string }) {
  return (
    <Flexbox align={'center'} gap={6} horizontal style={{ opacity: active || done ? 1 : 0.45, transition: 'opacity 180ms ease' }}>
      <span
        style={{
          alignItems: 'center',
          background: done
            ? 'var(--lobe-color-success)'
            : active
              ? 'var(--lobe-color-primary)'
              : 'var(--lobe-color-fill-tertiary)',
          borderRadius: '50%',
          color: done || active ? 'var(--lobe-color-bg-layout)' : 'inherit',
          display: 'inline-flex',
          flex: 'none',
          fontSize: 11,
          fontVariantNumeric: 'tabular-nums',
          fontWeight: 600,
          height: 20,
          justifyContent: 'center',
          transition: 'background-color 180ms ease, color 180ms ease',
          width: 20,
        }}
      >
        {done ? <Check size={12} /> : index}
      </span>
      <Text fontSize={12} weight={active ? 600 : 400}>
        {label}
      </Text>
    </Flexbox>
  );
}

function StepConnector({ done }: { done: boolean }) {
  return (
    <span aria-hidden="true" className={wizardStyles.stepTrack}>
      <span className={wizardStyles.stepTrackFill} data-done={done} />
    </span>
  );
}

export interface SplitWizardModalProps {
  onCancel: () => void;
  onEnterEditor: (tab: 'control' | 'split') => void;
  onStart: (tierId: Tier['id'], plan?: SplitCustomPlan) => void;
  open: boolean;
  session: SplitSession | null;
  started: boolean;
  target: WizardTarget;
  wb: Workbench;
}

/**
 * 4-step pre-editor Nano Banana split workflow modal:
 *  1. Precision Tier selection (Basic / Standard / Fine / Ultra+) with live blueprint preview
 *  2. Pre-split Artwork Analysis & Custom Skip Checklist (filters out absent parts, lets user uncheck
 *     parts, subdivisions, or expression closeups, with interactive artwork bounding-box highlight)
 *  3. Live split progress
 *  4. Result preview & enter editor
 */
export function SplitWizardModal(props: SplitWizardModalProps) {
  const { onCancel, onEnterEditor, open, session, started } = props;
  if (!open || !session) return null;
  const handleClose = () => {
    if (started) onEnterEditor('split');
    else onCancel();
  };
  return (
    <Modal
      destroyOnHidden
      footer={null}
      height={'min(680px, calc(100dvh - 64px))'}
      maskClosable={!started}
      onCancel={handleClose}
      open={open}
      styles={{ body: { display: 'flex', flexDirection: 'column', minHeight: 0 } }}
      title={t('wiz.title')}
      width={'min(820px, 94vw)'}
    >
      <WizardBody {...props} session={session} />
    </Modal>
  );
}

function WizardBody({
  onCancel,
  onEnterEditor,
  onStart,
  session,
  started,
  target,
  wb,
}: Omit<SplitWizardModalProps, 'open' | 'session'> & { session: SplitSession }) {
  const { lang } = useSnapshot();
  const account = useAccount();
  const Motion = useMotionComponent();
  const reducedMotion = usePrefersReducedMotion();
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);

  const [selectedTier, setSelectedTier] = useState<Tier['id']>(() => readPrefTier());
  const [tierPulseKey, setTierPulseKey] = useState(1);
  const [configSubstep, setConfigSubstep] = useState<'config' | 'analyze'>('config');
  const [reconfiguring, setReconfiguring] = useState(false);
  const [outpaintElapsedSec, setOutpaintElapsedSec] = useState(0);
  const [analyzeElapsedSec, setAnalyzeElapsedSec] = useState(0);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [sourceDim, setSourceDim] = useState<{ h: number; w: number } | null>(null);

  // Interactive checklist state in Step 2 (Analyse & Customize)
  const [enabledGroups, setEnabledGroups] = useState<Set<AnalyzablePartKey>>(() => defaultGroupsFor(null, selectedTier));
  const [enabledExtras, setEnabledExtras] = useState<Set<string>>(() => new Set());
  const [subdivisions, setSubdivisions] = useState<SplitSubdivisionOptions>(() => defaultSubdivisionForTier(selectedTier));
  const [enabledExprs, setEnabledExprs] = useState<Set<CloseupId>>(() => defaultExpressionsFor(selectedTier));
  const [selectedOutpaintEdges, setSelectedOutpaintEdges] = useState<Set<CroppedEdge>>(() => new Set());
  const [outpaintUserEdited, setOutpaintUserEdited] = useState(false);
  const [hoverOutpaint, setHoverOutpaint] = useState(false);
  const [hoveredOutpaintEdge, setHoveredOutpaintEdge] = useState<CroppedEdge | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredIssueCode, setHoveredIssueCode] = useState<string | null>(null);
  const [seededPlanSig, setSeededPlanSig] = useState<string | null>(null);

  // Seed default checklist once analysis arrives (or after source swap)
  useEffect(() => {
    const sig = `${snap.sourceUrl}:${selectedTier}`;
    if (!snap.analysis || seededPlanSig === sig) return;
    setEnabledGroups(defaultGroupsFor(snap.analysis, selectedTier));
    setEnabledExtras(new Set(snap.analysis.extras.map((e) => e.id)));
    setSubdivisions(defaultSubdivisionForTier(selectedTier));
    setEnabledExprs(defaultExpressionsFor(selectedTier));
    setSeededPlanSig(sig);
  }, [seededPlanSig, selectedTier, snap.analysis, snap.sourceUrl]);

  const applyTierPreset = useCallback(
    (nextTier: Tier['id']) => {
      setSelectedTier(nextTier);
      setTierPulseKey((k) => k + 1);
      setEnabledGroups(defaultGroupsFor(snap.analysis, nextTier));
      setSubdivisions(defaultSubdivisionForTier(nextTier));
      setEnabledExprs(defaultExpressionsFor(nextTier));
    },
    [snap.analysis],
  );

  // Reset manual edge-completion edits whenever a fresh artwork source is loaded
  useEffect(() => {
    setOutpaintUserEdited(false);
    setSelectedOutpaintEdges(new Set());
  }, [snap.sourceUrl]);

  // Live timer during pre-split edge outpainting
  useEffect(() => {
    const startedAt = snap.outpaint.status === 'running' ? snap.outpaint.startedAt : null;
    if (!startedAt) {
      setOutpaintElapsedSec(0);
      return;
    }
    const tick = () => setOutpaintElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [snap.outpaint.startedAt, snap.outpaint.status]);

  // Live timer during Step 2 artwork analysis
  useEffect(() => {
    if (!snap.analyzing) {
      setAnalyzeElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const tick = () => setAnalyzeElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [snap.analyzing]);

  const activeTier: Tier['id'] = started && !reconfiguring ? snap.tierId : selectedTier;

  const nbRunning = snap.layers.some((l) => l.status === 'running' || l.status === 'queued');
  const nbDoneCount = snap.layers.filter((l) => l.status === 'done').length;
  const nbFailedIds = snap.layers.filter((l) => l.status === 'error').map((l) => l.id);

  const isRunning =
    started &&
    !reconfiguring &&
    (snap.outpaint.status === 'running' || nbRunning || (snap.detecting && isUltraTier(snap.tierId)));

  const stage: 'preparing' | 'initError' | 'configure' | 'analyze' | 'running' | 'done' =
    snap.phase === 'preparing'
      ? 'preparing'
      : snap.phase === 'error'
        ? 'initError'
        : !started || reconfiguring
          ? configSubstep === 'analyze'
            ? 'analyze'
            : 'configure'
          : isRunning
            ? 'running'
            : 'done';

  const activeEdgeCrop = snap.analysis?.edgeCrop ?? snap.edgeCrop ?? null;
  const detectedCroppedEdges = useMemo<readonly CroppedEdge[]>(
    () => (activeEdgeCrop?.clipped && !snap.outpaint.applied ? activeEdgeCrop.edges : []),
    [activeEdgeCrop, snap.outpaint.applied],
  );

  // Auto-seed detected left/right/top edges once analysis finishes (unless user already toggled edges manually)
  useEffect(() => {
    if (outpaintUserEdited || snap.outpaint.applied) return;
    setSelectedOutpaintEdges(new Set(detectedCroppedEdges));
  }, [detectedCroppedEdges, outpaintUserEdited, snap.outpaint.applied]);

  const activeOutpaintEdges = useMemo<readonly CroppedEdge[]>(
    () => (snap.outpaint.applied ? [] : OUTPAINT_EDGE_ORDER.filter((e) => selectedOutpaintEdges.has(e))),
    [selectedOutpaintEdges, snap.outpaint.applied],
  );
  const outpaintEnabled = activeOutpaintEdges.length > 0;
  const outpaintExtraCredits = useMemo(
    () => imageCredits(wb.pricing, { inputImages: 1, resolution: '2K' }),
    [wb.pricing],
  );

  const toggleOutpaintEdge = useCallback(
    (edge: CroppedEdge) => {
      setOutpaintUserEdited(true);
      setSelectedOutpaintEdges((prev) => {
        const next = new Set(prev);
        if (next.has(edge)) {
          next.delete(edge);
        } else {
          next.add(edge);
          if (edge === 'bottom' && isUltraTier(selectedTier)) {
            setEnabledGroups((groups) => (groups.has('legs') ? groups : new Set([...groups, 'legs'])));
          }
        }
        return next;
      });
    },
    [selectedTier],
  );

  // Compute skipped layer IDs & current custom plan from checklist state.
  // Absent groups start unchecked via `defaultGroupsFor`, so clicking one in the absent row force-includes it cleanly.
  const customPlan = useMemo<SplitCustomPlan>(() => {
    const skipped: string[] = [];
    for (const g of ANALYZABLE_PART_GROUPS) {
      if (!enabledGroups.has(g.key)) {
        skipped.push(...g.layerIds);
      }
    }
    return {
      enabledExpressions: [...enabledExprs],
      enabledExtraIds: [...enabledExtras],
      ...(outpaintEnabled ? { outpaintEdges: [...activeOutpaintEdges] } : {}),
      skippedLayerIds: skipped,
      subdivisions,
    };
  }, [activeOutpaintEdges, enabledExprs, enabledExtras, enabledGroups, outpaintEnabled, subdivisions]);

  // Live planned layer count for Nano Banana (used both for cost & footer summary)
  const plannedNbLayerIds = useMemo(() => {
    const tierObj = TIERS.find((x) => x.id === selectedTier)!;
    const skippedSet = new Set(customPlan.skippedLayerIds);
    const exprAllow = new Set<string>(customPlan.enabledExpressions);
    return [
      ...tierObj.layers.filter((id) => !skippedSet.has(id)),
      ...(isUltraTier(selectedTier) ? customPlan.enabledExtraIds : []),
      ...tierObj.closeups.filter((id) => !skippedSet.has(id) && (!EXPRESSION_SET.has(id) || exprAllow.has(id))),
    ];
  }, [customPlan, selectedTier]);

  // Live cost estimate reflecting the user's exact checked/skipped selections (with sprite-sheet batching + optional edge outpaint)
  const selectedCredits = useMemo(() => {
    if (!wb.pricing) return undefined;
    const outpaintAddon = outpaintEnabled ? (outpaintExtraCredits ?? 0) : 0;
    if (stage === 'configure') {
      const tierObj = TIERS.find((x) => x.id === selectedTier)!;
      return tierCredits(tierObj, wb.pricing);
    }
    const base = estimateLayerListCredits(plannedNbLayerIds, wb.pricing);
    return base === undefined ? undefined : outpaintAddon + base;
  }, [
    outpaintEnabled,
    outpaintExtraCredits,
    plannedNbLayerIds,
    selectedTier,
    stage,
    wb.pricing,
  ]);

  const requiredUsd = selectedCredits !== undefined && selectedCredits > 0 ? selectedCredits / CREDITS_PER_DOLLAR : undefined;
  const billing = account.billing;
  const availableUsd = billing ? billing.balanceUsd + (billing.subscriptionRemainingUsd ?? 0) : null;
  const showLowBalanceHint =
    !!billing &&
    requiredUsd !== undefined &&
    !billing.rolling &&
    !(billing.freePercentLeft && billing.freePercentLeft > 0) &&
    availableUsd !== null &&
    availableUsd < requiredUsd;

  const billingError =
    snap.billingError ??
    snap.layers.find((l) => l.status === 'error' && isInsufficientCredits(l.error))?.error ??
    null;

  const displaySourceUrl = snap.cutoutUrl ?? snap.sourceUrl;

  // Lightbox preview items
  const previewItems = useMemo<PreviewLayerItem[]>(() => {
    const items: PreviewLayerItem[] = [];
    if (displaySourceUrl) {
      items.push({
        downloadSrc: snap.sourceUrl || displaySourceUrl,
        id: '__source__',
        label: snap.name,
        src: displaySourceUrl,
      });
    }
    for (const l of snap.layers) {
      if (l.thumb) {
        const label = layerDisplayLabel(l, lang);
        items.push({
          downloadName: snap.name ? `${snap.name}-${label}` : label,
          id: l.id,
          label,
          src: l.thumb,
        });
      }
    }
    return items;
  }, [
    displaySourceUrl,
    lang,
    snap.layers,
    snap.name,
    snap.sourceUrl,
  ]);

  const suitability = snap.analysis?.suitability ?? null;

  const issueLabelOf = useCallback(
    (issue: SuitabilityIssue): string => {
      if (lang === 'zh' && issue.detailZh) return issue.detailZh;
      if (lang === 'en' && issue.detail) return issue.detail;
      return t(`wiz.suit.issue.${issue.code}`);
    },
    [lang],
  );

  // Highlight a specific risk bounding box (or selected/hovered edge strips while interacting with edge completion)
  const riskOverlayBoxes = useMemo(() => {
    if (stage !== 'analyze' || snap.analyzing) return [];
    const previewEdges: CroppedEdge[] = hoveredOutpaintEdge
      ? [hoveredOutpaintEdge]
      : hoverOutpaint
        ? [...activeOutpaintEdges]
        : [];
    if (previewEdges.length > 0) {
      return previewEdges.map((edge) => {
        const detectedBox = activeEdgeCrop?.boxes.find((b) => b.edge === edge)?.box;
        return {
          box: detectedBox ?? DEFAULT_EDGE_OVERLAY_BOX[edge],
          code: `edge_${edge}`,
          label: t(`wiz.outpaint.edge.${edge}`),
          severity: 'high' as const,
        };
      });
    }
    if (!suitability || !hoveredIssueCode) return [];
    return suitability.issues
      .filter((i): i is SuitabilityIssue & { box: Rect } => !!i.box && hoveredIssueCode === i.code)
      .map((i) => ({
        box: i.box,
        code: i.code,
        label: issueLabelOf(i),
        severity: i.severity,
      }));
  }, [
    activeEdgeCrop,
    activeOutpaintEdges,
    hoverOutpaint,
    hoveredIssueCode,
    hoveredOutpaintEdge,
    issueLabelOf,
    snap.analyzing,
    stage,
    suitability,
  ]);

  // Interactive bounding boxes rendered over the artwork preview in Step 2
  const overlayBoxes = useMemo(() => {
    if (stage !== 'analyze' || !snap.analysis) return [];
    const list: Array<{ box: Rect; checked: boolean; id: string; isExtra?: boolean; label: string }> = [];
    const tierRank = TIER_RANK[selectedTier];
    for (const g of ANALYZABLE_PART_GROUPS) {
      if (TIER_RANK[g.minTier] > tierRank) continue;
      const info = snap.analysis.groups[g.key];
      if (!info?.present || !info.box) continue;
      list.push({
        box: info.box,
        checked: enabledGroups.has(g.key),
        id: g.key,
        label: lang === 'zh' ? g.nameZh : g.name,
      });
    }
    if (isUltraTier(selectedTier)) {
      for (const e of snap.analysis.extras) {
        if (!e.box) continue;
        list.push({
          box: e.box,
          checked: enabledExtras.has(e.id),
          id: e.id,
          isExtra: true,
          label: lang === 'zh' ? (e.nameZh || e.name) : (e.name || e.nameZh),
        });
      }
    }
    return list;
  }, [enabledExtras, enabledGroups, lang, selectedTier, snap.analysis, stage]);

  const handleGoAnalyze = () => {
    savePrefTier(selectedTier);
    setConfigSubstep('analyze');
    const sig = `${snap.sourceUrl}:${selectedTier}`;
    if (snap.analysis) {
      if (seededPlanSig !== sig) {
        setEnabledGroups(defaultGroupsFor(snap.analysis, selectedTier));
        setEnabledExtras(new Set(snap.analysis.extras.map((e) => e.id)));
        setSubdivisions(defaultSubdivisionForTier(selectedTier));
        setEnabledExprs(defaultExpressionsFor(selectedTier));
        setSeededPlanSig(sig);
      }
    } else {
      setSeededPlanSig(null);
      void session.analyze();
    }
  };

  const handleStartWithPlan = () => {
    savePrefTier(selectedTier);
    setReconfiguring(false);
    setConfigSubstep('config');
    onStart(selectedTier, customPlan);
  };

  const toggleGroup = (key: AnalyzablePartKey) => {
    setEnabledGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleExtraId = (id: string) => {
    setEnabledExtras((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleExprId = (id: CloseupId) => {
    setEnabledExprs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRetryFailed = () => {
    if (snap.outpaint.status === 'error') {
      void session.start(activeTier, { plan: snap.customPlan ?? customPlan });
      return;
    }
    if (nbFailedIds.length > 0) {
      session.run(nbFailedIds);
    }
  };

  const targetBadge =
    target === 'look' ? t('create.look') : target === 'replace' ? t('looks.resplit') : t('create.character');

  const chipStyle = (checked: boolean, highlighted = false): React.CSSProperties => ({
    alignItems: 'center',
    background: checked ? 'var(--lobe-color-primary-bg)' : 'var(--lobe-color-fill-quaternary)',
    border: `1px ${checked ? 'solid' : 'dashed'} ${
      highlighted
        ? 'var(--lobe-color-primary)'
        : checked
          ? 'var(--lobe-color-primary-border)'
          : 'var(--lobe-color-border-secondary)'
    }`,
    borderRadius: 7,
    color: checked ? 'inherit' : 'var(--lobe-color-text-tertiary)',
    cursor: 'pointer',
    display: 'inline-flex',
    fontSize: 12,
    gap: 6,
    padding: '4px 8px',
    textDecoration: checked ? 'none' : 'line-through',
    transition: 'border-color 120ms ease, background-color 120ms ease, color 120ms ease',
  });

  const totalResultCount = nbDoneCount;
  const hasFailures = snap.outpaint.status === 'error' || nbFailedIds.length > 0;
  const hasAnyResult = nbDoneCount > 0;

  // Scope of analyzable standard part groups relevant to current tier
  const relevantGroups = useMemo(() => {
    const rank = TIER_RANK[selectedTier];
    return ANALYZABLE_PART_GROUPS.filter((g) => TIER_RANK[g.minTier] <= rank);
  }, [selectedTier]);

  const presentGroups = useMemo(
    () => relevantGroups.filter((g) => !snap.analysis || snap.analysis.groups[g.key]?.present !== false),
    [relevantGroups, snap.analysis],
  );
  const absentGroups = useMemo(
    () => relevantGroups.filter((g) => !!snap.analysis && snap.analysis.groups[g.key]?.present === false),
    [relevantGroups, snap.analysis],
  );
  const exprChoices = useMemo(() => availableExpressionsFor(selectedTier), [selectedTier]);
  const skippedCount = snap.customPlan ? snap.customPlan.skippedLayerIds.length : 0;

  const selectedPlanPreview = useMemo(() => {
    const subs = defaultSubdivisionForTier(selectedTier);
    const exprCount = defaultExpressionsFor(selectedTier).size;
    const tierObj = TIERS.find((x) => x.id === selectedTier) ?? TIERS[0];
    const credits = tierCredits(tierObj, wb.pricing);
    const priceText = credits !== undefined ? t('wiz.nbTier.price').replace('{usd}', formatUsd(credits)) : '';
    const caps: string[] = [t('wiz.preview.cap.skeleton')];
    if (subs.fineHair) caps.push(t('wiz.preview.cap.fineHair'));
    if (subs.eyes) caps.push(t('wiz.preview.cap.eyes'));
    if (subs.mouth) caps.push(t('wiz.preview.cap.mouth'));
    if (subs.arms) caps.push(t('wiz.preview.cap.arms'));
    if (isUltraTier(selectedTier)) caps.push(t('wiz.preview.cap.props'));
    if (exprCount > 0) caps.push(t('wiz.preview.cap.expr').replace('{n}', String(exprCount)));
    const samples: {
      detail: string;
      enabled: boolean;
      img: string;
      key: string;
      minTier: Tier['id'];
      title: string;
    }[] = [
      {
        detail:
          selectedTier === 'ultra_plus'
            ? t('wiz.preview.sample.hair.ultraPlus')
            : subs.fineHair
              ? t('wiz.preview.sample.hair.fine')
              : t('wiz.preview.sample.hair.base'),
        enabled: true,
        img: previewHairImg,
        key: 'hair',
        minTier: 'standard',
        title: t('wiz.preview.sample.hair'),
      },
      {
        detail:
          selectedTier === 'ultra_plus'
            ? t('wiz.preview.sample.eyes.ultraPlus')
            : subs.eyes
              ? t('wiz.preview.sample.eyes.on')
              : t('wiz.preview.sample.eyes.off'),
        enabled: subs.eyes,
        img: previewEyesImg,
        key: 'eyes',
        minTier: 'fine',
        title: t('wiz.preview.sample.eyes'),
      },
      {
        detail:
          exprCount > 0
            ? t('wiz.preview.sample.expr.on').replace('{n}', String(exprCount))
            : t('wiz.preview.sample.expr.off'),
        enabled: exprCount > 0,
        img: previewExprImg,
        key: 'expr',
        minTier: 'fine',
        title: t('wiz.preview.sample.expr'),
      },
      {
        detail:
          selectedTier === 'ultra_plus'
            ? t('wiz.preview.sample.props.ultraPlus')
            : isUltraTier(selectedTier)
              ? t('wiz.preview.sample.props.on')
              : t('wiz.preview.sample.props.off'),
        enabled: isUltraTier(selectedTier),
        img: previewPropsImg,
        key: 'props',
        minTier: 'ultra',
        title: t('wiz.preview.sample.props'),
      },
    ];
    const nbCount = tierImages(tierObj);
    const countBadge = t(`wiz.nbTier.${selectedTier}.count`).replaceAll('{n}', String(nbCount));
    const desc = t(`wiz.nbTier.${selectedTier}.desc`);
    return {
      caps,
      countBadge,
      desc,
      eta: t(`wiz.preview.eta.layers.${selectedTier}`),
      motion: t(`wiz.preview.motion.layers.${selectedTier}`),
      parts: t(`wiz.preview.parts.layers.${selectedTier}`),
      priceText,
      samples,
    };
  }, [lang, selectedTier, wb.pricing]);

  const headHairPresentGroups = useMemo(
    () => presentGroups.filter((g) => HEAD_HAIR_GROUP_KEYS.has(g.key)),
    [presentGroups],
  );
  const bodyOutfitPresentGroups = useMemo(
    () => presentGroups.filter((g) => !HEAD_HAIR_GROUP_KEYS.has(g.key)),
    [presentGroups],
  );
  const customExtras = useMemo(
    () => (isUltraTier(selectedTier) ? (snap.analysis?.extras ?? []) : []),
    [selectedTier, snap.analysis],
  );
  const headExtras = useMemo(() => customExtras.filter((e) => e.onHead), [customExtras]);
  const bodyExtras = useMemo(() => customExtras.filter((e) => !e.onHead), [customExtras]);
  const eyeFaceExprChoices = useMemo(() => exprChoices.filter((id) => !MOUTH_EXPR_KEYS.has(id)), [exprChoices]);
  const mouthExprChoices = useMemo(() => exprChoices.filter((id) => MOUTH_EXPR_KEYS.has(id)), [exprChoices]);
  const selectedWizardTierIdx = Math.max(
    0,
    WIZARD_TIERS.findIndex((tier) => tier.id === selectedTier),
  );
  const ratioDim = snap.sourceDim ? { h: snap.sourceDim.height, w: snap.sourceDim.width } : sourceDim;
  const sourceRatio = ratioDim && ratioDim.h > 0 ? ratioDim.w / ratioDim.h : 2 / 3;

  return (
    <div className={wizardStyles.root} data-testid="split-wizard">
      {/* 4-Step indicator */}
      <Flexbox
        align={'center'}
        gap={12}
        horizontal
        style={{
          borderBlockEnd: '1px solid var(--lobe-color-border-secondary)',
          flex: 'none',
          paddingBlockEnd: 12,
        }}
        wrap={'wrap'}
      >
        <StepPill
          active={stage === 'configure' || stage === 'preparing'}
          done={stage === 'analyze' || stage === 'running' || stage === 'done'}
          index={1}
          label={t('wiz.step.config')}
        />
        <StepConnector done={stage === 'analyze' || stage === 'running' || stage === 'done'} />
        <StepPill
          active={stage === 'analyze'}
          done={stage === 'running' || stage === 'done'}
          index={2}
          label={t('wiz.step.analyze')}
        />
        <StepConnector done={stage === 'running' || stage === 'done'} />
        <StepPill active={stage === 'running'} done={stage === 'done'} index={3} label={t('wiz.step.run')} />
        <StepConnector done={stage === 'done'} />
        <StepPill active={stage === 'done'} done={false} index={4} label={t('wiz.step.done')} />
      </Flexbox>

      {/* Main two-column layout */}
      <div className={wizardStyles.main}>
        {/* Left: Artwork preview */}
        <div className={wizardStyles.leftCol}>
          <div className={wizardStyles.artworkStage}>
            <div className={wizardStyles.artworkViewport}>
              {!((stage === 'analyze' && snap.analyzing) || stage === 'running') && (
                <>
                  <span aria-hidden="true" className={`${wizardStyles.stageCorner} ${wizardStyles.stageCornerTL}`} />
                  <span aria-hidden="true" className={`${wizardStyles.stageCorner} ${wizardStyles.stageCornerTR}`} />
                  <span aria-hidden="true" className={`${wizardStyles.stageCorner} ${wizardStyles.stageCornerBL}`} />
                  <span aria-hidden="true" className={`${wizardStyles.stageCorner} ${wizardStyles.stageCornerBR}`} />
                  <span aria-hidden="true" className={`${wizardStyles.stageTick} ${wizardStyles.stageTickL}`} />
                  <span aria-hidden="true" className={`${wizardStyles.stageTick} ${wizardStyles.stageTickR}`} />
                </>
              )}
              <div
                style={{
                  height: `min(100cqh, calc(100cqw / ${sourceRatio}))`,
                  position: 'relative',
                  width: `min(100cqw, calc(100cqh * ${sourceRatio}))`,
                }}
              >
              <PreviewThumbButton
                iconSize={20}
                label={snap.name}
                onClick={() => setPreviewId('__source__')}
                style={{
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 0,
                  display: 'block',
                  height: '100%',
                  width: '100%',
                }}
                testId="wizard-source-preview"
              >
                <img
                  alt={snap.name}
                  data-cutout={snap.cutoutUrl ? 'true' : 'false'}
                  onLoad={(ev) => {
                    const { naturalHeight, naturalWidth } = ev.currentTarget;
                    if (naturalWidth > 0 && naturalHeight > 0) {
                      setSourceDim({ h: naturalHeight, w: naturalWidth });
                    }
                  }}
                  src={displaySourceUrl}
                  style={{
                    display: 'block',
                    filter: snap.cutoutUrl
                      ? 'drop-shadow(0 8px 18px color-mix(in srgb, var(--lobe-color-bg-mask) 65%, transparent))'
                      : undefined,
                    height: '100%',
                    objectFit: 'contain',
                    width: '100%',
                  }}
                />
              </PreviewThumbButton>
              {stage === 'configure' && <TierCalibrationOverlay pulseKey={tierPulseKey} />}
              <ArtworkScanOverlay
                active={(stage === 'analyze' && snap.analyzing) || stage === 'running'}
                mode={stage === 'analyze' ? 'analyze' : 'running'}
              />
              {overlayBoxes.length > 0 && riskOverlayBoxes.length === 0 && (
                <div
                  data-testid="wizard-bbox-overlay"
                  style={{ inset: 0, pointerEvents: 'none', position: 'absolute' }}
                >
                  {overlayBoxes.map((item) => {
                    const isHovered = hoveredKey === item.id;
                    return (
                      <button
                        aria-label={item.label}
                        data-bbox={item.id}
                        key={item.id}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (item.isExtra) toggleExtraId(item.id);
                          else toggleGroup(item.id as AnalyzablePartKey);
                        }}
                        onMouseEnter={() => setHoveredKey(item.id)}
                        onMouseLeave={() => setHoveredKey((cur) => (cur === item.id ? null : cur))}
                        style={{
                          background: isHovered
                            ? 'color-mix(in srgb, var(--lobe-color-primary) 24%, transparent)'
                            : item.checked
                              ? 'color-mix(in srgb, var(--lobe-color-primary) 10%, transparent)'
                              : 'color-mix(in srgb, var(--lobe-color-text-quaternary) 8%, transparent)',
                          border: `${isHovered ? 2 : 1.5}px ${item.checked ? 'solid' : 'dashed'} ${
                            isHovered
                              ? 'var(--lobe-color-primary)'
                              : item.checked
                                ? 'var(--lobe-color-primary-border)'
                                : 'var(--lobe-color-border)'
                          }`,
                          borderRadius: 5,
                          cursor: 'pointer',
                          height: `${(item.box.h / 1000) * 100}%`,
                          left: `${(item.box.x / 1000) * 100}%`,
                          opacity: hoveredKey && !isHovered ? 0.35 : 1,
                          padding: 0,
                          pointerEvents: 'auto',
                          position: 'absolute',
                          top: `${(item.box.y / 1000) * 100}%`,
                          transition: 'opacity 120ms ease, border-color 120ms ease, background-color 120ms ease',
                          width: `${(item.box.w / 1000) * 100}%`,
                        }}
                        title={item.label}
                        type="button"
                      >
                        {isHovered && (
                          <span
                            style={{
                              background: 'var(--lobe-color-primary)',
                              borderRadius: 4,
                              color: 'var(--lobe-color-bg-layout)',
                              fontSize: 10,
                              fontWeight: 600,
                              left: 2,
                              lineHeight: 1.3,
                              padding: '1px 4px',
                              position: 'absolute',
                              top: 2,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.label}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              {riskOverlayBoxes.length > 0 && (
                <div
                  data-testid="wizard-risk-overlay"
                  style={{ inset: 0, pointerEvents: 'none', position: 'absolute' }}
                >
                  {riskOverlayBoxes.map((item) => {
                    const isHigh = item.severity === 'high';
                    const isHovered = hoverOutpaint || hoveredIssueCode === item.code;
                    const stroke = hoverOutpaint
                      ? 'var(--lobe-color-primary)'
                      : isHigh
                        ? 'var(--lobe-color-error)'
                        : 'var(--lobe-color-warning)';
                    const pillBg = hoverOutpaint
                      ? 'var(--lobe-color-primary)'
                      : isHigh
                        ? 'var(--lobe-color-error)'
                        : 'var(--lobe-color-warning-bg)';
                    const pillBorder =
                      !hoverOutpaint && !isHigh ? '1px solid var(--lobe-color-warning-border)' : 'none';
                    const pillTextColor = hoverOutpaint
                      ? 'var(--lobe-color-bg-layout)'
                      : isHigh
                        ? 'var(--lobe-color-text-light-solid)'
                        : 'var(--lobe-color-warning-text)';
                    return (
                      <div
                        data-risk-box={item.code}
                        key={item.code}
                        style={{
                          background: `color-mix(in srgb, ${stroke} ${isHovered ? 24 : 10}%, transparent)`,
                          border: `${isHovered ? 2 : 1.5}px ${isHovered ? 'solid' : 'dashed'} ${stroke}`,
                          borderRadius: 6,
                          height: `${(item.box.h / 1000) * 100}%`,
                          left: `${(item.box.x / 1000) * 100}%`,
                          opacity: hoveredIssueCode && !isHovered ? 0.28 : 1,
                          position: 'absolute',
                          top: `${(item.box.y / 1000) * 100}%`,
                          transition: 'opacity 120ms ease, background-color 120ms ease',
                          width: `${(item.box.w / 1000) * 100}%`,
                        }}
                      >
                        {isHovered && (
                          <span
                            style={{
                              background: pillBg,
                              border: pillBorder,
                              borderRadius: 4,
                              color: pillTextColor,
                              fontSize: 10,
                              fontWeight: 600,
                              left: 2,
                              lineHeight: 1.3,
                              padding: '2px 6px',
                              position: 'absolute',
                              top: 2,
                              whiteSpace: 'nowrap',
                              zIndex: 2,
                            }}
                          >
                            {item.label}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              </div>
            </div>
            {stage === 'configure' && (snap.sourceDim || sourceDim) && (
              <div className={wizardStyles.stageHud}>
                <Text
                  className={styles.mono}
                  fontSize={10}
                  style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                  type={'secondary'}
                >
                  {snap.sourceDim ? `${snap.sourceDim.width}×${snap.sourceDim.height}` : `${sourceDim!.w}×${sourceDim!.h}`}
                </Text>
                <Text
                  className={styles.mono}
                  fontSize={10}
                  style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                  weight={600}
                >
                  L{selectedWizardTierIdx + 1} · {tierShortLabel(selectedTier)}
                </Text>
              </div>
            )}
          </div>

          <Flexbox gap={6} style={{ flex: 'none', minWidth: 0, width: '100%' }}>
            <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} style={{ minWidth: 0, width: '100%' }}>
              <Text ellipsis fontSize={12} style={{ flex: '1 1 0', minWidth: 0 }} title={snap.name} weight={600}>
                {snap.name}
              </Text>
              {stage === 'configure' ? (
                <Tag size={'small'} style={{ flex: 'none', margin: 0 }}>{targetBadge}</Tag>
              ) : (
                (snap.sourceDim || sourceDim) && (
                  <Text
                    className={styles.mono}
                    fontSize={11}
                    style={{ flex: 'none', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
                    type={'secondary'}
                  >
                    {snap.sourceDim ? `${snap.sourceDim.width}×${snap.sourceDim.height}` : `${sourceDim!.w}×${sourceDim!.h}`}
                  </Text>
                )
              )}
            </Flexbox>
            {stage !== 'configure' && (
              <Flexbox gap={4} horizontal wrap={'wrap'}>
                <Tag size={'small'}>{targetBadge}</Tag>
                {(stage === 'analyze' || stage === 'running' || stage === 'done') && (
                  <Tag color={'info'} size={'small'}>
                    Nano Banana · {tierShortLabel(activeTier)}
                  </Tag>
                )}
                {(stage === 'running' || stage === 'done') && skippedCount > 0 && (
                  <Tag size={'small'}>{t('wiz.skippedSummary').replace('{n}', String(skippedCount))}</Tag>
                )}
              </Flexbox>
            )}
            {stage === 'analyze' && !snap.analyzing && (
              <Text fontSize={11} style={{ lineHeight: 1.45 }} type={'secondary'}>
                {t('wiz.hoverArtworkHint')}
              </Text>
            )}
          </Flexbox>
        </div>

        {/* Right: Stage body */}
        <div className={wizardStyles.rightCol}>
          {stage === 'preparing' && (
            <Flexbox align={'center'} gap={10} justify={'center'} style={{ flex: 1, minHeight: 260 }}>
              <Loader2 className="spin" size={24} />
              <Text type={'secondary'}>{t('wiz.preparing')}</Text>
            </Flexbox>
          )}

          {stage === 'initError' && (
            <div className={wizardStyles.stageShell}>
              <div className={wizardStyles.stageScroll}>
                {snap.error === 'noForeground' ? (
                  <Text data-testid="wizard-error" type={'danger'}>{t('noForeground')}</Text>
                ) : snap.errorCode === 'content_blocked' ? (
                  <Alert
                    data-testid="wizard-content-blocked"
                    description={snap.error}
                    showIcon
                    title={lang === 'ja' ? 'コンテンツ審査によりブロックされました' : lang === 'en' ? 'Blocked by Content Moderation' : '图片未通过内容审核'}
                    type={'error'}
                  />
                ) : (
                  <CreditNotice error={snap.error} onRetry={() => void session.init({ assemble: false, eagerConfigure: true })} wb={wb} />
                )}
              </div>
              <Flexbox className={wizardStyles.stageFooter} horizontal justify={'flex-end'}>
                <Button onClick={onCancel}>{t('art.cancel')}</Button>
              </Flexbox>
            </div>
          )}

          {/* STEP 1: Precision Tier Selection (Nano Banana) */}
          {stage === 'configure' && (
            <div className={wizardStyles.stageShell}>
              <div className={wizardStyles.stageScroll}>
                {/* Zone 1: Borderless Header + Precision Sliding Tier Rail */}
                <div className={wizardStyles.tierSection}>
                  <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                    <Flexbox align={'center'} gap={6} horizontal>
                      <Sparkles size={13} style={{ color: 'var(--lobe-color-primary)', flex: 'none' }} />
                      <Text fontSize={12} weight={600}>{t('wiz.tierTitle')}</Text>
                      <Tag size={'small'} style={{ margin: 0 }}>Nano Banana</Tag>
                    </Flexbox>
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none' }}>
                      <Flexbox align={'center'} gap={4} horizontal>
                        <Clock size={11} style={{ opacity: 0.6 }} />
                        <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                          {selectedPlanPreview.eta}
                        </Text>
                      </Flexbox>
                      {selectedPlanPreview.priceText && (
                        <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                          {selectedPlanPreview.priceText}
                        </Text>
                      )}
                    </Flexbox>
                  </Flexbox>

                  <div className={wizardStyles.tierRail}>
                    <div
                      className={wizardStyles.tierTrack}
                      style={{ '--tier-idx': selectedWizardTierIdx } as React.CSSProperties}
                    >
                      <div aria-hidden="true" className={wizardStyles.tierSlider} />
                      <div className={wizardStyles.tierGrid}>
                        {WIZARD_TIERS.map((tier, idx) => {
                          const selected = selectedTier === tier.id;
                          const name = tierShortLabel(tier.id);
                          const nbCount = tierImages(tier);
                          const credits = tierCredits(tier, wb.pricing);
                          const primaryMetric = t(`wiz.nbTier.${tier.id}.short`).replaceAll('{n}', String(nbCount));
                          const priceLine =
                            credits !== undefined
                              ? `${t('wiz.nbTier.aiShort').replace('{n}', String(nbCount))} · ${formatUsd(credits)}`
                              : t('wiz.nbTier.aiShort').replace('{n}', String(nbCount));

                          return (
                            <button
                              aria-pressed={selected}
                              className={wizardStyles.tierTile}
                              data-selected={selected}
                              data-testid={`wiz-tier-${tier.id}`}
                              disabled={!tier.available}
                              key={tier.id}
                              onClick={() => applyTierPreset(tier.id)}
                              type="button"
                            >
                              <Flexbox gap={6} style={{ minWidth: 0, width: '100%' }}>
                                <Flexbox align={'center'} gap={4} horizontal justify={'space-between'} style={{ minWidth: 0 }}>
                                  <Text ellipsis fontSize={13} style={{ minWidth: 0 }} weight={600}>
                                    {name}
                                  </Text>
                                  {tier.id === 'fine' && (
                                    <span className={wizardStyles.tierBadge} data-tone="primary">
                                      {t('wiz.tagRecShort')}
                                    </span>
                                  )}
                                  {tier.id === 'ultra_plus' && (
                                    <span className={wizardStyles.tierBadge} data-tone="pro">
                                      {t('wiz.tagProShort')}
                                    </span>
                                  )}
                                </Flexbox>
                                <div aria-hidden="true" className={wizardStyles.tierMeter}>
                                  {[0, 1, 2].map((seg) => (
                                    <span
                                      className={wizardStyles.tierMeterBar}
                                      data-lit={seg <= idx}
                                      data-selected={selected}
                                      key={seg}
                                    />
                                  ))}
                                </div>
                              </Flexbox>
                              <Flexbox gap={2} style={{ minWidth: 0, width: '100%' }}>
                                <Text ellipsis fontSize={11} style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 500 }}>
                                  {primaryMetric}
                                </Text>
                                {priceLine && (
                                  <Text ellipsis fontSize={10} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                                    {priceLine}
                                  </Text>
                                )}
                              </Flexbox>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Zone 2: Unified Live Rig Blueprint HUD */}
                <div className={wizardStyles.blueprintCard} data-testid="wiz-plan-preview">
                  <div className={wizardStyles.blueprintHeader}>
                    <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
                      <Layers size={13} style={{ color: 'var(--lobe-color-primary)', flex: 'none' }} />
                      <Text ellipsis fontSize={12} weight={600}>
                        {t('wiz.preview.title')}
                      </Text>
                      <Tag color={'info'} size={'small'} style={{ flex: 'none', margin: 0 }}>
                        {tierShortLabel(selectedTier)}
                      </Tag>
                    </Flexbox>
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none' }}>
                      <div aria-hidden="true" className={wizardStyles.moduleDots}>
                        {selectedPlanPreview.samples.map((s) => (
                          <span className={wizardStyles.moduleDot} data-on={s.enabled} key={s.key} />
                        ))}
                      </div>
                      <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                        {selectedPlanPreview.countBadge}
                      </Text>
                    </Flexbox>
                  </div>

                  <div className={wizardStyles.blueprintViewport}>
                    <div className={wizardStyles.visualSampleGrid}>
                      {selectedPlanPreview.samples.map((sample) => {
                        const unlockTip = !sample.enabled
                          ? t('wiz.preview.sample.unlockHint').replace('{tier}', tierShortLabel(sample.minTier))
                          : undefined;
                        return (
                          <button
                            className={wizardStyles.visualSampleCard}
                            data-enabled={sample.enabled}
                            data-sample-card={sample.key}
                            key={sample.key}
                            onClick={() => {
                              if (!sample.enabled) applyTierPreset(sample.minTier);
                            }}
                            title={unlockTip}
                            type="button"
                          >
                            <div className={wizardStyles.visualSampleThumb}>
                              <img
                                alt={sample.title}
                                src={sample.img}
                                style={{
                                  display: 'block',
                                  filter: sample.enabled ? 'none' : 'grayscale(0.85)',
                                  height: '100%',
                                  objectFit: 'contain',
                                  transition: 'filter 180ms ease, opacity 180ms ease',
                                  width: '100%',
                                }}
                              />
                            </div>
                            <Flexbox gap={4} style={{ flex: 1, minWidth: 0 }}>
                              <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} style={{ minWidth: 0 }}>
                                <Text ellipsis fontSize={12} style={{ minWidth: 0 }} weight={600}>
                                  {sample.title}
                                </Text>
                                <Motion.span
                                  animate={{ opacity: 1, scale: 1 }}
                                  className={wizardStyles.sampleStatusBadge}
                                  data-enabled={sample.enabled}
                                  initial={reducedMotion ? false : { opacity: 0.4, scale: 0.78 }}
                                  key={`${sample.key}-${sample.enabled ? 'on' : 'off'}`}
                                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                                >
                                  {sample.enabled ? <Check size={10} strokeWidth={2.5} /> : <Lock size={9} />}
                                </Motion.span>
                              </Flexbox>
                              <Text
                                ellipsis={{ rows: 2 }}
                                fontSize={11}
                                style={{ lineHeight: 1.35 }}
                                type={'secondary'}
                              >
                                {sample.detail}
                              </Text>
                            </Flexbox>
                          </button>
                        );
                      })}
                    </div>

                    <Motion.div
                      animate={{ opacity: 1, y: 0 }}
                      className={wizardStyles.blueprintSpec}
                      initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                      key={selectedTier}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    >
                      <div className={wizardStyles.blueprintSpecRow}>
                        <span aria-hidden="true" className={wizardStyles.blueprintSpecDot} />
                        <Text fontSize={11} style={{ lineHeight: 1.5 }} type={'secondary'}>
                          <strong style={{ color: 'var(--lobe-color-text)', fontWeight: 600 }}>
                            {t('wiz.preview.partsLabel')}{lang === 'en' ? ': ' : '：'}
                          </strong>
                          {selectedPlanPreview.parts}
                        </Text>
                      </div>
                      <div className={wizardStyles.blueprintSpecRow}>
                        <span aria-hidden="true" className={wizardStyles.blueprintSpecDot} />
                        <Text fontSize={11} style={{ lineHeight: 1.5 }} type={'secondary'}>
                          <strong style={{ color: 'var(--lobe-color-text)', fontWeight: 600 }}>
                            {t('wiz.preview.motionLabel')}{lang === 'en' ? ': ' : '：'}
                          </strong>
                          {selectedPlanPreview.motion}
                        </Text>
                      </div>
                    </Motion.div>
                  </div>
                </div>
              </div>

              <Flexbox align={'center'} className={wizardStyles.stageFooter} gap={12} horizontal justify={'space-between'} wrap={'wrap'}>
                <Flexbox align={'center'} gap={6} horizontal style={{ flex: '1 1 200px', minWidth: 0 }}>
                  <ScanSearch size={13} style={{ color: 'var(--lobe-color-primary)', flex: 'none' }} />
                  <Text fontSize={12} style={{ lineHeight: 1.4 }} type={'secondary'}>
                    {t('wiz.preview.freeAnalyze')}
                  </Text>
                </Flexbox>
                <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none', marginInlineStart: 'auto' }}>
                  <Button data-testid="wiz-cancel" onClick={reconfiguring ? () => setReconfiguring(false) : onCancel}>
                    {t('art.cancel')}
                  </Button>
                  <Button
                    data-testid="wiz-next-analyze"
                    icon={ScanSearch}
                    onClick={handleGoAnalyze}
                    variant={'primary'}
                  >
                    {t('wiz.analyzeBtn')}
                  </Button>
                </Flexbox>
              </Flexbox>
            </div>
          )}

          {/* STEP 2: Pre-Split Artwork Analysis & Custom Skip Checklist */}
          {stage === 'analyze' && (
            <div className={wizardStyles.stageShell} data-testid="wiz-analyze">
              {snap.analyzing ? (
                <>
                  <div className={wizardStyles.stageScroll}>
                    <SplitDissectionStage
                      elapsedSec={analyzeElapsedSec}
                      fill
                      plannedChips={selectedPlanPreview.caps}
                      sourceUrl={displaySourceUrl}
                    />
                  </div>
                  <Flexbox align={'center'} className={wizardStyles.stageFooter} gap={8} horizontal justify={'space-between'}>
                    <Text fontSize={12} type={'secondary'}>{t('wiz.analyzing')}</Text>
                    <Button
                      data-testid="wiz-back-config"
                      icon={ArrowLeft}
                      onClick={() => setConfigSubstep('config')}
                      size={'small'}
                    >
                      {t('wiz.backToConfig')}
                    </Button>
                  </Flexbox>
                </>
              ) : (
                <>
                  <div className={wizardStyles.stageScroll}>
                    {/* Lightweight, non-blocking Live2D suitability hint (piggybacked on the free Step 2 analysis) */}
                    {suitability && (
                      suitability.verdict === 'good' ? (
                        <div className={wizardStyles.suitabilityGood} data-testid="wiz-suitability-good">
                          <CheckCircle2 size={14} style={{ color: 'var(--lobe-color-success)', flex: 'none' }} />
                          <Text ellipsis fontSize={12} style={{ color: 'var(--lobe-color-success-text)' }} weight={500}>
                            {t('wiz.suit.good')}
                          </Text>
                        </div>
                      ) : (
                        <div
                          className={wizardStyles.suitabilityHint}
                          data-testid="wiz-suitability-hint"
                          data-verdict={suitability.verdict}
                        >
                          <Flexbox align={'center'} gap={6} horizontal>
                            <AlertTriangle
                              size={13}
                              style={{
                                color: 'var(--lobe-color-warning)',
                                flex: 'none',
                              }}
                            />
                            <Text fontSize={11} style={{ lineHeight: 1.45 }} type={'secondary'}>
                              {suitability.verdict === 'recommend' ? t('wiz.suit.recTitle') : t('wiz.suit.warnTitle')}
                            </Text>
                          </Flexbox>
                          {suitability.issues.length > 0 && (
                            <Flexbox gap={5} horizontal wrap={'wrap'}>
                              {suitability.issues.map((issue) => (
                                <span
                                  className={wizardStyles.issuePill}
                                  data-issue-code={issue.code}
                                  data-severity={issue.severity}
                                  key={issue.code}
                                  onMouseEnter={() => setHoveredIssueCode(issue.code)}
                                  onMouseLeave={() =>
                                    setHoveredIssueCode((cur) => (cur === issue.code ? null : cur))
                                  }
                                >
                                  <span>{issue.severity === 'high' ? '●' : '▲'}</span>
                                  <span>{issueLabelOf(issue)}</span>
                                </span>
                              ))}
                            </Flexbox>
                          )}
                        </div>
                      )
                    )}

                    {/* User-selectable 4-edge completion card (auto-selects detected top/left/right; bottom legs/shoes is opt-in) */}
                    {!snap.outpaint.applied && (
                      <div
                        className={wizardStyles.outpaintCard}
                        data-enabled={outpaintEnabled ? 'true' : 'false'}
                        data-testid="wiz-outpaint-toggle"
                        onMouseEnter={() => setHoverOutpaint(true)}
                        onMouseLeave={() => {
                          setHoverOutpaint(false);
                          setHoveredOutpaintEdge(null);
                        }}
                      >
                        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} wrap={'wrap'}>
                          <Flexbox align={'center'} gap={5} horizontal>
                            <Expand size={12} style={{ color: 'var(--lobe-color-primary)', flex: 'none' }} />
                            <Text fontSize={12} weight={600}>
                              {t('wiz.outpaint.title')}
                            </Text>
                          </Flexbox>
                          <Tag color={outpaintEnabled ? 'info' : 'default'} size={'small'}>
                            {outpaintExtraCredits !== undefined && outpaintExtraCredits > 0
                              ? t(outpaintEnabled ? 'wiz.outpaint.price' : 'wiz.outpaint.optional').replace(
                                  '{usd}',
                                  formatUsd(outpaintExtraCredits),
                                )
                              : t('wiz.outpaint.extraImage')}
                          </Tag>
                        </Flexbox>
                        <Text fontSize={11} style={{ lineHeight: 1.45 }} type={'secondary'}>
                          {detectedCroppedEdges.length > 0
                            ? t('wiz.outpaint.descDetected').replace('{edges}', formatCroppedEdges(detectedCroppedEdges))
                            : t('wiz.outpaint.desc')}
                        </Text>
                        <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                          {OUTPAINT_EDGE_ORDER.map((edge) => {
                            const checked = selectedOutpaintEdges.has(edge);
                            return (
                              <button
                                aria-pressed={checked}
                                className={wizardStyles.outpaintEdgePill}
                                data-checked={checked ? 'true' : 'false'}
                                data-testid={`wiz-outpaint-edge-${edge}`}
                                key={edge}
                                onClick={() => toggleOutpaintEdge(edge)}
                                onMouseEnter={() => setHoveredOutpaintEdge(edge)}
                                onMouseLeave={() => setHoveredOutpaintEdge((cur) => (cur === edge ? null : cur))}
                                type="button"
                              >
                                {checked ? <Check size={11} strokeWidth={2.75} /> : null}
                                <span>{t(`wiz.outpaint.edgeHint.${edge}`)}</span>
                              </button>
                            );
                          })}
                        </Flexbox>
                      </div>
                    )}

                    {/* Top summary bar (tier is chosen in Step 1; user can go Back to change tier) */}
                    <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                      <Text fontSize={12} type={'secondary'}>
                        {t('wiz.analyzeSummary')
                          .replace('{present}', String(presentGroups.length + customExtras.length))
                          .replace('{absent}', String(absentGroups.length))}
                      </Text>
                    </Flexbox>

                    {/* Section A: Detected Artwork Parts (grouped as cards) */}
                    <div className={wizardStyles.sectionCard}>
                      <Flexbox align={'center'} gap={6} horizontal justify={'space-between'} wrap={'wrap'}>
                        <Text fontSize={12} weight={600}>{t('wiz.group.artwork')}</Text>
                      </Flexbox>
                      <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                        <span
                          style={{
                            alignItems: 'center',
                            background: 'var(--lobe-color-bg-container)',
                            border: '1px solid var(--lobe-color-border-secondary)',
                            borderRadius: 6,
                            color: 'var(--lobe-color-text-secondary)',
                            display: 'inline-flex',
                            fontSize: 11,
                            gap: 4,
                            padding: '2px 8px',
                          }}
                        >
                          <Lock size={10} />
                          {t('wiz.coreLocked')}
                        </span>
                      </Flexbox>

                      {(headHairPresentGroups.length > 0 ||
                        headExtras.length > 0 ||
                        bodyOutfitPresentGroups.length > 0 ||
                        bodyExtras.length > 0) && (
                        <div className={wizardStyles.subCardGrid}>
                          {(headHairPresentGroups.length > 0 || headExtras.length > 0) && (
                            <div className={wizardStyles.subCard} data-part-card="head-hair">
                              <Flexbox align={'center'} horizontal justify={'space-between'}>
                                <Text fontSize={11} type={'secondary'} weight={600}>
                                  {t('wiz.subGroup.headHair')}
                                </Text>
                                <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                                  {headHairPresentGroups.filter((g) => enabledGroups.has(g.key)).length +
                                    headExtras.filter((e) => enabledExtras.has(e.id)).length}{' '}
                                  / {headHairPresentGroups.length + headExtras.length}
                                </Text>
                              </Flexbox>
                              <Flexbox gap={5} horizontal wrap={'wrap'}>
                                {headHairPresentGroups.map((g) => {
                                  const checked = enabledGroups.has(g.key);
                                  const label = lang === 'zh' ? g.nameZh : g.name;
                                  return (
                                    <button
                                      aria-pressed={checked}
                                      data-plan-group={g.key}
                                      key={g.key}
                                      onClick={() => toggleGroup(g.key)}
                                      onMouseEnter={() => setHoveredKey(g.key)}
                                      onMouseLeave={() => setHoveredKey((cur) => (cur === g.key ? null : cur))}
                                      style={{ ...chipStyle(checked, hoveredKey === g.key), fontSize: 11, padding: '2px 8px' }}
                                      type="button"
                                    >
                                      {checked ? <Check size={11} /> : null}
                                      <span>{label}</span>
                                    </button>
                                  );
                                })}
                                {headExtras.map((e) => {
                                  const checked = enabledExtras.has(e.id);
                                  const label = lang === 'zh' ? (e.nameZh || e.name) : (e.name || e.nameZh);
                                  return (
                                    <button
                                      aria-pressed={checked}
                                      data-plan-extra={e.id}
                                      key={e.id}
                                      onClick={() => toggleExtraId(e.id)}
                                      onMouseEnter={() => setHoveredKey(e.id)}
                                      onMouseLeave={() => setHoveredKey((cur) => (cur === e.id ? null : cur))}
                                      style={{ ...chipStyle(checked, hoveredKey === e.id), fontSize: 11, padding: '2px 8px' }}
                                      type="button"
                                    >
                                      {checked ? <Check size={11} /> : null}
                                      <span>{label}</span>
                                    </button>
                                  );
                                })}
                              </Flexbox>
                            </div>
                          )}

                          {(bodyOutfitPresentGroups.length > 0 || bodyExtras.length > 0) && (
                            <div className={wizardStyles.subCard} data-part-card="body-outfit">
                              <Flexbox align={'center'} horizontal justify={'space-between'}>
                                <Text fontSize={11} type={'secondary'} weight={600}>
                                  {t('wiz.subGroup.bodyOutfit')}
                                </Text>
                                <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                                  {bodyOutfitPresentGroups.filter((g) => enabledGroups.has(g.key)).length +
                                    bodyExtras.filter((e) => enabledExtras.has(e.id)).length}{' '}
                                  / {bodyOutfitPresentGroups.length + bodyExtras.length}
                                </Text>
                              </Flexbox>
                              <Flexbox gap={5} horizontal wrap={'wrap'}>
                                {bodyOutfitPresentGroups.map((g) => {
                                  const checked = enabledGroups.has(g.key);
                                  const label = lang === 'zh' ? g.nameZh : g.name;
                                  return (
                                    <button
                                      aria-pressed={checked}
                                      data-plan-group={g.key}
                                      key={g.key}
                                      onClick={() => toggleGroup(g.key)}
                                      onMouseEnter={() => setHoveredKey(g.key)}
                                      onMouseLeave={() => setHoveredKey((cur) => (cur === g.key ? null : cur))}
                                      style={{ ...chipStyle(checked, hoveredKey === g.key), fontSize: 11, padding: '2px 8px' }}
                                      type="button"
                                    >
                                      {checked ? <Check size={11} /> : null}
                                      <span>{label}</span>
                                    </button>
                                  );
                                })}
                                {bodyExtras.map((e) => {
                                  const checked = enabledExtras.has(e.id);
                                  const label = lang === 'zh' ? (e.nameZh || e.name) : (e.name || e.nameZh);
                                  return (
                                    <button
                                      aria-pressed={checked}
                                      data-plan-extra={e.id}
                                      key={e.id}
                                      onClick={() => toggleExtraId(e.id)}
                                      onMouseEnter={() => setHoveredKey(e.id)}
                                      onMouseLeave={() => setHoveredKey((cur) => (cur === e.id ? null : cur))}
                                      style={{ ...chipStyle(checked, hoveredKey === e.id), fontSize: 11, padding: '2px 8px' }}
                                      type="button"
                                    >
                                      {checked ? <Check size={11} /> : null}
                                      <span>{label}</span>
                                    </button>
                                  );
                                })}
                              </Flexbox>
                            </div>
                          )}
                        </div>
                      )}

                      {absentGroups.length > 0 && (
                        <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                          <Text fontSize={11} style={{ color: 'var(--lobe-color-text-quaternary)' }}>
                            {t('wiz.subGroup.absent')}：
                          </Text>
                          {absentGroups.map((g) => {
                            const forced = enabledGroups.has(g.key);
                            const label = lang === 'zh' ? g.nameZh : g.name;
                            return (
                              <button
                                aria-pressed={forced}
                                data-plan-absent={g.key}
                                key={g.key}
                                onClick={() => toggleGroup(g.key)}
                                style={{
                                  alignItems: 'center',
                                  background: forced ? 'var(--lobe-color-primary-bg)' : 'transparent',
                                  border: `1px ${forced ? 'solid' : 'dashed'} ${
                                    forced ? 'var(--lobe-color-primary-border)' : 'var(--lobe-color-border-secondary)'
                                  }`,
                                  borderRadius: 6,
                                  color: forced ? 'inherit' : 'var(--lobe-color-text-tertiary)',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  fontSize: 11,
                                  gap: 4,
                                  padding: '2px 7px',
                                  transition: 'border-color 120ms ease, background-color 120ms ease, color 120ms ease',
                                }}
                                title={t('wiz.absentForceHint')}
                                type="button"
                              >
                                {forced ? <Check size={10} /> : <Plus size={10} />}
                                <span>{label}</span>
                              </button>
                            );
                          })}
                        </Flexbox>
                      )}
                    </div>

                    {/* Section B: Zero-Cost Structural Subdivisions (card + 2-col grid) */}
                    <div className={wizardStyles.sectionCard}>
                      <Flexbox align={'center'} horizontal justify={'space-between'}>
                        <Text fontSize={12} weight={600}>{t('wiz.group.subdivision')}</Text>
                        <Tag size={'small'}>{t('wiz.zeroCostTag')}</Tag>
                      </Flexbox>
                      <div className={wizardStyles.subGrid}>
                        {(
                          [
                            'eyes',
                            'mouth',
                            'fineHair',
                            'arms',
                            'legs',
                            'skirt',
                          ] as (keyof SplitSubdivisionOptions)[]
                        ).map((key) => {
                          const checked = !!subdivisions[key];
                          return (
                            <button
                              aria-pressed={checked}
                              data-plan-sub={key}
                              key={key}
                              onClick={() => setSubdivisions((prev) => ({ ...prev, [key]: !prev[key] }))}
                              style={{ ...chipStyle(checked), fontSize: 11, justifyContent: 'flex-start', padding: '4px 8px', width: '100%' }}
                              type="button"
                            >
                              {checked ? <Check size={11} style={{ flex: 'none' }} /> : null}
                              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {t(`wiz.sub.${key}`)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Section C: Optional Non-Artwork Expression Closeups (card + 2 sub-cards) */}
                    {exprChoices.length > 0 && (
                      <div className={wizardStyles.sectionCard}>
                        <Flexbox align={'center'} horizontal justify={'space-between'}>
                          <Text fontSize={12} weight={600}>{t('wiz.group.expressions')}</Text>
                          <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                            {enabledExprs.size} / {exprChoices.length}
                          </Text>
                        </Flexbox>

                        <div className={wizardStyles.subCardGridExpr}>
                          {eyeFaceExprChoices.length > 0 && (
                            <div className={wizardStyles.subCard} data-expr-card="eye-face">
                              <Flexbox align={'center'} horizontal justify={'space-between'}>
                                <Text fontSize={11} type={'secondary'} weight={600}>
                                  {t('wiz.exprGroup.eyeFace')}
                                </Text>
                                <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                                  {eyeFaceExprChoices.filter((id) => enabledExprs.has(id)).length} / {eyeFaceExprChoices.length}
                                </Text>
                              </Flexbox>
                              <Flexbox gap={5} horizontal wrap={'wrap'}>
                                {eyeFaceExprChoices.map((id) => {
                                  const checked = enabledExprs.has(id);
                                  return (
                                    <button
                                      aria-pressed={checked}
                                      data-plan-expr={id}
                                      key={id}
                                      onClick={() => toggleExprId(id)}
                                      style={{ ...chipStyle(checked), fontSize: 11, padding: '2px 8px' }}
                                      type="button"
                                    >
                                      {checked ? <Check size={11} /> : null}
                                      <span>{t(`layer.${id}`)}</span>
                                    </button>
                                  );
                                })}
                              </Flexbox>
                            </div>
                          )}

                          {mouthExprChoices.length > 0 && (
                            <div className={wizardStyles.subCard} data-expr-card="mouth">
                              <Flexbox align={'center'} horizontal justify={'space-between'}>
                                <Text fontSize={11} type={'secondary'} weight={600}>
                                  {t('wiz.exprGroup.mouth')}
                                </Text>
                                <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                                  {mouthExprChoices.filter((id) => enabledExprs.has(id)).length} / {mouthExprChoices.length}
                                </Text>
                              </Flexbox>
                              <Flexbox gap={5} horizontal wrap={'wrap'}>
                                {mouthExprChoices.map((id) => {
                                  const checked = enabledExprs.has(id);
                                  return (
                                    <button
                                      aria-pressed={checked}
                                      data-plan-expr={id}
                                      key={id}
                                      onClick={() => toggleExprId(id)}
                                      style={{ ...chipStyle(checked), fontSize: 11, padding: '2px 8px' }}
                                      type="button"
                                    >
                                      {checked ? <Check size={11} /> : null}
                                      <span>{t(`layer.${id}`)}</span>
                                    </button>
                                  );
                                })}
                              </Flexbox>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Clear reassurance: non-artwork FX overlays are never auto-split */}
                    <Text fontSize={11} style={{ lineHeight: 1.5 }} type={'secondary'}>
                      {t('wiz.fxEditorNote')}
                    </Text>

                    {/* Low balance hint */}
                    {showLowBalanceHint && account.lobehubUrl && (
                      <Flexbox align={'center'} gap={6} horizontal wrap={'wrap'}>
                        <Text fontSize={12} type={'warning'}>
                          {t('billing.lowBalanceWarn').replace('{balance}', formatBalanceUsd(availableUsd!))}
                        </Text>
                        <a
                          href={billing.plan.toLowerCase() === 'free' ? plansUrl(account.lobehubUrl) : creditsUrl(account.lobehubUrl)}
                          rel="noreferrer"
                          style={{ fontSize: 12 }}
                          target="_blank"
                        >
                          {billing.plan.toLowerCase() === 'free' ? t('billing.goPlansShort') : t('wb.topUp')}
                        </a>
                      </Flexbox>
                    )}
                  </div>

                  {/* Footer */}
                  <Flexbox align={'center'} className={wizardStyles.stageFooter} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                    <Text fontSize={12} type={'secondary'}>
                      {selectedCredits !== undefined && selectedCredits > 0
                        ? t('wiz.costSummary')
                            .replace('{usd}', formatUsd(selectedCredits))
                            .replace('{credits}', formatCredits(selectedCredits))
                        : t('wiz.nbTier.count').replace('{n}', String(plannedNbLayerIds.length))}
                    </Text>
                    <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none', marginInlineStart: 'auto' }}>
                      <Button
                        data-testid="wiz-back-config"
                        icon={ArrowLeft}
                        onClick={() => setConfigSubstep('config')}
                      >
                        {t('wiz.backToConfig')}
                      </Button>
                      <Button
                        data-testid="wiz-start"
                        icon={Sparkles}
                        onClick={handleStartWithPlan}
                        variant={'primary'}
                      >
                        {t('wiz.startWithPlan')}
                      </Button>
                    </Flexbox>
                  </Flexbox>
                </>
              )}
            </div>
          )}

          {/* STEP 3: Running Split */}
          {stage === 'running' && (
            <div className={wizardStyles.stageShell} data-testid="wiz-running">
              {!!billingError && (
                <CreditNotice error={billingError} onRetry={handleRetryFailed} requiredUsd={requiredUsd} wb={wb} />
              )}

              {snap.outpaint.status === 'running' && (
                <Flexbox
                  data-testid="wiz-outpaint-running"
                  gap={8}
                  style={{
                    border: '1px solid var(--lobe-color-primary-border)',
                    borderRadius: 10,
                    flex: 'none',
                    padding: 12,
                  }}
                >
                  <Flexbox align={'center'} gap={8} horizontal justify={'space-between'}>
                    <Flexbox align={'center'} gap={6} horizontal>
                      <Loader2 className="spin" size={15} />
                      <Text fontSize={13} weight={600}>
                        {t('wiz.outpaint.progressTitle').replace('{edges}', formatCroppedEdges(snap.outpaint.edges))}
                      </Text>
                    </Flexbox>
                    <Text fontSize={12} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                      {t('wiz.elapsed').replace('{s}', String(outpaintElapsedSec))}
                    </Text>
                  </Flexbox>
                  <Text fontSize={12} type={'secondary'}>
                    {t(`wiz.outpaint.stage.${snap.outpaint.stage}`)}
                  </Text>
                  <ShimmerProgressBar
                    done={false}
                    percent={OUTPAINT_STAGE_PROGRESS[snap.outpaint.stage] ?? 14}
                  />
                </Flexbox>
              )}

              {snap.outpaint.status === 'done' && snap.outpaint.applied && (
                <Flexbox
                  align={'center'}
                  data-testid="wiz-outpaint-done"
                  gap={6}
                  horizontal
                  style={{
                    background: 'var(--lobe-color-success-bg)',
                    border: '1px solid var(--lobe-color-success-border)',
                    borderRadius: 8,
                    flex: 'none',
                    padding: '6px 12px',
                  }}
                >
                  <CheckCircle2 size={14} style={{ color: 'var(--lobe-color-success)', flex: 'none' }} />
                  <Text fontSize={12} style={{ color: 'var(--lobe-color-success-text)' }} weight={500}>
                    {t('wiz.outpaint.doneBadge').replace('{edges}', formatCroppedEdges(snap.outpaint.edges))}
                  </Text>
                </Flexbox>
              )}

              <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} style={{ flex: 'none' }}>
                <Flexbox align={'center'} gap={6} horizontal>
                  <Loader2 className="spin" size={15} />
                  <Text fontSize={13} weight={600}>
                    {t('wiz.progress.layers')
                      .replace('{done}', String(nbDoneCount))
                      .replace('{total}', String(snap.layers.length))}
                  </Text>
                </Flexbox>
                <Text fontSize={12} type={'secondary'}>{t('sp.stopNote')}</Text>
              </Flexbox>
              <div style={{ flex: 'none' }}>
                <ShimmerProgressBar
                  done={false}
                  percent={snap.layers.length ? Math.max(4, Math.round((nbDoneCount / snap.layers.length) * 100)) : 8}
                />
              </div>
              <div className={wizardStyles.layerGrid}>
                {snap.layers.map((l) => (
                  <LayerChip key={l.id} lang={lang} layer={l} onPreview={setPreviewId} />
                ))}
              </div>

              <Flexbox align={'center'} className={wizardStyles.stageFooter} gap={8} horizontal justify={'space-between'}>
                <Button data-testid="wiz-stop" icon={Square} onClick={() => session.stop()}>
                  {t('wiz.stop')}
                </Button>
                <Button data-testid="wiz-background" icon={ArrowRight} onClick={() => onEnterEditor('split')} variant={'primary'}>
                  {t('wiz.continueInEditor')}
                </Button>
              </Flexbox>
            </div>
          )}

          {/* STEP 4: Done */}
          {stage === 'done' && (
            <div className={wizardStyles.stageShell} data-testid="wiz-done">
              {!!billingError && (
                <CreditNotice error={billingError} onRetry={handleRetryFailed} requiredUsd={requiredUsd} wb={wb} />
              )}

              <Flexbox
                gap={8}
                style={{
                  background: hasFailures ? 'var(--lobe-color-warning-bg)' : 'var(--lobe-color-success-bg)',
                  border: `1px solid ${hasFailures ? 'var(--lobe-color-warning-border)' : 'var(--lobe-color-success-border)'}`,
                  borderRadius: 10,
                  flex: 'none',
                  padding: 12,
                }}
              >
                <Flexbox align={'center'} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                  <Flexbox align={'center'} gap={6} horizontal>
                    {hasFailures ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
                    <Text fontSize={14} weight={600}>
                      {hasFailures
                        ? t('wiz.doneWithErrors')
                        : t('wiz.doneTitle').replace('{n}', String(totalResultCount))}
                    </Text>
                  </Flexbox>
                  {snap.qa && (
                    <Tooltip
                      title={t('sp.qa.tip')
                        .replace('{l1}', snap.qa.meanL1.toFixed(1))
                        .replace('{hole}', (snap.qa.holeRatio * 100).toFixed(1))}
                    >
                      <Tag color={snap.qa.passed ? 'success' : 'warning'} size={'small'}>
                        {t(snap.qa.passed ? 'sp.qa.pass' : 'sp.qa.warn')
                          .replace('{psnr}', Number.isFinite(snap.qa.psnr) ? snap.qa.psnr.toFixed(1) : '∞')
                          .replace('{iou}', Math.round(snap.qa.fgIoU * 100).toString())}
                      </Tag>
                    </Tooltip>
                  )}
                </Flexbox>
                {snap.outpaint.status === 'error' && snap.outpaint.error && (
                  <Text fontSize={12} type={'danger'}>{snap.outpaint.error}</Text>
                )}
                {hasFailures && (
                  <Flexbox horizontal>
                    <Button data-testid="wiz-retry-failed" icon={RefreshCw} onClick={handleRetryFailed} size={'small'}>
                      {t('wiz.retryFailed')}
                    </Button>
                  </Flexbox>
                )}
              </Flexbox>

              {previewItems.length > 1 && (
                <div style={{ display: 'flex', flex: 1, flexDirection: 'column', gap: 6, minHeight: 0 }}>
                  <Text fontSize={12} style={{ flex: 'none' }} type={'secondary'} weight={600}>
                    {t('wiz.resultLayers')} · {previewItems.length - 1}
                  </Text>
                  <div className={wizardStyles.layerGrid}>
                    {previewItems.slice(1).map((item) => (
                      <Flexbox align={'center'} gap={3} key={item.id}>
                        <PreviewThumbButton
                          className={styles.checker}
                          iconSize={14}
                          label={item.label}
                          onClick={() => setPreviewId(item.id)}
                          style={{ borderRadius: 6, height: 54, width: '100%' }}
                        >
                          <img alt={item.label} src={item.src} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
                        </PreviewThumbButton>
                        <Text ellipsis fontSize={11} style={{ maxWidth: '100%', textAlign: 'center' }} type={'secondary'}>
                          {item.label}
                        </Text>
                      </Flexbox>
                    ))}
                  </div>
                </div>
              )}

              <Text fontSize={12} style={{ flex: 'none' }} type={'secondary'}>{t('wiz.doneHint')}</Text>

              <Flexbox align={'center'} className={wizardStyles.stageFooter} gap={8} horizontal justify={'space-between'} wrap={'wrap'}>
                <Button
                  data-testid="wiz-reconfigure"
                  icon={RefreshCw}
                  onClick={() => {
                    setConfigSubstep('config');
                    setReconfiguring(true);
                  }}
                  size={'small'}
                  variant={'text'}
                >
                  {t('wiz.changeMode')}
                </Button>
                <Flexbox align={'center'} gap={8} horizontal style={{ flex: 'none', marginInlineStart: 'auto' }}>
                  <Button
                    data-testid="wiz-enter-refine"
                    disabled={!hasAnyResult}
                    icon={SlidersHorizontal}
                    onClick={() => onEnterEditor('split')}
                  >
                    {t('wiz.enterRefine')}
                  </Button>
                  <Button
                    data-testid="wiz-enter-editor"
                    disabled={!hasAnyResult}
                    icon={Layers}
                    onClick={() => onEnterEditor('control')}
                    variant={'primary'}
                  >
                    {t('wiz.enterEditor')}
                  </Button>
                </Flexbox>
              </Flexbox>
            </div>
          )}
        </div>
      </div>

      <LayerPreviewModal activeId={previewId} items={previewItems} onSelect={setPreviewId} />
    </div>
  );
}

function LayerChip({ lang, layer, onPreview }: { lang: string; layer: SplitLayerState; onPreview: (id: string) => void }) {
  const label = layerDisplayLabel(layer, lang);
  return (
    <Flexbox
      align={'center'}
      data-wiz-layer={layer.id}
      gap={3}
      style={{
        border: '1px solid var(--lobe-color-border-secondary)',
        borderRadius: 8,
        padding: 4,
      }}
    >
      {layer.thumb ? (
        <PreviewThumbButton
          className={styles.checker}
          iconSize={13}
          label={label}
          onClick={() => onPreview(layer.id)}
          style={{ borderRadius: 5, height: 52, width: '100%' }}
        >
          <img alt={label} src={layer.thumb} style={{ display: 'block', height: '100%', objectFit: 'contain', width: '100%' }} />
        </PreviewThumbButton>
      ) : (
        <Flexbox
          align={'center'}
          className={styles.checker}
          justify={'center'}
          style={{
            borderRadius: 5,
            height: 52,
            width: '100%',
          }}
        >
          {layer.status === 'running' ? (
            <Loader2 className="spin" size={15} />
          ) : layer.status === 'queued' ? (
            <Clock size={14} style={{ opacity: 0.55 }} />
          ) : layer.status === 'error' ? (
            <AlertTriangle size={14} style={{ color: 'var(--lobe-color-error)' }} />
          ) : null}
        </Flexbox>
      )}
      <Text ellipsis fontSize={11} style={{ maxWidth: '100%' }} type={layer.status === 'error' ? 'danger' : 'secondary'}>
        {label}
      </Text>
    </Flexbox>
  );
}

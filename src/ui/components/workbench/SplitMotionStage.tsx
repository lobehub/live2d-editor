import { createStaticStyles, Flexbox, Tag, Text } from '@lobehub/ui';
import { Check, Layers } from 'lucide-react';
import { useEffect, useState } from 'react';

import { t } from '../../i18n.ts';
import type { BackboneStage } from '../../splitSession.ts';

const motionStyles = createStaticStyles(({ css, cssVar }) => ({
  // ---- Left artwork optical scan overlay ----
  artworkOverlay: css`
    pointer-events: none;
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: 12px;
  `,
  scanBeam: css`
    position: absolute;
    inset-inline: 0;
    top: 0;
    height: 36%;
    background: linear-gradient(
      180deg,
      transparent 0%,
      color-mix(in srgb, ${cssVar.colorPrimary} 14%, transparent) 78%,
      color-mix(in srgb, ${cssVar.colorPrimary} 38%, transparent) 97%,
      ${cssVar.colorPrimary} 100%
    );
    border-block-end: 1.5px solid ${cssVar.colorPrimary};
    box-shadow: 0 4px 18px color-mix(in srgb, ${cssVar.colorPrimary} 35%, transparent);
    transform: translateY(-100%);
    animation: l2d-scan-beam 3.1s cubic-bezier(0.4, 0, 0.2, 1) infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
      opacity: 0.25;
      transform: translateY(45%);
    }

    @keyframes l2d-scan-beam {
      0% {
        transform: translateY(-100%);
        opacity: 0;
      }
      12% {
        opacity: 1;
      }
      88% {
        opacity: 1;
      }
      100% {
        transform: translateY(290%);
        opacity: 0;
      }
    }
  `,
  corner: css`
    position: absolute;
    width: 12px;
    height: 12px;
    border-color: color-mix(in srgb, ${cssVar.colorPrimary} 70%, transparent);
    border-style: solid;
    border-width: 0;
  `,
  cornerTL: css`
    top: 8px;
    left: 8px;
    border-top-width: 1.5px;
    border-left-width: 1.5px;
    border-top-left-radius: 3px;
  `,
  cornerTR: css`
    top: 8px;
    right: 8px;
    border-top-width: 1.5px;
    border-right-width: 1.5px;
    border-top-right-radius: 3px;
  `,
  cornerBL: css`
    bottom: 8px;
    left: 8px;
    border-bottom-width: 1.5px;
    border-left-width: 1.5px;
    border-bottom-left-radius: 3px;
  `,
  cornerBR: css`
    bottom: 8px;
    right: 8px;
    border-bottom-width: 1.5px;
    border-right-width: 1.5px;
    border-bottom-right-radius: 3px;
  `,
  reticle: css`
    position: absolute;
    border: 1.5px dashed color-mix(in srgb, ${cssVar.colorPrimary} 75%, transparent);
    border-radius: 6px;
    background: color-mix(in srgb, ${cssVar.colorPrimary} 10%, transparent);
    opacity: 0;
    animation: l2d-reticle-pulse 3.1s ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
      opacity: 0.35;
    }

    @keyframes l2d-reticle-pulse {
      0%,
      100% {
        opacity: 0;
        transform: scale(0.97);
      }
      22%,
      44% {
        opacity: 0.85;
        transform: scale(1);
      }
      65% {
        opacity: 0;
        transform: scale(1.01);
      }
    }
  `,
  sliceRail: css`
    position: absolute;
    inset-block: 14%;
    inset-inline-end: 8px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    width: 10px;
  `,
  sliceTick: css`
    height: 2px;
    border-radius: 999px;
    background: color-mix(in srgb, ${cssVar.colorPrimary} 65%, transparent);
    animation: l2d-tick-pulse 2.2s ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
      opacity: 0.5;
    }

    @keyframes l2d-tick-pulse {
      0%,
      100% {
        opacity: 0.22;
        transform: scaleX(0.6);
      }
      50% {
        opacity: 0.95;
        transform: scaleX(1);
      }
    }
  `,

  // ---- Right-column exploded Live2D dissection stage ----
  stageCard: css`
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;
    background: ${cssVar.colorBgContainer};
  `,
  stageCardFill: css`
    flex: 1 0 auto;
  `,
  viewport: css`
    position: relative;
    display: flex;
    flex: none;
    flex-direction: column;
    justify-content: center;
    overflow: hidden;
    padding: 18px 16px;
    background:
      radial-gradient(
        circle at 28% 50%,
        color-mix(in srgb, ${cssVar.colorPrimary} 10%, transparent) 0%,
        transparent 62%
      ),
      radial-gradient(${cssVar.colorFillSecondary} 1px, transparent 1px),
      ${cssVar.colorFillQuaternary};
    background-size: 100% 100%, 16px 16px, 100% 100%;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
  viewportFill: css`
    flex: 1 0 auto;
    min-height: 196px;
    padding: 20px 18px;
  `,
  stackWrap: css`
    position: relative;
    flex: 0 0 184px;
    height: 174px;
    perspective: 720px;
  `,
  stackWrapCompact: css`
    flex: 0 0 156px;
    height: 132px;
  `,
  stackPivot: css`
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    transform-style: preserve-3d;
  `,
  layerCard: css`
    position: absolute;
    width: 86px;
    height: 118px;
    overflow: hidden;
    border-radius: 9px;
    border: 1px solid color-mix(in srgb, ${cssVar.colorBorder} 70%, transparent);
    background: color-mix(in srgb, ${cssVar.colorBgElevated} 52%, transparent);
    backdrop-filter: blur(2px);
    box-shadow: ${cssVar.boxShadowSecondary};
    transform-origin: center center;
    will-change: transform, opacity;
    transition: border-color 240ms ease;

    &[data-active='true'] {
      border-color: ${cssVar.colorPrimary};
      box-shadow:
        ${cssVar.boxShadowSecondary},
        0 0 0 1px color-mix(in srgb, ${cssVar.colorPrimary} 45%, transparent);
    }

    &::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(
        125deg,
        transparent 25%,
        color-mix(in srgb, ${cssVar.colorPrimary} 22%, transparent) 50%,
        transparent 75%
      );
      transform: translateX(-120%);
      animation: l2d-layer-sheen 3.6s ease-in-out infinite;
    }

    @media (prefers-reduced-motion: reduce) {
      animation: none !important;
      &::after {
        animation: none;
        opacity: 0;
      }
    }

    @keyframes l2d-layer-sheen {
      0%,
      55% {
        transform: translateX(-120%);
      }
      100% {
        transform: translateX(140%);
      }
    }
  `,
  layerCardCompact: css`
    width: 68px;
    height: 92px;
  `,
  layerFloat0: css`
    animation: l2d-float-0 4.2s ease-in-out infinite;
    @keyframes l2d-float-0 {
      0%,
      100% {
        transform: translate3d(-34px, 11px, -36px) rotateX(10deg) rotateY(-20deg) scale(0.92);
      }
      50% {
        transform: translate3d(-44px, 14px, -48px) rotateX(12deg) rotateY(-22deg) scale(0.91);
      }
    }
  `,
  layerFloat1: css`
    animation: l2d-float-1 4.2s ease-in-out infinite;
    @keyframes l2d-float-1 {
      0%,
      100% {
        transform: translate3d(-11px, 3px, -12px) rotateX(10deg) rotateY(-20deg) scale(0.95);
      }
      50% {
        transform: translate3d(-15px, 4px, -16px) rotateX(12deg) rotateY(-22deg) scale(0.95);
      }
    }
  `,
  layerFloat2: css`
    animation: l2d-float-2 4.2s ease-in-out infinite;
    @keyframes l2d-float-2 {
      0%,
      100% {
        transform: translate3d(12px, -4px, 12px) rotateX(10deg) rotateY(-20deg) scale(0.98);
      }
      50% {
        transform: translate3d(17px, -6px, 16px) rotateX(12deg) rotateY(-22deg) scale(0.99);
      }
    }
  `,
  layerFloat3: css`
    animation: l2d-float-3 4.2s ease-in-out infinite;
    @keyframes l2d-float-3 {
      0%,
      100% {
        transform: translate3d(34px, -11px, 36px) rotateX(10deg) rotateY(-20deg) scale(1);
      }
      50% {
        transform: translate3d(44px, -15px, 48px) rotateX(12deg) rotateY(-22deg) scale(1.02);
      }
    }
  `,
  layerAssemble0: css`
    transform: translate3d(-10px, 3px, -10px) rotateX(8deg) rotateY(-12deg) scale(0.96);
    transition: transform 600ms ease;
  `,
  layerAssemble1: css`
    transform: translate3d(-3px, 1px, -3px) rotateX(8deg) rotateY(-12deg) scale(0.98);
    transition: transform 600ms ease;
  `,
  layerAssemble2: css`
    transform: translate3d(4px, -1px, 4px) rotateX(8deg) rotateY(-12deg) scale(0.99);
    transition: transform 600ms ease;
  `,
  layerAssemble3: css`
    transform: translate3d(11px, -3px, 11px) rotateX(8deg) rotateY(-12deg) scale(1);
    transition: transform 600ms ease;
  `,
  layerBadge: css`
    position: absolute;
    inset-block-end: 4px;
    inset-inline: 4px;
    padding: 2px 4px;
    font-size: 9px;
    font-weight: 600;
    line-height: 1.35;
    text-align: center;
    color: ${cssVar.colorText};
    background: color-mix(in srgb, ${cssVar.colorBgContainer} 88%, transparent);
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 4px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  `,
  layerRow: css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 7px;
    border: 1px solid transparent;
    background: color-mix(in srgb, ${cssVar.colorBgContainer} 60%, transparent);
    transition: border-color 220ms ease, background-color 220ms ease;

    &[data-active='true'] {
      border-color: color-mix(in srgb, ${cssVar.colorPrimary} 45%, transparent);
      background: color-mix(in srgb, ${cssVar.colorPrimary} 10%, ${cssVar.colorBgContainer});
    }
  `,
  pulseDot: css`
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: ${cssVar.colorPrimary};
    flex: none;
    animation: l2d-dot-pulse 1.4s ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }

    @keyframes l2d-dot-pulse {
      0%,
      100% {
        opacity: 0.45;
        transform: scale(0.85);
      }
      50% {
        opacity: 1;
        transform: scale(1.2);
      }
    }
  `,
  idleDot: css`
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: ${cssVar.colorBorder};
    flex: none;
  `,
  shimmerBar: css`
    position: relative;
    overflow: hidden;
    height: 6px;
    width: 100%;
    border-radius: 999px;
    background: ${cssVar.colorFillTertiary};
  `,
  shimmerFill: css`
    position: relative;
    height: 100%;
    width: 100%;
    border-radius: 999px;
    transform-origin: left center;
    transition: transform 280ms ease;
    overflow: hidden;

    &[data-running='true']::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(
        90deg,
        transparent 0%,
        color-mix(in srgb, ${cssVar.colorTextLightSolid} 36%, transparent) 50%,
        transparent 100%
      );
      animation: l2d-bar-shimmer 1.8s ease-in-out infinite;
    }

    @media (prefers-reduced-motion: reduce) {
      &[data-running='true']::after {
        animation: none;
        opacity: 0;
      }
    }

    @keyframes l2d-bar-shimmer {
      0% {
        transform: translateX(-100%);
      }
      100% {
        transform: translateX(100%);
      }
    }
  `,
  stepDotDone: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    border-radius: 999px;
    background: color-mix(in srgb, ${cssVar.colorSuccess} 18%, transparent);
    color: ${cssVar.colorSuccess};
    flex: none;
  `,
  stepDotActive: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    border-radius: 999px;
    background: color-mix(in srgb, ${cssVar.colorPrimary} 18%, transparent);
    flex: none;
  `,
  stepDotIdle: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    border-radius: 999px;
    background: ${cssVar.colorFillTertiary};
    flex: none;
  `,
  skeletonPill: css`
    height: 26px;
    border-radius: 7px;
    background: linear-gradient(
      90deg,
      ${cssVar.colorFillQuaternary} 25%,
      ${cssVar.colorFillTertiary} 50%,
      ${cssVar.colorFillQuaternary} 75%
    );
    background-size: 200% 100%;
    animation: l2d-skel 1.6s ease-in-out infinite;

    @media (prefers-reduced-motion: reduce) {
      animation: none;
    }

    @keyframes l2d-skel {
      0% {
        background-position: 200% 0;
      }
      100% {
        background-position: -200% 0;
      }
    }
  `,
}));

interface LayerSpec {
  clipStyle: React.CSSProperties;
  key: 'back' | 'body' | 'face' | 'front';
  zLabel: string;
}

const LAYER_SPECS: LayerSpec[] = [
  {
    clipStyle: {
      filter: 'saturate(0.7) brightness(0.88)',
      maskImage: 'linear-gradient(180deg, currentColor 0%, color-mix(in srgb, currentColor 76%, transparent) 100%)',
      opacity: 0.78,
    },
    key: 'back',
    zLabel: 'Z1',
  },
  {
    clipStyle: {
      maskImage: 'linear-gradient(180deg, transparent 20%, currentColor 42%, currentColor 100%)',
      opacity: 0.92,
    },
    key: 'body',
    zLabel: 'Z4',
  },
  {
    clipStyle: {
      maskImage: 'radial-gradient(ellipse 76% 42% at 50% 34%, currentColor 55%, transparent 100%)',
      opacity: 0.98,
    },
    key: 'face',
    zLabel: 'Z8',
  },
  {
    clipStyle: {
      maskImage: 'linear-gradient(180deg, currentColor 0%, currentColor 42%, transparent 68%)',
      opacity: 1,
    },
    key: 'front',
    zLabel: 'Z11',
  },
];

const FLOAT_CLASSES = [
  motionStyles.layerFloat0,
  motionStyles.layerFloat1,
  motionStyles.layerFloat2,
  motionStyles.layerFloat3,
] as const;

const ASSEMBLE_CLASSES = [
  motionStyles.layerAssemble0,
  motionStyles.layerAssemble1,
  motionStyles.layerAssemble2,
  motionStyles.layerAssemble3,
] as const;

/** Optical scanline & region reticle overlay shown directly over the left character preview during analysis / splitting. */
export function ArtworkScanOverlay({
  active,
  mode,
}: {
  active: boolean;
  mode: 'analyze' | 'running';
}) {
  if (!active) return null;
  return (
    <div aria-hidden="true" className={motionStyles.artworkOverlay} data-testid={`wizard-scan-${mode}`}>
      <div className={motionStyles.scanBeam} />
      <span className={`${motionStyles.corner} ${motionStyles.cornerTL}`} />
      <span className={`${motionStyles.corner} ${motionStyles.cornerTR}`} />
      <span className={`${motionStyles.corner} ${motionStyles.cornerBL}`} />
      <span className={`${motionStyles.corner} ${motionStyles.cornerBR}`} />

      {mode === 'analyze' ? (
        <>
          <div
            className={motionStyles.reticle}
            style={{ animationDelay: '0.15s', height: '24%', left: '22%', top: '8%', width: '56%' }}
          />
          <div
            className={motionStyles.reticle}
            style={{ animationDelay: '0.85s', height: '16%', left: '30%', top: '20%', width: '40%' }}
          />
          <div
            className={motionStyles.reticle}
            style={{ animationDelay: '1.65s', height: '32%', left: '18%', top: '42%', width: '64%' }}
          />
        </>
      ) : (
        <div className={motionStyles.sliceRail}>
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <span
              className={motionStyles.sliceTick}
              key={idx}
              style={{ animationDelay: `${idx * 0.22}s` }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Progress bar with subtle light shimmer while active. */
export function ShimmerProgressBar({ done, percent }: { done: boolean; percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <div className={motionStyles.shimmerBar}>
      <div
        className={motionStyles.shimmerFill}
        data-running={!done}
        style={{
          background: done ? 'var(--lobe-color-success)' : 'var(--lobe-color-primary)',
          transform: `scaleX(${clamped / 100})`,
        }}
      />
    </div>
  );
}

const BACKBONE_PIPELINE_STEPS: { key: BackboneStage; labelKey: string }[] = [
  { key: 'uploading', labelKey: 'wiz.pipe.upload' },
  { key: 'queued', labelKey: 'wiz.pipe.queue' },
  { key: 'running', labelKey: 'wiz.pipe.split' },
  { key: 'downloading', labelKey: 'wiz.pipe.download' },
  { key: 'assembling', labelKey: 'wiz.pipe.assemble' },
];

const BACKBONE_STAGE_ORDER: Record<BackboneStage, number> = {
  assembling: 4,
  done: 5,
  downloading: 3,
  error: -1,
  idle: 0,
  queued: 1,
  running: 2,
  uploading: 0,
};

/** Compact 5-step horizontal pipeline strip showing where the See-through backbone run currently is. */
export function BackbonePipelineStrip({ stage }: { stage: BackboneStage }) {
  const activeIdx = BACKBONE_STAGE_ORDER[stage] ?? 0;
  return (
    <Flexbox gap={6} horizontal style={{ marginTop: 2 }} wrap={'wrap'}>
      {BACKBONE_PIPELINE_STEPS.map((step, idx) => {
        const isDone = activeIdx > idx;
        const isCurrent = activeIdx === idx;
        return (
          <Flexbox align={'center'} gap={5} horizontal key={step.key}>
            <span
              className={
                isDone
                  ? motionStyles.stepDotDone
                  : isCurrent
                    ? motionStyles.stepDotActive
                    : motionStyles.stepDotIdle
              }
            >
              {isDone ? (
                <Check size={10} />
              ) : isCurrent ? (
                <span className={motionStyles.pulseDot} />
              ) : null}
            </span>
            <Text
              fontSize={11}
              style={{
                color: isCurrent
                  ? 'var(--lobe-color-text)'
                  : isDone
                    ? 'var(--lobe-color-text-secondary)'
                    : 'var(--lobe-color-text-quaternary)',
                fontWeight: isCurrent ? 600 : 400,
              }}
            >
              {t(step.labelKey)}
            </Text>
          </Flexbox>
        );
      })}
    </Flexbox>
  );
}

const ANALYZE_SUBSTEPS = [
  { atSec: 0, key: 'wiz.analyzeStep.upload' },
  { atSec: 2, key: 'wiz.analyzeStep.head' },
  { atSec: 5, key: 'wiz.analyzeStep.outfit' },
  { atSec: 9, key: 'wiz.analyzeStep.plan' },
] as const;

/**
 * Animated 3D exploded Live2D layer dissection stage shown while analyzing artwork (Step 2)
 * and while See-through backbone is decomposing layers (Step 3), eliminating dead empty space.
 */
export function SplitDissectionStage({
  compact = false,
  elapsedSec,
  fill = false,
  mode,
  plannedChips = [],
  sourceUrl,
  stage = 'running',
}: {
  compact?: boolean;
  elapsedSec: number;
  fill?: boolean;
  mode: 'analyze' | 'backbone';
  plannedChips?: string[];
  sourceUrl: string;
  stage?: BackboneStage;
}) {
  const [focusIdx, setFocusIdx] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setFocusIdx((prev) => (prev + 1) % LAYER_SPECS.length);
    }, 1050);
    return () => window.clearInterval(id);
  }, []);

  const isAssembling = mode === 'backbone' && stage === 'assembling';
  const activeAnalyzeStep = ANALYZE_SUBSTEPS.reduce((acc, s, idx) => (elapsedSec >= s.atSec ? idx : acc), 0);

  return (
    <div
      className={`${motionStyles.stageCard} ${fill ? motionStyles.stageCardFill : ''}`}
      data-testid={`wiz-motion-stage-${mode}`}
    >
      {/* Visual 3D Exploded Layer Dissection Viewport */}
      <div className={`${motionStyles.viewport} ${fill ? motionStyles.viewportFill : ''}`}>
        <Flexbox align={'center'} gap={16} horizontal style={{ flexWrap: 'wrap' }}>
          {/* 3D Isometric Exploded Layer Stack */}
          <div className={`${motionStyles.stackWrap} ${compact ? motionStyles.stackWrapCompact : ''}`}>
            <div className={motionStyles.stackPivot}>
              {LAYER_SPECS.map((layer, idx) => {
                const isActive = focusIdx === idx;
                return (
                  <div
                    className={`${motionStyles.layerCard} ${compact ? motionStyles.layerCardCompact : ''} ${
                      isAssembling ? ASSEMBLE_CLASSES[idx] : FLOAT_CLASSES[idx]
                    }`}
                    data-active={isActive}
                    key={layer.key}
                    style={{ zIndex: idx + 1 }}
                  >
                    {sourceUrl && (
                      <img
                        alt=""
                        aria-hidden="true"
                        src={sourceUrl}
                        style={{
                          display: 'block',
                          height: '100%',
                          objectFit: 'contain',
                          padding: 4,
                          width: '100%',
                          ...layer.clipStyle,
                        }}
                      />
                    )}
                    <span className={motionStyles.layerBadge}>
                      {t(`wiz.motion.layer.${layer.key}`)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Synchronized Layer Plane Telemetry */}
          <Flexbox gap={6} style={{ flex: 1, minWidth: 168 }}>
            <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
              <Flexbox align={'center'} gap={5} horizontal>
                <Layers size={13} style={{ color: 'var(--lobe-color-primary)' }} />
                <Text fontSize={12} weight={600}>
                  {mode === 'analyze' ? t('wiz.motion.analyzeTitle') : t('wiz.motion.backboneTitle')}
                </Text>
              </Flexbox>
              {mode === 'analyze' && (
                <Text fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                  {t('sp.backbone.elapsed').replace('{s}', String(elapsedSec))}
                </Text>
              )}
            </Flexbox>

            <Flexbox gap={4}>
              {LAYER_SPECS.map((layer, idx) => {
                const isActive = focusIdx === idx;
                return (
                  <div className={motionStyles.layerRow} data-active={isActive} key={layer.key}>
                    <Flexbox align={'center'} gap={7} horizontal>
                      <span className={isActive ? motionStyles.pulseDot : motionStyles.idleDot} />
                      <Text fontSize={11} style={{ fontWeight: isActive ? 600 : 400 }}>
                        {t(`wiz.motion.layer.${layer.key}`)}
                      </Text>
                    </Flexbox>
                    <Text fontSize={10} style={{ fontVariantNumeric: 'tabular-nums' }} type={'secondary'}>
                      {layer.zLabel}
                    </Text>
                  </div>
                );
              })}
            </Flexbox>
          </Flexbox>
        </Flexbox>
      </div>

      {/* Bottom contextual details */}
      <Flexbox gap={12} style={{ flex: 'none', padding: '14px 16px' }}>
        {mode === 'analyze' ? (
          <>
            <div style={{ display: 'grid', gap: '8px 12px', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              {ANALYZE_SUBSTEPS.map((s, idx) => {
                const isDone = idx < activeAnalyzeStep;
                const isCurrent = idx === activeAnalyzeStep;
                return (
                  <Flexbox align={'center'} gap={7} horizontal key={s.key}>
                    <span
                      className={
                        isDone
                          ? motionStyles.stepDotDone
                          : isCurrent
                            ? motionStyles.stepDotActive
                            : motionStyles.stepDotIdle
                      }
                    >
                      {isDone ? <Check size={10} /> : isCurrent ? <span className={motionStyles.pulseDot} /> : null}
                    </span>
                    <Text
                      fontSize={12}
                      style={{
                        color: isCurrent
                          ? 'var(--lobe-color-text)'
                          : isDone
                            ? 'var(--lobe-color-text-secondary)'
                            : 'var(--lobe-color-text-quaternary)',
                        fontWeight: isCurrent ? 500 : 400,
                      }}
                    >
                      {t(s.key)}
                    </Text>
                  </Flexbox>
                );
              })}
            </div>

            {/* Structured preview of the upcoming grouped checklist so the card feels complete & jump-free */}
            <Flexbox
              gap={8}
              style={{
                borderBlockStart: '1px solid var(--lobe-color-border-secondary)',
                paddingBlockStart: 10,
              }}
            >
              <Text fontSize={11} type={'secondary'}>
                {t('wiz.analyzeStage.previewLabel')}
              </Text>
              <Flexbox gap={7}>
                <div style={{ alignItems: 'center', display: 'grid', gap: 8, gridTemplateColumns: '64px minmax(0, 1fr)' }}>
                  <Text fontSize={11} type={'secondary'}>{t('wiz.subGroup.headHair')}</Text>
                  <Flexbox gap={6} horizontal style={{ opacity: 0.72 }} wrap={'wrap'}>
                    {[52, 68, 72, 60].map((w, i) => (
                      <div className={motionStyles.skeletonPill} key={i} style={{ width: w }} />
                    ))}
                  </Flexbox>
                </div>
                <div style={{ alignItems: 'center', display: 'grid', gap: 8, gridTemplateColumns: '64px minmax(0, 1fr)' }}>
                  <Text fontSize={11} type={'secondary'}>{t('wiz.subGroup.bodyOutfit')}</Text>
                  <Flexbox gap={6} horizontal style={{ opacity: 0.72 }} wrap={'wrap'}>
                    {[48, 56, 68, 50].map((w, i) => (
                      <div className={motionStyles.skeletonPill} key={i} style={{ width: w }} />
                    ))}
                  </Flexbox>
                </div>
                {plannedChips.length > 0 && (
                  <div style={{ alignItems: 'center', display: 'grid', gap: 8, gridTemplateColumns: '64px minmax(0, 1fr)' }}>
                    <Text fontSize={11} type={'secondary'}>{t('wiz.preview.motionLabel')}</Text>
                    <Flexbox gap={5} horizontal wrap={'wrap'}>
                      {plannedChips.map((label) => (
                        <Tag key={label} size={'small'}>
                          {label}
                        </Tag>
                      ))}
                    </Flexbox>
                  </div>
                )}
              </Flexbox>
            </Flexbox>
          </>
        ) : (
          <Flexbox gap={8}>
            <Text fontSize={12} style={{ lineHeight: 1.5 }} type={'secondary'}>
              {t(`wiz.motion.stageNote.${stage === 'idle' ? 'uploading' : stage}`)}
            </Text>
            {plannedChips.length > 0 && (
              <Flexbox gap={5} horizontal wrap={'wrap'}>
                {plannedChips.map((label) => (
                  <Tag key={label} size={'small'}>
                    {label}
                  </Tag>
                ))}
              </Flexbox>
            )}
          </Flexbox>
        )}
      </Flexbox>
    </div>
  );
}

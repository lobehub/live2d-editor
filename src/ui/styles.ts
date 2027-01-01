import { createStaticStyles } from '@lobehub/ui';

/** layout only: every colour, radius and size comes from Lobe UI components and `cssVar` tokens */
export const styles = createStaticStyles(({ css, cssVar }) => ({
  root: css`
    position: fixed;
    inset: 0;
    overflow: hidden;
    color: ${cssVar.colorText};
    background: ${cssVar.colorBgLayout};
    font-family: ${cssVar.fontFamily};

    &::before {
      pointer-events: none;
      content: '';
      position: absolute;
      inset: 0;
      background-image:
        linear-gradient(${cssVar.colorFillSecondary} 1px, transparent 1px),
        linear-gradient(90deg, ${cssVar.colorFillSecondary} 1px, transparent 1px);
      background-size: 40px 40px;
    }

    /* the stage background the Grid button picks: transparency checkerboard, a green screen, or plain dark */
    &[data-stage='alpha'] {
      background-color: #fff;
      background-image: repeating-conic-gradient(#d4d4d8 0% 25%, #fff 0% 50%);
      background-size: 20px 20px;
    }
    &[data-stage='green'] {
      background: #00b140;
    }
    &[data-stage='dark'] {
      background: #0b0b0e;
    }
    &[data-stage='alpha']::before,
    &[data-stage='green']::before,
    &[data-stage='dark']::before {
      display: none;
    }

    @media (max-width: 768px) {
      /* the model owns the whole screen; the panels slide up from the bottom when a dock button asks for them */
      & > [data-panel] {
        position: fixed;
        z-index: 20;
        inset-block: auto calc(64px + env(safe-area-inset-bottom));
        inset-inline: 8px;
        overflow: hidden;
        width: auto;
        max-height: min(48dvh, 420px);
        padding: 10px;
        background: ${cssVar.colorBgLayout};
        border: 1px solid ${cssVar.colorBorderSecondary};
        border-radius: 16px;
        box-shadow: 0 8px 32px rgb(0 0 0 / 32%);
        transform: translateY(120%);
        transition: transform 0.25s ease;
        overscroll-behavior: contain;
        visibility: hidden;
      }
      &[data-sheet='left'] > [data-panel='left'],
      &[data-sheet='right'] > [data-panel='right'] {
        transform: none;
        visibility: visible;
      }
      & > [data-top] {
        inset-block-start: calc(8px + env(safe-area-inset-top));
        inset-inline: 8px;
        justify-content: flex-start;
      }
      & > [data-dock] {
        position: fixed;
        z-index: 25;
        inset-block-end: calc(14px + env(safe-area-inset-bottom));
        inset-inline: 0;
        display: flex;
        gap: 10px;
        justify-content: center;
        pointer-events: none;
        > * {
          pointer-events: auto;
          box-shadow: 0 4px 16px rgb(0 0 0 / 30%);
        }
      }
    }
  `,
  stage: css`
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
  `,
  left: css`
    position: absolute;
    inset-block: 12px;
    inset-inline-start: 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    width: 320px;

    &::-webkit-scrollbar {
      display: none;
    }
  `,
  right: css`
    position: absolute;
    inset-block: 12px;
    inset-inline-end: 12px;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    width: 320px;
  `,
  top: css`
    pointer-events: auto;
    position: absolute;
    inset-block-start: 12px;
    inset-inline: 344px;
    display: flex;
    flex-wrap: nowrap;
    gap: 8px;
    align-items: center;
    justify-content: safe center;
    overflow-x: auto;
    overflow-y: hidden;
    padding-block: 2px;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }

    > * {
      flex: none;
    }
  `,
  topIsland: css`
    display: inline-flex;
    flex: none;
    gap: 2px;
    align-items: center;
    padding: 4px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 999px;
    background: ${cssVar.colorBgContainer};
    box-shadow: ${cssVar.boxShadowSecondary};

    /* unify button chrome inside a floating island — including host-injected slots like WorkshopButton */
    button {
      white-space: nowrap;
    }
    button:not([data-icon-only]) {
      padding-inline: 8px;
    }
    button[data-icon-only] {
      width: 28px;
      min-width: 28px;
      padding-inline: 0;
    }
    button:not([data-primary]) {
      border-color: transparent;
      background: transparent;
      box-shadow: none;
    }
    button:not([data-primary]):not(:disabled):hover {
      background: ${cssVar.colorFillTertiary};
    }
    button[data-active]:not([data-primary]) {
      background: ${cssVar.colorFillSecondary};
      color: ${cssVar.colorText};
    }
    button[data-icon-only][aria-pressed='false']:not([data-primary]) {
      color: ${cssVar.colorTextTertiary};
    }
    button[data-saved] {
      color: ${cssVar.colorTextTertiary};
    }
  `,
  topSep: css`
    flex: none;
    width: 1px;
    height: 16px;
    margin-inline: 2px;
    background: ${cssVar.colorBorderSecondary};
  `,
  topDot: css`
    position: absolute;
    inset-block-start: 4px;
    inset-inline-end: 4px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: ${cssVar.colorPrimary};
    box-shadow: 0 0 0 2px ${cssVar.colorBgContainer};
    pointer-events: none;
  `,
  topPopRow: css`
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 4px 6px;
    border-radius: ${cssVar.borderRadiusSM};
    cursor: pointer;

    &:hover {
      background: ${cssVar.colorFillTertiary};
    }
  `,
  topPopSub: css`
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: ${cssVar.borderRadiusSM};
    background: ${cssVar.colorFillQuaternary};
  `,
  topPopDivider: css`
    height: 1px;
    background: ${cssVar.colorBorderSecondary};
  `,
  explodeHud: css`
    position: fixed;
    z-index: 18;
    inset-block-start: 0;
    inset-inline-start: 0;
    width: min(296px, calc(100vw - 24px));
    border: 1px solid color-mix(in srgb, ${cssVar.colorBorderSecondary} 80%, transparent);
    border-radius: ${cssVar.borderRadiusLG};
    background: color-mix(in srgb, ${cssVar.colorBgElevated} 84%, transparent);
    backdrop-filter: blur(20px) saturate(160%);
    -webkit-backdrop-filter: blur(20px) saturate(160%);
    box-shadow: 0 12px 32px rgb(0 0 0 / 22%), 0 1px 0 rgb(255 255 255 / 6%) inset;
    user-select: none;

    &[data-dragging] {
      border-color: ${cssVar.colorBorder};
    }
  `,
  explodeHudHeader: css`
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 8px 8px 7px 12px;
    border-bottom: 1px solid color-mix(in srgb, ${cssVar.colorBorderSecondary} 75%, transparent);
    cursor: grab;
    touch-action: none;

    [data-dragging] & {
      cursor: grabbing;
    }
  `,
  explodeAxisGroup: css`
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    padding: 3px;
    border-radius: ${cssVar.borderRadiusSM};
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid color-mix(in srgb, ${cssVar.colorBorderSecondary} 65%, transparent);
  `,
  explodeAxisBtn: css`
    display: inline-flex;
    gap: 5px;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: calc(${cssVar.borderRadiusSM} - 2px);
    background: transparent;
    color: ${cssVar.colorTextSecondary};
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.16s ease, color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;

    &:hover {
      color: ${cssVar.colorText};
      background: ${cssVar.colorFillTertiary};
    }

    &[data-active] {
      color: ${cssVar.colorText};
      font-weight: 600;
      background: color-mix(in srgb, var(--axis-color, ${cssVar.colorPrimary}) 16%, ${cssVar.colorBgContainer});
      border-color: color-mix(in srgb, var(--axis-color, ${cssVar.colorPrimary}) 48%, transparent);
      box-shadow: 0 1px 4px rgb(0 0 0 / 12%);
    }
  `,
  explodeAxisDot: css`
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    box-shadow: 0 0 6px currentColor;
  `,
  explodePresetRow: css`
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  `,
  explodeToggleRow: css`
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  `,
  explodeChipBtn: css`
    display: inline-flex;
    gap: 5px;
    align-items: center;
    justify-content: center;
    height: 26px;
    padding: 0 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusSM};
    background: color-mix(in srgb, ${cssVar.colorFillQuaternary} 80%, transparent);
    color: ${cssVar.colorTextSecondary};
    font-size: 11px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;

    &:hover {
      color: ${cssVar.colorText};
      border-color: ${cssVar.colorBorder};
      background: ${cssVar.colorFillTertiary};
    }

    &[data-active] {
      color: ${cssVar.colorText};
      font-weight: 600;
      border-color: color-mix(in srgb, ${cssVar.colorPrimary} 45%, ${cssVar.colorBorder});
      background: color-mix(in srgb, ${cssVar.colorPrimary} 14%, transparent);
    }
  `,
  explodeFocusBar: css`
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    padding: 5px 8px;
    border-radius: ${cssVar.borderRadiusSM};
    background: ${cssVar.colorFillQuaternary};
    border: 1px solid ${cssVar.colorBorderSecondary};
  `,
  explodeOverlay: css`
    pointer-events: none;
    position: absolute;
    z-index: 4;
    inset: 0;
    overflow: hidden;
    user-select: none;
  `,
  explodeOverlaySvg: css`
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  `,
  explodeOverlayPills: css`
    position: absolute;
    inset: 0;
  `,
  explodeAxisTip: css`
    position: absolute;
    inset-block-start: 0;
    inset-inline-start: 0;
    padding: 2px 7px;
    border-radius: 999px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: var(--axis-color, #60a5fa);
    background: rgb(10 14 24 / 76%);
    border: 1px solid color-mix(in srgb, var(--axis-color, #60a5fa) 55%, transparent);
    box-shadow: 0 2px 10px rgb(0 0 0 / 28%);
    backdrop-filter: blur(8px);
    white-space: nowrap;

    &[data-dark='0'] {
      background: rgb(255 255 255 / 86%);
      box-shadow: 0 2px 10px rgb(15 23 42 / 14%);
    }
  `,
  explodeCalloutPill: css`
    position: absolute;
    inset-block-start: 0;
    inset-inline-start: 0;
    display: inline-flex;
    gap: 5px;
    align-items: center;
    max-width: 196px;
    padding: 3px 8px 3px 6px;
    border-radius: 999px;
    font-size: 11px;
    line-height: 1.25;
    color: rgb(241 245 249 / 92%);
    background: rgb(12 16 26 / 72%);
    border: 1px solid rgb(255 255 255 / 14%);
    box-shadow: 0 3px 12px rgb(0 0 0 / 24%);
    backdrop-filter: blur(10px);
    white-space: nowrap;
    transition: opacity 0.14s ease, border-color 0.14s ease;

    &[data-dark='0'] {
      color: rgb(15 23 42 / 90%);
      background: rgb(255 255 255 / 84%);
      border-color: rgb(15 23 42 / 14%);
      box-shadow: 0 3px 12px rgb(15 23 42 / 12%);
    }

    &[data-focused] {
      border-color: color-mix(in srgb, var(--pill-accent, #60a5fa) 75%, transparent);
      box-shadow: 0 4px 16px rgb(0 0 0 / 32%), 0 0 0 1px color-mix(in srgb, var(--pill-accent, #60a5fa) 35%, transparent);
    }

    &[data-dimmed] {
      opacity: 0.28;
    }
  `,
  explodeCalloutDot: css`
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  `,
  explodeCalloutRank: css`
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    opacity: 0.62;
  `,
  explodeCalloutName: css`
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 500;
  `,
  explodeCalloutCount: css`
    flex: none;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 10px;
    opacity: 0.58;
  `,
  explodeCalloutPin: css`
    flex: none;
    padding-inline-start: 4px;
    border-inline-start: 1px solid rgb(148 163 184 / 30%);
    font-size: 10px;
    opacity: 0.78;
  `,
  explodeGizmo: css`
    position: fixed;
    z-index: 18;
    inset-block-end: 20px;
    inset-inline-end: 344px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: center;
    user-select: none;

    @media (width <= 768px) {
      inset-block-end: 74px;
      inset-inline-end: 14px;
    }
  `,
  explodeGizmoDial: css`
    width: 116px;
    height: 116px;
    border-radius: 50%;
    background: rgb(14 18 28 / 52%);
    border: 1px solid rgb(255 255 255 / 11%);
    box-shadow: 0 10px 28px rgb(0 0 0 / 28%), 0 1px 0 rgb(255 255 255 / 6%) inset;
    backdrop-filter: blur(14px) saturate(140%);
    -webkit-backdrop-filter: blur(14px) saturate(140%);
    transition: background 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;

    &:hover {
      background: rgb(18 24 38 / 72%);
      border-color: rgb(255 255 255 / 20%);
      box-shadow: 0 12px 32px rgb(0 0 0 / 34%), 0 1px 0 rgb(255 255 255 / 10%) inset;
    }

    [data-dark='0'] & {
      background: rgb(255 255 255 / 68%);
      border-color: rgb(15 23 42 / 12%);
      box-shadow: 0 8px 24px rgb(15 23 42 / 12%);

      &:hover {
        background: rgb(255 255 255 / 88%);
        border-color: rgb(15 23 42 / 22%);
      }
    }
  `,
  explodeGizmoSvg: css`
    display: block;
    width: 100%;
    height: 100%;
    cursor: grab;
    touch-action: none;

    [data-dragging] & {
      cursor: grabbing;
    }
  `,
  explodeGizmoBar: css`
    display: inline-flex;
    gap: 5px;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    font-size: 11px;
    color: rgb(226 232 240 / 88%);
    background: rgb(14 18 28 / 68%);
    border: 1px solid rgb(255 255 255 / 12%);
    backdrop-filter: blur(10px);
    white-space: nowrap;

    [data-dark='0'] & {
      color: rgb(15 23 42 / 84%);
      background: rgb(255 255 255 / 82%);
      border-color: rgb(15 23 42 / 12%);
    }
  `,
  explodeGizmoStatus: css`
    font-weight: 500;
    line-height: 1;
  `,
  explodeGizmoReset: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    margin-inline-start: 2px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: rgb(148 163 184 / 20%);
    color: inherit;
    cursor: pointer;
    transition: background 0.14s ease;

    &:hover {
      background: rgb(148 163 184 / 36%);
    }
  `,
  dock: css`
    display: none;
  `,
  toast: css`
    pointer-events: none;
    position: absolute;
    inset-block-end: 24px;
    inset-inline: 0;
    display: flex;
    justify-content: center;
  `,
  drop: css`
    position: absolute;
    z-index: 30;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;

    font-size: 20px;

    background: ${cssVar.colorFillSecondary};
    border: 2px dashed ${cssVar.colorTextTertiary};
  `,
  checker: css`
    background: repeating-conic-gradient(${cssVar.colorFillSecondary} 0 25%, ${cssVar.colorFillQuaternary} 0 50%) 0 0 / 10px 10px;
    border-radius: ${cssVar.borderRadiusSM};
  `,
  previewThumb: css`
    position: relative;
    overflow: hidden;
    flex: none;
    padding: 0;
    line-height: 0;
    cursor: zoom-in;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusSM};
    background: transparent;

    > [data-zoom-badge] {
      pointer-events: none;
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #fff;
      background: rgb(0 0 0 / 48%);
      opacity: 0;
      transition: opacity 0.15s ease;
    }

    &:hover > [data-zoom-badge],
    &:focus-visible > [data-zoom-badge] {
      opacity: 1;
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  mono: css`
    font-family: ${cssVar.fontFamilyCode};
  `,
  sticky: css`
    position: sticky;
    z-index: 2;
    inset-block-start: 0;
    flex-shrink: 0;
  `,
}));

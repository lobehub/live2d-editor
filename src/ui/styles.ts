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
    width: min(280px, calc(100vw - 24px));
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};
    background: ${cssVar.colorBgElevated};
    box-shadow: ${cssVar.boxShadowSecondary};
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
    padding: 8px 8px 6px 12px;
    border-bottom: 1px solid ${cssVar.colorBorderSecondary};
    cursor: grab;
    touch-action: none;

    [data-dragging] & {
      cursor: grabbing;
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

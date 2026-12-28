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
    &[data-stage='dark']::before,
    &[data-mode='preview']::before {
      display: none;
    }

    &[data-mode='preview'] > [data-panel='left'] {
      pointer-events: none;
      transform: translateX(-20px);
      opacity: 0;
      visibility: hidden;
    }

    &[data-mode='preview'] > [data-panel='right'] {
      pointer-events: none;
      transform: translateX(20px);
      opacity: 0;
      visibility: hidden;
    }

    &[data-mode='preview'] > [data-top] {
      inset-inline: 12px;
    }

    &[data-mode='preview'] > [data-dock] {
      display: none;
    }

    @media (max-width: 768px) {
      /* the model owns the whole screen; the panels slide up from the bottom when a dock button asks for them */
      & > [data-panel] {
        position: fixed;
        z-index: 20;
        inset-block: auto 0;
        inset-inline: 0;
        overflow-y: auto;
        width: auto;
        max-height: min(62dvh, 560px);
        padding: 12px 12px calc(76px + env(safe-area-inset-bottom));
        background: ${cssVar.colorBgLayout};
        border-start-start-radius: 20px;
        border-start-end-radius: 20px;
        box-shadow: 0 -8px 32px rgb(0 0 0 / 28%);
        transform: translateY(105%);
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
    transition: opacity 0.18s ease, transform 0.2s ease, visibility 0.2s ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }

    &::-webkit-scrollbar {
      display: none;
    }
  `,
  right: css`
    position: absolute;
    inset-block: 12px;
    inset-inline-end: 12px;
    overflow-y: auto;
    width: 320px;
    scrollbar-width: thin;
    transition: opacity 0.18s ease, transform 0.2s ease, visibility 0.2s ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  top: css`
    pointer-events: none;
    position: absolute;
    inset-block-start: 12px;
    inset-inline: 344px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    justify-content: safe center;
    overflow: visible;
    padding-block: 2px;
    /* buttons keep a solid backing so they stay readable on the Alpha, Green and Dark stage backgrounds */
    button:not([data-primary]) {
      background: ${cssVar.colorBgContainer};
    }
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }

    > * {
      flex: none;
    }

    > * {
      pointer-events: auto;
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
  `,
  previewDock: css`
    pointer-events: none;
    position: absolute;
    z-index: 10;
    inset-block-end: calc(16px + env(safe-area-inset-bottom));
    inset-inline: 12px;
    display: flex;
    justify-content: center;
  `,
  previewDockCard: css`
    pointer-events: auto;
    max-width: 100%;
    border-radius: 999px;
    box-shadow: ${cssVar.boxShadowSecondary};
  `,
  previewQuickExprs: css`
    @media (max-width: 768px) {
      display: none;
    }
  `,
  previewMoreExprBtn: css`
    white-space: nowrap;
  `,
  previewDesktopLabel: css`
    @media (max-width: 768px) {
      display: none;
    }
  `,
  previewMobileLabel: css`
    display: none;

    @media (max-width: 768px) {
      display: inline;
    }
  `,
  previewDivider: css`
    flex: none;
    width: 1px;
    height: 18px;
    background: ${cssVar.colorBorderSecondary};
  `,
}));

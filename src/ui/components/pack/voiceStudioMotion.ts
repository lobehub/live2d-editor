import { keyframes } from '@lobehub/ui';
// Consumers apply `@media (prefers-reduced-motion: reduce)` on every animation rule using these keyframes.

/** Smooth 180ms ease-out spatial entry for studio stage switches. */
export const stageEnter = keyframes`
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
`;

/** One-shot precision scanline sweep when a decoded waveform enters the trimmer. */
export const scanSweep = keyframes`
  0% {
    opacity: 0;
    transform: translateX(-100%);
  }
  20% {
    opacity: 0.75;
  }
  85% {
    opacity: 0.5;
  }
  100% {
    opacity: 0;
    transform: translateX(420%);
  }
`;

/** Organic acoustic bar motion while audio is actively playing (GPU transform only). */
export const acousticPulse = keyframes`
  0%, 100% {
    transform: scaleY(0.45);
  }
  50% {
    transform: scaleY(1);
  }
`;

/** Crisp pop-in for completion checkmarks. */
export const checkPop = keyframes`
  0% {
    opacity: 0;
    transform: scale(0.72);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
`;

import { type Framing, framedView, waistShare } from '../core/framing.ts';
import { Controller, type ExpressionId, type MotionId } from '../core/controller.ts';
import { PhysicsSimulator } from '../core/physics.ts';
import type { Rig } from '../core/types.ts';
import { GLRenderer } from '../render/gl.ts';
import { Renderer } from '../render/renderer.ts';
import type { MeshRenderer } from '../render/types.ts';

/**
 * The part of Studio that plays a finished character, as one script for other apps (LobePet draws `kind: "studio"`
 * packs with it). `npm run build:embed` writes dist/embed/studio-runtime.js; it defines `window.StudioRuntime`.
 */
export interface Player {
  readonly controller: Controller;
  readonly kind: 'webgl2' | 'canvas2d';
  /** the character's visible box in rig pixels */
  readonly bounds: { x: number; y: number; w: number; h: number };
  /** advance the animation by dt seconds and draw one frame; `fill` is the share of the canvas height she is fitted to in 全身, `framing` is 全身 (default) or 半身 (head to waist) */
  frame(dt: number, fill?: number, framing?: Framing): void;
  /** the share of her visible height that 半身 shows, from the top of her head (what touch zones are measured against) */
  readonly cut: number;
  setExpression(id: ExpressionId): void;
  motion(id: MotionId): void;
  /** mouth opening 0..1 driven by playing audio */
  setSpeech(level: number): void;
  dispose(): void;
}

export interface PlayerOptions {
  /** force the Canvas2D renderer (no WebGL) */
  force2d?: boolean;
}

function toCanvas(src: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d')!.drawImage(src, 0, 0);
  return c;
}

export function createPlayer(canvas: HTMLCanvasElement, rig: Rig, images: Record<string, CanvasImageSource & { width: number; height: number }>, opt: PlayerOptions = {}): Player {
  let renderer: MeshRenderer;
  try {
    if (opt.force2d) throw new Error('forced 2d');
    renderer = new GLRenderer(canvas);
  } catch {
    renderer = new Renderer(canvas);
  }
  const textures = new Map<string, HTMLCanvasElement>();
  for (const p of rig.parts) if (images[p.id]) textures.set(p.id, toCanvas(images[p.id]));
  renderer.setRig(rig, textures);
  const controller = new Controller();
  const physics = new PhysicsSimulator();
  const none = new Set<string>();
  return {
    controller,
    kind: renderer.kind,
    bounds: rig.layout.bounds,
    cut: waistShare(rig),
    frame(dt, fill = 0.86, framing = 'full') {
      const v = controller.update(dt);
      const ph = physics.step(dt, rig.physics, v, true, controller.settings);
      // the renderers take CSS pixels and multiply by devicePixelRatio themselves
      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.width / dpr;
      const cssH = canvas.height / dpr;
      const view = framedView(rig, cssW, cssH, framing, fill);
      renderer.render(v, ph, { view, mesh: false, hidden: none, solo: null });
    },
    setExpression: (id) => controller.setExpression(id),
    motion: (id) => controller.triggerMotion(id),
    setSpeech(level) {
      controller.speechLevel = Math.max(0, Math.min(1, level));
    },
    dispose() {
      textures.clear();
    },
  };
}

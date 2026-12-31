import { describe, expect, it } from 'vitest';

import { createImage } from '../src/core/image.ts';
import { evaluateMotionStressQA } from '../src/core/motionStressQA.ts';
import { evaluateProductionQA } from '../src/core/productionQA.ts';
import { autoHealProductionQA } from '../src/core/qaAutoHeal.ts';
import {
  anchorArmShoulderPivots,
  carveDuplicateLimbsFromBody,
  extendArmUnderBody,
  extendShoulderCapUnderTorso,
} from '../src/core/splitRefine.ts';
import type { Layout, Part, RawImage } from '../src/core/types.ts';
import { layeredModel } from '../src/ui/model.ts';

function fillRect(img: RawImage, x0: number, y0: number, w: number, h: number, rgba: [number, number, number, number]): void {
  const xa = Math.max(0, Math.floor(x0));
  const ya = Math.max(0, Math.floor(y0));
  const xb = Math.min(img.width, Math.ceil(x0 + w));
  const yb = Math.min(img.height, Math.ceil(y0 + h));
  for (let y = ya; y < yb; y++) {
    const row = y * img.width;
    for (let x = xa; x < xb; x++) {
      const o = (row + x) * 4;
      img.data[o] = rgba[0];
      img.data[o + 1] = rgba[1];
      img.data[o + 2] = rgba[2];
      img.data[o + 3] = rgba[3];
    }
  }
}

function alphaAt(part: Part, gx: number, gy: number): number {
  const lx = gx - Math.round(part.x);
  const ly = gy - Math.round(part.y);
  if (lx < 0 || lx >= part.image.width || ly < 0 || ly >= part.image.height) return 0;
  return part.image.data[(ly * part.image.width + lx) * 4 + 3];
}

function rgbAt(part: Part, gx: number, gy: number): [number, number, number, number] {
  const lx = gx - Math.round(part.x);
  const ly = gy - Math.round(part.y);
  if (lx < 0 || lx >= part.image.width || ly < 0 || ly >= part.image.height) return [0, 0, 0, 0];
  const o = (ly * part.image.width + lx) * 4;
  return [part.image.data[o], part.image.data[o + 1], part.image.data[o + 2], part.image.data[o + 3]];
}

function countUncoveredGap(arm: Part, body: Part, y0: number, y1: number, x0: number, x1: number): number {
  let empty = 0;
  for (let gy = y0; gy < y1; gy++) {
    for (let gx = x0; gx < x1; gx++) {
      if (alphaAt(arm, gx, gy) < 120 && alphaAt(body, gx, gy) < 120) empty++;
    }
  }
  return empty;
}

const layout600: Layout = {
  axisX: 300,
  bounds: { h: 560, w: 440, x: 80, y: 20 },
  eyeL: { h: 24, w: 36, x: 240, y: 80 },
  eyeR: { h: 24, w: 36, x: 320, y: 80 },
  face: { h: 130, w: 180, x: 210, y: 40 },
  mouth: { h: 16, w: 44, x: 278, y: 132 },
  neckY: 170,
};

describe('Arm-chest seam integrity & gap healing', () => {
  it('carveDuplicateLimbsFromBody never carves a gap along a curved white-on-white puff sleeve seam', () => {
    const bodyImg = createImage(200, 260);
    for (let y = 0; y < 260; y++) {
      const leftLocal = y < 120 ? Math.max(0, Math.round(25 - y * 0.2)) : 10;
      fillRect(bodyImg, leftLocal, y, 200 - leftLocal, 1, [238, 236, 242, 255]);
    }
    const armImg = createImage(120, 240);
    for (let y = 0; y < 240; y++) {
      const rightLocal = y < 100 ? Math.round(120 - y * 0.34) : 86;
      fillRect(armImg, 10, y, rightLocal - 10, 1, [234, 232, 240, 255]);
    }
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 190, y: 180, z: 3 },
      { id: 'arm_l', image: armImg, name: 'Left Arm', x: 110, y: 180, z: 4.5 },
    ];

    const res = carveDuplicateLimbsFromBody(parts, layout600);
    const nextBody = res.parts.find((p) => p.id === 'body')!;
    const arm = res.parts.find((p) => p.id === 'arm_l')!;
    // Zero uncovered gap anywhere along the curved arm-chest seam (y=190..290, x=190..240)
    expect(countUncoveredGap(arm, nextBody, 190, 290, 195, 235)).toBe(0);
  });

  it('extendShoulderCapUnderTorso seals an 8px gap continuously with zero transparent void left behind', () => {
    const bodyImg = createImage(180, 260);
    fillRect(bodyImg, 0, 0, 180, 260, [238, 236, 242, 255]);
    const armImg = createImage(90, 240);
    fillRect(armImg, 0, 0, 90, 240, [234, 232, 240, 255]);
    // arm_l ends at global x=201, body starts at global x=210 => 8px gap [202..209]
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 210, y: 180, z: 3 },
      { id: 'arm_l', image: armImg, name: 'Left Arm', x: 112, y: 180, z: 2.8 },
    ];

    const res = extendShoulderCapUnderTorso(parts, layout600);
    expect(res.extendedIds).toContain('arm_l');
    const armAfter = res.parts.find((p) => p.id === 'arm_l')!;
    // Every pixel inside the 8px gap [202..209] must be solidly filled (no detached floating island!)
    expect(countUncoveredGap(armAfter, parts[0], 185, 285, 202, 210)).toBe(0);
    // And arm must also extend cleanly inside body for motion underlap
    expect(alphaAt(armAfter, 218, 220)).toBeGreaterThanOrEqual(200);
  });

  it('extendArmUnderBody bridges a 6px pinched-arm gap continuously instead of leaving a transparent crack', () => {
    const bodyImg = createImage(180, 260);
    fillRect(bodyImg, 0, 0, 180, 260, [220, 216, 226, 255]);
    const armImg = createImage(80, 240);
    // Pinched upper sleeve (width 24px on y=0..100, ending at global x=203; body starts at 210 => 6px gap)
    fillRect(armImg, 48, 0, 24, 100, [234, 232, 240, 255]);
    // Wider lower sleeve (width 72px on y=100..240)
    fillRect(armImg, 0, 100, 72, 140, [234, 232, 240, 255]);

    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 210, y: 180, z: 3 },
      { id: 'arm_l', image: armImg, name: 'Left Arm', x: 132, y: 180, z: 2.8 },
    ];
    const res = extendArmUnderBody(parts, layout600);
    expect(res.extendedSides).toContain('l');
    const armAfter = res.parts.find((p) => p.id === 'arm_l')!;
    expect(countUncoveredGap(armAfter, parts[0], 195, 270, 204, 210)).toBe(0);
  });

  it('seals partial-overlap arm-chest slit with source pixels while keeping front puff sleeve z > body.z and stops at dark corset', () => {
    const W = 600;
    const H = 600;
    const source = createImage(W, H);
    fillRect(source, 0, 0, W, H, [255, 255, 255, 255]);
    // Pink back hair behind everything
    const backHairImg = createImage(420, 420);
    fillRect(backHairImg, 0, 0, 420, 420, [232, 146, 174, 255]);
    fillRect(source, 90, 140, 420, 420, [232, 146, 174, 255]);

    // Source has continuous white blouse + white puff sleeve across x=120..380, y=180..300 (with subtle warm cream fold in the gap!)
    fillRect(source, 120, 180, 260, 120, [236, 234, 242, 255]);
    fillRect(source, 200, 195, 16, 100, [224, 220, 232, 255]); // shaded fabric fold inside the seam!
    // Source has dark navy corset at x=216..380, y=300..420, and pink back hair between forearm (x=120..195) and corset (x=216..380)
    fillRect(source, 216, 300, 164, 120, [36, 40, 68, 255]);
    fillRect(source, 120, 300, 75, 120, [234, 232, 240, 255]);

    // Body: white blouse (y=180..300) + dark navy corset (y=300..420), starting at global x=216
    const bodyImg = createImage(164, 240);
    fillRect(bodyImg, 0, 0, 164, 120, [238, 236, 244, 255]);
    fillRect(bodyImg, 0, 120, 164, 120, [36, 40, 68, 255]);

    // Arm_l (z=4.5 > body.z=3): overlaps shoulder top y=180..195 by 14px (210px > 80px!), then leaves a 14px slit at x=202..215 on y=195..300!
    const armImg = createImage(110, 240);
    fillRect(armImg, 0, 0, 110, 15, [234, 232, 240, 255]); // global x=120..229 (overlaps body 216..229)
    fillRect(armImg, 0, 15, 82, 105, [234, 232, 240, 255]); // global x=120..201 (14px slit [202..215] against blouse!)
    fillRect(armImg, 0, 120, 75, 120, [234, 232, 240, 255]); // global x=120..194 (21px open hair space against dark corset)

    const fgData = new Uint8Array(W * H);
    for (let y = 140; y < 560; y++) {
      for (let x = 90; x < 510; x++) fgData[y * W + x] = 1;
    }

    const parts: Part[] = [
      { id: 'back_hair', image: backHairImg, name: 'Back Hair', x: 90, y: 140, z: 1 },
      { id: 'body', image: bodyImg, name: 'Body', x: 216, y: 180, z: 3 },
      { id: 'arm_l', image: armImg, name: 'Left Arm', pivot: { x: 218, y: 192 }, x: 120, y: 180, z: 4.5 },
    ];

    // 1. With source (assembleSplit path)
    const healedWithSource = extendShoulderCapUnderTorso(parts, layout600, {
      foreground: { data: fgData, height: H, width: W },
      source,
    });
    expect(healedWithSource.extendedIds).toContain('body');
    const bodyAfter = healedWithSource.parts.find((p) => p.id === 'body')!;
    const armAfter = healedWithSource.parts.find((p) => p.id === 'arm_l')!;
    // Front puff sleeve keeps its z > body.z!
    expect(armAfter.z).toBe(4.5);
    // The 14px white blouse slit [202..215] at y=196..296 is 100% sealed!
    expect(countUncoveredGap(armAfter, bodyAfter, 198, 294, 202, 216)).toBe(0);
    // Exposed gap pixels adopted exact source shaded fold RGB [224,220,232]!
    const [r, g, b, a] = rgbAt(bodyAfter, 208, 240);
    expect(a).toBeGreaterThanOrEqual(240);
    expect(Math.abs(r - 224) + Math.abs(g - 220) + Math.abs(b - 232)).toBeLessThanOrEqual(12);
    // Body also extended behind arm_l's opaque interior for motion underlap!
    expect(alphaAt(bodyAfter, 190, 240)).toBeGreaterThanOrEqual(200);
    // Real pink back-hair space next to the dark corset (y=320..400, x=200..210) MUST remain open!
    expect(alphaAt(bodyAfter, 205, 350)).toBe(0);

    // 2. Without source (already-saved character reopened in Studio via layeredModel refine:false!)
    const healedNoSource = extendShoulderCapUnderTorso(parts, layout600);
    const bodyReopen = healedNoSource.parts.find((p) => p.id === 'body')!;
    const armReopen = healedNoSource.parts.find((p) => p.id === 'arm_l')!;
    expect(countUncoveredGap(armReopen, bodyReopen, 198, 290, 202, 216)).toBe(0);
    // Must STILL keep the dark-corset vs forearm pink back-hair pocket open!
    expect(alphaAt(bodyReopen, 205, 350)).toBe(0);

    // 3. Motion stress under arm swing must pass with zero shoulder crack
    const motion = evaluateMotionStressQA(healedNoSource.parts, layout600, { height: H, width: W });
    expect(motion.failedChecks.some((c) => c.kind === 'shoulder_crack')).toBe(false);
  });

  it('does NOT falsely bridge an open contrasting armpit pocket (white bodice vs dark navy sleeve)', () => {
    const bodyImg = createImage(160, 240);
    fillRect(bodyImg, 0, 0, 160, 240, [240, 228, 242, 255]); // white bodice
    const armImg = createImage(100, 240);
    fillRect(armImg, 0, 0, 100, 18, [64, 64, 138, 255]); // top shoulder overlaps
    fillRect(armImg, 32, 18, 68, 222, [64, 64, 138, 255]); // dark navy sleeve 22px away from white bodice

    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 180, z: 3 },
      { id: 'arm_r', image: armImg, name: 'Right Arm', x: 370, y: 180, z: 4.5 },
    ];
    // Gap is x=380..401 (22px wide), contrasting colors (white vs dark navy, rgbDiff ~ 150)
    const res = extendShoulderCapUnderTorso(parts, layout600);
    const bodyAfter = res.parts.find((p) => p.id === 'body')!;
    const armAfter = res.parts.find((p) => p.id === 'arm_r')!;
    // Open contrasting armpit pocket at x=390, y=240 must stay transparent!
    expect(alphaAt(bodyAfter, 390, 240)).toBe(0);
    expect(alphaAt(armAfter, 390, 240)).toBe(0);
  });

  it('evaluateProductionQA flags partial-overlap chest slits and autoHealProductionQA + layeredModel heal them', () => {
    const bodyImg = createImage(164, 240);
    fillRect(bodyImg, 0, 0, 164, 240, [238, 236, 244, 255]);
    const armImg = createImage(110, 240);
    fillRect(armImg, 0, 0, 110, 15, [234, 232, 240, 255]);
    fillRect(armImg, 0, 15, 82, 105, [234, 232, 240, 255]);
    fillRect(armImg, 0, 120, 75, 120, [234, 232, 240, 255]);

    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 216, y: 180, z: 3 },
      { id: 'arm_l', image: armImg, name: 'Left Arm', pivot: { x: 218, y: 192 }, x: 120, y: 180, z: 4.5 },
    ];

    const qaBefore = evaluateProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(qaBefore.issues.some((i) => i.code === 'arm_shoulder_gap' && i.partIds.includes('arm_l'))).toBe(true);

    const healed = autoHealProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
    const bodyAfter = healed.parts.find((p) => p.id === 'body')!;
    const armAfter = healed.parts.find((p) => p.id === 'arm_l')!;
    expect(countUncoveredGap(armAfter, bodyAfter, 198, 290, 202, 216)).toBe(0);
  });

  it('anchorArmShoulderPivots snaps a raised arm pivot from raised fingertips onto the upper-torso shoulder contact', () => {
    const bodyImg = createImage(160, 260);
    fillRect(bodyImg, 0, 0, 160, 260, [238, 236, 244, 255]);
    const armImg = createImage(150, 160);
    fillRect(armImg, 0, 0, 45, 36, [245, 224, 220, 255]);
    fillRect(armImg, 40, 75, 110, 85, [234, 232, 240, 255]);

    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 180, z: 3 },
      {
        id: 'arm_r',
        image: armImg,
        name: 'Right Arm',
        pivot: { x: 332, y: 123 },
        x: 320,
        y: 110,
        z: 4.5,
      },
    ];
    const res = anchorArmShoulderPivots(parts, layout600);
    expect(res.anchoredIds).toContain('arm_r');
    const pivot = res.parts.find((p) => p.id === 'arm_r')!.pivot!;
    expect(pivot.x).toBeGreaterThanOrEqual(360);
    expect(pivot.x).toBeLessThanOrEqual(385);
    expect(pivot.y).toBeGreaterThanOrEqual(185);
    expect(pivot.y).toBeLessThanOrEqual(275);
  });

  it('layeredModel({ refine: false }) heals saved arm-chest slit automatically on reopen', () => {
    const bodyImg = createImage(164, 240);
    fillRect(bodyImg, 0, 0, 164, 120, [238, 236, 244, 255]);
    fillRect(bodyImg, 0, 120, 164, 120, [36, 40, 68, 255]);
    const armImg = createImage(110, 240);
    fillRect(armImg, 0, 0, 110, 15, [234, 232, 240, 255]);
    fillRect(armImg, 0, 15, 82, 105, [234, 232, 240, 255]);
    fillRect(armImg, 0, 120, 75, 120, [234, 232, 240, 255]);

    const prevDoc = globalThis.document;
    const prevImageData = globalThis.ImageData;
    try {
      class StubImageData {
        data: Uint8ClampedArray;
        height: number;
        width: number;
        constructor(data: Uint8ClampedArray | number, width: number, height?: number) {
          if (typeof data === 'number') {
            this.width = data;
            this.height = width;
            this.data = new Uint8ClampedArray(this.width * this.height * 4);
          } else {
            this.data = data;
            this.width = width;
            this.height = height ?? Math.floor(data.length / (width * 4));
          }
        }
      }
      if (typeof globalThis.ImageData === 'undefined') {
        (globalThis as unknown as { ImageData: unknown }).ImageData = StubImageData;
      }
      if (typeof globalThis.document === 'undefined') {
        (globalThis as unknown as { document: unknown }).document = {
          createElement: () => {
            const c = {
              _data: new Uint8ClampedArray(0),
              getContext: () => ({
                clearRect: () => {},
                drawImage: () => {},
                getImageData: (_x: number, _y: number, w: number, h: number) => ({
                  data: new Uint8ClampedArray(w * h * 4),
                  height: h,
                  width: w,
                }),
                globalCompositeOperation: 'source-over',
                putImageData: (img: { data: Uint8ClampedArray }) => {
                  c._data = new Uint8ClampedArray(img.data);
                },
              }),
              height: 0,
              width: 0,
            };
            return c;
          },
        };
      }
      const m = layeredModel(
        'saved-pink-girl',
        [
          { image: bodyImg, name: 'body.png' },
          { image: armImg, name: 'arm_l_upper.png' },
        ],
        {
          canvas: { height: 600, width: 600 },
          format: 'lobehub-live2d-studio/parts@1',
          layout: layout600,
          name: 'saved-pink-girl',
          parts: [
            { file: 'body.png', group: 'body', id: 'body', name: 'Body', x: 216, y: 180, z: 3 },
            { file: 'arm_l_upper.png', group: 'body', id: 'arm_l_upper', name: 'Left Upper Arm', x: 120, y: 180, z: 4.5 },
          ],
        },
        { refine: false },
      );
      const b = m.parts.find((p) => p.id === 'body')!;
      const a = m.parts.find((p) => p.id === 'arm_l_upper')!;
      expect(countUncoveredGap(a, b, 198, 290, 202, 216)).toBe(0);
      expect(alphaAt(b, 190, 240)).toBeGreaterThanOrEqual(200);
      expect(alphaAt(b, 205, 350)).toBe(0);
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
      (globalThis as unknown as { ImageData: unknown }).ImageData = prevImageData;
    }
  });

  it('autoHealProductionQA heals detached contrasting-color shoulder on arm_l_upper', () => {
    const bodyImg = createImage(160, 240);
    fillRect(bodyImg, 0, 0, 160, 240, [40, 45, 70, 255]);
    const armImg = createImage(70, 110);
    fillRect(armImg, 0, 0, 70, 110, [250, 220, 200, 255]);
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 180, z: 3 },
      { id: 'arm_l_upper', image: armImg, name: 'Left Upper Arm', x: 138, y: 185, z: 2.8 },
    ];

    const qaBefore = evaluateProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(qaBefore.issues.some((i) => i.code === 'arm_shoulder_gap' && i.partIds.includes('arm_l_upper'))).toBe(true);

    const healed = autoHealProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
    expect(healed.changedPartIds).toContain('arm_l_upper');
  });

  it('autoHealProductionQA heals thin 2-row corner overlap (< 4 rows) on arm_l_upper', () => {
    const bodyImg = createImage(160, 240);
    fillRect(bodyImg, 0, 0, 160, 240, [40, 45, 70, 255]);
    const armImg = createImage(80, 110);
    fillRect(armImg, 0, 0, 80, 2, [250, 220, 200, 255]); // 5px x 2 rows = 10px overlap
    fillRect(armImg, 0, 2, 60, 108, [250, 220, 200, 255]); // 15px gap below
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 180, z: 3 },
      { id: 'arm_l_upper', image: armImg, name: 'Left Upper Arm', x: 145, y: 185, z: 2.8 },
    ];

    const healed = autoHealProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
  });

  it('autoHealProductionQA heals promoted foreground arm_l_upper (z=7) by extending body behind arm without altering arm z', () => {
    const bodyImg = createImage(160, 240);
    fillRect(bodyImg, 0, 0, 160, 240, [238, 236, 244, 255]);
    const armImg = createImage(70, 110);
    fillRect(armImg, 0, 0, 70, 110, [234, 232, 240, 255]);
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 180, z: 3 },
      { id: 'arm_l_upper', image: armImg, name: 'Left Upper Arm', x: 144, y: 185, z: 7 },
    ];

    const healed = autoHealProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
    const armAfter = healed.parts.find((p) => p.id === 'arm_l_upper')!;
    expect(armAfter.z).toBe(7);
  });

  it('autoHealProductionQA heals raised arm_l_upper whose shoulder sits in the bottom 12% of the layer', () => {
    const bodyImg = createImage(160, 240);
    fillRect(bodyImg, 0, 0, 160, 240, [238, 236, 244, 255]);
    const armImg = createImage(80, 120);
    fillRect(armImg, 0, 0, 60, 106, [234, 232, 240, 255]);
    fillRect(armImg, 10, 106, 70, 14, [234, 232, 240, 255]);
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 180, z: 3 },
      { id: 'arm_l_upper', image: armImg, name: 'Left Upper Arm', x: 134, y: 80, z: 2.8 },
    ];

    const healed = autoHealProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
  });

  it('autoHealProductionQA seals foreground arm_l_upper against both collar and body when shoulder spans above body.y', () => {
    const bodyImg = createImage(160, 200);
    fillRect(bodyImg, 0, 0, 160, 200, [238, 236, 244, 255]);
    const collarImg = createImage(170, 50);
    fillRect(collarImg, 0, 0, 170, 50, [238, 236, 244, 255]);
    const armImg = createImage(70, 110);
    fillRect(armImg, 0, 0, 70, 110, [234, 232, 240, 255]);
    const parts: Part[] = [
      { id: 'body', image: bodyImg, name: 'Body', x: 220, y: 230, z: 3 },
      { id: 'collar', image: collarImg, name: 'Collar', x: 215, y: 180, z: 3.5 },
      { id: 'arm_l_upper', image: armImg, name: 'Left Upper Arm', x: 140, y: 180, z: 4.5 },
    ];

    const healed = autoHealProductionQA(parts, layout600, { height: 600, width: 600 });
    expect(healed.after.issues.some((i) => i.code === 'arm_shoulder_gap')).toBe(false);
    expect(healed.changedPartIds).toEqual(expect.arrayContaining(['collar', 'body']));
  });
});

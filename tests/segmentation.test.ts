import { describe, expect, it } from 'vitest';
import { iou } from '../src/core/image.ts';
import { PART_IDS, autoSplit, buildParts, cleanReferenceBackground, detectLayout, extractForeground, extractForegroundCutout, fallbackFeatureBoxes, isSkin, localizeFaceFromLayers } from '../src/core/segmentation.ts';
import { SYN, syntheticCharacter } from './fixtures.ts';

describe('foreground extraction', () => {
  it('uses alpha when the image is transparent', () => {
    const img = syntheticCharacter();
    const fg = extractForeground(img);
    const count = fg.reduce((a, b) => a + b, 0);
    expect(count).toBeGreaterThan(40000);
    expect(fg[0]).toBe(0);
    expect(fg[(170 * SYN.width) + 200]).toBe(1);
  });
  it('flood-fills a flat opaque background', () => {
    const img = syntheticCharacter({ background: [250, 250, 250] });
    const fg = extractForeground(img);
    expect(fg[0]).toBe(0);
    expect(fg[(170 * SYN.width) + 200]).toBe(1);
    expect(fg[(300 * SYN.width) + 5]).toBe(0);
  });
  it('handles bimodal framed dark-poster + white-margin backgrounds, enclosed arm loops, and corner watermarks', () => {
    const w = 240;
    const h = 360;
    const data = new Uint8ClampedArray(w * h * 4);
    const fill = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) => {
      for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
          const o = (y * w + x) * 4;
          data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
        }
      }
    };
    // White side margins + dark black central poster backdrop
    fill(0, 0, w, h, 224, 222, 222);
    fill(24, 0, w - 24, h, 16, 16, 16);
    // Red dress + pale skin legs touching bottom border
    fill(70, 60, 170, 250, 196, 36, 46);
    fill(85, 250, 115, 360, 215, 198, 202);
    fill(125, 250, 155, 360, 215, 198, 202);
    // Bent akimbo arm loop enclosing a flat black backdrop pocket
    fill(44, 100, 72, 180, 196, 36, 46);
    fill(54, 118, 70, 162, 16, 16, 16); // enclosed pocket
    // Floating white corner watermark in bottom-right
    fill(192, 332, 212, 344, 245, 245, 245);

    const fg = extractForeground({ data, height: h, width: w });
    // Both white margin and black poster are stripped
    expect(fg[10 * w + 5]).toBe(0);
    expect(fg[10 * w + 40]).toBe(0);
    // Enclosed black pocket inside bent arm is stripped
    expect(fg[140 * w + 62]).toBe(0);
    // Floating corner watermark is stripped
    expect(fg[338 * w + 200]).toBe(0);
    // Dress and pale skin legs touching bottom border remain intact foreground
    expect(fg[150 * w + 120]).toBe(1);
    expect(fg[320 * w + 100]).toBe(1);
    expect(fg[355 * w + 140]).toBe(1);

    // cleanReferenceBackground normalizes the dark-poster background & watermark cleanly to pure white
    const cleaned = cleanReferenceBackground({ data, height: h, width: w });
    expect(cleaned.changed).toBe(true);
    expect([...cleaned.image.data.slice((10 * w + 40) * 4, (10 * w + 40) * 4 + 3)]).toEqual([255, 255, 255]);
    expect([...cleaned.image.data.slice((338 * w + 200) * 4, (338 * w + 200) * 4 + 3)]).toEqual([255, 255, 255]);
    expect([...cleaned.image.data.slice((150 * w + 120) * 4, (150 * w + 120) * 4 + 3)]).toEqual([196, 36, 46]);
  });
});

describe('skin classifier', () => {
  it('accepts skin tones and rejects hair / pink fabric / white', () => {
    expect(isSkin(246, 217, 202)).toBe(true);
    expect(isSkin(254, 245, 238)).toBe(true); // pale warm anime skin
    expect(isSkin(238, 230, 229)).toBe(true); // very pale rosy/porcelain anime skin
    expect(isSkin(194, 182, 188)).toBe(true); // pale cool/rosy anime skin
    expect(isSkin(35, 28, 43)).toBe(false);
    expect(isSkin(233, 169, 190)).toBe(false);
    expect(isSkin(189, 178, 195)).toBe(false); // lavender background
    expect(isSkin(172, 170, 175)).toBe(false); // cool grey fabric
    expect(isSkin(235, 230, 222)).toBe(false); // warm cream/beige fabric
    expect(isSkin(233, 232, 230)).toBe(false); // off-white background
    expect(isSkin(255, 255, 255)).toBe(false);
  });
});

describe('layout detection', () => {
  const img = syntheticCharacter();
  const layout = detectLayout(img)!;
  it('finds the face box', () => {
    const truth = { x: 140, y: 100, w: 120, h: 140 };
    expect(layout).not.toBeNull();
    expect(iou(layout.face, truth)).toBeGreaterThan(0.55);
    expect(Math.abs(layout.axisX - SYN.axis)).toBeLessThan(8);
  });
  it('finds both eyes left/right of the axis and the mouth below them', () => {
    expect(layout.eyeL.x + layout.eyeL.w / 2).toBeLessThan(layout.axisX);
    expect(layout.eyeR.x + layout.eyeR.w / 2).toBeGreaterThan(layout.axisX);
    expect(Math.abs(layout.eyeL.y + layout.eyeL.h / 2 - SYN.eyeL.cy)).toBeLessThan(14);
    expect(layout.mouth.y).toBeGreaterThan(layout.eyeL.y + layout.eyeL.h);
    expect(Math.abs(layout.mouth.x + layout.mouth.w / 2 - SYN.mouth.cx)).toBeLessThan(10);
  });
  it('falls back to proportions when there is no skin', () => {
    const f = fallbackFeatureBoxes({ x: 100, y: 100, w: 100, h: 120 }, 150);
    expect(f.eyeL.x).toBeLessThan(f.eyeR.x);
    expect(f.mouth.y).toBeGreaterThan(f.eyeL.y);
  });
  it('picks a pale cool-toned face over larger hands/chest below and stops at the chin pinch', () => {
    // 200x500 character: cool-toned face (y=60..145) connected via two thin fingers (y=145..165) to wide hands+chest (y=165..245)
    const w = 200;
    const h = 500;
    const data = new Uint8ClampedArray(w * h * 4);
    const fillRect = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) => {
      for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
          const i = (y * w + x) * 4;
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
      }
    };
    // dark body silhouette
    fillRect(40, 20, 160, 480, 30, 30, 35);
    // cool/pale face
    fillRect(68, 60, 132, 145, 194, 182, 188);
    // two thin fingers bridging chin to hands/chest
    fillRect(82, 145, 90, 170, 194, 182, 188);
    fillRect(110, 145, 118, 170, 194, 182, 188);
    // wide hands + chest below
    fillRect(48, 170, 152, 245, 220, 188, 172);

    const det = detectLayout({ data, height: h, width: w })!;
    expect(det).not.toBeNull();
    expect(det.face.y).toBeLessThan(70);
    expect(det.face.y + det.face.h).toBeLessThan(165);
    expect(det.face.y + det.face.h).toBeGreaterThan(130);
  });
  it('picks a smaller disconnected upper face over much larger raised hands/chest directly below it', () => {
    // Half/thigh-up character (300x400): bangs-shaded porcelain face (y=55..110, disconnected from hands)
    // above much larger raised hands + exposed chest (y=118..220) whose topRel/cyRel sit inside 0.25..0.42.
    const w = 300;
    const h = 400;
    const data = new Uint8ClampedArray(w * h * 4);
    const fillRect = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) => {
      for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
          const i = (y * w + x) * 4;
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
      }
    };
    // dark hair + outfit silhouette
    fillRect(45, 5, 255, 395, 28, 28, 34);
    // smaller porcelain face under thick bangs (separated from hands by dark choker/shadow)
    fillRect(118, 56, 182, 108, 238, 230, 229);
    // much larger raised hands + exposed chest below the chin
    fillRect(92, 118, 208, 212, 224, 196, 186);

    const det = detectLayout({ data, height: h, width: w })!;
    expect(det).not.toBeNull();
    expect(det.face.y).toBeGreaterThanOrEqual(50);
    expect(det.face.y).toBeLessThan(70);
    expect(det.face.y + det.face.h).toBeLessThan(118);
  });
  it('locates tilted eyes and mouth even when bangs touch the upper eyelashes', () => {
    const w = 300;
    const h = 420;
    const data = new Uint8ClampedArray(w * h * 4);
    const fill = (x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number) => {
      for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
          const o = (y * w + x) * 4;
          data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
        }
      }
    };
    fill(0, 0, w, h, 255, 255, 255);
    // Hair & outfit silhouette
    fill(60, 20, 240, 410, 150, 62, 48);
    // Skin face (x=95..205, y=60..190)
    fill(95, 60, 205, 190, 236, 214, 206);
    // Red-brown bangs overlapping the top of face and directly touching the upper eyelashes
    fill(95, 58, 205, 96, 150, 62, 48);
    // Tilted left eye (center ~132, 104) with lash touching y=96 bangs, sclera + vivid blue iris
    fill(120, 96, 144, 102, 30, 24, 28); // upper lash touching bangs
    fill(122, 102, 142, 112, 240, 242, 248); // sclera
    fill(127, 102, 137, 111, 52, 128, 224); // blue iris
    // Tilted right eye lower & rightward (center ~180, 124) with lash, sclera + vivid blue iris
    fill(168, 116, 192, 122, 30, 24, 28);
    fill(170, 122, 190, 132, 240, 242, 248);
    fill(175, 122, 185, 131, 52, 128, 224);
    // Mouth along downward perpendicular normal (~146, 148)
    fill(138, 145, 154, 151, 148, 86, 82);

    const det = detectLayout({ data, height: h, width: w })!;
    expect(det).not.toBeNull();
    // Both tilted eyes found near true centers (132,104) and (180,124)
    expect(Math.abs(det.eyeL.x + det.eyeL.w / 2 - 132)).toBeLessThan(16);
    expect(Math.abs(det.eyeL.y + det.eyeL.h / 2 - 104)).toBeLessThan(16);
    expect(Math.abs(det.eyeR.x + det.eyeR.w / 2 - 180)).toBeLessThan(16);
    expect(Math.abs(det.eyeR.y + det.eyeR.h / 2 - 124)).toBeLessThan(16);
    // Mouth found along perpendicular face normal near (146, 148)
    expect(Math.abs(det.mouth.x + det.mouth.w / 2 - 146)).toBeLessThan(18);
    expect(Math.abs(det.mouth.y + det.mouth.h / 2 - 148)).toBeLessThan(18);
  });
});

describe('layer-guided face localization', () => {
  const makeLayer = (w: number, h: number, rects: [number, number, number, number, number, number, number][]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (const [x0, y0, x1, y1, r, g, b] of rects) {
      for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
          const i = (y * w + x) * 4;
          data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
      }
    }
    return { data, height: h, width: w };
  };

  it('locates the real face from full-canvas layers even when face pixels fail isSkin and hands/chest are huge', () => {
    const w = 300;
    const h = 400;
    // Source character with cool grey/blue fantasy face (isSkin = false!) and huge warm skin hands/chest below, plus an unmasked lower tail
    const src = makeLayer(w, h, [
      [50, 10, 250, 390, 25, 25, 32],       // dark hair + outfit
      [115, 55, 185, 125, 175, 185, 205],   // grey-blue non-skin face (with a thin centre bang strand later covered by front_hair)
      [85, 132, 215, 235, 232, 202, 188],   // huge warm hands + chest
      [205, 260, 275, 360, 180, 140, 110],  // large unmasked tail in lower body
    ]);
    // front_hair covers crown + bangs + side hair, leaving face open (with a thin centre bang strand)
    const frontHair = makeLayer(w, h, [
      [80, 10, 220, 68, 25, 25, 32],
      [80, 68, 115, 145, 25, 25, 32],
      [185, 68, 220, 145, 25, 25, 32],
      [148, 65, 152, 110, 25, 25, 32],
    ]);
    // back_hair is solid dark hair behind head & shoulders (matches source outside the face, differs from face pixels)
    const backHair = makeLayer(w, h, [[50, 10, 250, 210, 25, 25, 32]]);
    // body covers neck/chest/torso below chin
    const body = makeLayer(w, h, [[60, 130, 240, 390, 25, 25, 32]]);
    // raised arms/hands cover the huge hands area
    const armL = makeLayer(w, h, [[85, 132, 150, 235, 232, 202, 188]]);
    const armR = makeLayer(w, h, [[150, 132, 215, 235, 232, 202, 188]]);

    const loc = localizeFaceFromLayers(src, [
      { id: 'back_hair', image: backHair },
      { id: 'front_hair', image: frontHair },
      { id: 'body', image: body },
      { id: 'arm_l', image: armL },
      { id: 'arm_r', image: armR },
    ]);
    expect(loc).not.toBeNull();
    expect(iou(loc!.face, { x: 115, y: 55, w: 70, h: 70 })).toBeGreaterThan(0.75);
    expect(loc!.face.y + loc!.face.h).toBeLessThan(145);
  });

  it('returns null when front_hair or body is missing', () => {
    const src = makeLayer(100, 120, [[10, 10, 90, 110, 40, 40, 40]]);
    expect(localizeFaceFromLayers(src, [{ id: 'front_hair', image: src }])).toBeNull();
    expect(localizeFaceFromLayers(src, [{ id: 'body', image: src }])).toBeNull();
  });

  it('ignores hallucinated dark fill in front_hair over a pale face and never picks a gap between raised hands below bodyMinY', () => {
    const w = 300;
    const h = 400;
    const src = makeLayer(w, h, [
      [50, 10, 250, 390, 20, 20, 24],       // dark hair + outfit
      [115, 55, 185, 125, 207, 195, 201],   // pale cool porcelain face
      [130, 150, 170, 210, 235, 230, 232],  // white collar / chest gap between hands
    ]);
    // Broken front_hair: accidentally fills the ENTIRE pale face cavity with solid pitch black (2,2,2)!
    const frontHairFilled = makeLayer(w, h, [
      [80, 10, 220, 145, 2, 2, 2],
    ]);
    // Body starts at neck (y=130) with an uncovered pocket between hands (y=150..210) AND a stray noise speck at y=5
    const bodyWithGapAndSpeck = makeLayer(w, h, [
      [150, 5, 152, 7, 20, 20, 24],         // stray noise speck near top of canvas
      [60, 130, 240, 150, 20, 20, 24],
      [60, 150, 130, 210, 20, 20, 24],
      [170, 150, 240, 210, 20, 20, 24],
      [60, 210, 240, 390, 20, 20, 24],
    ]);
    const backHair = makeLayer(w, h, [[50, 10, 250, 210, 2, 2, 2]]);

    const loc = localizeFaceFromLayers(src, [
      { id: 'back_hair', image: backHair },
      { id: 'front_hair', image: frontHairFilled },
      { id: 'body', image: bodyWithGapAndSpeck },
    ]);
    // Because solid-black front_hair contradicts the pale face RGB in src, the real face stays uncovered and is localised accurately
    expect(loc).not.toBeNull();
    expect(iou(loc!.face, { x: 115, y: 55, w: 70, h: 70 })).toBeGreaterThan(0.75);
    expect(loc!.face.y + loc!.face.h).toBeLessThan(145);

    // Even if the face region itself were completely covered by matching pixels, a pocket starting below bodyMinY (y=150 > 130) is strictly rejected
    const srcNoFaceHole = makeLayer(w, h, [
      [50, 10, 250, 390, 20, 20, 24],
      [130, 150, 170, 210, 235, 230, 232],
    ]);
    const rejected = localizeFaceFromLayers(srcNoFaceHole, [
      { id: 'back_hair', image: backHair },
      { id: 'front_hair', image: frontHairFilled },
      { id: 'body', image: bodyWithGapAndSpeck },
    ]);
    expect(rejected).toBeNull();
  });
});

describe('part building', () => {
  const img = syntheticCharacter();
  const res = autoSplit(img)!;
  const by = new Map(res.parts.map((p) => [p.id, p]));

  it('produces the nine expected parts, each non-empty', () => {
    expect(res.parts.map((p) => p.id).sort()).toEqual([...PART_IDS].sort());
    for (const p of res.parts) {
      let opaque = 0;
      for (let i = 3; i < p.image.data.length; i += 4) if (p.image.data[i] > 16) opaque++;
      expect(opaque, p.id).toBeGreaterThan(30);
    }
  });
  it('assigns every foreground pixel to exactly one part (exclusive ownership)', () => {
    const fg = extractForeground(img);
    let unowned = 0;
    for (let i = 0; i < fg.length; i++) if (fg[i] && !res.owner[i]) unowned++;
    expect(unowned).toBe(0);
  });
  it('puts eyes, mouth, face, twintails in the right places', () => {
    const eyeL = by.get('eye_l')!;
    const eyeR = by.get('eye_r')!;
    expect(eyeL.x + eyeL.image.width / 2).toBeLessThan(res.layout.axisX);
    expect(eyeR.x + eyeR.image.width / 2).toBeGreaterThan(res.layout.axisX);
    const tl = by.get('twintail_l')!;
    const tr = by.get('twintail_r')!;
    expect(tl.x + tl.image.width).toBeLessThan(res.layout.axisX - 40);
    expect(tr.x).toBeGreaterThan(res.layout.axisX + 40);
    expect(by.get('front_hair')!.z).toBeGreaterThan(by.get('face')!.z);
    expect(by.get('body')!.z).toBeLessThan(by.get('face')!.z);
  });
  it('removes the eyes from the face base and fills the hole with skin', () => {
    const face = by.get('face')!;
    const px = SYN.eyeL.cx - face.x;
    const py = SYN.eyeL.cy - face.y;
    const i = (py * face.image.width + px) * 4;
    expect(face.image.data[i + 3]).toBe(255);
    // skin-like (not the red iris or white sclera)
    expect(isSkin(face.image.data[i], face.image.data[i + 1], face.image.data[i + 2])).toBe(true);
  });
  it('feathers the eye part edges so it blends into the face', () => {
    const eye = by.get('eye_l')!;
    const edge = (0 * eye.image.width + 0) * 4 + 3;
    const centre = (Math.floor(eye.image.height / 2) * eye.image.width + Math.floor(eye.image.width / 2)) * 4 + 3;
    expect(eye.image.data[edge]).toBeLessThan(eye.image.data[centre] + 1);
  });
  it('rebuilds with a hand-adjusted layout (manual fine-tuning)', () => {
    const moved = buildParts(img, { ...res.layout, eyeL: { ...res.layout.eyeL, x: res.layout.eyeL.x - 6, w: res.layout.eyeL.w + 6 } });
    expect(moved.parts.find((p) => p.id === 'eye_l')!.image.width).toBeGreaterThan(by.get('eye_l')!.image.width - 1);
  });
  it('works for an opaque image with a flat background colour', () => {
    const r = autoSplit(syntheticCharacter({ background: [240, 240, 240] }))!;
    expect(r.parts.length).toBe(9);
  });
  it('extractForegroundCutout removes both dark and pure-white backgrounds into transparent RGBA while keeping dimensions', () => {
    const onWhite = syntheticCharacter({ background: [255, 255, 255] });
    const cutWhite = extractForegroundCutout(onWhite);
    expect(cutWhite.changed).toBe(true);
    expect(cutWhite.image.width).toBe(onWhite.width);
    expect(cutWhite.image.height).toBe(onWhite.height);
    expect(cutWhite.image.data[3]).toBe(0);
    const mid = (Math.floor(onWhite.height * 0.45) * onWhite.width + Math.floor(onWhite.width * 0.5)) * 4;
    expect(cutWhite.image.data[mid + 3]).toBe(255);

    const onDark = syntheticCharacter({ background: [12, 12, 14] });
    const cutDark = extractForegroundCutout(onDark);
    expect(cutDark.changed).toBe(true);
    expect(cutDark.image.data[3]).toBe(0);
    expect(cutDark.image.data[mid + 3]).toBe(255);

    const transparent = syntheticCharacter();
    expect(extractForegroundCutout(transparent).changed).toBe(false);
  });
});

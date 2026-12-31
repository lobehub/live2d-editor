import { describe, expect, it } from 'vitest';

import { CLOSEUPS, closeupGeom, closeupToModel, expandRect, LAYERS, nearestRatio, paddedSize, TIERS, tierApiCalls, tierCredits, tierImages, unbatchedTierCredits, unionRect, opaqueShare, PACK_EXTRAS } from '../src/lib/splitPlan.ts';

describe('split plan', () => {
  it('picks the supported ratio closest to the picture', () => {
    expect(nearestRatio(1752, 2336)).toBe('3:4');
    expect(nearestRatio(1000, 1500)).toBe('2:3');
    expect(nearestRatio(2000, 2000)).toBe('1:1');
    expect(nearestRatio(1920, 1080)).toBe('16:9');
  });
  it('pads to the ratio without cropping or upscaling, within the size cap', () => {
    const a = paddedSize(1000, 1500, '3:4');
    expect(a.canvasW / a.canvasH).toBeCloseTo(0.75, 2);
    expect(a.canvasW).toBeGreaterThanOrEqual(Math.round(1000 * a.scale));
    expect(Math.max(a.canvasW, a.canvasH)).toBeLessThanOrEqual(2048);
    const small = paddedSize(519, 640, '3:4');
    expect(Math.max(small.canvasW, small.canvasH)).toBe(1536);
    expect(small.canvasW / small.canvasH).toBeCloseTo(0.75, 2);
    expect(small.scale).toBeGreaterThan(2);
    expect(paddedSize(1500, 2000, '3:4').scale).toBe(1);
    const wide = paddedSize(1600, 800, '1:1');
    expect(wide.canvasW).toBe(wide.canvasH);
  });
  it('prices a split from the live per-image price using sprite-sheet batching', () => {
    const pricing = { units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }, { name: 'imageInput', rate: 0.004, strategy: 'fixed', unit: 'image' }] };
    expect(unbatchedTierCredits(TIERS[0], pricing)).toBe(9 * 44_000);
    expect(tierApiCalls(TIERS[0])).toBe(6);
    expect(tierCredits(TIERS[0], pricing)).toBe(6 * 44_000);
    expect(tierCredits(TIERS[0], null)).toBeUndefined();
  });
  it('the standard tier adds the four face close-ups and prices them with batching', () => {
    const standard = TIERS.find((t) => t.id === 'standard')!;
    expect(standard.available).toBe(true);
    expect(tierImages(standard)).toBe(9);
    expect(tierApiCalls(standard)).toBe(6);
    expect(CLOSEUPS.eye_l.crop).toBe('eyes');
    for (const id of standard.closeups) expect(CLOSEUPS[id].prompt.length).toBeGreaterThan(20);
    const pricing = { units: [{ name: 'imageGeneration', rate: 0.04, strategy: 'fixed', unit: 'image' }, { name: 'imageInput', rate: 0.004, strategy: 'fixed', unit: 'image' }] };
    expect(tierCredits(standard, pricing)).toBe(6 * 44_000);
  });
  it('lays a close-up out centred and enlarged on a canvas of the ratio', () => {
    const g = closeupGeom({ h: 200, w: 300, x: 100, y: 50 }, '16:9', 1600);
    expect(g.canvasW).toBe(1600);
    expect(g.canvasH).toBe(900);
    expect(g.u).toBeCloseTo(4.5, 5);
    expect(g.oy).toBeCloseTo(0, 5);
    expect(g.ox).toBeCloseTo((1600 - 300 * 4.5) / 2, 5);
  });
  it('maps a box drawn on the close-up canvas back onto the model canvas, even when the model returns another size', () => {
    const rect = { h: 400, w: 300, x: 120, y: 80 };
    const g = closeupGeom(rect, '3:4', 1536);
    const k = 1.7;
    // a box at the crop's top-left quarter, as it sits on the sent canvas, returned at 1.5x the sent size
    const q = 1.5;
    const onCanvas = { h: (rect.h / 4) * g.u, w: (rect.w / 4) * g.u, x: g.ox, y: g.oy };
    const back = closeupToModel(g, k, { h: onCanvas.h * q, w: onCanvas.w * q, x: onCanvas.x * q, y: onCanvas.y * q }, q);
    expect(back.x).toBeCloseTo(k * rect.x, 5);
    expect(back.y).toBeCloseTo(k * rect.y, 5);
    expect(back.w).toBeCloseTo((k * rect.w) / 4, 5);
    expect(back.h).toBeCloseTo((k * rect.h) / 4, 5);
  });
  it('grows and joins rectangles inside the picture', () => {
    expect(expandRect({ h: 10, w: 10, x: 2, y: 2 }, 1, 1, 100, 100)).toEqual({ h: 22, w: 22, x: 0, y: 0 });
    expect(unionRect({ h: 5, w: 5, x: 10, y: 10 }, { h: 5, w: 5, x: 30, y: 12 })).toEqual({ h: 7, w: 25, x: 10, y: 10 });
  });
  it('the fine tier draws every layer the sample model has for the eyes and mouth, each as one generation', () => {
    const fine = TIERS.find((t) => t.id === 'fine')!;
    expect(fine.available).toBe(true);
    expect(tierImages(fine)).toBe(27);
    expect(new Set(fine.closeups).size).toBe(fine.closeups.length);
    const roles = fine.closeups.flatMap((id) => { const sp = (CLOSEUPS[id] as { split?: { role: string } }).split; return sp ? [sp.role] : []; });
    expect(roles.sort()).toEqual(['brow', 'closed', 'highlight', 'iris', 'lashes', 'sclera', 'smile', 'starry']);
    expect(fine.closeups.filter((id) => id.startsWith('mouth')).sort()).toEqual(['mouth_a', 'mouth_cavity', 'mouth_i', 'mouth_lip', 'mouth_o', 'mouth_open', 'mouth_smile']);
    // whole-eye layers belong to the standard tier: next to the split ones they would draw each eye twice
    expect(fine.closeups).not.toContain('eye_l');
  });
  it('measures how much of a box a layer paints over', () => {
    const w = 10;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < 5; y++) for (let x = 0; x < w; x++) data[(y * w + x) * 4 + 3] = 255;
    expect(opaqueShare(data, w, w, { h: 10, w: 10, x: 0, y: 0 })).toBeCloseTo(0.5, 5);
    expect(opaqueShare(data, w, w, { h: 4, w: 10, x: 0, y: 0 })).toBe(1);
    expect(opaqueShare(data, w, w, { h: 4, w: 10, x: 0, y: 6 })).toBe(0);
    expect(opaqueShare(data, w, w, { h: 4, w: 4, x: 50, y: 50 })).toBe(0);
  });
  it('asks the front hair to include a hat', () => {
    expect(LAYERS.front_hair).toMatch(/hat/);
    expect(LAYERS.body).toMatch(/no hat/);
  });
});

import { LAYER_PREFIX, layerIdOfPrompt, tierForLayers } from '../src/lib/splitPlan.ts';

describe('finding a split again', () => {
  it('recognises the standard and hair-block layer prompts and nothing else', async () => {
    const { HAIR_BLOCKS, STANDARD_FACE_PROMPT } = await import('../src/lib/splitPlan.ts');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.front_hair)).toBe('front_hair');
    expect(layerIdOfPrompt(LAYER_PREFIX + HAIR_BLOCKS[0].prompt)).toBe('back_hair');
    expect(layerIdOfPrompt(LAYER_PREFIX + HAIR_BLOCKS[1].prompt)).toBe('front_hair');
    expect(layerIdOfPrompt(LAYER_PREFIX + STANDARD_FACE_PROMPT)).toBe('face');
    expect(layerIdOfPrompt(LAYER_PREFIX + CLOSEUPS.eye_iris.prompt)).toBe('eye_iris');
    expect(layerIdOfPrompt(LAYER_PREFIX + CLOSEUPS.face.prompt)).toBe('face');
    expect(layerIdOfPrompt(LAYER_PREFIX + CLOSEUPS.mouth.prompt)).toBe('mouth');
    expect(layerIdOfPrompt(LAYER_PREFIX + 'only the closed mouth line. Nothing else.')).toBe('mouth');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'the bare face as one complete round head shape, keeping the exact face outline, width and proportions of the picture: plain skin, chin and ears. Do NOT widen or fatten the cheeks; where hair covered the cheeks, jaw, forehead or temples, continue the visible head outline and a slim tapered chin so the head is whole. No hair, no eyes, no eyebrows, no blush, no nose shadow, no mouth, no neck accessories, no clothes; paint plain smooth skin where those were (the face must be a clean base that blush, nose shadow, brows, eyes and mouth are laid over).',
      ),
    ).toBe('face');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the clean face base, head and ears from this illustration, preserving the EXACT painting style, original colour temperature, directional lighting, soft ambient shadows, chin, and delicate soft jawline edge of the input (do NOT flatten the shading, do NOT shift the colour warmer, and do NOT draw a thick dark cartoon outline). Where hair, eyes, eyebrows, blush, nose shadow, mouth or fingers were, cleanly paint them out in the exact same luminous lighting and rendering style so the head is a complete clean base underneath. Remove all residual brow strokes and brow shadows, including fragments behind bangs. No hair, no eyes, no eyebrows, no blush, no nose shadow, no mouth, no hands or fingers, no neck accessories, no collar or outfit. Draw it at exactly the same position and size as in the input. Nothing else.',
      ),
    ).toBe('face');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the visible headwear worn on the head (hat, cap, beret, bonnet, lace headdress, maid headpiece, headband, hair frill, crown, mask or hood) with any lace, flowers, roses, ribbons, bows or badges attached to it, keeping its exact position, scale, tilt and lower edge from the input (do NOT output a blank transparent canvas if any headwear or lace headdress is visible). Do NOT move, enlarge or droop the headwear downward, and do NOT invent or paint a dark hidden underside or inner bowl extending down over the bangs, forehead, face or eyes. No hair, no face, no hanging ear charms.',
      ),
    ).toBe('headwear');
    expect(layerIdOfPrompt(LAYER_PREFIX + 'my edited prompt')).toBeNull();
    expect(layerIdOfPrompt('A single anime character, full body')).toBeNull();
  });
  it('avoids content-policy trigger phrases across layer and closeup prompts', async () => {
    const { isContentPolicyError, safeFallbackPrompt, tierPrompt, ULTRA_DEFAULT, ULTRA_PLUS_LAYERS } = await import('../src/lib/splitPlan.ts');
    const policyTriggers = /\bbare\b|\bbust\b|\bchest\b|\bhips\b|\bthigh\b|\barmpit\b|\bmaid\b|off-shoulder|no clothes|no skirt|without[^.]*skirt|removed parts covered/i;

    expect(CLOSEUPS.face.prompt).not.toMatch(policyTriggers);
    for (const [id, text] of Object.entries(LAYERS)) {
      expect(text, `LAYERS.${id}`).not.toMatch(policyTriggers);
      expect(safeFallbackPrompt(id), `safeFallbackPrompt(${id})`).not.toMatch(policyTriggers);
      expect(layerIdOfPrompt(LAYER_PREFIX + safeFallbackPrompt(id)), `layerIdOfPrompt(fallback:${id})`).toBe(id);
    }
    for (const [id, spec] of Object.entries(CLOSEUPS)) {
      expect(spec.prompt, `CLOSEUPS.${id}`).not.toMatch(policyTriggers);
      expect(safeFallbackPrompt(id), `safeFallbackPrompt(${id})`).not.toMatch(policyTriggers);
      expect(layerIdOfPrompt(LAYER_PREFIX + safeFallbackPrompt(id)), `layerIdOfPrompt(fallback:${id})`).toBe(id);
    }

    expect(tierPrompt('body', 'ultra', [], ULTRA_DEFAULT)!).not.toMatch(policyTriggers);
    expect(tierPrompt('body', 'ultra_plus', [], [...ULTRA_DEFAULT, ...ULTRA_PLUS_LAYERS])!).not.toMatch(policyTriggers);
    expect(safeFallbackPrompt('body', 'ultra', [], ULTRA_DEFAULT)).toContain('above the waistline');
    expect(safeFallbackPrompt('body', 'standard')).not.toContain('above the waistline');
    expect(layerIdOfPrompt(LAYER_PREFIX + safeFallbackPrompt('body', 'ultra', [], ULTRA_DEFAULT))).toBe('body');

    expect(isContentPolicyError(new Error('Content policy check failed. Please revise your prompt.'))).toBe(true);
    expect(isContentPolicyError(new Error('Blocked by safety filter (IMAGE_SAFETY)'))).toBe(true);
    expect(isContentPolicyError(new Error('PROHIBITED_CONTENT'))).toBe(true);
    expect(isContentPolicyError(new Error('502 Bad Gateway'))).toBe(false);
    expect(isContentPolicyError(new Error('Insufficient balance'))).toBe(false);
  });
  it('picks the smallest tier that holds the drawn layers', () => {
    expect(tierForLayers(['back_hair', 'body'])).toBe('standard');
    expect(tierForLayers(['back_hair', 'face', 'eye_l'])).toBe('standard');
    expect(tierForLayers(['back_hair', 'face', 'eyes_closed'])).toBe('fine');
  });
});

import { scaleLayout } from '../src/lib/splitPlan.ts';

describe('layout of a split in progress', () => {
  it('is the detected one scaled to the canvas, whatever layers are drawn', () => {
    const r = (x: number) => ({ h: x, w: x, x, y: x });
    const l = scaleLayout({ axisX: 10, bounds: r(1), eyeL: r(2), eyeR: r(3), face: r(4), mouth: r(5), neckY: 6 }, 2);
    expect(l).toEqual({ axisX: 20, bounds: r(2), eyeL: r(4), eyeR: r(6), face: r(8), mouth: r(10), neckY: 12 });
  });
});

describe('layerResolution', () => {
  it('draws full-canvas layers at 2K and close-ups at 1K', async () => {
    const { layerResolution } = await import('../src/lib/splitPlan.ts');
    expect(layerResolution('back_hair')).toBe('2K');
    expect(layerResolution('body')).toBe('2K');
    expect(layerResolution('face')).toBe('1K');
    expect(layerResolution('mouth_a')).toBe('1K');
    expect(layerResolution('eye_iris')).toBe('1K');
  });
});

describe('ultra tier', () => {
  it('has the fine closeups plus the ultra layers, redraws body/front hair, and draws small parts at 1K', async () => {
    const { ULTRA_DEFAULT, layerResolution, tierForLayers, tierPrompt } = await import('../src/lib/splitPlan.ts');
    const ultra = TIERS.find((t) => t.id === 'ultra')!;
    expect(ultra.layers).toEqual(expect.arrayContaining([...ULTRA_DEFAULT, 'body', 'hair_side_l']));
    expect(tierPrompt('body', 'ultra')).toContain('below the waistline completely EMPTY and TRANSPARENT');
    expect(tierPrompt('body', 'fine')).toBeUndefined();
    expect(tierPrompt('face', 'standard')).toContain('directional lighting, soft ambient shadows, cheek blush, sculpted nose and nose highlights, eyebrows');
    expect(tierPrompt('face', 'standard')).not.toMatch(/\bbare\b|\bskin\b|\bclothes\b/i);
    expect(tierPrompt('face', 'fine')).toBeUndefined();
    expect(tierPrompt('front_hair', 'fine')).toContain('WITHOUT the long side locks');
    expect(tierPrompt('back_hair', 'fine')).toContain('WITHOUT the side locks');
    expect(tierPrompt('back_hair', 'ultra')).toContain('WITHOUT the side locks');
    expect(layerResolution('hair_ornament')).toBe('1K');
    expect(layerResolution('skirt')).toBe('2K');
    expect(tierForLayers(['skirt'])).toBe('ultra');
    expect(TIERS.some((t) => (t.id as string) === 'hair')).toBe(false);
  });

  it('ultra_plus adds 9 high-value occluded layers (7 at 1K, 2 at 2K), coordinates parent prompts, and maps tier lookups', async () => {
    const {
      ALL_EXPRESSION_IDS,
      isUltraTier,
      layerResolution,
      tierForLayers,
      tierPrompt,
      ULTRA_DEFAULT,
      ULTRA_PLUS_CLOSEUPS,
      ULTRA_PLUS_FACE_PROMPT,
      ULTRA_PLUS_LAYERS,
    } = await import('../src/lib/splitPlan.ts');
    const ultraPlus = TIERS.find((t) => t.id === 'ultra_plus')!;
    expect(ultraPlus.available).toBe(true);
    expect(ultraPlus.layers).toHaveLength(22);
    expect(ultraPlus.closeups).toHaveLength(21);
    expect(tierImages(ultraPlus)).toBe(43);
    expect(isUltraTier('ultra')).toBe(true);
    expect(isUltraTier('ultra_plus')).toBe(true);
    expect(isUltraTier('fine')).toBe(false);

    // 7 of 9 new layers bill at cheap 1K; only jacket_torso and back_hair_low are 2K
    expect(layerResolution('jacket_torso')).toBe('2K');
    expect(layerResolution('back_hair_low')).toBe('2K');
    for (const cheap of ['collar', 'neck', 'front_hair_l', 'front_hair_r', 'ears', 'eye_crease', 'mouth_pout']) {
      expect(layerResolution(cheap)).toBe('1K');
    }

    // Parent prompts strip active Ultra+ parts cleanly, and keep them when skipped
    const bodyPlus = tierPrompt('body', 'ultra_plus')!;
    expect(bodyPlus).toContain('outer jacket');
    expect(bodyPlus).toContain('neckline collar');
    expect(bodyPlus).toContain('neck segment');
    expect(bodyPlus).not.toContain(', and neck.');

    const bodyWithoutJacket = tierPrompt('body', 'ultra_plus', [], [...ULTRA_DEFAULT, 'neck'])!;
    expect(bodyWithoutJacket).not.toContain('outer jacket');
    expect(bodyWithoutJacket).toContain('neck segment');

    expect(tierPrompt('front_hair', 'ultra_plus')!).toContain('left-side bangs');
    expect(tierPrompt('front_hair', 'ultra_plus')!).toContain('right-side bangs');
    expect(tierPrompt('back_hair', 'ultra_plus')!).toContain('lower back hair');
    expect(tierPrompt('back_hair', 'ultra_plus', [], ULTRA_DEFAULT)!).not.toContain('it is drawn as its own layer');
    expect(tierPrompt('face', 'ultra_plus')).toBe(ULTRA_PLUS_FACE_PROMPT);
    expect(tierPrompt('face', 'ultra_plus')!).toContain('WITHOUT the human ears');

    // History prompt recognition & tier inference
    expect(layerIdOfPrompt(LAYER_PREFIX + ULTRA_PLUS_FACE_PROMPT)).toBe('face');
    for (const id of ULTRA_PLUS_LAYERS) {
      expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS[id])).toBe(id);
      expect(tierForLayers([id])).toBe('ultra_plus');
    }
    for (const id of ULTRA_PLUS_CLOSEUPS) {
      expect(layerIdOfPrompt(LAYER_PREFIX + CLOSEUPS[id].prompt)).toBe(id);
      expect(tierForLayers([id])).toBe('ultra_plus');
    }

    expect(ALL_EXPRESSION_IDS).toContain('mouth_pout');
  });
});

describe('detected accessories', () => {
  it('parses the vision answer into custom layers and keeps them out of the body prompt', async () => {
    const { parseDetected, isCustomLayer, tierPrompt, layerResolution } = await import('../src/lib/splitPlan.ts');
    const parts = parseDetected({ parts: [
      { description: 'the cream shoulder bag on the left hip', name: 'Shoulder bag', nameZh: '挎包', onHead: false, soft: false },
      { description: 'the long red scarf', name: 'Scarf', nameZh: '围巾', onHead: false, soft: true },
      { description: 'a bad one', name: '', nameZh: '', onHead: false, soft: false },
      { description: 'again', name: 'Shoulder bag', nameZh: '挎包', onHead: false, soft: false },
    ] });
    expect(parts.map((p) => p.id)).toEqual(['acc_hard_body_shoulderbag', 'acc_soft_body_scarf', 'acc_hard_body_shoulderbag2']);
    expect(parts.every((p) => isCustomLayer(p.id))).toBe(true);
    expect(parseDetected('nonsense')).toEqual([]);
    expect(tierPrompt('body', 'ultra', parts)).toContain('the long red scarf');
    expect(tierPrompt(parts[0].id, 'ultra', parts)).toContain('shoulder bag');
    expect(tierPrompt(parts[0].id, 'fine', parts)).toBeUndefined();
    expect(layerResolution(parts[0].id)).toBe('1K');
  });
});

describe('pack extras', () => {
  it('names the parts a sample pack splits out beyond the accessory search', () => {
    expect(Object.keys(PACK_EXTRAS).sort()).toEqual(['ahoge', 'cat_ear_l', 'cat_ear_r', 'tail']);
    for (const [id, p] of Object.entries(PACK_EXTRAS)) expect(p.id).toBe(id);
  });
});

describe('vision face layout parsing and mapping', () => {
  it('parses valid [0..1000] boxes, normalises swapped left/right eyes, and maps to canvas coordinates', async () => {
    const { detectedFaceToLayout, parseFaceLayout } = await import('../src/lib/splitPlan.ts');
    const parsed = parseFaceLayout({
      eyeL: { h: 40, w: 60, x: 540, y: 205 }, // deliberately swapped right/left
      eyeR: { h: 40, w: 60, x: 400, y: 195 },
      face: { h: 170, w: 260, x: 370, y: 135 },
      mouth: { h: 25, w: 60, x: 470, y: 265 },
    });
    expect(parsed).not.toBeNull();
    expect(parsed!.eyeL.x).toBe(400);
    expect(parsed!.eyeR.x).toBe(540);

    const mapped = detectedFaceToLayout(parsed!, 1280, 1920, { h: 1920, w: 1012, x: 134, y: 0 });
    expect(mapped).not.toBeNull();
    expect(mapped!.face.x).toBeCloseTo(1280 * 0.37, 1);
    expect(mapped!.face.y).toBeCloseTo(1920 * 0.135, 1);
    expect(mapped!.axisX).toBeCloseTo(1280 * 0.5, 1);
    expect(mapped!.neckY).toBeCloseTo(1920 * 0.305, 1);
  });

  it('rejects malformed, out-of-face, or non-anatomical vision boxes', async () => {
    const { detectedFaceToLayout, parseFaceLayout } = await import('../src/lib/splitPlan.ts');
    expect(parseFaceLayout(null)).toBeNull();
    // mouth above eyes
    expect(
      parseFaceLayout({
        eyeL: { h: 40, w: 60, x: 400, y: 250 },
        eyeR: { h: 40, w: 60, x: 540, y: 250 },
        face: { h: 170, w: 260, x: 370, y: 135 },
        mouth: { h: 20, w: 50, x: 470, y: 180 },
      }),
    ).toBeNull();
    // face way down in the lower body
    const low = parseFaceLayout({
      eyeL: { h: 30, w: 40, x: 420, y: 760 },
      eyeR: { h: 30, w: 40, x: 540, y: 760 },
      face: { h: 140, w: 220, x: 390, y: 720 },
      mouth: { h: 20, w: 40, x: 480, y: 820 },
    });
    expect(low).not.toBeNull();
    expect(detectedFaceToLayout(low!, 1000, 1000, { h: 1000, w: 800, x: 100, y: 0 })).toBeNull();
  });

  it('recognises the legacy front_hair prompt as well as the updated prompt', () => {
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'the front hair together with any hat, hairband or other headwear worn on the head: the crown with its parting, the bangs and the locks of hair that frame the face. No ribbons or tails below the head, no hair below the shoulders, no face, no skin, no clothes.',
      ),
    ).toBe('front_hair');
    expect(LAYERS.front_hair).toContain('EMPTY and TRANSPARENT');
  });

  it('recognises both updated and legacy leg prompts and forbids inventing absent shoes', () => {
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.leg_l)).toBe('leg_l');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.leg_r)).toBe('leg_r');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the leg on the LEFT side of the image, from the top of the thigh to the foot: skin, sock or stocking and the shoe, complete as one piece; paint the upper thigh that the skirt covered. No skirt, no other leg, no body.',
      ),
    ).toBe('leg_l');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the leg on the RIGHT side of the image, from the top of the thigh to the foot: skin, sock or stocking and the shoe, complete as one piece; paint the upper thigh that the skirt covered. No skirt, no other leg, no body.',
      ),
    ).toBe('leg_r');
    expect(LAYERS.leg_l).toMatch(/Do NOT move, shrink or compress/i);
    expect(LAYERS.leg_r).toMatch(/do NOT invent a foot or shoe/i);
  });

  it('anchors skirt, headwear and accessory prompts against drift and 3D underside/waistband hallucination while preserving legacy lookup', () => {
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.skirt)).toBe('skirt');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.headwear)).toBe('headwear');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.arm_l)).toBe('arm_l');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.arm_r)).toBe('arm_r');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.hair_ornament)).toBe('hair_ornament');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.chest_bow)).toBe('chest_bow');
    expect(layerIdOfPrompt(LAYER_PREFIX + LAYERS.waist_ornament)).toBe('waist_ornament');

    // Legacy prompts from earlier splits still map back to their layer ids
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the skirt or the lower part of the dress that hangs from the waist, with all its layers, frills, hem and any cloth trails; complete the part that the legs, hands and body covered. No legs, no socks, no shoes, no upper body, no bow or hanging charm at the waist.',
      ),
    ).toBe('skirt');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the headwear: the hat, cap, headband, hair frill, mask or headdress worn on top of the head, with any bow or badge attached to it; complete the part hidden behind the hair. No hair, no face, no hanging charms.',
      ),
    ).toBe('headwear');
    expect(
      layerIdOfPrompt(
        LAYER_PREFIX +
          'only the visible headwear worn on the head (hat, cap, beret, headband, hair frill, mask or headdress) with any bow or badge attached to it, keeping its exact position, scale, tilt and lower edge from the input. Do NOT move, enlarge or droop the headwear downward, and do NOT invent or paint a dark hidden underside or inner bowl extending down over the bangs, forehead, face or eyes. No hair, no face, no hanging charms.',
      ),
    ).toBe('headwear');

    // Skirt forbids moving/rotating/shrinking and hollow 3D waistband openings
    expect(LAYERS.skirt).toMatch(/exact position, scale/i);
    expect(LAYERS.skirt).toMatch(/hollow|inner waistband|waist opening/i);
    // Headwear covers bonnets/lace headdresses, forbids blank outputs and drooping underside over bangs/face/eyes
    expect(LAYERS.headwear).toMatch(/exact position, scale/i);
    expect(LAYERS.headwear).toMatch(/bonnet|lace headdress/i);
    expect(LAYERS.headwear).toMatch(/do NOT output a blank/i);
    expect(LAYERS.headwear).toMatch(/underside|inner/i);
    expect(LAYERS.headwear).not.toMatch(/complete the part hidden behind the hair/i);
  });
});

import {
  ANALYZE_SPLIT_SCHEMA,
  classifySuitabilityVerdict,
  fallbackSplitAnalysis,
  parseSplitAnalysis,
  recommendedStandardizeFraming,
} from '../src/lib/splitPlan.ts';
import { buildStandardizePrompt } from '../src/platform/contract.ts';

describe('pre-split suitability diagnosis & standardize prompt', () => {
  const baseGroups = {
    ahoge: { box: null, present: false },
    arms: { box: { h: 250, w: 300, x: 350, y: 380 }, present: true },
    cat_ears: { box: null, present: false },
    chest_bow: { box: null, present: false },
    hair_ornament: { box: null, present: false },
    hair_side: { box: { h: 200, w: 260, x: 370, y: 180 }, present: true },
    hair_tip: { box: null, present: false },
    headwear: { box: { h: 120, w: 220, x: 390, y: 40 }, present: true },
    legs: { box: null, present: false },
    skirt: { box: { h: 260, w: 320, x: 340, y: 650 }, present: true },
    tail: { box: null, present: false },
    waist_ornament: { box: { h: 90, w: 200, x: 400, y: 620 }, present: true },
  };

  it('classifies verdicts deterministically across good, warn, and recommend thresholds', () => {
    expect(classifySuitabilityVerdict([])).toBe('good');
    expect(classifySuitabilityVerdict([{ code: 'framing_crop', severity: 'medium' }])).toBe('good');
    expect(classifySuitabilityVerdict([{ code: 'limb_occlusion', severity: 'high' }])).toBe('warn');
    expect(
      classifySuitabilityVerdict([
        { code: 'framing_crop', severity: 'medium' },
        { code: 'backdrop_noise', severity: 'medium' },
      ]),
    ).toBe('warn');
    expect(
      classifySuitabilityVerdict([
        { code: 'pose_perspective', severity: 'high' },
        { code: 'limb_occlusion', severity: 'high' },
      ]),
    ).toBe('recommend');
    expect(classifySuitabilityVerdict([{ code: 'subject_readiness', severity: 'high' }])).toBe('recommend');
  });

  it('recommends keeping original crop by default for cropped portraits to preserve max detail, and full_body when already full-body', () => {
    expect(recommendedStandardizeFraming('full_body')).toBe('full_body');
    expect(recommendedStandardizeFraming('three_quarter')).toBe('keep');
    expect(recommendedStandardizeFraming('half_body')).toBe('keep');
    expect(recommendedStandardizeFraming('bust_up')).toBe('keep');
  });

  it('parses suitability inside ANALYZE_SPLIT_SCHEMA responses, dedupes codes keeping highest severity, and remains backward compatible when omitted', () => {
    expect(ANALYZE_SPLIT_SCHEMA.schema.required).toContain('suitability');

    // Backward-compatible legacy payload without suitability
    const legacy = parseSplitAnalysis({ extras: [], groups: baseGroups });
    expect(legacy).not.toBeNull();
    expect(legacy!.suitability).toBeUndefined();

    // Rich suitability payload (like an angled hand-on-hip knee-cropped holiday illustration)
    const rich = parseSplitAnalysis({
      extras: [],
      groups: baseGroups,
      suitability: {
        characterSummary: 'Red-haired anime girl in a Santa hat and off-shoulder red holiday dress with star belt',
        framing: 'three_quarter',
        issues: [
          { box: { h: 120, w: 200, x: 400, y: 120 }, code: 'pose_perspective', detail: 'Low angle', detailZh: '仰拍歪头', severity: 'medium' },
          { box: { h: 140, w: 220, x: 390, y: 110 }, code: 'pose_perspective', detail: 'Low-angle tilt', detailZh: '低角度仰拍歪头', severity: 'high' },
          { box: { h: 180, w: 120, x: 560, y: 480 }, code: 'limb_occlusion', detail: 'Hand on hip', detailZh: '右手叉腰压裙', severity: 'high' },
          { box: { h: 100, w: 300, x: 350, y: 890 }, code: 'framing_crop', detail: 'Cropped at knees', detailZh: '膝盖截断', severity: 'medium' },
          { box: null, code: 'unknown_code', detail: 'ignored', detailZh: '忽略', severity: 'high' },
        ],
      },
    });
    expect(rich?.suitability).toBeDefined();
    expect(rich!.suitability!.verdict).toBe('recommend');
    expect(rich!.suitability!.framing).toBe('three_quarter');
    expect(rich!.suitability!.recommendedFraming).toBe('keep');
    expect(rich!.suitability!.issues.map((i) => `${i.code}:${i.severity}`)).toEqual([
      'pose_perspective:high',
      'limb_occlusion:high',
      'framing_crop:medium',
    ]);
    expect(rich!.suitability!.issues[0].detailZh).toBe('低角度仰拍歪头');
    expect(rich!.suitability!.characterSummary).toContain('Santa hat');
  });

  it('produces conservative heuristic suitability fallback without false-positive recommend on clean full-body art', () => {
    const clean = fallbackSplitAnalysis(
      {
        axisX: 500,
        bounds: { h: 1300, w: 500, x: 250, y: 120 },
        eyeL: { h: 30, w: 40, x: 430, y: 310 },
        eyeR: { h: 30, w: 40, x: 530, y: 312 },
        face: { h: 180, w: 180, x: 410, y: 240 },
        mouth: { h: 16, w: 32, x: 484, y: 380 },
        neckY: 420,
      },
      1000,
      1500,
    );
    expect(clean.suitability?.verdict).toBe('good');
    expect(clean.suitability?.framing).toBe('full_body');
    expect(clean.suitability?.issues).toEqual([]);
  });

  it('builds concise delta-only surgical-edit prompts without style-poisoning or characterSummary injection', () => {
    const prompt = buildStandardizePrompt({
      characterSummary: 'modern anime style with clean lineart and Santa hat',
      framing: 'full_body',
      issues: ['pose_perspective', 'limb_occlusion', 'face_occlusion'],
      userNote: 'add red velvet fur-trimmed ankle boots',
    });
    expect(prompt).toMatch(/Edit this exact illustration with minimal changes/i);
    expect(prompt).toMatch(/do not add, resize, or alter hats, ribbons, collars, or outfit pieces/i);
    // Must NEVER inject VLM characterSummary text (which causes clean-lineart style drift)
    expect(prompt).not.toMatch(/modern anime/i);
    expect(prompt).not.toMatch(/clean lineart/i);
    expect(prompt).not.toMatch(/\bA-pose\b/i);
    expect(prompt).not.toMatch(/cel-shading/i);
    expect(prompt).not.toMatch(/cartoon/i);
    expect(prompt).not.toMatch(/Flat even studio lighting/i);
    expect(prompt).not.toMatch(/\bredraw\b/i);
    expect(prompt).toMatch(/Gently level the camera to straight-on eye level/i);
    expect(prompt).toMatch(/Gently relax and lower any arm resting on the waist/i);
    expect(prompt).toMatch(/Shift only stray hair strands/i);
    expect(prompt).toMatch(/complete the lower legs standing side-by-side naturally/i);
    expect(prompt).toMatch(/red velvet fur-trimmed ankle boots/);
    expect(prompt.length).toBeLessThan(1100);

    // Delta-only: when only pose_perspective is flagged, limb/face instructions are omitted
    const poseOnly = buildStandardizePrompt({ framing: 'keep', issues: ['pose_perspective'] });
    expect(poseOnly).toMatch(/Gently level the camera/i);
    expect(poseOnly).not.toMatch(/resting on the waist/i);
    expect(poseOnly).not.toMatch(/stray hair strands/i);
    expect(poseOnly).toMatch(/Keep the exact same framing, zoom level, camera crop, and proportions/i);
    expect(poseOnly).not.toMatch(/extend the bottom/i);
    expect(poseOnly.length).toBeLessThan(700);
  });
});

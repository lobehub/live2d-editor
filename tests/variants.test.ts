import { describe, expect, it } from 'vitest';
import { defaultValues } from '../src/core/params.ts';
import { Controller, EXPRESSIONS, type ExpressionId } from '../src/core/controller.ts';
import { partAlpha, visibility } from '../src/core/variants.ts';

const vals = (o: Record<string, number>) => ({ ...defaultValues(), ...o });

describe('rigs without expression layers keep their base eyes and mouth visible', () => {
  it('a blink or open mouth never fades a base layer that has no replacement', () => {
    const has = new Set(['eye_l', 'eye_l_iris', 'eye_l_lashes', 'eye_l_crease', 'eye_r', 'mouth']);
    const v = vals({ ParamEyeLOpen: 0, ParamEyeROpen: 0, ParamMouthOpenY: 1, ParamMouthForm: 1, ParamEyeLSmile: 1 });
    const vis = visibility(v, has);
    expect(partAlpha('eye_l', v, vis)).toBe(1);
    expect(partAlpha('eye_r', v, vis)).toBe(1);
    expect(partAlpha('mouth', v, vis)).toBe(1);
  });
});

describe('expression layers cross-fade by parameter', () => {
  it('neutral face shows only the base eyes and mouth', () => {
    const v = defaultValues();
    expect(partAlpha('eye_l', v)).toBe(1);
    expect(partAlpha('eye_l_closed', v)).toBe(0);
    expect(partAlpha('eye_r_smile', v)).toBe(0);
    expect(partAlpha('mouth', v)).toBe(1);
    expect(partAlpha('mouth_open', v)).toBe(0);
  });
  it('a closed eye swaps the base eye for the closed layer; smiling wins over closed', () => {
    expect(partAlpha('eye_l_closed', vals({ ParamEyeLOpen: 0 }))).toBe(1);
    expect(partAlpha('eye_l', vals({ ParamEyeLOpen: 0 }))).toBe(0);
    expect(partAlpha('eye_r', vals({ ParamEyeLOpen: 0 }))).toBe(1);
    const s = vals({ ParamEyeLOpen: 0, ParamEyeLSmile: 1 });
    expect(partAlpha('eye_l_smile', s)).toBe(1);
    expect(partAlpha('eye_l_closed', s)).toBe(0);
  });
  it('mouth: open, O and smile layers replace the closed mouth', () => {
    expect(partAlpha('mouth_open', vals({ ParamMouthOpenY: 0.8 }))).toBe(1);
    expect(partAlpha('mouth', vals({ ParamMouthOpenY: 0.8 }))).toBe(0);
    expect(partAlpha('mouth_o', vals({ ParamMouthOpenY: 0.8, ParamMouthFunnel: 1 }))).toBe(1);
    expect(partAlpha('mouth_open', vals({ ParamMouthOpenY: 0.8, ParamMouthFunnel: 1 }))).toBeLessThan(0.1);
    expect(partAlpha('mouth_smile', vals({ ParamMouthForm: 1 }))).toBe(1);
  });
  it('every expression preset sets the same parameter keys so switching resets the face', () => {
    const keys = Object.keys(EXPRESSIONS.normal).sort();
    for (const id of Object.keys(EXPRESSIONS) as ExpressionId[]) expect(Object.keys(EXPRESSIONS[id]).sort()).toEqual(keys);
  });
  it('talk motion moves the mouth through open shapes and ends closed', () => {
    const c = new Controller();
    c.toggles.blink = false;
    c.triggerMotion('talk');
    let max = 0;
    let v = c.values;
    for (let i = 0; i < 120; i++) { v = c.update(1 / 60); max = Math.max(max, v.ParamMouthOpenY); }
    expect(max).toBeGreaterThan(0.3);
    for (let i = 0; i < 240; i++) v = c.update(1 / 60);
    expect(v.ParamMouthOpenY).toBeCloseTo(0, 1);
  });
});

describe('fine-grained layer sets (eye_L_sclera, mouth_lip_open …)', () => {
  const has = new Set(['eye_L_sclera', 'eye_L_iris', 'eye_L_closed', 'eye_L_starry', 'eye_R_sclera', 'eye_R_closed', 'mouth_closed', 'mouth_lip_open', 'mouth_teeth', 'mouth_pout']);
  const a = (id: string, v: Record<string, number>) => partAlpha(id, vals(v), visibility(vals(v), has));
  it('open eye layers fade out and the closed layer fades in when the eye closes', () => {
    expect(a('eye_L_iris', {})).toBe(1);
    expect(a('eye_L_closed', {})).toBe(0);
    expect(a('eye_L_iris', { ParamEyeLOpen: 0 })).toBe(0);
    expect(a('eye_L_closed', { ParamEyeLOpen: 0 })).toBe(1);
    expect(a('eye_R_sclera', { ParamEyeLOpen: 0 })).toBe(1); // other eye unaffected
  });
  it('a wide smile reads as closed eyes when there is no smile layer', () => {
    expect(a('eye_L_closed', { ParamEyeLSmile: 1 })).toBe(1);
    expect(a('eye_L_closed', { ParamEyeLSmile: 0.3 })).toBe(0);
    expect(a('eye_R_closed', { ParamEyeLSmile: 1 })).toBe(0);
  });
  it('starry eyes show only on demand', () => {
    expect(a('eye_L_starry', {})).toBe(0);
    expect(a('eye_L_starry', { ParamEyeStarry: 1 })).toBe(1);
  });
  it('mouth: closed -> open (lip, teeth) -> pout', () => {
    expect(a('mouth_closed', {})).toBe(1);
    expect(a('mouth_lip_open', {})).toBe(0);
    expect(a('mouth_closed', { ParamMouthOpenY: 0.9 })).toBe(0);
    expect(a('mouth_lip_open', { ParamMouthOpenY: 0.9 })).toBeGreaterThan(0.95);
    expect(a('mouth_teeth', { ParamMouthOpenY: 0.9 })).toBeGreaterThan(0.9);
    expect(a('mouth_pout', { ParamMouthOpenY: 0.9, ParamMouthPucker: 1 })).toBeGreaterThan(0.95);
    expect(a('mouth_lip_open', { ParamMouthOpenY: 0.9, ParamMouthPucker: 1 })).toBeLessThan(0.1);
  });
});

describe('wide-open "ah" and teeth "ee" mouths', () => {
  const has = new Set(['mouth', 'mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile']);
  const a = (id: string, v: Record<string, number>) => partAlpha(id, vals(v), visibility(vals(v), has));
  it('a half-open mouth is the medium shape; opening wide hands over to the wide "ah"', () => {
    expect(a('mouth_open', { ParamMouthOpenY: 0.4 })).toBeGreaterThan(0.9);
    expect(a('mouth_a', { ParamMouthOpenY: 0.4 })).toBe(0);
    expect(a('mouth_a', { ParamMouthOpenY: 0.95 })).toBe(1);
    expect(a('mouth_open', { ParamMouthOpenY: 0.95 })).toBe(0);
  });
  it('the "surprised" preset shows one mouth shape, never two cross-faded', () => {
    const v = { ParamMouthOpenY: 0.75, ParamMouthFunnel: 0.15 };
    const shown = ['mouth', 'mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile'].filter((id) => a(id, v) > 0.05);
    expect(shown).toEqual(['mouth_a']);
  });
  it('a wide, half-open mouth shows the teeth "ee"; rounding the lips overrides it', () => {
    expect(a('mouth_i', { ParamMouthOpenY: 0.34, ParamMouthForm: 1 })).toBe(1);
    expect(a('mouth_open', { ParamMouthOpenY: 0.34, ParamMouthForm: 1 })).toBe(0);
    expect(a('mouth_i', { ParamMouthOpenY: 0.34, ParamMouthForm: 1, ParamMouthFunnel: 1 })).toBe(0);
    // the smile layer must not sit on top of the teeth
    expect(a('mouth_smile', { ParamMouthOpenY: 0.34, ParamMouthForm: 1 })).toBe(0);
    expect(a('mouth_smile', { ParamMouthOpenY: 0.95, ParamMouthForm: 1 })).toBe(0);
  });
  it('every vowel shape of the talk motion picks a different layer', () => {
    const shapes: [number, number, number][] = [[0.95, 0.45, 0.15], [0.34, 1, 0], [0.42, -0.45, 0.9], [0.62, 0.65, 0.05], [0.82, -0.35, 0.95]];
    const winners = shapes.map(([o, f, u]) => {
      const v = { ParamMouthOpenY: o, ParamMouthForm: f, ParamMouthFunnel: u };
      const cands = ['mouth_open', 'mouth_a', 'mouth_i', 'mouth_o'].map((id) => [id, a(id, v)] as const);
      return cands.sort((x, y) => y[1] - x[1])[0][0];
    });
    expect(new Set(winners).size).toBeGreaterThanOrEqual(3);
  });
});

describe('starry eyes never ghost over a smiling or closed eye', () => {
  const has = new Set(['eye_l', 'eye_l_iris', 'eye_l_lashes', 'eye_l_crease', 'eye_l_smile', 'eye_l_closed', 'eye_l_starry', 'eye_r', 'eye_r_smile', 'eye_r_closed', 'eye_r_starry']);
  const a = (id: string, v: Record<string, number>) => partAlpha(id, vals(v), visibility(vals(v), has));
  it('the "happy" preset (smile 0.9 + starry 0.35) shows the smile eye with no star layer', () => {
    const happy = { ParamEyeLSmile: 0.9, ParamEyeRSmile: 0.9, ParamEyeStarry: 0.35 };
    expect(a('eye_l_starry', happy)).toBeLessThan(0.05);
    expect(a('eye_l_smile', happy)).toBe(1);
  });
  it('the open eye layers are fully hidden under the happy smile, so nothing ghosts beside the arc', () => {
    const happy = { ParamEyeLSmile: 0.9, ParamEyeRSmile: 0.9, ParamEyeStarry: 0.35 };
    expect(a('eye_l', happy)).toBe(0);
    expect(a('eye_l_iris', happy)).toBe(0);
    expect(a('eye_l_lashes', happy)).toBe(0);
    expect(a('eye_l_crease', happy)).toBe(0);
  });
  it('a gentle smile (smug, 0.2) keeps the open eye whole and shows no smile arc on top', () => {
    const smug = { ParamEyeLOpen: 0.78, ParamEyeLSmile: 0.2 };
    expect(a('eye_l_smile', smug)).toBe(0);
    expect(a('eye_l', smug)).toBe(1);
  });
  it('an open eye still gets the stars', () => {
    expect(a('eye_l_starry', { ParamEyeStarry: 0.35 })).toBeCloseTo(0.35);
  });
});

it('uses cavity fill for layered lips but never behind complete mouth drawings', () => {
  const v = vals({ ParamMouthOpenY: 0.9 });
  const layers = new Set(['mouth_lip', 'mouth_cavity']);
  expect(visibility(v, layers).cavity).toBe(1);
  layers.add('mouth_open');
  expect(visibility(v, layers).cavity).toBe(0);
  layers.add('mouth_a');
  expect(visibility(v, layers).cavity).toBe(0);
});

describe('expression presets: surprised and sleepy stay natural', () => {
  const has = new Set(['eye_l', 'eye_l_closed', 'eye_l_smile', 'eye_l_starry', 'mouth', 'mouth_open', 'mouth_a', 'mouth_i', 'mouth_o', 'mouth_smile']);
  const a = (id: string, v: Record<string, number>) => partAlpha(id, vals(v), visibility(vals(v), has));

  it('surprised uses clean wide eyes (no neon starry overlay) and a compact surprised O mouth instead of giant laughing mouth_a', () => {
    expect(a('eye_l_starry', EXPRESSIONS.surprised)).toBe(0);
    expect(a('eye_l', EXPRESSIONS.surprised)).toBe(1);
    expect(a('mouth_o', EXPRESSIONS.surprised)).toBeGreaterThan(0.9);
    expect(a('mouth_a', EXPRESSIONS.surprised)).toBe(0);
  });

  it('sleepy uses droopy half-lidded eyes (not fully shut) and a small drowsy O yawn instead of giant laughing mouth_a', () => {
    expect(EXPRESSIONS.sleepy.ParamEyeLOpen).toBeGreaterThanOrEqual(0.35);
    expect(EXPRESSIONS.sleepy.ParamEyeLOpen).toBeLessThanOrEqual(0.55);
    expect(a('eye_l_closed', EXPRESSIONS.sleepy)).toBe(0);
    expect(a('mouth_o', EXPRESSIONS.sleepy)).toBeGreaterThan(0.8);
    expect(a('mouth_a', EXPRESSIONS.sleepy)).toBe(0);
  });
});

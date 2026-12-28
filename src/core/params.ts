import type { ParamDef } from './types.ts';

export const PARAMS: ParamDef[] = [
  { id: 'ParamAngleX', name: 'Face X (left/right)', group: 'head', min: -30, max: 30, default: 0, step: 0.1, unit: '°' },
  { id: 'ParamAngleY', name: 'Face Y (up/down)', group: 'head', min: -30, max: 30, default: 0, step: 0.1, unit: '°' },
  { id: 'ParamAngleZ', name: 'Face Z (tilt)', group: 'head', min: -30, max: 30, default: 0, step: 0.1, unit: '°' },
  { id: 'ParamEyeLOpen', name: 'Eye L open', group: 'eyes', min: 0, max: 1, default: 1, step: 0.01 },
  { id: 'ParamEyeROpen', name: 'Eye R open', group: 'eyes', min: 0, max: 1, default: 1, step: 0.01 },
  { id: 'ParamEyeBallX', name: 'Gaze X', group: 'eyes', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamEyeBallY', name: 'Gaze Y', group: 'eyes', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamEyeLSmile', name: 'Eye L smile', group: 'eyes', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamEyeRSmile', name: 'Eye R smile', group: 'eyes', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamEyeStarry', name: 'Starry eyes', group: 'eyes', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamBrowY', name: 'Brow', group: 'brows', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamBrowAngle', name: 'Brow angle', group: 'brows', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamMouthOpenY', name: 'Mouth open', group: 'mouth', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamMouthForm', name: 'Mouth form (smile)', group: 'mouth', min: -1, max: 1, default: 0.25, step: 0.01 },
  { id: 'ParamMouthFunnel', name: 'Mouth funnel (O)', group: 'mouth', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamCheek', name: 'Blush', group: 'mouth', min: 0, max: 1, default: 0.2, step: 0.01 },
  { id: 'ParamFxTear', name: 'Tears FX', group: 'eyes', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamFxSweat', name: 'Sweat drop FX', group: 'head', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamFxAnger', name: 'Anger mark FX', group: 'head', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamFxSparkle', name: 'Sparkle FX', group: 'head', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamFxHeart', name: 'Heart FX', group: 'head', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamFxGloom', name: 'Gloom shadow FX', group: 'head', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamBodyAngleX', name: 'Body X (centre of mass)', group: 'body', min: -10, max: 10, default: 0, step: 0.1, unit: '°' },
  { id: 'ParamBodyAngleZ', name: 'Body Z (twist)', group: 'body', min: -10, max: 10, default: 0, step: 0.1, unit: '°' },
  { id: 'ParamArmL', name: 'Arm L', group: 'body', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamArmR', name: 'Arm R', group: 'body', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamLegL', name: 'Leg L', group: 'body', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamLegR', name: 'Leg R', group: 'body', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamSkirtSway', name: 'Skirt / ribbon sway strength', group: 'physics', min: 0, max: 2, default: 0.5, step: 0.01 },
  { id: 'ParamCatEarGlow', name: 'Cat ear LED glow', group: 'body', min: 0, max: 1.5, default: 0.9, step: 0.01 },
  { id: 'ParamCatEarBounce', name: 'Cat ear bounce', group: 'body', min: -1.5, max: 1.5, default: 0, step: 0.01 },
  { id: 'ParamBreath', name: 'Breath', group: 'body', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamPhysicsGain', name: 'Physics strength', group: 'physics', min: 0, max: 2, default: 1, step: 0.01 },
  { id: 'ParamBustSway', name: 'Bust sway strength', group: 'physics', min: 0, max: 2, default: 0.15, step: 0.01 },
  { id: 'ParamTwintailSway', name: 'Twintail sway strength', group: 'physics', min: 0, max: 2, default: 0.6, step: 0.01 },
  { id: 'ParamWind', name: 'Wind', group: 'physics', min: 0, max: 1, default: 0, step: 0.01 },
  { id: 'ParamHairFront', name: 'Front hair sway (manual)', group: 'physics', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamHairBack', name: 'Back hair sway (manual)', group: 'physics', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamHairTailL', name: 'Twintail L sway (manual)', group: 'physics', min: -1, max: 1, default: 0, step: 0.01 },
  { id: 'ParamHairTailR', name: 'Twintail R sway (manual)', group: 'physics', min: -1, max: 1, default: 0, step: 0.01 },
];

export const PARAM_BY_ID: Record<string, ParamDef> = Object.fromEntries(PARAMS.map((p) => [p.id, p]));

export type Values = Record<string, number>;

export function defaultValues(): Values {
  return Object.fromEntries(PARAMS.map((p) => [p.id, p.default]));
}

export function clampParam(id: string, v: number): number {
  const p = PARAM_BY_ID[id];
  if (!p) return v;
  return Math.max(p.min, Math.min(p.max, v));
}

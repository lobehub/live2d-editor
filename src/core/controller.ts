import { PARAMS, PARAM_BY_ID, clampParam, defaultValues, type Values } from './params.ts';
import { DEFAULT_SETTINGS, type PhysicsSettings } from './physics.ts';

export type ExpressionId = 'normal' | 'happy' | 'smug' | 'tsun' | 'shy' | 'wink' | 'surprised' | 'sleep' | 'angry' | 'sad' | 'cry' | 'sleepy' | 'laugh' | 'pout';
export type MotionId = 'nod' | 'tilt' | 'talk' | 'breeze' | 'jump' | 'shake' | 'lookaround' | 'cheer' | 'sway';

const E = (o: Partial<Record<string, number>>): Values => ({
  ParamEyeLOpen: 1, ParamEyeROpen: 1, ParamEyeLSmile: 0, ParamEyeRSmile: 0, ParamEyeStarry: 0, ParamCatEarGlow: 0.9, ParamBrowY: 0, ParamBrowAngle: 0, ParamMouthOpenY: 0,
  ParamMouthForm: 0.25, ParamMouthFunnel: 0, ParamCheek: 0.2, ParamEyeBallX: 0, ParamEyeBallY: 0,
  ParamFxTear: 0, ParamFxSweat: 0, ParamFxAnger: 0, ParamFxSparkle: 0, ParamFxHeart: 0, ParamFxGloom: 0, ...o,
}) as Values;

/** every preset lists all expression parameters so switching always resets the previous face */
export const EXPRESSIONS: Record<ExpressionId, Values> = {
  normal: E({}),
  happy: E({ ParamCatEarGlow: 1.38, ParamEyeLSmile: 0.9, ParamEyeRSmile: 0.9, ParamEyeStarry: 0.35, ParamBrowY: 0.45, ParamMouthForm: 1, ParamCheek: 0.75, ParamFxSparkle: 0.75, ParamFxHeart: 0.45 }),
  smug: E({ ParamCatEarGlow: 1.2, ParamEyeLOpen: 0.78, ParamEyeROpen: 0.78, ParamEyeLSmile: 0.2, ParamEyeRSmile: 0.2, ParamBrowY: 0.3, ParamBrowAngle: -0.4, ParamMouthForm: 1, ParamCheek: 0.3 }),
  tsun: E({ ParamCatEarGlow: 1.05, ParamEyeLOpen: 0.82, ParamEyeROpen: 0.82, ParamBrowY: -0.35, ParamBrowAngle: 0.8, ParamMouthForm: -0.3, ParamCheek: 0.25, ParamFxAnger: 0.45 }),
  shy: E({ ParamCatEarGlow: 0.72, ParamEyeLOpen: 0.85, ParamEyeROpen: 0.85, ParamBrowY: 0.2, ParamMouthForm: 0.4, ParamCheek: 1, ParamEyeBallY: -0.3, ParamFxSweat: 0.65, ParamFxHeart: 0.85 }),
  wink: E({ ParamCatEarGlow: 1.28, ParamEyeRSmile: 1, ParamEyeStarry: 0.25, ParamBrowY: 0.2, ParamMouthForm: 1, ParamCheek: 0.55, ParamFxSparkle: 0.6, ParamFxHeart: 0.65 }),
  surprised: E({ ParamCatEarGlow: 1.5, ParamEyeStarry: 1, ParamBrowY: 0.9, ParamMouthOpenY: 0.75, ParamMouthFunnel: 0.15, ParamCheek: 0.35, ParamFxSweat: 0.85, ParamFxSparkle: 0.7 }),
  sleep: E({ ParamCatEarGlow: 0.32, ParamEyeLOpen: 0.05, ParamEyeROpen: 0.05, ParamMouthForm: 0.1, ParamCheek: 0.3 }),
  angry: E({ ParamCatEarGlow: 1.45, ParamEyeLOpen: 0.7, ParamEyeROpen: 0.7, ParamBrowY: -0.7, ParamBrowAngle: 1, ParamMouthOpenY: 0.25, ParamMouthForm: -0.8, ParamCheek: 0.45, ParamFxAnger: 1, ParamFxGloom: 0.45 }),
  sad: E({ ParamCatEarGlow: 0.4, ParamEyeLOpen: 0.8, ParamEyeROpen: 0.8, ParamBrowY: 0.35, ParamBrowAngle: -0.9, ParamMouthForm: -0.6, ParamCheek: 0.15, ParamEyeBallY: -0.35, ParamFxTear: 0.45, ParamFxGloom: 0.65 }),
  // wailing: eyes squeezed shut, brows pulled up and slanted, mouth wide open with the corners dragged down, cheeks flushed
  cry: E({ ParamCatEarGlow: 0.3, ParamEyeLOpen: 0.04, ParamEyeROpen: 0.04, ParamBrowY: 0.7, ParamBrowAngle: -1, ParamMouthOpenY: 0.92, ParamMouthForm: -1, ParamMouthFunnel: 0.1, ParamCheek: 0.95, ParamEyeBallY: -0.2, ParamFxTear: 1, ParamFxGloom: 0.8 }),
  // a yawn: eyes fully handed over to the closed layer (open <= 0.06) and the mouth a pure wide 'ah' (open >= 0.68, no funnel) so no two drawings cross-fade into a doubled eye/mouth; eyes nearly shut, mouth wide in an O, brows drooping — reads as sleepy rather than a half-lidded smile
  sleepy: E({ ParamCatEarGlow: 0.45, ParamEyeLOpen: 0.04, ParamEyeROpen: 0.04, ParamBrowY: 0.15, ParamBrowAngle: -0.5, ParamMouthOpenY: 0.75, ParamMouthForm: -0.15, ParamMouthFunnel: 0, ParamCheek: 0.35, ParamEyeBallY: -0.4, ParamFxSweat: 0.35 }),
  laugh: E({ ParamCatEarGlow: 1.4, ParamEyeLSmile: 1, ParamEyeRSmile: 1, ParamBrowY: 0.6, ParamMouthOpenY: 0.8, ParamMouthForm: 1, ParamCheek: 0.9, ParamFxSparkle: 0.95 }),
  pout: E({ ParamCatEarGlow: 0.9, ParamEyeLOpen: 0.88, ParamEyeROpen: 0.88, ParamBrowY: -0.2, ParamBrowAngle: 0.5, ParamMouthOpenY: 0.05, ParamMouthForm: -0.4, ParamMouthFunnel: 0.7, ParamCheek: 0.6, ParamEyeBallX: 0.3, ParamFxGloom: 0.35 }),
};

/** speech shapes (あ い う え お) driven through MouthOpenY / MouthForm / MouthFunnel */
const VISEMES: { open: number; form: number; funnel: number }[] = [
  { open: 0.95, form: 0.45, funnel: 0.15 },
  { open: 0.34, form: 1, funnel: 0 },
  { open: 0.42, form: -0.45, funnel: 0.9 },
  { open: 0.62, form: 0.65, funnel: 0.05 },
  { open: 0.82, form: -0.35, funnel: 0.95 },
];

export const MOTION_DURATION: Record<MotionId, number> = { nod: 1.2, tilt: 1.4, talk: 3, breeze: 3.5, jump: 0.65, shake: 1.3, lookaround: 3, cheer: 1.4, sway: 3.2 };

interface Active {
  id: MotionId;
  t: number;
}

export interface Toggles {
  follow: boolean;
  blink: boolean;
  breath: boolean;
  physics: boolean;
  /** the cat-ear LED glow pulses */
  glow: boolean;
}

/** DOM-free animation state: manual slider values + automatic drivers → effective parameter values. */
export class Controller {
  /** slider (manual) values */
  base: Values = defaultValues();
  toggles: Toggles = { follow: true, blink: true, breath: true, physics: true, glow: true };
  settings: PhysicsSettings = { ...DEFAULT_SETTINGS };
  private gaze = { x: 0, y: 0, vx: 0, vy: 0 };
  /** normalised pointer target, -1..1 (y down); null = idle */
  pointer: { x: number; y: number } | null = null;
  private follow = { x: 0, y: 0 };
  private time = 0;
  private blinkAt = 2.2;
  private blinkT = -1;
  private tween: { to: Values; from: Values; t: number; dur: number } | null = null;
  private motions: Active[] = [];
  readonly blinkDuration = 0.3;
  rng: () => number = Math.random;

  /** effective values from the last update */
  values: Values = defaultValues();

  setBase(id: string, value: number): void {
    this.base[id] = clampParam(id, value);
    // grabbing the breath slider takes over from the automatic breathing
    if (id === 'ParamBreath') this.toggles.breath = false;
  }

  reset(): void {
    this.base = defaultValues();
    this.tween = null;
    this.motions = [];
  }

  setExpression(id: ExpressionId): void {
    const to = EXPRESSIONS[id];
    const from: Values = {};
    for (const k of Object.keys(to)) from[k] = this.base[k];
    this.tween = { to, from, t: 0, dur: 0.3 };
  }

  triggerMotion(id: MotionId): void {
    this.motions = this.motions.filter((m) => m.id !== id);
    this.motions.push({ id, t: 0 });
  }

  activeMotions(): MotionId[] {
    return this.motions.map((m) => m.id);
  }

  /** 0 = closed … 1 = open */
  blinkOpen(): number {
    if (this.blinkT < 0) return 1;
    const t = this.blinkT / this.blinkDuration;
    if (t < 0.3) return 1 - t / 0.3;
    if (t < 0.4) return 0;
    return (t - 0.4) / 0.6;
  }

  /** mouth opening driven by playing audio, 0 when nothing is playing */
  speechLevel = 0;

  update(dt: number): Values {
    dt = Math.min(dt, 0.1);
    this.time += dt;

    if (this.tween) {
      this.tween.t += dt;
      const k = Math.min(1, this.tween.t / this.tween.dur);
      const e = k * k * (3 - 2 * k);
      for (const key of Object.keys(this.tween.to)) {
        this.base[key] = this.tween.from[key] + (this.tween.to[key] - this.tween.from[key]) * e;
      }
      if (k >= 1) this.tween = null;
    }

    // blink
    if (this.toggles.blink) {
      if (this.blinkT >= 0) {
        this.blinkT += dt;
        if (this.blinkT >= this.blinkDuration) {
          this.blinkT = -1;
          // now and then people blink twice in a row
          this.blinkAt = this.rng() < 0.16 ? this.time + 0.14 : this.time + this.settings.blinkInterval * (0.6 + this.rng() * 0.8);
        }
      } else if (this.time >= this.blinkAt) {
        this.blinkT = 0;
      }
    } else {
      this.blinkT = -1;
    }
    const blink = this.blinkOpen();

    // follow (pointer) with easing
    const tx = this.toggles.follow && this.pointer ? this.pointer.x : 0;
    const ty = this.toggles.follow && this.pointer ? this.pointer.y : 0;
    const k = 1 - Math.exp(-dt * 7);
    this.follow.x += (tx - this.follow.x) * k;
    this.follow.y += (ty - this.follow.y) * k;

    const v: Values = { ...this.base };
    v.ParamAngleX += this.follow.x * 22;
    v.ParamAngleY += -this.follow.y * 16;
    v.ParamAngleZ += this.follow.x * 4;
    // gaze follows the pointer through a spring: eye jelly = how much it overshoots and wobbles
    const jelly = this.settings.eyeJelly;
    const gtx = this.follow.x * 0.8;
    const gty = -this.follow.y * 0.7;
    if (jelly <= 0.01) {
      this.gaze = { x: gtx, y: gty, vx: 0, vy: 0 };
    } else {
      const w = 11;
      const zeta = Math.max(0.18, 1.0 - 0.4 * jelly);
      const n = Math.max(1, Math.ceil(dt / 0.004));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        this.gaze.vx += (w * w * (gtx - this.gaze.x) - 2 * zeta * w * this.gaze.vx) * h;
        this.gaze.vy += (w * w * (gty - this.gaze.y) - 2 * zeta * w * this.gaze.vy) * h;
        this.gaze.x += this.gaze.vx * h;
        this.gaze.y += this.gaze.vy * h;
      }
    }
    // the glossy highlights wobble a little on their own when the gaze moves (liquid eye jelly)
    v._jellyX = -this.gaze.vx * 0.006 * jelly;
    v._jellyY = -this.gaze.vy * 0.006 * jelly;
    v.ParamEyeBallX += this.gaze.x;
    // arms: a slow idle sway, and they follow the head a little
    v.ParamArmL += Math.sin(this.time * 1.15) * 0.14 - this.follow.x * 0.14 + this.follow.y * 0.08;
    v.ParamArmR += Math.sin(this.time * 1.15 + 0.6) * 0.14 + this.follow.x * 0.14 + this.follow.y * 0.08;
    // legs: a faint weight shift
    v.ParamLegL += Math.sin(this.time * 0.9) * 0.06;
    v.ParamLegR += Math.sin(this.time * 0.9 + 2.2) * 0.06;
    v.ParamEyeBallY += this.gaze.y;
    v.ParamBodyAngleX += this.follow.x * 2;
    v.ParamEyeLOpen *= blink;
    v.ParamEyeROpen *= blink;
    if (this.toggles.breath) v.ParamBreath = 0.5 + 0.5 * Math.sin((this.time / 3.6) * this.settings.breathRate * Math.PI * 2);
    // idle life: faint head drift
    v.ParamAngleX += Math.sin(this.time * 0.7) * 1.2;
    v.ParamAngleZ += Math.sin(this.time * 0.5 + 1) * 0.8;
    // LED pulse: the glow breathes slowly
    if (this.toggles.glow) v.ParamCatEarGlow += 0.09 * Math.sin(this.time * 2.55) + 0.03 * Math.sin(this.time * 5.2);
    v._jump = 0;
    v._fxTime = this.time;

    // motions
    this.motions = this.motions.filter((m) => {
      m.t += dt;
      const dur = MOTION_DURATION[m.id];
      const p = m.t / dur;
      if (p >= 1) return false;
      switch (m.id) {
        case 'nod':
          v.ParamAngleY += -10 * Math.abs(Math.sin(p * Math.PI * 2));
          break;
        case 'tilt':
          v.ParamAngleZ += 9 * Math.sin(p * Math.PI);
          v.ParamAngleX += 4 * Math.sin(p * Math.PI);
          break;
        case 'talk': {
          const env = Math.min(1, Math.sin(p * Math.PI) * 3);
          const idx = Math.floor(m.t / 0.2) % VISEMES.length;
          const syl = 0.5 + 0.5 * Math.sin((m.t / 0.2) * Math.PI * 2 - Math.PI / 2); // each syllable opens then closes
          const vs = VISEMES[(idx * 3 + 1) % VISEMES.length];
          v.ParamMouthOpenY = Math.max(v.ParamMouthOpenY, vs.open * syl * env);
          v.ParamMouthForm = v.ParamMouthForm + (vs.form - v.ParamMouthForm) * syl * env;
          v.ParamMouthFunnel = Math.max(v.ParamMouthFunnel, vs.funnel * syl * env);
          break;
        }
        case 'breeze':
          v.ParamWind = Math.min(1, v.ParamWind + Math.sin(p * Math.PI) * 0.9);
          break;
        case 'jump':
          v._jump += Math.sin(p * Math.PI) * (1 - p * 0.3);
          break;
        case 'shake':
          // a quick "no": the head swings left and right and settles, the body follows a beat late
          v.ParamAngleX += 14 * Math.sin(p * Math.PI * 4) * (1 - p);
          v.ParamAngleZ += 3 * Math.sin(p * Math.PI * 4 + 0.5) * (1 - p);
          v.ParamBodyAngleX += 2.5 * Math.sin(p * Math.PI * 4 - 0.6) * (1 - p);
          break;
        case 'lookaround': {
          // left, right, back to the middle: head and eyes lead, the body stays
          const sweep = Math.sin(p * Math.PI * 2) * Math.min(1, Math.sin(p * Math.PI) * 2.2);
          v.ParamAngleX += 16 * sweep;
          v.ParamEyeBallX += 0.7 * sweep;
          v.ParamAngleZ += 3 * sweep;
          break;
        }
        case 'cheer': {
          // a hop with both arms up
          const e = Math.sin(p * Math.PI);
          v._jump += e * 0.9;
          v.ParamArmL += 0.9 * e;
          v.ParamArmR += 0.9 * e;
          v.ParamAngleY += 5 * e;
          break;
        }
        case 'sway': {
          // a happy side-to-side sway from the hips
          const e = Math.min(1, Math.sin(p * Math.PI) * 2.5);
          const ph = p * Math.PI * 4;
          v.ParamBodyAngleX += 6 * Math.sin(ph) * e;
          v.ParamAngleZ += -5 * Math.sin(ph) * e;
          v.ParamAngleX += 4 * Math.sin(ph - 0.5) * e;
          v.ParamSkirtSway = Math.min(2, v.ParamSkirtSway + 0.6 * e);
          break;
        }
      }
      return true;
    });

    // recorded voice: the mouth follows the loudness (0..1) set by whoever plays the audio
    if (this.speechLevel > 0) v.ParamMouthOpenY = Math.max(v.ParamMouthOpenY, this.speechLevel);

    for (const p of PARAMS) v[p.id] = clampParam(p.id, v[p.id]);
    this.values = v;
    return v;
  }
}

export { PARAM_BY_ID };

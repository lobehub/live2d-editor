/**
 * Assemble a NanoBanana (Gemini image) part split into a layered sample.
 *
 *   node scripts/assemble-nanobanana-sample.mjs <inDir> <outDir>
 *
 * inDir contains (all on the same canvas, chroma-green #00FF00 background):
 *   part_<id>.png   for back_hair, body, face, front_hair, eye_l, eye_r, mouth (+ twintail_l/r when usable)
 *   v_closed.png, v_smile.png, v_open.png, v_o.png, v_msmile.png   face close-ups with one change each
 *   config.json     { canvas:[W,H], crop:[x,y,w,h] (where the close-up sits on the canvas), skip:[ids] }
 * Green is keyed to alpha with despill, parts are trimmed, eye/mouth positions are detected from the keyed parts,
 * expression variants are cut around them with feathered edges, and manifest.json (with layout) is written.
 * Hair tier: part_hair_side_l/r.png and part_hair_tip_l/r.png next to back_hair/front_hair give six hair blocks; set `"skip": ["twintail_l","twintail_r"]`
 * when the blocks replace the twin tails (`splitTails`/`splitY` then are not needed). Each block is emitted as its own part, and the
 * manifest lists which spring chain moves it (HAIR_CHAINS below mirrors SWAY in src/core/rig.ts).
 * Needs ImageMagick (`convert`).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';

const inDir = process.argv[2];
const out = process.argv[3] ?? 'public/sample/nanobanana';
const cfg = JSON.parse(readFileSync(join(inDir, 'config.json'), 'utf8'));
const [W, H] = cfg.canvas;
const [cx0, cy0, cw, ch] = cfg.crop;
const Z = { back_hair: 1, twintail_l: 11, twintail_r: 11, body: 3, skirt: 4, arm_l: 4.5, arm_r: 4.5, ribbon_bow: 5, face: 7, eye_l: 9, eye_r: 9, mouth: 9, front_hair: 11,
  // hair tier: side locks over the face edge, tips hanging over the shoulders (each block gets its own spring in core/rig.ts SWAY)
  hair_side_l: 10.5, hair_side_r: 10.5, hair_tip_l: 10.4, hair_tip_r: 10.4,
  // full tier (BODY_BLOCKS in src/lib/splitPlan.ts): clothes, limbs and accessories as blocks
  top: 3, outer: 4.2, arm_upper_l: 4.5, arm_upper_r: 4.5, arm_lower_l: 4.6, arm_lower_r: 4.6, leg_l: 2.9, leg_r: 2.9,
  acc_head: 11.5, acc_ear_l: 10.6, acc_ear_r: 10.6, acc_back: 2, acc_hang: 5.5 };
Object.assign(Z, cfg.z ?? {});
const native = !!cfg.native; // layers come with a real alpha channel (Nano Banana 3): no chroma keying
const skip = new Set(cfg.skip ?? []);
mkdirSync(out, { recursive: true });
const manifest = { format: 'lobehub-live2d-studio/parts@1', canvas: { width: W, height: H }, parts: [] };
const boxes = {};

/** remove stray specks: keep only the largest connected region ('largest'), or drop regions under 400 px ('small') */
function dropNoise(data, mode, minSize = 400) {
  const label = new Int32Array(W * H);
  const sizes = [0];
  const stack = [];
  for (let s0 = 0; s0 < W * H; s0++) {
    if (label[s0] || data[s0 * 4 + 3] <= 8) continue;
    const id = sizes.length;
    let n = 0;
    stack.push(s0);
    label[s0] = id;
    while (stack.length) {
      const p = stack.pop();
      n++;
      const x = p % W, y = (p / W) | 0;
      for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) {
        if (q >= 0 && !label[q] && data[q * 4 + 3] > 8) { label[q] = id; stack.push(q); }
      }
    }
    sizes.push(n);
  }
  const biggest = sizes.indexOf(Math.max(...sizes.slice(1)));
  for (let p = 0; p < W * H; p++) {
    const l = label[p];
    if (l && (mode === 'largest' ? l !== biggest : sizes[l] < minSize)) data[p * 4 + 3] = 0;
  }
}

// display names / categories for the layers panel
const META = [
  [/^back_hair$/, 'Back Hair', '后发', 'hair'], [/^back_hair_low$/, 'Back Hair Tips', '后发发梢', 'hair'], [/^twintail_([lr])_low$/, 'Twin Tail Tip', '双马尾发梢', 'hair'], [/^front_hair$/, 'Front Hair & Crown', '前发与头顶', 'hair'],
  [/^hair_side_([lr])$/, 'Side Hair', '侧发', 'hair'], [/^hair_tip_([lr])$/, 'Hair Tips', '发梢', 'hair'],
  [/^twintail_l$/, 'Left Twin Tail', '左双马尾', 'hair'], [/^twintail_r$/, 'Right Twin Tail', '右双马尾', 'hair'],
  [/^body$/, 'Torso & Legs', '躯干与双腿', 'body'], [/^skirt$/, 'Skirt', '裙子', 'body'], [/^arm_l$/, 'Left Arm', '左臂', 'body'], [/^arm_r$/, 'Right Arm', '右臂', 'body'], [/^ribbon_bow$/, 'Bow & Heart Brooch', '领结与爱心胸针', 'accessory'],
  [/^face$/, 'Face Base', '脸底', 'head'],
  [/^eye_([lr])_sclera$/, 'Eyeball', '眼球', 'face'], [/^eye_([lr])_iris$/, 'Iris', '虹膜', 'face'], [/^eye_([lr])_highlight$/, 'Eye Highlight', '眼睛高光', 'face'],
  [/^eye_([lr])_lashes$/, 'Lashes & Lid', '睫毛与眼睑', 'face'], [/^eye_([lr])_closed$/, 'Closed Eye', '闭眼', 'face'], [/^eye_([lr])_smile$/, 'Smiling Eye', '笑眼', 'face'], [/^eye_([lr])_starry$/, 'Starry Eye', '星星眼', 'face'],
  [/^mouth$/, 'Mouth', '嘴', 'face'], [/^mouth_open$/, 'Mouth Open', '张嘴', 'face'], [/^mouth_o$/, 'Mouth O', '圆口', 'face'], [/^mouth_a$/, 'Mouth Ah', '大张嘴', 'face'], [/^mouth_i$/, 'Mouth Ee', '龇牙嘴', 'face'], [/^mouth_smile$/, 'Mouth Smile', '微笑嘴', 'face'],
];
function metaFor(id) {
  for (const [re, en, zh, group] of META) {
    const m = re.exec(id);
    if (!m) continue;
    const side = m[1] ? (m[1] === 'l' ? ['Left ', '左'] : ['Right ', '右']) : ['', ''];
    return { name: side[0] + en, nameZh: side[1] + zh, group };
  }
  return {};
}

/** split a layer at a row into the part above it and a `_low` tip part below, crossfaded over `feather` rows */
function emitSplit(id, data, row, feather, kind) {
  // Two layers that are both half transparent composite to only 75% opaque (0.5 + 0.5 * 0.5), which leaves a see-through
  // stripe at the seam. So at every row one of the two layers must be fully opaque: the root stays opaque down to the cut
  // and fades out below it, the tip fades in above the cut and is opaque from the cut down (it is drawn on top).
  const up = new Uint8ClampedArray(data), low = new Uint8ClampedArray(data);
  const ramp = (v) => Math.max(0, Math.min(1, v));
  for (let y = 0; y < H; y++) {
    const kUp = 1 - ramp((y - row) / feather); // 1 down to the cut, then fades out
    const kLow = ramp((y - (row - feather)) / feather); // fades in above the cut, 1 from the cut down
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4 + 3;
      const a = data[i];
      up[i] = a * kUp;
      low[i] = a * kLow;
    }
  }
  emit(id, up, kind);
  emit(`${id}_low`, low, kind);
}

/** trim a keyed part to its alpha bounds, write it and register it in the manifest */
function emit(id, data, kind, z) {
  dropNoise(data, kind === 'front_hair' || kind === 'hair_block' || kind === 'tail' || kind === 'eyepart' || id === 'back_hair' || id === 'body' ? 'small' : 'largest', kind === 'eyepart' ? 3 : 400);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const o = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) o.data.set(data.subarray(((y + y0) * W + x0) * 4, ((y + y0) * W + x0 + w) * 4), y * w * 4);
  writeFileSync(join(out, `${id}.png`), PNG.sync.write(o));
  // tails cut from the front hair keep the front hair's parallax depth so the seam never tears when the head turns
  manifest.parts.push({ id, file: `${id}.png`, x: x0, y: y0, z: z ?? Z[id] ?? Z[id.replace(/_low$/, '')], ...metaFor(id), ...(kind === 'tail' ? { depth: 1.2 } : {}) });
  boxes[id] = { x: x0, y: y0, w, h };
  // arms rotate about the shoulder: the inner, upper corner of the arm
  if (id === 'arm_l' || id === 'arm_r') {
    const f = cfg.armPivot ?? [0.88, 0.12];
    const last = manifest.parts[manifest.parts.length - 1];
    last.pivot = [id === 'arm_l' ? x0 + w * f[0] : x0 + w * (1 - f[0]), y0 + h * f[1]];
  }
}

for (const id of Object.keys(Z)) {
  const file = join(inDir, `part_${id}.png`);
  if (skip.has(id) || !existsSync(file)) continue;
  if ((id === 'eye_l' || id === 'eye_r') && cfg.eyeCrop && existsSync(join(inDir, 'ey_sclera.png'))) continue; // built from the eye close-up below
  const png = PNG.sync.read(readFileSync(file));
  if (png.width !== W || png.height !== H) throw new Error(`${file}: expected ${W}x${H}, got ${png.width}x${png.height}`);
  const data = png.data;
  for (let y = 0; y < H && !native; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const green = g - Math.max(r, b);
      let a = 255;
      if (green > 70) a = 0;
      else if (green > 25) a = Math.round(255 * (1 - (green - 25) / 45));
      if (a > 0 && green > 4) data[i + 1] = Math.max(r, b) + Math.min(green, 3); // despill (keep edge pixels from glowing green)
      data[i + 3] = a;
    }
  }
  // cut the twin tails out of this layer: left/right of the head, crossfaded so the three layers sum to the original
  const sp = id === 'front_hair' ? cfg.splitTails : null;
  const tails = sp ? { twintail_l: new Uint8ClampedArray(data), twintail_r: new Uint8ClampedArray(data) } : null;
  if (sp) {
    const f = sp.feather ?? 24;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4 + 3;
        const kl = Math.max(0, Math.min(1, (sp.left + f / 2 - x) / f));   // 1 left of the cut, 0 right of it
        const kr = Math.max(0, Math.min(1, (x - (sp.right - f / 2)) / f));
        const a = data[i];
        tails.twintail_l[i] = a * kl;
        tails.twintail_r[i] = a * kr;
        data[i] = a * (1 - kl) * (1 - kr);
      }
    }
  }
  // The model draws the twin tails into the back hair too. Drawn twice they move apart and look like two heads, so cut the
  // tails out of the back hair (their mask grown by `tailGrow` px, softened).
  const haveTails = existsSync(join(inDir, 'part_twintail_l.png')) && existsSync(join(inDir, 'part_twintail_r.png'));
  if (id === 'back_hair' && haveTails && cfg.cutTails !== false) {
    const grow = cfg.tailGrow ?? 7;
    const mask = new Float32Array(W * H);
    for (const side of ['l', 'r']) {
      const t = PNG.sync.read(readFileSync(join(inDir, `part_twintail_${side}.png`)));
      for (let p = 0; p < W * H; p++) if (t.data[p * 4 + 3] > 128) mask[p] = 1;
    }
    // grow (separable box dilation), then a short linear softening
    const dil = (src, horizontal) => {
      const out = new Float32Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let v = 0;
        for (let k = -grow; k <= grow; k++) {
          const xx = horizontal ? x + k : x, yy = horizontal ? y : y + k;
          if (xx >= 0 && yy >= 0 && xx < W && yy < H && src[yy * W + xx] > v) v = src[yy * W + xx];
        }
        out[y * W + x] = v;
      }
      return out;
    };
    const grown = dil(dil(mask, true), false);
    for (let p = 0; p < W * H; p++) data[p * 4 + 3] = Math.round(data[p * 4 + 3] * (1 - grown[p]));
  }
  // Where a tail was cut out of the back hair there is nothing behind it any more: when the tail swings away the page shows
  // through (a hollow). Pad that space with a flat dark hair tone shaped like the tail, shrunk so it stays hidden at rest.
  if (id === 'back_hair' && cfg.padTails !== false && existsSync(join(inDir, 'part_twintail_l.png')) && existsSync(join(inDir, 'part_twintail_r.png'))) {
    const shrink = cfg.padShrink ?? 10;
    const union = new Uint8Array(W * H);
    for (const side of ['l', 'r']) {
      const t = PNG.sync.read(readFileSync(join(inDir, `part_twintail_${side}.png`)));
      for (let p = 0; p < W * H; p++) if (t.data[p * 4 + 3] > 128) union[p] = 1;
    }
    // erode by `shrink` px (square window, separable) so the pad is smaller than the tail
    const er = (src, horizontal) => {
      const out = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let ok = 1;
        for (let k = -shrink; k <= shrink && ok; k++) {
          const xx = horizontal ? x + k : x, yy = horizontal ? y : y + k;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H || !src[yy * W + xx]) ok = 0;
        }
        out[y * W + x] = ok;
      }
      return out;
    };
    // a generated layer of the hair that hangs behind each tail beats a flat tone: use it when it exists
    const behindFile = join(inDir, 'part_tails_behind.png');
    if (existsSync(behindFile)) {
      const b = PNG.sync.read(readFileSync(behindFile));
      for (let p = 0; p < W * H; p++) {
        const a = b.data[p * 4 + 3];
        if (a < 8) continue;
        const under = data[p * 4 + 3] / 255; // keep any back hair already there on top of it
        const o = a / 255 + under * (1 - a / 255);
        for (let c = 0; c < 3; c++) data[p * 4 + c] = (b.data[p * 4 + c] * (a / 255) * 1 + data[p * 4 + c] * under * (1 - a / 255)) / Math.max(o, 1e-6);
        data[p * 4 + 3] = Math.round(o * 255);
      }
    }
    const pad = existsSync(behindFile) ? new Uint8Array(W * H) : er(er(union, true), false);
    for (let y = 0; y < H; y++) {
      const t = y / H; // a little lighter towards the tips
      const c = [31 + 21 * t, 29 + 19 * t, 39 + 22 * t];
      for (let x = 0; x < W; x++) {
        const p = y * W + x;
        if (pad[p] && data[p * 4 + 3] < 255) {
          const a = data[p * 4 + 3] / 255; // keep whatever back hair is already there on top
          data[p * 4] = data[p * 4] * a + c[0] * (1 - a);
          data[p * 4 + 1] = data[p * 4 + 1] * a + c[1] * (1 - a);
          data[p * 4 + 2] = data[p * 4 + 2] * a + c[2] * (1 - a);
          data[p * 4 + 3] = 255;
        }
      }
    }
  }
  // The back hair and the front hair both outline the top of the head; when it turns they slide differently and the back hair
  // peeks out as a second outline. Pull only the very top edge of the back hair in (never the sides: those sit behind the tails).
  if (id === 'back_hair' && cfg.crownInset !== false) {
    const inset = cfg.crownInset ?? 22, y0 = cfg.crownFull ?? 330, y1 = cfg.crownFade ?? 520;
    const src = new Uint8ClampedArray(W * H);
    for (let p = 0; p < W * H; p++) src[p] = data[p * 4 + 3];
    for (let x = 0; x < W; x++) {
      // the first opaque row of this column, then everything within `inset` px below it is faded out
      let top = -1;
      for (let y = 0; y < y1 && top < 0; y++) if (src[y * W + x] > 128) top = y;
      if (top < 0) continue;
      for (let y = top; y < Math.min(y1, top + inset); y++) {
        const w = y < y0 ? 1 : Math.max(0, 1 - (y - y0) / (y1 - y0));
        const k = 1 - w * (1 - (y - top) / inset);
        data[(y * W + x) * 4 + 3] = Math.round(src[y * W + x] * Math.min(1, Math.max(0, k)));
      }
    }
  }
  const clip = cfg.clip?.[id]; // [yFraction, fadeFraction]: hair the model drew far below where the original ends
  if (clip) for (let y = 0; y < H; y++) { const k = Math.max(0, Math.min(1, 1 - (y / H - clip[0]) / clip[1])); if (k < 1) for (let x = 0; x < W; x++) data[(y * W + x) * 4 + 3] *= k; }
  if (id === 'mouth' && cfg.mouthColor) for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 8) { data[i] = cfg.mouthColor[0]; data[i + 1] = cfg.mouthColor[1]; data[i + 2] = cfg.mouthColor[2]; }
  const sy = cfg.splitY?.[id];
  if (sy) emitSplit(id, data, sy[0], sy[1], id);
  else emit(id, data, id === 'front_hair' ? 'front_hair' : /^hair_(side|tip)_[lr]$/.test(id) ? 'hair_block' : id);
  if (tails) for (const [tid, td] of Object.entries(tails)) { const sy2 = cfg.splitY?.[tid]; if (sy2) emitSplit(tid, td, sy2[0], sy2[1], 'tail'); else emit(tid, td, 'tail'); }
}

// ---- eyes: layers generated on a dedicated eye close-up (cfg.eyeCrop = [x,y,w,h] on the canvas, cfg.eyeMid = x between the eyes)
if (cfg.eyeCrop && existsSync(join(inDir, 'ey_sclera.png'))) {
  const [ex, ey, ew, eh] = cfg.eyeCrop;
  const toCanvas = (name) => {
    const f = join(out, `.tmp_${name}.png`);
    execFileSync('convert', ['-size', `${W}x${H}`, native ? 'xc:none' : 'xc:#00FF00', '(', join(inDir, name), '-filter', 'Lanczos', '-resize', `${ew}x${eh}!`, ')', '-geometry', `+${ex}+${ey}`, '-composite', f]);
    return f;
  };
  const key = (file) => {
    const png = PNG.sync.read(readFileSync(file));
    const d = png.data;
    for (let i = 0; i < d.length && !native; i += 4) {
      const g = d[i + 1] - Math.max(d[i], d[i + 2]);
      let a = 255;
      if (g > 70) a = 0; else if (g > 25) a = Math.round(255 * (1 - (g - 25) / 45));
      if (a > 0 && g > 4) d[i + 1] = Math.max(d[i], d[i + 2]) + Math.min(g, 3);
      d[i + 3] = a;
    }
    return d;
  };
  const tint = (d, k) => { for (let i = 0; i < d.length; i += 4) { d[i] *= k; d[i + 1] *= k; d[i + 2] *= k * 1.02; } };
  const zs = { sclera: 9.0, iris: 9.1, highlight: 9.2, lashes: 9.3 };
  const halves = { l: [0, cfg.eyeMid], r: [cfg.eyeMid, W] };
  const sclBox = {};
  for (const name of ['sclera', 'iris', 'highlight', 'lashes']) {
    const f = `ey_${name}.png`;
    if (!existsSync(join(inDir, f))) continue;
    const tmp = toCanvas(f);
    const base = key(tmp);
    if (name === 'sclera' && cfg.scleraTint) tint(base, cfg.scleraTint); // the model paints the eyeball brighter than the shaded original
    for (const [side, [xa, xb]] of Object.entries(halves)) {
      const d = new Uint8ClampedArray(base);
      // keep only this eye (and, for lashes, only the lid area around its eyeball: drops stray hair strands the model kept)
      const box = sclBox[side];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4 + 3;
        let keep = x >= xa && x < xb;
        if (keep && name === 'lashes' && box) keep = x >= box.x - 18 && x <= box.x + box.w + 18 && y >= box.y - 22 && y <= box.y + box.h + 16;
        if (!keep) d[i] = 0;
      }
      emit(`eye_${side}_${name}`, d, 'eyepart', zs[name]);
      if (name === 'sclera') sclBox[side] = boxes[`eye_${side}_sclera`];
    }
  }
  for (const side of ['l', 'r']) {
    const bs = Object.keys(boxes).filter((k) => k.startsWith(`eye_${side}_`)).map((k) => boxes[k]);
    if (bs.length) {
      const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y));
      boxes[`eye_${side}`] = { x: x0, y: y0, w: Math.max(...bs.map((b) => b.x + b.w)) - x0, h: Math.max(...bs.map((b) => b.y + b.h)) - y0 };
    }
  }
}

/**
 * A variant patch carries its own skin tone, slightly different from the face layer underneath: where the feathered edge
 * overlaps the face it shows as a pale halo. Scale the patch so its skin pixels match the face layer's skin around it.
 */
function matchSkin(file, px, py) {
  const faceFile = join(out, 'face.png');
  if (!existsSync(faceFile) || !boxes.face) return;
  const patch = PNG.sync.read(readFileSync(file));
  const face = PNG.sync.read(readFileSync(faceFile));
  const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const mean = (get) => { let r = 0, g = 0, b = 0, n = 0; get((R, G, B) => { r += R; g += G; b += B; n++; }); return n ? [r / n, g / n, b / n] : null; };
  const ring = Math.max(10, Math.round(Math.min(patch.width, patch.height) * 0.2));
  const inRing = (x, y) => x < ring || y < ring || x >= patch.width - ring || y >= patch.height - ring;
  const pm = mean((add) => { for (let y = 0; y < patch.height; y++) for (let x = 0; x < patch.width; x++) { const i = (y * patch.width + x) * 4; if (inRing(x, y) && patch.data[i + 3] > 40 && lum(patch.data, i) > 160) add(patch.data[i], patch.data[i + 1], patch.data[i + 2]); } });
  const fm = mean((add) => {
    for (let y = 0; y < patch.height; y++) for (let x = 0; x < patch.width; x++) {
      const fx = px + x - boxes.face.x, fy = py + y - boxes.face.y;
      if (fx < 0 || fy < 0 || fx >= face.width || fy >= face.height) continue;
      const i = (fy * face.width + fx) * 4;
      if (inRing(x, y) && face.data[i + 3] > 240 && lum(face.data, i) > 160) add(face.data[i], face.data[i + 1], face.data[i + 2]);
    }
  });
  if (!pm || !fm) return;
  const k = [0, 1, 2].map((c) => Math.max(0.8, Math.min(1.12, fm[c] / pm[c])));
  for (let i = 0; i < patch.data.length; i += 4) for (let c = 0; c < 3; c++) patch.data[i + c] = Math.min(255, Math.round(patch.data[i + c] * k[c]));
  writeFileSync(file, PNG.sync.write(patch));
}

// ---- expression variants, cut around the detected eyes / mouth
const centre = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const eyeW = Math.round(Math.max(boxes.eye_l.w, boxes.eye_r.w) * 1.5);
const eyeH = Math.round(eyeW * 0.7);
const mouthC = centre(boxes.mouth);
const mouthW = Math.round(boxes.face.w * 0.36);
const mouthH = Math.round(mouthW * 0.75);
const regions = [
  ['eye_l_closed', 'v_closed.png', ...centre(boxes.eye_l), eyeW, eyeH],
  ['eye_r_closed', 'v_closed.png', ...centre(boxes.eye_r), eyeW, eyeH],
  ['eye_l_smile', 'v_smile.png', ...centre(boxes.eye_l), eyeW, eyeH],
  ['eye_r_smile', 'v_smile.png', ...centre(boxes.eye_r), eyeW, eyeH],
  ['eye_l_starry', 'ey_starry.png', ...centre(boxes.eye_l), eyeW, eyeH, cfg.eyeCrop],
  ['eye_r_starry', 'ey_starry.png', ...centre(boxes.eye_r), eyeW, eyeH, cfg.eyeCrop],
  ['mouth_open', 'v_open.png', mouthC[0], mouthC[1], mouthW, mouthH],
  ['mouth_a', 'v_a.png', mouthC[0], mouthC[1], mouthW, mouthH],
  ['mouth_i', 'v_i.png', mouthC[0], mouthC[1], mouthW, mouthH],
  ['mouth_o', 'v_o.png', mouthC[0], mouthC[1], mouthW, mouthH],
  ['mouth_smile', 'v_msmile.png', mouthC[0], mouthC[1], mouthW, mouthH],
];
for (const [id, src, cx, cy, rw, rh, geo] of regions) {
  if (!existsSync(join(inDir, src))) continue;
  const [gx, gy, gw, gh] = geo ?? [cx0, cy0, cw, ch];
  const x = Math.round(cx - rw / 2), y = Math.round(cy - rh / 2);
  const f = Math.max(8, Math.round(rw * 0.14)); // feather: a long soft edge hides the seam
  execFileSync('convert', [
    join(inDir, src), '-filter', 'Lanczos', '-resize', `${gw}x${gh}!`,
    '-crop', `${rw}x${rh}+${x - gx}+${y - gy}`, '+repage',
    '(', '+clone', '-alpha', 'extract', '-fill', 'black', '-colorize', '100', '-fill', 'white', '-draw', `rectangle ${f},${f} ${rw - f - 1},${rh - f - 1}`, '-blur', `0x${f * 0.6}`, ')',
    '-alpha', 'off', '-compose', 'CopyOpacity', '-composite', join(out, `${id}.png`),
  ]);
  matchSkin(join(out, `${id}.png`), x, y);
  manifest.parts.push({ id, file: `${id}.png`, x, y, z: 10, ...metaFor(id) });
}

// hair block -> spring chain (physics id of SWAY in src/core/rig.ts); a tip rides on the side lock above it
const HAIR_CHAINS = { back_hair: 'hair_back', front_hair: 'hair_front', hair_side_l: 'hair_side_l', hair_side_r: 'hair_side_r', hair_tip_l: 'hair_tip_l', hair_tip_r: 'hair_tip_r' };
const hairParts = manifest.parts.filter((p) => p.id in HAIR_CHAINS);
if (hairParts.some((p) => /^hair_(side|tip)_/.test(p.id))) {
  manifest.hairChains = Object.fromEntries(hairParts.map((p) => [p.id, HAIR_CHAINS[p.id]]));
  console.error(`hair blocks: ${hairParts.map((p) => `${p.id}->${HAIR_CHAINS[p.id]}`).join(', ')}`);
}

const all = Object.values(boxes);
const bx0 = Math.min(...all.map((b) => b.x)), by0 = Math.min(...all.map((b) => b.y));
const bx1 = Math.max(...all.map((b) => b.x + b.w)), by1 = Math.max(...all.map((b) => b.y + b.h));
manifest.layout = {
  bounds: { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 },
  axisX: boxes.face.x + boxes.face.w / 2,
  face: boxes.face, eyeL: boxes.eye_l, eyeR: boxes.eye_r, mouth: boxes.mouth,
  neckY: boxes.face.y + boxes.face.h,
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(boxes));

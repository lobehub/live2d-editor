/**
 * Production Split Quality & Closed-Loop Auto-Heal Benchmark across all bundled character packs.
 * Measures edge halo contamination, pixel-accurate motion seam overlap safety, facial rig readiness,
 * modularity, and remaining AI redraw targets — before and after `autoHealProductionQA`.
 *
 *   node --experimental-strip-types scripts/benchmark-split-quality.ts
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { autoHealProductionQA } from '../src/core/qaAutoHeal.ts';
import { assembleLayered, layoutFromParts } from '../src/core/zip.ts';

const SAMPLES = readdirSync('public/sample')
  .filter((id) => existsSync(join('public/sample', id, 'manifest.json')))
  .sort();

function loadSample(id: string) {
  const dir = join('public/sample', id);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const entries = (manifest.parts as { file: string }[])
    .filter((m) => existsSync(join(dir, m.file)))
    .map((m) => {
      const png = PNG.sync.read(readFileSync(join(dir, m.file)));
      return { name: m.file, image: { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) } };
    });
  const res = assembleLayered(entries, manifest);
  const layout = res.layout ?? layoutFromParts(res.parts, res.canvas);
  return { canvas: res.canvas, layout, parts: res.parts };
}

console.log('| Sample | Layers | Grade Before -> After | Score Before -> After | Halo Before -> After | Seam Before -> After | Auto-Heal Steps | Remaining Issues |');
console.log('| --- | ---: | :---: | :---: | :---: | :---: | --- | --- |');

for (const id of SAMPLES) {
  const { canvas, layout, parts } = loadSample(id);
  const healed = autoHealProductionQA(parts, layout, canvas);
  const { before, after, actions, remainingRedrawTargets } = healed;
  const stepsStr = actions.map((a) => a.kind).join(', ') || 'none';
  const remStr =
    after.issues.length > 0
      ? after.issues
          .map((i) => `${i.code}${i.partIds.length ? `(${i.partIds.slice(0, 3).join(',')})` : ''}`)
          .join(', ') +
        (remainingRedrawTargets.length > 0 ? ` -> redraw:[${remainingRedrawTargets.map((r) => r.layerId).join(',')}]` : '')
      : 'PASS (0)';
  console.log(
    `| ${id} | ${parts.length} | ${before.grade} -> ${after.grade} | ${before.overall} -> ${after.overall} | ${(before.edgeHaloRatio * 100).toFixed(2)}% -> ${(after.edgeHaloRatio * 100).toFixed(2)}% | ${before.scores.seamSafety} -> ${after.scores.seamSafety} | ${stepsStr} | ${remStr} |`,
  );
}

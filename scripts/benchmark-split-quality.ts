/**
 * Production Split Quality Benchmark across all bundled ultra character packs.
 * Measures edge halo contamination, motion seam overlap safety, facial rig readiness,
 * modularity, and Cubism 5 PSD round-trip integrity — before and after edge decontamination.
 *
 *   node --experimental-strip-types scripts/benchmark-split-quality.ts
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { decontaminatePartsEdges, evaluateProductionQA } from '../src/core/productionQA.ts';
import { assembleLayered, layoutFromParts } from '../src/core/zip.ts';

const SAMPLES = [
  'moon-pianist-ultra',
  'field-reporter-ultra',
  'blue-fan-ultra',
  'sleepy-fox-ultra',
];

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

console.log('| Sample | Layers | Grade Before -> After | Score Before -> After | Halo Before -> After | Cleaned px | Seam | Facial | Struct |');
console.log('| --- | ---: | :---: | :---: | :---: | ---: | ---: | ---: | ---: |');

for (const id of SAMPLES) {
  const { canvas, layout, parts } = loadSample(id);
  const before = evaluateProductionQA(parts, layout, canvas);
  const cleaned = decontaminatePartsEdges(parts);
  const after = evaluateProductionQA(cleaned.parts, layout, canvas);
  console.log(
    `| ${id} | ${parts.length} | ${before.grade} -> ${after.grade} | ${before.overall} -> ${after.overall} | ${(before.edgeHaloRatio * 100).toFixed(2)}% -> ${(after.edgeHaloRatio * 100).toFixed(2)}% | ${cleaned.cleanedPixels} | ${after.scores.seamSafety} | ${after.scores.facialReadiness} | ${after.scores.structure} |`,
  );
  if (after.issues.length > 0) {
    console.log(`  remaining issues: ${after.issues.map((i) => `${i.code}(${i.severity}${i.partIds.length ? ':' + i.partIds.slice(0, 3).join(',') : ''})`).join(', ')}`);
  }
}

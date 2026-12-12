/**
 * Headless: turns one of the built-in samples into a LobePet character pack (a test fixture for LobePet's importer).
 *
 *   node --experimental-strip-types scripts/export-sample-pack.ts <sampleId> <packId> [outFile]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { buildCharacterPack } from '../src/core/characterPack.ts';
import { buildRig } from '../src/core/rig.ts';
import { assembleLayered, layoutFromParts, type PartManifest } from '../src/core/zip.ts';

const [sample, id, out = `${id}.lobepet.zip`] = process.argv.slice(2);
if (!sample || !id) throw new Error('usage: export-sample-pack.ts <sampleId> <packId> [outFile]');
const dir = join(import.meta.dirname, '../public/sample', sample);
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as PartManifest;
const entries = manifest.parts.map((p) => {
  const png = PNG.sync.read(readFileSync(join(dir, p.file)));
  return { name: p.file, image: { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) } };
});
const res = assembleLayered(entries, manifest);
const rig = buildRig(res.parts, res.layout ?? layoutFromParts(res.parts, res.canvas), res.canvas);
const bytes = (f: string) => new Uint8Array(readFileSync(join(dir, f)));
const partPngs = Object.fromEntries(manifest.parts.map((p) => [p.id, bytes(p.file)]));

// a short 440 Hz wav with a speech-like envelope, so the mouth has something to follow
const rate = 16000;
const n = rate * 1.2;
const wav = Buffer.alloc(44 + n * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * Math.abs(Math.sin((i / rate) * 6)) * 9000), 44 + i * 2);

const zip = buildCharacterPack({
  id, name: `${sample}`, rig, partPngs, preview: bytes('thumb.png'), author: 'LobeHub Live2D Studio sample',
  voice: { lines: [{ text: '你好呀，今天也要一起加油哦！', file: 'hello.wav', bytes: new Uint8Array(wav) }], credit: 'test tone' },
  touch: {
    zones: { head: [[0.25, 0.02, 0.75, 0.2]], face: [[0.35, 0.1, 0.65, 0.2]] },
    lines: {
      head: { low: ['别、别摸啦。'], mid: ['嘿嘿，好舒服～'], high: ['再摸摸嘛。'] },
      face: { low: ['脸……脸有点痒。'], mid: ['诶嘿嘿。'], high: ['最喜欢你了！'] },
      streak: { annoyed: ['有完没完啊。'], angry: ['不许再戳了！'] },
    },
  },
});
writeFileSync(out, zip);
console.log(`${out} ${zip.length} bytes, ${rig.parts.length} parts`);
